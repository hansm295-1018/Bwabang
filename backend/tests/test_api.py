import json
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
    from app.routers import jobs

    jobs.reset_worker_heartbeat()
    refreshed: list[str] = []
    monkeypatch.setattr(jobs, "refresh_summary", refreshed.append)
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

    # 진행 글에는 기술 이름이나 GPU PC 이름이 보이지 않는다
    assert client.get(f"/api/jobs/{job_id}").json()["stage_message"] == "사진을 살펴보는 중"
    client.post(claimed["callback_url"], headers=headers, data={"status": "processing", "progress": "45", "stage_message": "VGGT로 방 구조를 복원하는 중입니다"})
    assert client.get(f"/api/jobs/{job_id}").json()["stage_message"] == "방 구조를 복원하는 중입니다"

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
    assert refreshed == [pid]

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


def test_room_info(client: TestClient, monkeypatch):
    from types import SimpleNamespace as NS

    from app.routers import info

    monkeypatch.setattr(settings, "anthropic_api_key", "test")
    pid = client.post("/api/projects", json={"title": "창 큰 방", "area_m2": 20}).json()["id"]
    assert client.put("/api/room-info/rm_none", json={"facing": "남"}).status_code == 404
    data = {"items": [
        {"name": "큰 창", "pos": [0, 0], "size": [0.1, 2.0, 1.5], "z": [0.7, 2.2]},
        {"name": "화장실 창", "pos": [5, 5], "size": [0.1, 3.0, 3.0], "z": [0, 3]},
        {"name": "침대", "pos": [1, 0], "size": [1.0, 2.0, 0.5], "z": [0, 0.5]},
    ]}
    html = f"<!doctype html><script>const D={json.dumps(data, ensure_ascii=False)};let x</script>"
    assert client.post(f"/api/projects/{pid}/result-html", files={"html_file": ("r.html", html.encode(), "text/html")}).status_code == 200
    broken = client.post("/api/projects", json={"title": "옛 형식"}).json()["id"]
    client.post(f"/api/projects/{broken}/result-html", files={"html_file": ("r.html", b"<html>no data</html>", "text/html")})

    photos = client.post("/api/projects", json={"title": "사진만 있는 방"}).json()["id"]

    rooms = client.get("/api/room-info").json()
    assert {r["id"] for r in rooms} == {pid, broken, photos}
    rooms = [r for r in rooms if r["id"] == pid]
    assert rooms[0]["summary"].startswith("주소와 창 방향을 넣으면")
    assert (rooms[0]["places"], rooms[0]["sun"], rooms[0]["area"]) == ([], None, None)

    # 주소로 표를 채우면 동네 이름과 계산한 값만 남고 주소는 저장되지 않는다
    points = [(40, "강남구", "역삼동", 37.5, 127.0), (50, "강남구", "역삼동", 37.501, 127.0)]
    kinds = [(k, 123.0, 2) for k in ("편의점", "마트·슈퍼", "약국", "안심벨")] + [("빨래방", 1500.0, 0), ("CCTV", 900.0, 0), ("안심귀갓길", 700.0, 0)]
    market = [("빌라·원룸", 312, [70.4, 80.0, 90.0]), ("오피스텔", 208, [88.0, 100.0, 110.0])]
    asked, calls = [], []

    class Conn:
        __enter__ = lambda self: self
        __exit__ = lambda *_: None
        execute = lambda self, sql, args: asked.append(args) or NS(fetchall=lambda: points if "road_points" in sql else market if "FROM rents" in sql else kinds, fetchone=lambda: (824, 1000))

    # 숫자가 섞인 글은 버리고 한 번 더 쓰게 하고, 스스로 고쳐 쓴 답은 마지막 줄만 쓴다
    texts = ["편의점이 100m예요.", "편의점이 멀어요.\n\nWait, fix.\n\n\"편의점이 가까워요\""]
    create = lambda **kw: calls.append(kw["messages"][0]["content"]) or NS(stop_reason="end_turn", content=[NS(type="thinking"), NS(type="text", text=texts[(len(calls) - 1) % 2])])
    monkeypatch.setattr(info.anthropic, "Anthropic", lambda **_: NS(messages=NS(create=create)))
    monkeypatch.setattr(info.psycopg, "connect", lambda *_, **__: Conn())
    save = lambda **body: client.put(f"/api/room-info/{pid}", json=body)
    crime = "강남구는 서울 중간과 견주면 절도는 적은 편이고 폭력은 비슷한 편이에요."
    done = save(address="서울특별시 강남구 봉은사로 48길 44-6, 301호", facing="남", floor=7, deposit=1000, rent=60).json()
    assert asked[0] == {"road": "봉은사로48길", "gu": "강남구"} and abs(asked[1]["lat"] - 37.5004) < 1e-9
    assert (done["area"], done["summary"], len(calls)) == ("강남구 역삼동", f"편의점이 가까워요. {crime}", 2)
    assert done["places"][0] == {"name": "편의점", "meters": 100, "word": "바로 근처예요", "count": 2}
    assert done["places"][3] == {"name": "빨래방", "meters": None, "word": "걸어갈 거리에 없어요", "count": 0}
    assert [(p["name"], p["meters"]) for p in done["safety"]] == [("안심귀갓길", 100)]
    assert done["crime"] == [{"name": "절도", "rate": 22, "seoul": 32}, {"name": "폭력", "rate": 37, "seoul": 37}]
    # 같은 동에서 보증금 절반~두 배, 넓이 0.7~1.4배인 계약하고만 견준다
    assert asked[2] == ("강남구", "역삼동", 500, 2000, 14, 28)
    assert done["rents"]["kinds"][0] == {"name": "빌라·원룸", "count": 312, "low": 70, "mid": 80, "high": 90}
    assert asked[3] == (7, "강남구", "역삼동") and (done["floor"], done["view"]) == (7, 82)
    assert "이 방 월세: 동네 비슷한 방보다 낮은 편" in calls[0] and "이 방의 층: 동네 건물 대부분보다 높아서" in calls[0]
    assert "빨래방: 걸어갈 거리에 없어요" in calls[0] and "절도" not in calls[0] and "여름" not in calls[0]
    with get_conn() as conn:
        assert "봉은사로" not in str([tuple(r) for r in conn.execute("SELECT * FROM room_info")])

    # 방향만 바꾸면 주변 정보는 그대로 두고, 잘못된 주소는 있던 표를 건드리지 않는다
    asked.clear()
    north = save(facing="북", floor=7, deposit=1000).json()
    assert not asked and (north["rent"], north["rents"], north["view"]) == (None, done["rents"], 82)
    save(facing="북", floor=7, deposit=100)
    assert asked == [("강남구", "역삼동", 50, 500, 14, 28), (7, "강남구", "역삼동")]  # 보증금이나 층이 바뀌면 다시 견준다
    north = save(facing="북", deposit=1000).json()
    assert (north["floor"], north["view"]) == (None, None) and "층:" not in calls[-1]
    # 이 방 월세를 모르면 시세를 말한다
    assert north["summary"] == f"이 동네 월세는 보통 빌라·원룸 80만 원, 오피스텔 100만 원쯤이에요. 편의점이 가까워요. {crime}" and "월세" not in calls[-1]
    assert save(rent=0).status_code == save(deposit=-1).status_code == save(floor=0).status_code == 422
    assert north["places"] == done["places"] and north["sun"][0] == {"season": "겨울", "hours": 0, "spans": [], "depth": None}
    for wrong in ("부산 해운대구 해운대로 620", "역삼동 690-42", "강남구 봉은사로48길 99"):
        assert save(address=wrong, facing="남", deposit=1000).status_code == 422
    assert north in client.get("/api/room-info").json()

    # 3D가 없는 방은 창 높이를 몰라 햇빛이 드는 시간만 낸다
    bare = client.put(f"/api/room-info/{photos}", json={"address": "강남구 봉은사로48길 44", "facing": "남"}).json()
    assert bare["area"] == "강남구 역삼동" and (bare["sun"][0]["hours"], bare["sun"][0]["depth"]) == (7, None)
    assert "겨울 햇빛(남향): 오래 듦\n" in calls[-1]

    # 정보를 먼저 넣고 3D가 나중에 완성되면, 따로 누르지 않아도 햇빛 깊이까지 넣어 글을 다시 쓴다
    texts[:] = ["해가 깊이 들어요."] * 2
    client.post(f"/api/projects/{photos}/files", data={"file_kind": "room_photo"}, files=[("files", ("a.jpg", b"JPEG", "image/jpeg"))])
    assert client.post(f"/api/projects/{photos}/reconstruct").status_code == 202
    bare = next(r for r in client.get("/api/room-info").json() if r["id"] == photos)
    assert "한낮에" in calls[-1] and "해가 깊이 들어요." in bare["summary"] and bare["sun"][0]["depth"]
    texts[:] = ["해가 창가에만 들어요."] * 2
    client.post(f"/api/projects/{photos}/result-html", files={"html_file": ("r.html", html.encode(), "text/html")})
    assert "해가 창가에만 들어요." in next(r for r in client.get("/api/room-info").json() if r["id"] == photos)["summary"]

    # 하루 한도를 넘으면 모델을 부르지 않고 코드가 쓴 문장만 보여 준다
    used = len(calls)
    monkeypatch.setattr(info, "DAILY_LIMIT", 1)
    assert save(facing="남", floor=7, rent=60).json()["summary"] == crime and len(calls) == used
    assert client.delete(f"/api/projects/{pid}").status_code == 200


