import asyncio
from datetime import datetime, timedelta
from pathlib import Path
import uuid
from fastapi import APIRouter, BackgroundTasks, File, Form, Header, HTTPException, UploadFile

from app.config import settings
from app.db import get_conn, get_storage_dir
from app.routers.info import refresh_summary
from app.routers.projects import reject_sample, row_to_job_out
from app.schemas import (
    ClaimJobRequest,
    ClaimJobResponse,
    ClaimedFileRef,
    ClaimedJobPayload,
    JobOut,
)
from app.workers.base import ALLOWED_RESULT_EXTENSIONS, ReconstructionWorker, infer_result_type
from app.workers.mock_worker import MockReconstructionWorker
from app.workers.remote_worker import RemoteHttpWorker

router = APIRouter(tags=["jobs"])

_worker_heartbeat: dict[str, str | datetime | None] = {
    "worker_id": None,
    "seen_at": None,
}


def get_worker_heartbeat_status(online_window_sec: int = 15) -> tuple[bool, str | None, str | None]:
    seen_at = _worker_heartbeat.get("seen_at")
    worker_id = _worker_heartbeat.get("worker_id")
    if not isinstance(seen_at, datetime):
        return False, None, None
    is_online = (datetime.now() - seen_at) <= timedelta(seconds=online_window_sec)
    return is_online, str(worker_id) if worker_id else None, seen_at.isoformat(timespec="seconds")


def reset_worker_heartbeat() -> None:
    _worker_heartbeat["worker_id"] = None
    _worker_heartbeat["seen_at"] = None


def _verify_worker_auth(authorization: str | None) -> None:
    if not settings.ai_worker_api_key:
        return
    if authorization != f"Bearer {settings.ai_worker_api_key}":
        raise HTTPException(status_code=401, detail="유효하지 않은 AI 워커 인증 키입니다.")


def _resolve_active_worker_mode() -> str:
    if settings.worker_mode == "pull_queue":
        return "pull_queue"
    if settings.worker_mode == "http_remote" and settings.ai_worker_url:
        return "http_remote"
    return "mock"


def _get_worker() -> ReconstructionWorker:
    if settings.worker_mode == "http_remote" and settings.ai_worker_url:
        return RemoteHttpWorker()
    return MockReconstructionWorker()


async def _execute_job(job_id: str, project_id: str) -> None:
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            "UPDATE reconstruction_jobs SET status = 'processing', progress = 30, stage_message = '3D 방 생성 중...', updated_at = ? WHERE id = ?",
            (now, job_id),
        )
        conn.execute(
            "UPDATE projects SET status = 'processing', error_message = NULL, updated_at = ? WHERE id = ?",
            (now, project_id),
        )
        proj_row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        file_rows = conn.execute(
            "SELECT * FROM project_files WHERE project_id = ? ORDER BY id ASC",
            (project_id,),
        ).fetchall()

    if proj_row is None:
        return

    result = await _get_worker().run(
        job_id=job_id,
        project=dict(proj_row),
        files=[dict(r) for r in file_rows],
    )

    done_at = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        if result.status == "done":
            conn.execute(
                """
                UPDATE reconstruction_jobs
                SET status = 'done', progress = 100, stage_message = ?, remote_job_id = ?,
                    result_type = ?, asset_url = ?, error_message = NULL, updated_at = ?
                WHERE id = ?
                """,
                (
                    result.stage_message,
                    result.remote_job_id,
                    result.result_type,
                    result.asset_url,
                    done_at,
                    job_id,
                ),
            )
            conn.execute(
                """
                UPDATE projects
                SET status = 'ready', result_type = ?, asset_url = ?, asset_format = ?,
                    dimensions_summary = COALESCE(?, dimensions_summary), error_message = NULL, updated_at = ?
                WHERE id = ?
                """,
                (
                    result.result_type,
                    result.asset_url,
                    result.asset_format,
                    result.dimensions_summary,
                    done_at,
                    project_id,
                ),
            )
        elif result.status == "processing":
            conn.execute(
                "UPDATE reconstruction_jobs SET status = 'processing', progress = 50, stage_message = ?, remote_job_id = ?, updated_at = ? WHERE id = ?",
                (result.stage_message, result.remote_job_id, done_at, job_id),
            )
        else:
            conn.execute(
                "UPDATE reconstruction_jobs SET status = 'failed', progress = 100, stage_message = ?, error_message = ?, updated_at = ? WHERE id = ?",
                (result.stage_message, result.error_message, done_at, job_id),
            )
            conn.execute(
                "UPDATE projects SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
                (result.error_message, done_at, project_id),
            )
    if result.status == "done":
        await asyncio.to_thread(refresh_summary, project_id)


