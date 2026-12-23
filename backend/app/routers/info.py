"""방 정보: 방마다 월세 시세, 주변 가게, 치안, 햇빛, 전망을 계산해 표와 항목별 판단으로 주고, LLM은 그 판단을 한 줄로 묶기만 한다."""
import json
import logging
import re
from functools import lru_cache
from typing import Annotated

import anthropic
import psycopg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints

from app.config import settings
from app.db import get_conn, get_storage_dir
from app.room_info import (
    Crime, Facing, Place, Point, Rents, Sun, crime, crime_point, floor_point, locate, nearby, rent_point, rents, shops_point, sun_point, sunlight, view,
)

router = APIRouter(prefix="/api/room-info", tags=["room-info"])
log = logging.getLogger(__name__)

MODEL = "claude-haiku-5-5"
DAILY_LIMIT = 300  # 로그인이 없어 누구나 쓸 수 있으므로 하루 전체 한줄평 수로 비용을 막는다
MAX_ROOMS = 20  # shortcut: 최근 방 20개까지만 보여 준다, 방이 더 많아지면 나눠서 불러온다

SUMMARY = """항목별 판단을 읽고, 집을 구하는 친구에게 이 방이 어떤 방인지 한마디로 말해 준다.
- 한 문장만, 40자 안팎으로 쓰고 "방이에요."로 끝낸다. 숫자, 이모지, 굵은 글씨는 쓰지 않는다. 인사나 "네" 같은 대답 없이 바로 말한다.
- 항목은 서로 까닭이 아니다. '~해서', '~들어'로 잇지 않고 '~고'나 '~지만'으로 잇는다. [보통]은 무난하다고 말한다.
- 판단에 적힌 뜻을 그대로 따른다. 적히지 않은 느낌, 조언, 어떤 사람에게 맞는지는 덧붙이지 않는다.
예: 장 보기 편하고 겨울에도 해가 오래 드는 방이에요. / 월세는 싸지만 겨울에 해가 잠깐만 드는 방이에요.
"""
LEVELS = {"good": "좋음", "normal": "보통", "bad": "아쉬움"}
# 숫자는 표에만 두고, 판단에 없는 느낌이나 조언을 덧붙인 글은 버린다. 한 문장이 아닌 글도 버린다
EXTRA = re.compile(r"\d|[.!?] |안전|위험|조심|기 좋은|조건|자료|적혀|따뜻|따스|포근|춥|추[운울워위]|밝|환[하한해]|어[둡두]|채광|전망|확인|참고|기대|친구|추천|든든|[다라]면")


class InfoIn(BaseModel):
    address: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""
    facing: Facing | None = None
    floor: int | None = Field(None, ge=1, le=99)
    deposit: int | None = Field(None, ge=0, le=100_000)  # 만원
    rent: int | None = Field(None, ge=1, le=10_000)  # 만원


class RoomInfoOut(BaseModel):
    id: str
    title: str
    summary: str | None  # 이 방이 어떤 방인지 한 줄. LLM이 못 쓰면 None
    points: list[Point]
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
    """3D HTML 안의 방 데이터(const D={...})에서 창을 찾을 수 있게 물건의 이름과 크기를 꺼낸다. 형식이 다르면 None."""
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
        data, _ = json.JSONDecoder().raw_decode(text, text.index("const D=") + 8)
        return [
            {
                "name": str(i["name"])[:40],
                "size": [float(v) for v in i["size"][:3]],
                "z": float(i["z"][0]),
            }
            for i in data["items"][:80]
        ]
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError):
        return None


def all_rooms() -> list[tuple[dict, list[dict] | None]]:
    """방과 그 3D 안의 물건. 3D가 아직 없거나 형식이 다르면 None."""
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


def room_sun(row: dict, items: list[dict] | None) -> list[Sun] | None:
    if not row["facing"]:
        return None
    if items is None:
        return sunlight(None, row["facing"])
    win = main_window(items)
    return sunlight(win["z"] + win["size"][2], row["facing"]) if win else []


def room_points(row: dict, items: list[dict] | None) -> list[Point]:
    data = json.loads(row["nearby"] or "{}")
    lower = data.get("view")
    out = []
    if kinds := data.get("rents", {}).get("kinds"):
        out.append(rent_point(row["rent"], kinds))
    if data.get("places"):
        out.append(shops_point(data["places"]))
    if sun := room_sun(row, items):
        out.append(sun_point(sun[0], row["facing"], lower))
    elif lower is not None:
        out.append(floor_point(lower))
    if data.get("crime"):
        out.append(crime_point(data["crime"]))
    return out


def within_limit() -> bool:
    with get_conn() as conn:
        used = conn.execute(
            "INSERT INTO summary_usage (day, n) VALUES (date('now', '+9 hours'), 1)"
            " ON CONFLICT(day) DO UPDATE SET n = n + 1 RETURNING n"
        ).fetchone()["n"]
    return used <= DAILY_LIMIT


def summarize(row: dict, items: list[dict] | None) -> str | None:
    """항목별 판단을 한 줄로 묶는다. 안 되면 None."""
    # 월세를 안 적은 방의 월세 줄은 시세 숫자뿐이라 뺀다. 치안은 큰 글씨로 말하면 겁을 주므로 항목 한 줄로만 둔다
    points = [p for p in room_points(row, items) if p["name"] != "치안" and (p["name"] != "월세" or row["rent"])]
    pick = lambda level: [f"[{LEVELS[level]}] {p['name']}: {p['line']}" for p in points if p["level"] == level][:2]
    facts = pick("good") + pick("bad")
    if len(facts) < 2:
        facts += pick("normal")
    # 하나뿐이면 묶을 것이 없고, 모델이 없는 내용을 지어내 채운다
    if len(facts) < 2 or not settings.anthropic_api_key or not within_limit():
        return None
    client = anthropic.Anthropic(api_key=settings.anthropic_api_key, timeout=20, max_retries=1)
    try:
        for _ in range(3):  # 지시를 어긴 글은 다시 쓰게 한다
            reply = client.messages.create(
                model=MODEL, max_tokens=1500, output_config={"effort": "low"}, system=SUMMARY,
                messages=[{"role": "user", "content": "\n".join(facts)}],
            )
            # 가끔 쓴 문장을 스스로 고쳐 다시 쓴다. 그때는 마지막 줄이 고친 문장이다
            text = "".join(b.text for b in reply.content if b.type == "text").strip().split("\n")[-1].strip('"“”, ')
            if reply.stop_reason == "end_turn" and len(text) <= 70 and text.rstrip(".").endswith("방이에요") and not EXTRA.search(text):
                return text.rstrip(".") + "."
    except anthropic.APIError:
        log.warning("한줄평을 만들지 못함", exc_info=True)
    return None


def room_out(row: dict, items: list[dict] | None) -> RoomInfoOut:
    return RoomInfoOut(
        id=row["id"], title=row["title"], points=room_points(row, items),
        summary=row["summary"] if row["area"] or row["facing"] else "주소와 창 방향을 넣으면 방 정보를 정리해 드려요.",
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