def test_floor_is_added_to_a_table_deployed_before_it(client: TestClient):
    pid = client.post("/api/projects", json={"title": "먼저 저장한 방"}).json()["id"]
    with get_conn() as conn:
        conn.execute("ALTER TABLE room_info DROP COLUMN floor")
        conn.execute("INSERT INTO room_info (project_id, facing, rent) VALUES (?, '남', 70)", (pid,))
    init_db()
    init_db()
    room = client.get("/api/room-info").json()[0]
    assert (room["facing"], room["rent"], room["floor"], room["view"]) == ("남", 70, None, None)


def test_hidden_room_leaves_the_list_but_is_kept(client: TestClient):
    with get_conn() as conn:
        conn.execute("ALTER TABLE projects DROP COLUMN hidden")  # 먼저 배포된 표
    init_db()
    init_db()
    old, new = (client.post("/api/projects", json={"title": title}).json()["id"] for title in ("예전 방", "새 방"))
    listed = lambda: {room["id"] for room in client.get("/api/projects").json()}
    assert client.patch(f"/api/projects/{old}", json={"hidden": True}).status_code == 200
    assert listed() == {new} and client.get(f"/api/projects/{old}").json()["title"] == "예전 방"
    client.patch(f"/api/projects/{old}", json={"hidden": False})
    assert listed() == {old, new}


