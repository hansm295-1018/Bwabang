from contextlib import asynccontextmanager
from datetime import datetime
import json
from pathlib import Path
import shutil
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from app.config import REPO_ROOT, settings
from app.db import get_conn, get_db_path, get_storage_dir, init_db
from app.routers import furniture, jobs, projects, uploads
from app.schemas import HealthOut
from app.workers.mock_worker import OPTIONAL_SAMPLE_GLB, SAMPLE_SCENE_FILE


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="3D 집 크기 체감 웹 API",
    description="평면도·실내 사진 업로드, 비동기 3D 워커 브릿지(포맷 무관), 가구 배치 및 링크 공유 백엔드",
    version="0.1.0",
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
app.include_router(furniture.router)


@app.get("/storage/{file_path:path}", tags=["storage"])
def serve_storage_file(file_path: str) -> FileResponse:
    base = get_storage_dir().resolve()
    target = (base / file_path).resolve()
    if base not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.")
    return FileResponse(target)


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
def seed_demo_projects() -> dict:
    """Create ready-to-view demo rooms (sample 20m2 floorplan JSON + optional sample GLB if present)."""
    now = datetime.now().isoformat(timespec="seconds")
    sample_scene = json.loads(SAMPLE_SCENE_FILE.read_text(encoding="utf-8"))
    demo_id = "rm_demo20m2"

    asset_url: str | None = None
    asset_format: str | None = None
    result_type = "floorplan_json"

    if OPTIONAL_SAMPLE_GLB.exists():
        dst_dir = get_storage_dir() / "results" / demo_id
        dst_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(OPTIONAL_SAMPLE_GLB, dst_dir / "model.glb")
        asset_url = f"/storage/results/{demo_id}/model.glb"
        asset_format = "glb"
        result_type = "hybrid"

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO projects (
                id, title, input_mode, area_m2, status, result_type,
                asset_url, asset_format, scene_json, created_at, updated_at
            ) VALUES (?, '샘플: 20㎡ 오픈형 원룸 (데모)', 'floorplan_and_photos', 20.0, 'ready', ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                status = 'ready',
                result_type = excluded.result_type,
                asset_url = excluded.asset_url,
                asset_format = excluded.asset_format,
                scene_json = excluded.scene_json,
                updated_at = excluded.updated_at
            """,
            (
                demo_id,
                result_type,
                asset_url,
                asset_format,
                json.dumps(sample_scene, ensure_ascii=False),
                now,
                now,
            ),
        )
        # Seed a default single bed & 170cm person so viewer shows immediate scale reference
        conn.execute("DELETE FROM placed_furniture WHERE project_id = ?", (demo_id,))
        conn.execute(
            """
            INSERT INTO placed_furniture (
                project_id, preset_type, label, width_cm, depth_cm, height_cm, pos_x, pos_y, pos_z, rot_y_deg, updated_at
            ) VALUES
                (?, 'person_170', '사람 실루엣 (키 170cm)', 45, 30, 170, 1.4, 0, 1.8, 0, ?),
                (?, 'single_bed', '싱글 침대 (100×200)', 100, 200, 45, 2.9, 0, 1.5, 0, ?)
            """,
            (demo_id, now, demo_id, now),
        )

    return {
        "seeded": True,
        "project_id": demo_id,
        "share_path": f"/rooms/{demo_id}",
        "result_type": result_type,
        "has_sample_glb": asset_url is not None,
    }
