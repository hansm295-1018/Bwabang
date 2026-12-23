from contextlib import asynccontextmanager
from datetime import datetime
import mimetypes
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import REPO_ROOT, settings
from app.db import get_conn, get_db_path, get_storage_dir, init_db
from app.routers import info, jobs, projects, uploads
from app.schemas import HealthOut
from app.workers.mock_worker import SAMPLE_DIMENSIONS, sample_photos, write_sample_viewer_html


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Bwabang (봐방) API",
    description="사진·평면도 업로드 → 3D HTML 뷰어 생성 · 매물 비교 · 링크 공유 백엔드",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(projects.router)
app.include_router(uploads.router)
app.include_router(jobs.router)
app.include_router(info.router)


@app.get("/storage/{file_path:path}", tags=["storage"])
def serve_storage_file(file_path: str) -> FileResponse:
    base = get_storage_dir().resolve()
    target = (base / file_path).resolve()
    if base not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.")
    media_type = "text/html; charset=utf-8" if target.suffix.lower() in (".html", ".htm") else None
    return FileResponse(target, media_type=media_type)


@app.get("/api/health", response_model=HealthOut, tags=["system"])
def health() -> HealthOut:
    gpu_online, worker_id, seen_at = jobs.get_worker_heartbeat_status()
    with get_conn() as conn:
        queued_cnt = conn.execute(
            "SELECT COUNT(*) AS cnt FROM reconstruction_jobs WHERE status = 'queued'"
        ).fetchone()["cnt"]
    return HealthOut(
        status="ok",
        worker_mode=settings.worker_mode,
        ai_worker_configured=bool(settings.ai_worker_url) or settings.worker_mode == "pull_queue",
        gpu_worker_online=gpu_online,
        last_worker_id=worker_id,
        last_worker_seen_at=seen_at,
        queued_jobs_count=queued_cnt,
        db_path=str(get_db_path()),
        storage_dir=str(get_storage_dir()),
    )


@app.post("/api/demo/seed", tags=["demo"])
def seed_demo_project() -> dict:
    """Create a ready-to-view 20m2 sample room with an embedded interactive room_3d.html."""
    now = datetime.now().isoformat(timespec="seconds")
    demo_id = projects.SAMPLE_PROJECT_ID
    title = "샘플: 군자동 20㎡ 오픈형 원룸"
    asset_url = write_sample_viewer_html(demo_id)

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO projects (
                id, title, room_type, area_m2, memo, input_mode, status, result_type,
                asset_url, asset_format, dimensions_summary, created_at, updated_at
            ) VALUES (
                ?, ?, '오픈형 원룸 (욕실 1개)', 20.0, '예시 매물 · 전용 20㎡ · 샘플 임베디드 3D 뷰어',
                'photos_only', 'ready', 'viewer_html', ?, 'html',
                ?, ?, ?
            )
            ON CONFLICT(id) DO UPDATE SET
                status = 'ready',
                result_type = 'viewer_html',
                asset_url = excluded.asset_url,
                asset_format = 'html',
                dimensions_summary = excluded.dimensions_summary,
                updated_at = excluded.updated_at
            """,
            (demo_id, title, asset_url, SAMPLE_DIMENSIONS, now, now),
        )
        if conn.execute("SELECT 1 FROM project_files WHERE project_id = ?", (demo_id,)).fetchone() is None:
            photo_dir = get_storage_dir() / "projects" / demo_id / "photos"
            photo_dir.mkdir(parents=True, exist_ok=True)
            for i, jpg in enumerate(sample_photos(), 1):
                name = f"sample_{i:02}.jpg"
                (photo_dir / name).write_bytes(jpg)
                conn.execute(
                    """
                    INSERT INTO project_files (
                        project_id, file_kind, original_filename, stored_path, public_url,
                        content_type, size_bytes, created_at
                    ) VALUES (?, 'room_photo', ?, ?, ?, 'image/jpeg', ?, ?)
                    """,
                    (demo_id, name, str(photo_dir / name), f"/storage/projects/{demo_id}/photos/{name}", len(jpg), now),
                )

    return {
        "seeded": True,
        "project_id": demo_id,
        "share_path": f"/rooms/{demo_id}",
        "asset_url": asset_url,
    }


def mount_frontend(target: FastAPI, dist: Path) -> None:
    """Serve the built React app; register last so API routes win."""
    # Windows 레지스트리가 .js를 text/plain으로 알려 주면 브라우저가 모듈 실행을 막는다
    mimetypes.add_type("text/javascript", ".js")
    target.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")
    root_files = {f.name for f in dist.iterdir() if f.is_file()}

    @target.get("/{path:path}", include_in_schema=False)
    def serve_spa(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")
        return FileResponse(dist / (path if path in root_files else "index.html"))


FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    mount_frontend(app, FRONTEND_DIST)