def test_view_compares_with_the_neighbourhood():
    from types import SimpleNamespace as NS

    from app.room_info import view, view_in_words

    conn = lambda *found: NS(execute=lambda *_: NS(fetchone=lambda: found))
    assert view(conn(0, 0), "강남구 역삼동", None) is None and view(conn(20, 29), "강남구 역삼동", 7) is None
    assert view(conn(999, 1000), "강남구 역삼동", 20) == 99  # 하나라도 더 높으면 100%라고 하지 않는다
    assert [view_in_words(v).split()[-1 if 30 < v < 70 else 3] for v in (70, 69, 31, 30)] == ["높아서", "높이", "높이", "낮아서"]


def test_sunlight_follows_the_window_direction():
    from app.room_info import sun_in_words, sunlight

    winter, summer = sunlight(2.08, "남")
    assert (winter["depth"], summer["depth"]) == (3.8, 0.5) and winter["hours"] > summer["hours"]
    assert all(s["depth"] is None and s["spans"][0][1] < 12 * 60 + 32 for s in sunlight(2.08, "동"))
    assert all(s["depth"] is None and s["spans"][0][0] > 12 * 60 + 32 for s in sunlight(2.08, "서"))
    assert len(sunlight(2.08, "북")[1]["spans"]) == 2  # 여름에는 아침과 저녁에 나뉘어 든다
    assert [sun_in_words(sunlight(2.08, f)[0]) for f in ("남", "동", "북")] == [
        "오래 듦, 한낮에 방 안쪽까지 깊이 닿음", "오전에만 잠깐 듦", "직사광이 거의 안 듦"]
