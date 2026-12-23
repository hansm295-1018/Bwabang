"""방 정보: 방마다 월세 시세, 주변 가게, 치안, 햇빛, 전망을 계산해 표로 주고, LLM은 그 표를 한줄평으로만 줄인다."""
import json
import logging
import math
import re
from functools import lru_cache
from typing import Annotated

import anthropic
import psycopg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints

from app.config import settings
from app.db import get_conn, get_storage_dir
from app.room_info import Crime, Facing, Place, Rents, Sun, crime, locate, nearby, rent_in_words, rents, sun_in_words, sunlight, view, view_in_words

router = APIRouter(prefix="/api/room-info", tags=["room-info"])
log = logging.getLogger(__name__)

MODEL = "claude-haiku-5-5"
DAILY_LIMIT = 300  # 로그인이 없어 누구나 쓸 수 있으므로 하루 전체 한줄평 수로 비용을 막는다
MAX_ROOMS = 20  # shortcut: 최근 방 20개까지만 보여 준다, 방이 더 많아지면 나눠서 불러온다

SUMMARY = """방의 기본 정보를 읽고 집을 구하는 사람에게 도움이 될 한줄평을 쓴다.
- 한국어 해요체로 한두 문장, 합쳐서 70자 안팎. 숫자, 줄바꿈, 이모지, 굵은 글씨는 쓰지 않는다.
- 눈에 띄는 장점과 아쉬운 점을 고른다. 아쉬운 점이 없으면 장점만, 장점이 없으면 아쉬운 점만 쓴다.
- 월세, 거리, 햇빛, 층 높이는 자료에 적힌 정도를 그대로 따른다. 가까운 곳을 멀다고 하거나 먼 곳을 가깝다고 하지 않는다.
- 층이 높으면 앞이 트여 있을 수 있다고만 한다. 바로 앞 건물은 모르므로 단정하지 않는다.
- 전망이 좋다, 방이 어둡다, 따뜻하다, 춥다처럼 자료에 없는 것은 쓰지 않는다.
"""


class InfoIn(BaseModel):
    address: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""
    facing: Facing | None = None
    floor: int | None = Field(None, ge=1, le=99)
    deposit: int | None = Field(None, ge=0, le=100_000)  # 만원
    rent: int | None = Field(None, ge=1, le=10_000)  # 만원


class RoomInfoOut(BaseModel):
    id: str
    title: str
    summary: str
    area: str | None
    facing: Facing | None
    floor: int | None
    deposit: int | None
    rent: int | None
    rents: Rents | None
    places: list[Place]
    crime: list[Crime]
    safety: list[Place]
    view: int | None  # 같은 동에서 이 층보다 낮은 건물의 비율(%)
    sun: list[Sun] | None  # 창 방향을 모르면 None, 3D 방에 창이 없으면 빈 목록


@lru_cache(maxsize=64)
def read_items(path: str, _mtime: float) -> list[dict] | None:
    """3D HTML 안의 방 데이터(const D={...})에서 가구와 창을 꺼낸다. 형식이 다르면 None."""
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
        data, _ = json.JSONDecoder().raw_decode(text, text.index("const D=") + 8)
        return [
            {
                "name": str(i["name"])[:40],
                "pos": [float(v) for v in i["pos"][:2]],
                "size": [float(v) for v in i["size"][:3]],
                "z": float(i["z"][0]),
            }
            for i in data["items"][:80]
        ]
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError):
        return None