@router.post("/api/projects/{project_id}/reconstruct", response_model=JobOut, status_code=202)
def start_reconstruction(project_id: str, background_tasks: BackgroundTasks) -> JobOut:
    reject_sample(project_id)
    now = datetime.now().isoformat(timespec="seconds")
    job_id = f"job_{uuid.uuid4().hex[:10]}"

    with get_conn() as conn:
        proj = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if proj is None:
            raise HTTPException(status_code=404, detail="방 프로젝트를 찾을 수 없습니다.")

        file_cnt = conn.execute(
            "SELECT COUNT(*) AS cnt FROM project_files WHERE project_id = ?",
            (project_id,),
        ).fetchone()["cnt"]
        if file_cnt == 0:
            raise HTTPException(status_code=400, detail="사진 또는 평면도를 1장 이상 업로드한 뒤 생성해 주세요.")

        active_mode = _resolve_active_worker_mode()
        init_msg = (
            "GPU PC가 작업을 수령하기를 기다리는 중..."
            if active_mode == "pull_queue"
            else "작업 대기열에 등록되었습니다."
        )
        conn.execute(
            """
            INSERT INTO reconstruction_jobs (id, project_id, worker_mode, status, progress, stage_message, created_at, updated_at)
            VALUES (?, ?, ?, 'queued', 5, ?, ?, ?)
            """,
            (job_id, project_id, active_mode, init_msg, now, now),
        )
        conn.execute(
            "UPDATE projects SET status = 'queued', error_message = NULL, updated_at = ? WHERE id = ?",
            (now, project_id),
        )
        row = conn.execute("SELECT * FROM reconstruction_jobs WHERE id = ?", (job_id,)).fetchone()

    if active_mode != "pull_queue":
        background_tasks.add_task(_execute_job, job_id, project_id)

    return row_to_job_out(row)


@router.post("/api/jobs/claim", response_model=ClaimJobResponse)
def claim_next_job(
    payload: ClaimJobRequest | None = None,
    authorization: str | None = Header(default=None),
) -> ClaimJobResponse:
    """Reverse-polling endpoint called by the external GPU PC running VGGT."""
    _verify_worker_auth(authorization)
    req = payload or ClaimJobRequest()

    _worker_heartbeat["worker_id"] = req.worker_id
    _worker_heartbeat["seen_at"] = datetime.now()

    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        job_row = conn.execute(
            """
            SELECT * FROM reconstruction_jobs
            WHERE worker_mode = 'pull_queue' AND status = 'queued'
            ORDER BY created_at ASC, rowid ASC
            LIMIT 1
            """
        ).fetchone()
        if job_row is None:
            return ClaimJobResponse(job=None)

        job_id = job_row["id"]
        project_id = job_row["project_id"]

        cur = conn.execute(
            """
            UPDATE reconstruction_jobs
            SET status = 'processing', progress = 15, stage_message = ?, remote_job_id = ?, updated_at = ?
            WHERE id = ? AND status = 'queued'
            """,
            (f"GPU 워커({req.worker_id})가 작업을 수령했습니다.", req.worker_id, now, job_id),
        )
        if cur.rowcount == 0:
            return ClaimJobResponse(job=None)

        conn.execute(
            "UPDATE projects SET status = 'processing', error_message = NULL, updated_at = ? WHERE id = ?",
            (now, project_id),
        )
        proj = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        file_rows = conn.execute(
            "SELECT * FROM project_files WHERE project_id = ? ORDER BY id ASC",
            (project_id,),
        ).fetchall()

    if proj is None:
        return ClaimJobResponse(job=None)

    return ClaimJobResponse(
        job=ClaimedJobPayload(
            job_id=job_id,
            project_id=project_id,
            title=proj["title"],
            room_type=proj["room_type"],
            input_mode=proj["input_mode"],
            area_m2=proj["area_m2"],
            callback_url=f"/api/jobs/{job_id}/callback",
            files=[
                ClaimedFileRef(
                    id=f["id"],
                    file_kind=f["file_kind"],
                    room_label=f["room_label"],
                    filename=f["original_filename"],
                    download_url=f["public_url"],
                )
                for f in file_rows
            ],
        )
    )


