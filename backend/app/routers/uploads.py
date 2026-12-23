from datetime import datetime
from pathlib import Path
import re
import uuid
from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.db import get_conn, get_storage_dir
from app.routers.projects import row_to_file_out
from app.schemas import FileKind, ProjectFileOut, ProjectFilePatch

router = APIRouter(tags=["uploads"])

ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def _safe_filename(original: str) -> str:
    ext = Path(original).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        ext = ".jpg"
    stem = re.sub(r"[^a-zA-Z0-9_-]", "_", Path(original).stem)[:32] or "img"
    return f"{uuid.uuid4().hex[:8]}_{stem}{ext}"


def _refresh_project_input_mode(conn, project_id: str) -> None:
    kinds = {
        r["file_kind"]
        for r in conn.execute("SELECT DISTINCT file_kind FROM project_files WHERE project_id = ?", (project_id,)).fetchall()
    }
    if "floorplan" in kinds and "room_photo" in kinds:
        mode = "floorplan_and_photos"
    elif "floorplan" in kinds:
        mode = "floorplan_only"
    elif "room_photo" in kinds:
        mode = "photos_only"
    else:
        return
    now = datetime.now().isoformat(timespec="seconds")
    conn.execute("UPDATE projects SET input_mode = ?, updated_at = ? WHERE id = ?", (mode, now, project_id))


@router.post("/api/projects/{project_id}/files", response_model=list[ProjectFileOut], status_code=201)
async def upload_project_files(
    project_id: str,
    files: list[UploadFile] = File(...),
    file_kind: FileKind = Form("room_photo"),
    room_id: str | None = Form(None),
    room_label: str | None = Form(None),
) -> list[ProjectFileOut]:
    with get_conn() as conn:
        exists = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")

    if not files:
        raise HTTPException(status_code=400, detail="업로드할 파일이 없습니다.")

    subdir = "floorplans" if file_kind == "floorplan" else "photos"
    dst_dir = get_storage_dir() / "projects" / project_id / subdir
    dst_dir.mkdir(parents=True, exist_ok=True)

    now = datetime.now().isoformat(timespec="seconds")
    created: list[ProjectFileOut] = []

    with get_conn() as conn:
        for upload in files:
            content = await upload.read()
            if not content:
                continue
            orig_name = upload.filename or "upload.jpg"
            safe_name = _safe_filename(orig_name)
            dst_path = dst_dir / safe_name
            dst_path.write_bytes(content)

            public_url = f"/storage/projects/{project_id}/{subdir}/{safe_name}"
            cur = conn.execute(
                """
                INSERT INTO project_files (
                    project_id, file_kind, room_id, room_label,
                    original_filename, stored_path, public_url, content_type, size_bytes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    project_id,
                    file_kind,
                    room_id,
                    room_label,
                    orig_name,
                    str(dst_path),
                    public_url,
                    upload.content_type or "image/jpeg",
                    len(content),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM project_files WHERE id = ?", (cur.lastrowid,)).fetchone()
            created.append(row_to_file_out(row))

        _refresh_project_input_mode(conn, project_id)

    if not created:
        raise HTTPException(status_code=400, detail="유효한 파일 내용이 없습니다.")
    return created


@router.patch("/api/projects/{project_id}/files/{file_id}", response_model=ProjectFileOut)
def patch_project_file(project_id: str, file_id: int, payload: ProjectFilePatch) -> ProjectFileOut:
    updates = payload.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(status_code=400, detail="수정할 필드가 없습니다.")

    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM project_files WHERE id = ? AND project_id = ?",
            (file_id, project_id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.")

        cols = [f"{k} = ?" for k in updates]
        vals = list(updates.values()) + [file_id]
        conn.execute(f"UPDATE project_files SET {', '.join(cols)} WHERE id = ?", vals)
        updated = conn.execute("SELECT * FROM project_files WHERE id = ?", (file_id,)).fetchone()
    return row_to_file_out(updated)


@router.delete("/api/projects/{project_id}/files/{file_id}")
def delete_project_file(project_id: str, file_id: int) -> dict[str, bool]:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT stored_path FROM project_files WHERE id = ? AND project_id = ?",
            (file_id, project_id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.")
        conn.execute("DELETE FROM project_files WHERE id = ?", (file_id,))
        _refresh_project_input_mode(conn, project_id)

    stored = Path(row["stored_path"])
    if stored.exists():
        stored.unlink(missing_ok=True)
    return {"deleted": True}