def all_rooms() -> list[tuple[dict, list[dict] | None]]:
    """방과 그 3D 안의 가구·창. 3D가 아직 없거나 형식이 다르면 None."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, title, area_m2, asset_url, asset_format, facing, floor, deposit, rent, area, nearby, summary"
            " FROM projects LEFT JOIN room_info ON project_id = id"
            " ORDER BY created_at DESC LIMIT ?",
            (MAX_ROOMS,),
        ).fetchall()
    out = []
    for row in rows:
        path = get_storage_dir() / (row["asset_url"] or "").removeprefix("/storage/")
        has_model = row["asset_format"] == "html" and path.is_file()
        out.append((dict(row), read_items(str(path), path.stat().st_mtime) if has_model else None))
    return out


def main_window(items: list[dict]) -> dict | None:
    windows = [i for i in items if "창" in i["name"] and "화장실" not in i["name"]]
    return max(windows, key=lambda i: max(i["size"][:2]) * i["size"][2], default=None)


def opening(row: dict, items: list[dict] | None) -> str:
    """창의 위치와 크기로 만드는 한줄평. 주소와 방향을 모르거나 LLM을 못 쓸 때 나온다."""
    win = main_window(items or [])
    if not win:
        return "아래 표에서 방 정보를 확인해 보세요." if row["area"] or row["facing"] else "주소와 창 방향을 넣으면 방 정보를 정리해 드려요."
    width, height = max(win["size"][:2]), win["size"][2]
    spots = [i for i in items if any(k in i["name"] for k in ("침대", "소파", "책상")) and "쿠션" not in i["name"]]
    near = min(spots, key=lambda i: math.dist(i["pos"], win["pos"]), default=None)
    where = f"{near['name']} 가까이에" if near else "방에"
    text = f"{where} 폭 약 {width:.1f}m, 높이 약 {height:.1f}m 창이 있어요. "
    # 건축 기준에서 거실 채광창은 바닥 넓이의 10분의 1 이상이다
    if row["area_m2"] and width * height < row["area_m2"] / 10:
        return text + "방 크기에 비해 창이 작은 편이라 조금 답답할 수 있어요."
    if win["z"] > 1.2:
        return text + "창은 넉넉한데 높게 달려 있어서, 앉으면 바깥보다 하늘이 더 보일 거예요."
    return text + "방 크기에 비해 창이 넉넉해서 조망은 나쁘지 않을 것 같아요."


def room_sun(row: dict, items: list[dict] | None) -> list[Sun] | None:
    if not row["facing"]:
        return None
    if items is None:
        return sunlight(None, row["facing"])
    win = main_window(items)
    return sunlight(win["z"] + win["size"][2], row["facing"]) if win else []


def within_limit() -> bool:
    with get_conn() as conn:
        used = conn.execute(
            "INSERT INTO summary_usage (day, n) VALUES (date('now', '+9 hours'), 1)"
            " ON CONFLICT(day) DO UPDATE SET n = n + 1 RETURNING n"
        ).fetchone()["n"]
    return used <= DAILY_LIMIT


def summarize(row: dict, items: list[dict] | None) -> str | None:
    """표를 한 문장으로 줄인다. 안 되면 None을 돌려주고 화면은 창으로 만든 한줄평을 쓴다."""
    # 치안은 한 문장으로 줄이면 안전하다, 위험하다는 판정처럼 읽히고, 여름 햇빛은 좋고 나쁨이 갈려서 표에만 둔다
    data = json.loads(row["nearby"] or "{}")
    facts = [f"{p['name']}: {p['word']}" for p in data.get("places", [])]
    if row["rent"] and data.get("rents", {}).get("kinds"):
        facts.insert(0, f"월세: {rent_in_words(row['rent'], data['rents']['kinds'])}")
    if sun := room_sun(row, items):
        facts.append(f"겨울 햇빛: {sun_in_words(sun[0])}")
    if data.get("view") is not None:
        facts.append(f"층 높이: {view_in_words(data['view'])}")
    if not facts or not settings.anthropic_api_key or not within_limit():
        return None
    client = anthropic.Anthropic(api_key=settings.anthropic_api_key, timeout=20, max_retries=1)
    try:
        for _ in range(2):
            reply = client.messages.create(
                model=MODEL, max_tokens=1500, output_config={"effort": "low"}, system=SUMMARY,
                messages=[{"role": "user", "content": "\n".join([*facts, "", "위 자료로 한줄평만 써 줘."])}],
            )
            # 가끔 쓴 문장을 스스로 고쳐 다시 쓴다. 그때는 마지막 줄이 고친 문장이다
            text = "".join(b.text for b in reply.content if b.type == "text").strip().split("\n")[-1]
            # 숫자는 표에만 둔다. 길거나 숫자가 섞인 문장은 지시를 어긴 것이라 한 번만 다시 쓰게 한다
            if reply.stop_reason == "end_turn" and 0 < len(text) <= 120 and not re.search(r"\d", text):
                return text
    except anthropic.APIError:
        log.warning("한줄평을 만들지 못함", exc_info=True)
    return None


def room_out(row: dict, items: list[dict] | None) -> RoomInfoOut:
    return RoomInfoOut(
        id=row["id"], title=row["title"], summary=row["summary"] or opening(row, items),
        area=row["area"], facing=row["facing"], floor=row["floor"], deposit=row["deposit"], rent=row["rent"],
        sun=room_sun(row, items),
        **{"rents": None, "view": None, "places": [], "crime": [], "safety": [], **json.loads(row["nearby"] or "{}")},
    )


@router.get("", response_model=list[RoomInfoOut])
def list_info() -> list[RoomInfoOut]:
    return [room_out(row, items) for row, items in all_rooms()]


@router.put("/{room_id}", response_model=RoomInfoOut)
def save_info(room_id: str, payload: InfoIn) -> RoomInfoOut:
    row, items = next(((r, i) for r, i in all_rooms() if r["id"] == room_id), (None, None))
    if row is None:
        raise HTTPException(status_code=404, detail="방을 찾을 수 없어요.")
    if payload.address or (row["area"] and (payload.floor, payload.deposit) != (row["floor"], row["deposit"])):
        try:
            with psycopg.connect(settings.public_data_url, connect_timeout=5) as conn:
                data = json.loads(row["nearby"] or "{}")
                if payload.address:
                    row["area"], *spot = locate(conn, payload.address)
                    data = {**nearby(conn, *spot), "crime": crime(row["area"].split(" ")[0])}
                data["rents"] = rents(conn, row["area"], row["area_m2"], payload.deposit)
                data["view"] = view(conn, row["area"], payload.floor)
                row["nearby"] = json.dumps(data, ensure_ascii=False)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except psycopg.Error as exc:
            log.exception("공공데이터 조회 실패")
            raise HTTPException(status_code=503, detail="지금은 주변 정보를 가져오지 못했어요. 잠시 뒤에 다시 해 주세요.") from exc
    row.update(facing=payload.facing, floor=payload.floor, deposit=payload.deposit, rent=payload.rent)
    row["summary"] = summarize(row, items)
    with get_conn() as conn:
        # 로그인이 없어 누구나 볼 수 있으므로 주소는 저장하지 않고, 동네 이름과 계산한 값만 남긴다
        conn.execute(
            "INSERT OR REPLACE INTO room_info (project_id, facing, floor, deposit, rent, area, nearby, summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (room_id, row["facing"], row["floor"], row["deposit"], row["rent"], row["area"], row["nearby"] or "{}", row["summary"]),
        )
    return room_out(row, items)