@router.get("/api/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: str) -> JobOut:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM reconstruction_jobs WHERE id = ?", (job_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="작업을 찾을 수 없습니다.")
    return row_to_job_out(row)


@router.post("/api/jobs/{job_id}/callback", response_model=JobOut)
async def worker_push_callback(
    job_id: str,
    background_tasks: BackgroundTasks,
    status: str = Form("done"),
    progress: int = Form(100),
    stage_message: str = Form("3D 방 생성 완료"),
    dimensions_summary: str | None = Form(None),
    error_message: str | None = Form(None),
    model_file: UploadFile | None = File(None),
    authorization: str | None = Header(default=None),
) -> JobOut:
    """Push callback for the GPU PC to report progress or deliver room_3d.html (or .glb/.ply/.splat)."""
    _verify_worker_auth(authorization)
    with get_conn() as conn:
        job_row = conn.execute("SELECT * FROM reconstruction_jobs WHERE id = ?", (job_id,)).fetchone()
        if job_row is None:
            raise HTTPException(status_code=404, detail="작업을 찾을 수 없습니다.")
        project_id = job_row["project_id"]
    reject_sample(project_id)

    now = datetime.now().isoformat(timespec="seconds")

    if status == "failed":
        with get_conn() as conn:
            conn.execute(
                "UPDATE reconstruction_jobs SET status = 'failed', progress = 100, stage_message = ?, error_message = ?, updated_at = ? WHERE id = ?",
                (stage_message, error_message or "GPU 워커 처리 실패", now, job_id),
            )
            conn.execute(
                "UPDATE projects SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
                (error_message or "GPU 워커 처리 실패", now, project_id),
            )
            updated = conn.execute("SELECT * FROM reconstruction_jobs WHERE id = ?", (job_id,)).fetchone()
        return row_to_job_out(updated)

    if status == "processing":
        with get_conn() as conn:
            conn.execute(
                "UPDATE reconstruction_jobs SET status = 'processing', progress = ?, stage_message = ?, updated_at = ? WHERE id = ?",
                (max(0, min(99, progress)), stage_message, now, job_id),
            )
            updated = conn.execute("SELECT * FROM reconstruction_jobs WHERE id = ?", (job_id,)).fetchone()
        return row_to_job_out(updated)

    if model_file is None:
        raise HTTPException(status_code=400, detail="결과 파일(model_file: room_3d.html 등)이 필요합니다.")

    raw_bytes = await model_file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="빈 결과 파일입니다.")

    ext = Path(model_file.filename or "room_3d.html").suffix.lower()
    if ext not in ALLOWED_RESULT_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"지원하지 않는 확장자({ext})입니다. 허용: {sorted(ALLOWED_RESULT_EXTENSIONS)}",
        )

    out_name = "room_3d.html" if ext in (".html", ".htm") else f"model{ext}"
    dst_dir = get_storage_dir() / "results" / project_id
    dst_dir.mkdir(parents=True, exist_ok=True)
    (dst_dir / out_name).write_bytes(raw_bytes)

    asset_url = f"/storage/results/{project_id}/{out_name}"
    asset_format = "html" if ext in (".html", ".htm") else ext.lstrip(".")
    result_type = infer_result_type(asset_format)

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE reconstruction_jobs
            SET status = 'done', progress = 100, stage_message = ?, result_type = ?,
                asset_url = ?, error_message = NULL, updated_at = ?
            WHERE id = ?
            """,
            (stage_message, result_type, asset_url, now, job_id),
        )
        conn.execute(
            """
            UPDATE projects
            SET status = 'ready', result_type = ?, asset_url = ?, asset_format = ?,
                dimensions_summary = COALESCE(?, dimensions_summary), error_message = NULL, updated_at = ?
            WHERE id = ?
            """,
            (result_type, asset_url, asset_format, dimensions_summary, now, project_id),
        )
        updated = conn.execute("SELECT * FROM reconstruction_jobs WHERE id = ?", (job_id,)).fetchone()
    background_tasks.add_task(refresh_summary, project_id)
    return row_to_job_out(updated)
