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
    assert (rooms[0]["points"], rooms[0]["places"], rooms[0]["sun"], rooms[0]["area"]) == ([], [], None, None)

    # 주소로 표를 채우면 동네 이름과 계산한 값만 남고 주소는 저장되지 않는다
    points = [(40, "강남구", "역삼동", 37.5, 127.0), (50, "강남구", "역삼동", 37.501, 127.0)]
    kinds = [(k, 123.0, 2) for k in ("편의점", "마트·슈퍼", "약국", "안심벨")] + [("빨래방", 1500.0, 0), ("CCTV", 900.0, 0), ("안심귀갓길", 700.0, 0)]
    market = [("빌라·원룸", 312, [70.4, 80.0, 90.0]), ("오피스텔", 208, [88.0, 100.0, 110.0])]
    asked, calls = [], []

    class Conn:
        __enter__ = lambda self: self
        __exit__ = lambda *_: None
        execute = lambda self, sql, args: asked.append(args) or NS(fetchall=lambda: points if "road_points" in sql else market if "FROM rents" in sql else kinds, fetchone=lambda: (824, 1000))

    # 숫자가 섞이거나 한 문장이 아닌 글은 버리고 한 번 더 쓰게 하고, 스스로 고쳐 쓴 답은 마지막 줄만 쓴다
    texts = ["편의점이 100m인 방이에요.", "편의점이 먼 방이에요.\n\nWait, fix.\n\n\"편의점이 가까운 방이에요\""]
    create = lambda **kw: calls.append(kw["messages"][0]["content"]) or NS(stop_reason="end_turn", content=[NS(type="thinking"), NS(type="text", text=texts[(len(calls) - 1) % 2])])
    monkeypatch.setattr(info.anthropic, "Anthropic", lambda **_: NS(messages=NS(create=create)))
    monkeypatch.setattr(info.psycopg, "connect", lambda *_, **__: Conn())
    save = lambda **body: client.put(f"/api/room-info/{pid}", json=body)
    lines = lambda room: [(p["name"], p["level"], p["line"]) for p in room["points"]]
    why = lambda room: {p["name"]: p["why"] for p in room["points"]}
    done = save(address="서울특별시 강남구 봉은사로 48길 44-6, 301호", facing="남", floor=7, deposit=1000, rent=60).json()
    assert asked[0] == {"road": "봉은사로48길", "gu": "강남구"} and abs(asked[1]["lat"] - 37.5004) < 1e-9
    assert (done["area"], done["summary"], len(calls)) == ("강남구 역삼동", "편의점이 가까운 방이에요.", 2)
    assert done["places"][0] == {"name": "편의점", "meters": 100, "word": "바로 근처예요", "count": 2}
    assert done["places"][3] == {"name": "빨래방", "meters": None, "word": "걸어갈 거리에 없어요", "count": 0}
    assert [(p["name"], p["meters"]) for p in done["safety"]] == [("안심귀갓길", 100)]
    assert done["crime"] == [{"name": "절도", "rate": 22, "seoul": 32}, {"name": "폭력", "rate": 37, "seoul": 37}]
    # 같은 동에서 보증금 절반~두 배, 넓이 0.7~1.4배인 계약하고만 견준다
    assert asked[2] == ("강남구", "역삼동", 500, 2000, 14, 28)
    assert done["rents"]["kinds"][0] == {"name": "빌라·원룸", "count": 312, "low": 70, "mid": 80, "high": 90}
    assert asked[3] == (7, "강남구", "역삼동") and (done["floor"], done["view"]) == (7, 82)
    # 항목별 판단은 코드가 정하고, LLM에는 숫자가 든 이유 없이 좋은 것과 아쉬운 것을 둘씩만 준다
    assert lines(done) == [
        ("월세", "good", "동네 비슷한 방보다 싼 편이에요"), ("생활", "good", "장 보기 편해요"),
        ("햇빛", "good", "겨울에도 해가 오래 들어요"), ("치안", "normal", "서울에서 적당한 편이에요"),
    ]
    assert calls[0] == "\n".join(f"[좋음] {name}: {line}" for name, _, line in lines(done)[:2])
    assert why(done) == {
        "월세": "비슷한 방은 보통 빌라·원룸 70~90만 원, 오피스텔 88~110만 원이에요.",
        "생활": "편의점, 마트·슈퍼, 약국은 가까워요. 빨래방은 근처에 없어요.",
        "햇빛": "남향이라 앞이 트여 있으면 하루 7시간쯤 들어요. 한낮에는 방 안쪽까지 닿아요. 동네에서 높은 층이에요.",
        "치안": "",
    }
    with get_conn() as conn:
        assert "봉은사로" not in str([tuple(r) for r in conn.execute("SELECT * FROM room_info")])

    # 방향만 바꾸면 주변 정보는 그대로 두고, 잘못된 주소는 있던 표를 건드리지 않는다
    asked.clear()
    north = save(facing="북", floor=7, deposit=1000).json()
    assert not asked and (north["rent"], north["rents"], north["view"]) == (None, done["rents"], 82)
    save(facing="북", floor=7, deposit=100)
    assert asked == [("강남구", "역삼동", 50, 500, 14, 28), (7, "강남구", "역삼동")]  # 보증금이나 층이 바뀌면 다시 견준다
    north = save(facing="북", deposit=1000).json()
    assert (north["floor"], north["view"]) == (None, None) and "층이에요" not in why(north)["햇빛"]
    # 이 방 월세를 모르면 시세를 말한다
    assert lines(north)[0] == ("월세", "normal", "보통 빌라·원룸 80만 원, 오피스텔 100만 원쯤 하는 동네예요") and "월세" not in calls[-1]
    assert lines(north)[2] == ("햇빛", "bad", "겨울에는 해가 거의 안 들어요") and "[아쉬움] 햇빛" in calls[-1]
    assert save(rent=0).status_code == save(deposit=-1).status_code == save(floor=0).status_code == 422
    assert north["places"] == done["places"] and north["sun"][0] == {"season": "겨울", "hours": 0, "spans": [], "depth": None}
    for wrong in ("부산 해운대구 해운대로 620", "역삼동 690-42", "강남구 봉은사로48길 99"):
        assert save(address=wrong, facing="남", deposit=1000).status_code == 422
    assert north in client.get("/api/room-info").json()

    # 3D가 없는 방은 창 높이를 몰라 햇빛이 드는 시간만 낸다
    bare = client.put(f"/api/room-info/{photos}", json={"address": "강남구 봉은사로48길 44", "facing": "남"}).json()
    assert bare["area"] == "강남구 역삼동" and (bare["sun"][0]["hours"], bare["sun"][0]["depth"]) == (7, None)
    assert "방 안쪽" not in why(bare)["햇빛"]

    # 정보를 먼저 넣고 3D가 나중에 완성되면, 따로 누르지 않아도 햇빛 깊이가 더해진다
    client.post(f"/api/projects/{photos}/files", data={"file_kind": "room_photo"}, files=[("files", ("a.jpg", b"JPEG", "image/jpeg"))])
    assert client.post(f"/api/projects/{photos}/reconstruct").status_code == 202
    bare = next(r for r in client.get("/api/room-info").json() if r["id"] == photos)
    assert "한낮에는 방 안쪽까지" in why(bare)["햇빛"] and bare["sun"][0]["depth"]

    # 묶을 항목이 하나뿐이면 모델을 부르지 않는다. 치안은 맨 위 결론에 넣지 않는다
    used = len(calls)
    alone = save(facing=None, floor=None, rent=None, deposit=None).json()
    assert (alone["summary"], len(calls)) == (None, used) and "치안" in {p["name"] for p in alone["points"]}
    assert not any("치안" in call for call in calls)
    # 하루 한도를 넘으면 모델을 부르지 않고 코드가 정한 판단만 보여 준다
    used = len(calls)
    monkeypatch.setattr(info, "DAILY_LIMIT", 1)
    over = save(facing="남", floor=7, rent=60).json()
    assert (over["summary"], len(over["points"]), len(calls)) == (None, 4, used)
    assert client.delete(f"/api/projects/{pid}").status_code == 200


