import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.db import init_db, set_test_overrides
from app.main import app


@pytest.fixture()
def client(tmp_path: Path):
    db_file = tmp_path / "test_rooms.db"
    storage_dir = tmp_path / "storage"
    set_test_overrides(db_file, storage_dir)
    init_db()
    with TestClient(app) as c:
        yield c
    set_test_overrides(None, None)


def test_full_floorplan_and_photo_lifecycle(client: TestClient):
    # 1) Health check
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    # 2) Create project
    create = client.post(
        "/api/projects",
        json={"title": "군자동 20㎡ 원룸 테스트", "area_m2": 20.0},
    )
    assert create.status_code == 201
    pid = create.json()["id"]
    assert create.json()["share_path"] == f"/rooms/{pid}"

    # 3) Upload floorplan + room photo
    up_fp = client.post(
        f"/api/projects/{pid}/files",
        data={"file_kind": "floorplan"},
        files=[("files", ("plan.png", b"\x89PNG\r\n\x1a\nfake", "image/png"))],
    )
    assert up_fp.status_code == 201
    fp_url = up_fp.json()[0]["public_url"]

    # Static storage serving works
    served = client.get(fp_url)
    assert served.status_code == 200
    assert served.content.startswith(b"\x89PNG")

    up_photo = client.post(
        f"/api/projects/{pid}/files",
        data={"file_kind": "room_photo", "room_id": "room_main", "room_label": "메인방"},
        files=[("files", ("room1.jpg", b"\xff\xd8\xff\xe0fakejpg", "image/jpeg"))],
    )
    assert up_photo.status_code == 201
    photo_id = up_photo.json()[0]["id"]

    # Update room color mapping on photo
    patch_file = client.patch(
        f"/api/projects/{pid}/files/{photo_id}",
        json={"extracted_wall_color": "#ffffff", "extracted_floor_color": "#cbb89d"},
    )
    assert patch_file.status_code == 200
    assert patch_file.json()["extracted_floor_color"] == "#cbb89d"

    # 4) Trigger async mock reconstruction
    rec = client.post(f"/api/projects/{pid}/reconstruct", json={})
    assert rec.status_code == 202
    job_id = rec.json()["id"]

    job = client.get(f"/api/jobs/{job_id}").json()
    assert job["status"] == "done"
    assert job["result_type"] in ("floorplan_json", "hybrid")

    detail = client.get(f"/api/projects/{pid}").json()
    assert detail["status"] == "ready"
    assert detail["scene_json"] is not None
    assert detail["scene_json"]["rooms"][0]["floor_color"] == "#cbb89d"

    # 5) Reference wall scale calibration (e.g., set w_north_left to 2.5m)
    scale_res = client.patch(
        f"/api/projects/{pid}",
        json={"scale_ref_wall_id": "w_north_left", "scale_ref_meters": 2.5},
    )
    assert scale_res.status_code == 200
    scaled_scene = scale_res.json()["scene_json"]
    assert scaled_scene["scale"]["reference_length_m"] == 2.5
    assert scaled_scene["scale"]["is_estimated"] is False

    # 6) Place furniture and verify persistence
    presets = client.get("/api/furniture/presets").json()
    assert len(presets) >= 5

    put_furn = client.put(
        f"/api/projects/{pid}/furniture",
        json={
            "items": [
                {
                    "preset_type": "queen_bed",
                    "label": "퀸 침대",
                    "width_cm": 150,
                    "depth_cm": 200,
                    "height_cm": 48,
                    "pos_x": 1.2,
                    "pos_y": 0.0,
                    "pos_z": 1.5,
                    "rot_y_deg": 90,
                }
            ]
        },
    )
    assert put_furn.status_code == 200
    assert len(put_furn.json()) == 1

    # 7) Share lookup returns everything
    final_detail = client.get(f"/api/projects/{pid}").json()
    assert len(final_detail["furniture"]) == 1
    assert final_detail["furniture"][0]["preset_type"] == "queen_bed"


