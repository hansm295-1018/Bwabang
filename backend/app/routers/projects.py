from datetime import datetime
from pathlib import Path
import re
import shutil
import uuid
from fastapi import APIRouter, BackgroundTasks, File, Form, HTTPException, UploadFile

from app.db import get_conn, get_storage_dir
from app.routers.info import refresh_summary
from app.schemas import (
    JobOut,
    ProjectCreate,
    ProjectDetailOut,
    ProjectFileOut,
    ProjectPatch,
    ProjectSummaryOut,
)

router = APIRouter(tags=["projects"])

SAMPLE_PROJECT_ID = "rm_demo20m2"


def reject_sample(project_id: str) -> None:
    """모두가 함께 보는 샘플 방의 3D가 다른 방 결과로 덮이지 않게 한다."""
    if project_id == SAMPLE_PROJECT_ID:
        raise HTTPException(status_code=409, detail="샘플 방의 3D는 바꿀 수 없어요. '새 방 담기'로 방을 만들어 주세요.")


def row_to_file_out(row) -> ProjectFileOut:
    return ProjectFileOut(
        id=row["id"],
        project_id=row["project_id"],
        file_kind=row["file_kind"],
        room_label=row["room_label"],
        original_filename=row["original_filename"],
        public_url=row["public_url"],
        content_type=row["content_type"],
        size_bytes=row["size_bytes"],
        created_at=row["created_at"],
    )


def row_to_job_out(row) -> JobOut:
    return JobOut(
        id=row["id"],
        project_id=row["project_id"],
        worker_mode=row["worker_mode"],
        status=row["status"],
        progress=row["progress"],
        # GPU PC의 이전 클라이언트가 보내는 모델 이름은 화면에 내보내지 않는다
        stage_message=re.sub(r"VGGT(로|으로)?\s*", "", row["stage_message"]),
        remote_job_id=row["remote_job_id"],
        result_type=row["result_type"],
        asset_url=row["asset_url"],
        error_message=row["error_message"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def load_project_detail(conn, project_id: str) -> ProjectDetailOut:
    row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="방 프로젝트를 찾을 수 없습니다.")

    file_rows = conn.execute(
        "SELECT * FROM project_files WHERE project_id = ? ORDER BY id ASC",
        (project_id,),
    ).fetchall()
    job_row = conn.execute(
        "SELECT * FROM reconstruction_jobs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
        (project_id,),
    ).fetchone()

    return ProjectDetailOut(
        id=row["id"],
        title=row["title"],
        room_type=row["room_type"],
        area_m2=row["area_m2"],
        memo=row["memo"],
        input_mode=row["input_mode"],
        status=row["status"],
        result_type=row["result_type"],
        asset_url=row["asset_url"],
        asset_format=row["asset_format"],
        dimensions_summary=row["dimensions_summary"],
        error_message=row["error_message"],
        share_path=f"/rooms/{row['id']}",
        files=[row_to_file_out(r) for r in file_rows],
        latest_job=row_to_job_out(job_row) if job_row else None,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@router.get("/api/projects", response_model=list[ProjectSummaryOut])
def list_projects() -> list[ProjectSummaryOut]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM projects WHERE NOT hidden ORDER BY updated_at DESC").fetchall()
        summaries: list[ProjectSummaryOut] = []
        for row in rows:
            files = conn.execute(
                "SELECT public_url, file_kind FROM project_files WHERE project_id = ? ORDER BY id ASC",
                (row["id"],),
            ).fetchall()
            photos = [f["public_url"] for f in files if f["file_kind"] == "room_photo"]
            # 샘플은 방 전체가 보이는 다섯 번째 사진이 표지다.
            cover = 4 if row["id"] == SAMPLE_PROJECT_ID and len(photos) > 4 else 0
            thumb = photos[cover] if photos else None
            if thumb is None and files:
                thumb = files[0]["public_url"]
            summaries.append(
                ProjectSummaryOut(
                    id=row["id"],
                    title=row["title"],
                    room_type=row["room_type"],
                    area_m2=row["area_m2"],
                    memo=row["memo"],
                    input_mode=row["input_mode"],
                    status=row["status"],
                    result_type=row["result_type"],
                    asset_format=row["asset_format"],
                    dimensions_summary=row["dimensions_summary"],
                    file_count=len(files),
                    thumbnail_url=thumb,
                    created_at=row["created_at"],
                    updated_at=row["updated_at"],
                )
            )
    return summaries


@router.post("/api/projects", response_model=ProjectDetailOut, status_code=201)
def create_project(payload: ProjectCreate) -> ProjectDetailOut:
    project_id = f"rm_{uuid.uuid4().hex[:8]}"
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO projects (id, title, room_type, area_m2, memo, input_mode, status, result_type, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'photos_only', 'draft', 'none', ?, ?)
            """,
            (
                project_id,
                payload.title.strip(),
                payload.room_type.strip() or "오픈형 원룸",
                payload.area_m2,
                payload.memo.strip(),
                now,
                now,
            ),
        )
        return load_project_detail(conn, project_id)


@router.get("/api/projects/{project_id}", response_model=ProjectDetailOut)
def get_project(project_id: str) -> ProjectDetailOut:
    with get_conn() as conn:
        return load_project_detail(conn, project_id)


@router.patch("/api/projects/{project_id}", response_model=ProjectDetailOut)
def patch_project(project_id: str, payload: ProjectPatch) -> ProjectDetailOut:
    updates = payload.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(status_code=400, detail="수정할 필드가 없습니다.")

    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        exists = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="방 프로젝트를 찾을 수 없습니다.")
        updates["updated_at"] = now
        cols = [f"{k} = ?" for k in updates]
        vals = list(updates.values()) + [project_id]
        conn.execute(f"UPDATE projects SET {', '.join(cols)} WHERE id = ?", vals)
        return load_project_detail(conn, project_id)


@router.post("/api/projects/{project_id}/result-html", response_model=ProjectDetailOut)
async def upload_viewer_html_directly(
    project_id: str,
    background_tasks: BackgroundTasks,
    html_file: UploadFile = File(...),
    dimensions_summary: str | None = Form(None),
) -> ProjectDetailOut:
    """Direct upload of a pre-generated room_3d.html (great for instant preview & demo backup)."""
    reject_sample(project_id)
    with get_conn() as conn:
        exists = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="방 프로젝트를 찾을 수 없습니다.")

    ext = Path(html_file.filename or "room_3d.html").suffix.lower()
    if ext not in (".html", ".htm"):
        raise HTTPException(status_code=400, detail=".html 파일만 업로드할 수 있습니다.")

    raw = await html_file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="빈 HTML 파일입니다.")

    dst_dir = get_storage_dir() / "results" / project_id
    dst_dir.mkdir(parents=True, exist_ok=True)
    (dst_dir / "room_3d.html").write_bytes(raw)
    asset_url = f"/storage/results/{project_id}/room_3d.html"
    now = datetime.now().isoformat(timespec="seconds")

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE projects
            SET status = 'ready', result_type = 'viewer_html', asset_url = ?, asset_format = 'html',
                dimensions_summary = COALESCE(?, dimensions_summary), error_message = NULL, updated_at = ?
            WHERE id = ?
            """,
            (asset_url, dimensions_summary, now, project_id),
        )
        background_tasks.add_task(refresh_summary, project_id)
        return load_project_detail(conn, project_id)


@router.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> dict[str, bool]:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="방 프로젝트를 찾을 수 없습니다.")

    storage = get_storage_dir()
    for folder in (storage / "projects" / project_id, storage / "results" / project_id):
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
    return {"deleted": True}