def test_points_say_what_the_numbers_mean():
    from app.room_info import CRIME, SHOPS, crime, crime_point, distance_word, floor_point, rent_point, shops_point, sun_point, sunlight

    kinds = [{"name": "빌라·원룸", "count": 20, "low": 60, "mid": 70, "high": 76}, {"name": "오피스텔", "count": 20, "low": 90, "mid": 112, "high": 125}]
    rent = lambda value: (rent_point(value, kinds)["level"], rent_point(value, kinds)["line"])
    assert rent(50) == ("good", "동네 비슷한 방보다 싼 편이에요") and rent(130) == ("bad", "동네 비슷한 방보다 비싼 편이에요")
    # 집 종류에 따라 답이 다르면 뭉뚱그리지 않는다
    assert rent(70) == ("normal", "빌라·원룸이면 시세만큼, 오피스텔이면 싼 편이에요")
    assert rent(80) == ("normal", "빌라·원룸이면 비싼 편, 오피스텔이면 싼 편이에요")

    shops = lambda *meters: shops_point([{"name": n, "meters": m, "word": distance_word(m), "count": 0} for n, m in zip(SHOPS, meters)])["level"]
    assert [shops(50, 100, 50, 150), shops(50, 300, 700, None), shops(50, 400, 50, 50), shops(400, 500, None, None)] == ["good", "good", "normal", "bad"]

    sun = lambda facing, lower: sun_point(sunlight(2.2, facing)[0], facing, lower)
    assert [sun(f, None)["level"] for f in ("남", "동", "북동", "북")] == ["good", "normal", "bad", "bad"] and sun("동", None)["line"] == "겨울에는 해가 오전에만 들어요"
    assert (sun("남", 9)["level"], sun("남", 9)["line"]) == ("normal", "방향은 좋지만 앞 건물에 가릴 수 있어요") and "낮은 층이에요" in sun("남", 9)["why"]
    assert [floor_point(v)["level"] for v in (9, 50, 82)] == ["normal", "normal", "good"] and "9%만" in floor_point(9)["why"]

    # 치안은 겁주지 않게 한 줄로만 말하되, 서울 중간보다 나쁜 구를 적당하다고 하지는 않는다
    assert [crime_point(crime(gu))["line"].split()[-2] for gu in ("성북구", "강남구", "도봉구", "용산구")] == ["좋은", "적당한", "적당한", "아쉬운"]
    assert not any(word in str(crime_point(crime(gu))) for gu in CRIME for word in ("절도", "폭력", "밤길", "위험"))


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

    from app.room_info import view

    conn = lambda *found: NS(execute=lambda *_: NS(fetchone=lambda: found))
    assert view(conn(0, 0), "강남구 역삼동", None) is None and view(conn(20, 29), "강남구 역삼동", 7) is None
    assert view(conn(999, 1000), "강남구 역삼동", 20) == 99  # 하나라도 더 높으면 100%라고 하지 않는다


def test_sunlight_follows_the_window_direction():
    from app.room_info import sunlight

    winter, summer = sunlight(2.08, "남")
    assert (winter["depth"], summer["depth"]) == (3.8, 0.5) and winter["hours"] > summer["hours"]
    assert all(s["depth"] is None and s["spans"][0][1] < 12 * 60 + 32 for s in sunlight(2.08, "동"))
    assert all(s["depth"] is None and s["spans"][0][0] > 12 * 60 + 32 for s in sunlight(2.08, "서"))
    assert len(sunlight(2.08, "북")[1]["spans"]) == 2  # 여름에는 아침과 저녁에 나뉘어 든다
