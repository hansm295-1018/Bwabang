from pathlib import Path
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import settings
from app.db import get_conn, init_db, set_test_overrides
from app.main import app, mount_frontend
from app.workers.mock_worker import sample_photos


@pytest.fixture()
def client(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "worker_mode", "mock")  # 개발자 .env 값과 무관하게 돌린다
    db_file = tmp_path / "test_bwabang.db"
    storage_dir = tmp_path / "storage"
    set_test_overrides(db_file, storage_dir)
    init_db()
    with TestClient(app) as c:
        yield c
    set_test_overrides(None, None)


def test_mock_room_html_lifecycle(client: TestClient):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    create = client.post(
        "/api/projects",
        json={"title": "군자동 20㎡ 오픈형 원룸", "room_type": "오픈형 원룸", "area_m2": 20.0, "memo": "보증금 1000/60"},
    )
    assert create.status_code == 201
    pid = create.json()["id"]
    assert create.json()["share_path"] == f"/rooms/{pid}"

    up = client.post(
        f"/api/projects/{pid}/files",
        data={"file_kind": "room_photo"},
        files=[
            ("files", ("01.jpg", b"\xff\xd8\xff\xe0img1", "image/jpeg")),
            ("files", ("02.jpg", b"\xff\xd8\xff\xe0img2", "image/jpeg")),
        ],
    )
    assert up.status_code == 201
    assert len(up.json()) == 2

    rec = client.post(f"/api/projects/{pid}/reconstruct")
    assert rec.status_code == 202
    job_id = rec.json()["id"]

    job = client.get(f"/api/jobs/{job_id}").json()
    assert job["status"] == "done"
    assert job["result_type"] == "viewer_html"
    assert job["asset_url"].endswith("/room_3d.html")

    detail = client.get(f"/api/projects/{pid}").json()
    assert detail["status"] == "ready"
    html_res = client.get(detail["asset_url"])
    assert html_res.status_code == 200
    assert "text/html" in html_res.headers["content-type"]
    assert "<title>사진으로 만든 3D 방</title>" in html_res.text


def test_reverse_polling_vggt_html_flow(client: TestClient, monkeypatch):
    from app.config import settings
    from app.routers.jobs import reset_worker_heartbeat

    reset_worker_heartbeat()
    monkeypatch.setattr(settings, "worker_mode", "pull_queue")
    monkeypatch.setattr(settings, "ai_worker_api_key", "bwabang-secret")

    pid = client.post("/api/projects", json={"title": "VGGT 원룸", "area_m2": 20.0}).json()["id"]
    client.post(
        f"/api/projects/{pid}/files",
        data={"file_kind": "room_photo"},
        files=[("files", ("room.jpg", b"JPEG_BYTES", "image/jpeg"))],
    )

    rec = client.post(f"/api/projects/{pid}/reconstruct")
    assert rec.status_code == 202
    job_id = rec.json()["id"]
    assert client.get(f"/api/jobs/{job_id}").json()["status"] == "queued"

    # Reject missing auth
    assert client.post("/api/jobs/claim", json={"worker_id": "vggt-1"}).status_code == 401

    headers = {"Authorization": "Bearer bwabang-secret"}
    claimed = client.post("/api/jobs/claim", json={"worker_id": "vggt-1"}, headers=headers).json()["job"]
    assert claimed is not None
    assert claimed["job_id"] == job_id
    assert claimed["area_m2"] == 20.0

    # Health shows online GPU worker
    health = client.get("/api/health").json()
    assert health["gpu_worker_online"] is True
    assert health["last_worker_id"] == "vggt-1"

    # Second claim gets null
    assert client.post("/api/jobs/claim", json={"worker_id": "vggt-2"}, headers=headers).json()["job"] is None

    # Download photo & push generated room_3d.html
    assert client.get(claimed["files"][0]["download_url"]).content == b"JPEG_BYTES"

    cb = client.post(
        claimed["callback_url"],
        headers=headers,
        data={"status": "done", "dimensions_summary": "큰방 3.5 × 3.8m · 천장 2.35m"},
        files={"model_file": ("room_3d.html", b"<!doctype html><html><body>VGGT 3D ROOM</body></html>", "text/html")},
    )
    assert cb.status_code == 200
    assert cb.json()["result_type"] == "viewer_html"

    detail = client.get(f"/api/projects/{pid}").json()
    assert detail["status"] == "ready"
    assert detail["dimensions_summary"] == "큰방 3.5 × 3.8m · 천장 2.35m"
    assert "VGGT 3D ROOM" in client.get(detail["asset_url"]).text


def test_direct_html_upload_and_demo_seed(client: TestClient):
    pid = client.post("/api/projects", json={"title": "직접 HTML 테스트", "area_m2": 18.0}).json()["id"]
    up = client.post(
        f"/api/projects/{pid}/result-html",
        data={"dimensions_summary": "큰방 3.3 × 3.6m"},
        files={"html_file": ("room_3d.html", b"<!doctype html><html><body>DIRECT HTML</body></html>", "text/html")},
    )
    assert up.status_code == 200
    assert up.json()["status"] == "ready"
    assert "DIRECT HTML" in client.get(up.json()["asset_url"]).text

    seed = client.post("/api/demo/seed")
    assert seed.status_code == 200
    demo_detail = client.get(f"/api/projects/{seed.json()['project_id']}").json()
    assert demo_detail["status"] == "ready"
    assert demo_detail["asset_url"].endswith("/room_3d.html")
    client.post("/api/demo/seed")  # 다시 눌러도 사진이 중복되지 않는다
    demo = next(p for p in client.get("/api/projects").json() if p["id"] == seed.json()["project_id"])
    assert demo["file_count"] == 7
    assert client.get(demo["thumbnail_url"]).content.startswith(b"\xff\xd8")
    # 사진 순서는 뷰어의 '사진 위치' 1~7과 같고, 표지는 다섯 번째다
    photos = client.get(f"/api/projects/{demo['id']}").json()["files"]
    assert [client.get(f["public_url"]).content for f in photos] == sample_photos()
    assert demo["thumbnail_url"] == photos[4]["public_url"]

    # 샘플 3D는 버튼·HTML 업로드·예전 작업의 결과 전송 어느 쪽으로도 덮이지 않는다
    before = client.get(demo_detail["asset_url"]).text
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO reconstruction_jobs (id, project_id, worker_mode, status, progress, stage_message, created_at, updated_at)"
            " VALUES ('job_old', ?, 'pull_queue', 'done', 100, '', '', '')",
            (demo["id"],),
        )
    html = ("room_3d.html", b"<html>other room</html>", "text/html")
    assert client.post(f"/api/projects/{demo['id']}/reconstruct").status_code == 409
    assert client.post(f"/api/projects/{demo['id']}/result-html", files={"html_file": html}).status_code == 409
    key = {"Authorization": f"Bearer {settings.ai_worker_api_key}"}
    assert client.post("/api/jobs/job_old/callback", files={"model_file": html}, headers=key).status_code == 409
    assert client.get(demo_detail["asset_url"]).text == before


def test_frontend_serving(tmp_path: Path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text("js")
    (tmp_path / "index.html").write_text("spa")
    (tmp_path / "logo.png").write_text("logo")
    spa = FastAPI()
    mount_frontend(spa, tmp_path)
    c = TestClient(spa)
    assert c.get("/").text == "spa"
    assert c.get("/rooms/rm_x").text == "spa"
    assert c.get("/logo.png").text == "logo"
    assert c.get("/assets/app.js").text == "js"
    assert "javascript" in c.get("/assets/app.js").headers["content-type"]
    assert c.get("/api/nope").status_code == 404