def test_external_worker_callback_accepts_any_3d_format(client: TestClient):
    pid = client.post("/api/projects", json={"title": "사진 전용 원룸", "area_m2": 18.0}).json()["id"]
    client.post(
        f"/api/projects/{pid}/files",
        data={"file_kind": "room_photo"},
        files=[("files", ("a.jpg", b"fakeimg", "image/jpeg"))],
    )
    job_id = client.post(f"/api/projects/{pid}/reconstruct").json()["id"]

    # Simulate another GPU computer pushing a .splat (or .glb/.ply) file via callback
    cb = client.post(
        f"/api/jobs/{job_id}/callback",
        data={
            "status": "done",
            "stage_message": "외부 GPU 서버 .splat 업로드 완료",
            "scene_json": json.dumps({"unit": "meter", "ceiling_height_m": 2.4, "rooms": [], "walls": [], "doors": [], "windows": []}),
        },
        files={"model_file": ("room_output.splat", b"SPLT_BINARY_PAYLOAD", "application/octet-stream")},
    )
    assert cb.status_code == 200
    assert cb.json()["result_type"] == "hybrid"
    assert cb.json()["asset_url"].endswith("/model.splat")

    detail = client.get(f"/api/projects/{pid}").json()
    assert detail["asset_format"] == "splat"
    dl = client.get(detail["asset_url"])
    assert dl.status_code == 200
    assert dl.content == b"SPLT_BINARY_PAYLOAD"


def test_demo_seed_endpoint(client: TestClient):
    res = client.post("/api/demo/seed")
    assert res.status_code == 200
    data = res.json()
    assert data["seeded"] is True
    detail = client.get(f"/api/projects/{data['project_id']}").json()
    assert detail["status"] == "ready"
    assert len(detail["furniture"]) == 2


def test_reverse_polling_pull_queue_flow(client: TestClient, monkeypatch):
    from app.config import settings
    from app.routers.jobs import reset_worker_heartbeat

    reset_worker_heartbeat()
    monkeypatch.setattr(settings, "worker_mode", "pull_queue")
    monkeypatch.setattr(settings, "ai_worker_api_key", "secret-key")

    # 1) Create project & upload room photo
    pid = client.post("/api/projects", json={"title": "VGGT 역방향 폴링 테스트", "area_m2": 20.0}).json()["id"]
    client.post(
        f"/api/projects/{pid}/files",
        data={"file_kind": "room_photo"},
        files=[("files", ("01_room.jpg", b"FAKE_JPEG_DATA", "image/jpeg"))],
    )

    # 2) Trigger reconstruct -> stays 'queued' waiting for GPU PC to pull
    rec = client.post(f"/api/projects/{pid}/reconstruct")
    assert rec.status_code == 202
    job_id = rec.json()["id"]
    assert client.get(f"/api/jobs/{job_id}").json()["status"] == "queued"

    # 3) Unauthorized claim is rejected when AI_WORKER_API_KEY is set
    unauth = client.post("/api/jobs/claim", json={"worker_id": "vggt-gpu-1"})
    assert unauth.status_code == 401

    # 4) Authorized GPU worker claims the job atomically
    auth_headers = {"Authorization": "Bearer secret-key"}
    claim = client.post("/api/jobs/claim", json={"worker_id": "vggt-gpu-1"}, headers=auth_headers)
    assert claim.status_code == 200
    claimed_job = claim.json()["job"]
    assert claimed_job is not None
    assert claimed_job["job_id"] == job_id
    assert len(claimed_job["files"]) == 1

    # Health endpoint now reflects GPU worker online heartbeat
    health = client.get("/api/health").json()
    assert health["gpu_worker_online"] is True
    assert health["last_worker_id"] == "vggt-gpu-1"

    # Second claim returns None (atomic claim prevents duplicates)
    claim2 = client.post("/api/jobs/claim", json={"worker_id": "vggt-gpu-2"}, headers=auth_headers)
    assert claim2.status_code == 200
    assert claim2.json()["job"] is None

    # 5) GPU worker downloads uploaded photo, posts progress, then uploads finished .glb
    dl = client.get(claimed_job["files"][0]["download_url"])
    assert dl.status_code == 200
    assert dl.content == b"FAKE_JPEG_DATA"

    prog = client.post(
        claimed_job["callback_url"],
        headers=auth_headers,
        data={"status": "processing", "progress": "60", "stage_message": "VGGT 추론 중..."},
    )
    assert prog.status_code == 200
    assert prog.json()["progress"] == 60

    done = client.post(
        claimed_job["callback_url"],
        headers=auth_headers,
        data={"status": "done", "stage_message": "VGGT .glb 생성 완료"},
        files={"model_file": ("room.glb", b"glTF_VGGT_OUTPUT", "model/gltf-binary")},
    )
    assert done.status_code == 200
    assert done.json()["status"] == "done"
    assert done.json()["result_type"] == "mesh_glb"

    final_proj = client.get(f"/api/projects/{pid}").json()
    assert final_proj["status"] == "ready"
    assert final_proj["asset_format"] == "glb"
    assert client.get(final_proj["asset_url"]).content == b"glTF_VGGT_OUTPUT"

