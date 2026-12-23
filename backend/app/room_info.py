"""방의 도로명주소와 층수, 창 방향으로 기본 정보 표(월세·편의시설·치안·일조량·전망)를 만든다. 숫자는 모두 여기서 계산한다."""
import re
from math import asin, atan2, cos, pi, radians, sin, tan
from statistics import median
from typing import Literal, get_args

import psycopg
from typing_extensions import TypedDict

Facing = Literal["북", "북동", "동", "남동", "남", "남서", "서", "북서"]


class Place(TypedDict):
    name: str
    meters: int | None  # 가장 가까운 곳까지의 직선거리. 1km를 넘으면 None
    word: str
    count: int  # 300m 안에 있는 수


class Crime(TypedDict):
    name: str
    rate: int  # 구에 있는 사람 1만 명당 한 해 건수
    seoul: int  # 25개 구의 중간값


class Rent(TypedDict):
    name: str
    count: int
    low: int  # 가운데 절반의 아래쪽 월세(만원)
    mid: int
    high: int


class Rents(TypedDict):
    deposit: tuple[int, int]  # 견준 계약의 보증금 범위(만원)
    size: tuple[int, int]  # 견준 계약의 넓이 범위(㎡)
    kinds: list[Rent]


class Sun(TypedDict):
    season: str
    hours: int
    spans: list[tuple[int, int]]  # 햇빛이 드는 때. 자정부터 센 분
    depth: float | None  # 한낮에 햇빛이 닿는 깊이(m). 한낮에 안 들면 None


class Point(TypedDict):
    """표의 숫자가 살 사람에게 무슨 뜻인지. LLM에 맡기면 같은 값에도 판단이 달라져서 여기서 정한다."""
    name: str
    level: Literal["good", "normal", "bad"]
    line: str
    why: str


# 구별 (절도, 폭력, 하루 평균 있는 사람). 건수는 경찰청 '범죄 발생 지역별 통계' 2025년(공공데이터포털 3074462), 폭력은 폭력범죄 대분류의 합.
# 사는 사람으로 나누면 낮에 사람이 몰리는 중구, 종로구가 부풀어서 서울시 생활인구(2025-10-15 수, 10-19 일을 5:2로 평균)로 나눈다.
CRIME = {
    "종로구": (996, 1472, 295600), "중구": (1397, 1226, 296000), "용산구": (1040, 1677, 279800),
    "성동구": (763, 963, 362700), "광진구": (1429, 1196, 363200), "동대문구": (1494, 1294, 376700),
    "중랑구": (1262, 1370, 339200), "성북구": (755, 1097, 466900), "강북구": (809, 1108, 272400),
    "도봉구": (786, 842, 261100), "노원구": (1369, 1392, 472400), "은평구": (1372, 1417, 426300),
    "서대문구": (900, 848, 387600), "마포구": (1272, 2144, 468200), "양천구": (1501, 1384, 349700),
    "강서구": (1468, 1936, 515900), "구로구": (1551, 1443, 370000), "금천구": (693, 823, 204300),
    "영등포구": (1812, 1991, 479000), "동작구": (901, 1015, 359700), "관악구": (1777, 1885, 425000),
    "서초구": (1834, 1749, 594400), "강남구": (1892, 3146, 859100), "송파구": (2369, 2110, 733300),
    "강동구": (1636, 1366, 534400),
}
SHOPS = ("편의점", "마트·슈퍼", "약국", "빨래방")
ADDRESS = re.compile(r"\s*(?:서울\S*\s+)?(?:([가-힣]+구)\s+)?([가-힣0-9.]+(?:로|길))\s*(\d+)")
LATITUDE = radians(37.55)  # 건물 위치 자료가 서울만 있어 해 높이도 서울로 계산한다
SOLAR_NOON = 12 * 60 + 32  # 서울에서 해가 가장 높은 시각
MIN_ALTITUDE = radians(10)  # 지평선에 가까운 해는 주변 건물에 거의 가리므로 세지 않는다


def locate(conn: psycopg.Connection, address: str) -> tuple[str, float, float, int]:
    """도로명주소를 (구와 동, 위도, 경도, 맞는 번호와의 차이)로 바꾼다. 같은 길의 앞뒤 건물번호 사이로 짐작한다."""
    found = ADDRESS.match(re.sub(r"로\s+(\d+[가-힣]*길)", r"로\1", address))
    if not found:
        raise ValueError("서울 주소만 볼 수 있어요. 도로명을 모르면 '주소 찾기'를 눌러 주세요.")
    gu, road, num = found[1], found[2], int(found[3])
    rows = conn.execute(
        "SELECT num, gu, dong, lat, lng FROM road_points WHERE road = %(road)s AND (%(gu)s::text IS NULL OR gu = %(gu)s)",
        {"road": road, "gu": gu},
    ).fetchall()
    if len({r[1] for r in rows}) > 1:
        raise ValueError("같은 이름의 길이 여러 구에 있어요. 구 이름도 함께 넣어 주세요.")
    low = max((r for r in rows if r[0] <= num), default=None)
    high = min((r for r in rows if r[0] >= num), default=None)
    near = min((r for r in (low, high) if r), key=lambda r: abs(r[0] - num), default=None)
    if not near or abs(near[0] - num) > 10:
        raise ValueError("이 주소의 위치를 찾지 못했어요. 도로명과 건물번호를 확인해 주세요.")
    lat, lng = near[3:]
    if low and high and low[0] != high[0]:
        t = (num - low[0]) / (high[0] - low[0])
        lat, lng = low[3] + (high[3] - low[3]) * t, low[4] + (high[4] - low[4]) * t
    return f"{near[1]} {near[2]}", lat, lng, abs(near[0] - num)


def distance_word(meters: int | None) -> str:
    """가깝다, 멀다를 LLM이 정하면 같은 거리에도 답이 달라져서 여기서 정한다."""
    if meters is None:
        return "걸어갈 거리에 없어요"
    return "바로 근처예요" if meters <= 100 else "가까워요" if meters <= 300 else "조금 걸어요" if meters <= 600 else "멀어요"


def nearby(conn: psycopg.Connection, lat: float, lng: float, gap: int) -> dict[str, list[Place]]:
    rows = conn.execute(
        """
        SELECT kind, min(d), coalesce(sum(n) FILTER (WHERE d <= 300), 0) FROM (
            SELECT kind, n, sqrt(((lat - %(lat)s) * 110990) ^ 2 + ((lng - %(lng)s) * 88300) ^ 2) AS d FROM places
        ) AS t GROUP BY kind
        """,
        {"lat": lat, "lng": lng},
    ).fetchall()
    found = {kind: (d, int(n)) for kind, d, n in rows}
    # 안심벨과 CCTV가 있는 자리도 안심귀갓길이 지나는 자리다
    found["안심귀갓길"] = min(found[kind] for kind in ("안심귀갓길", "안심벨", "CCTV"))
    step = 50 if gap else 10  # 번호로 짐작한 위치는 수십 m 어긋날 수 있어 더 거칠게 보여 준다

    def place(kind: str) -> Place:
        d, count = found[kind]
        meters = max(step, round(d / step) * step) if d <= 1000 else None
        return {"name": kind, "meters": meters, "word": distance_word(meters), "count": count}

    return {"places": [place(kind) for kind in SHOPS], "safety": [place("안심귀갓길")]}


def crime(gu: str) -> list[Crime]:
    def rates(kind: int) -> dict[str, float]:
        return {name: row[kind] / row[2] * 10000 for name, row in CRIME.items()}

    return [
        {"name": name, "rate": round(rates(i)[gu]), "seoul": round(median(rates(i).values()))}
        for i, name in enumerate(("절도", "폭력"))
    ]


def crime_point(gu: str, rows: list[Crime], safety: list[Place]) -> Point:
    """서울 25개 구의 중간과 견준다. 구 전체 통계라 이 집 앞이 안전하다, 위험하다고는 하지 않는다."""
    ratios = [row["rate"] / row["seoul"] for row in rows]
    theft, violence = ("적은 편" if r <= 0.85 else "많은 편" if r >= 1.15 else "중간쯤" for r in ratios)
    better = [theft, violence].count("적은 편") - [theft, violence].count("많은 편")
    why = f"{gu}는 절도와 폭력이 모두 {theft}이에요." if theft == violence else f"{gu}는 절도가 {theft}이고 폭력은 {violence}이에요."
    meters = safety[0]["meters"]
    if meters is None:
        why += " 걸어갈 거리에 안심귀갓길은 없어요."
    elif meters > 300:
        why += " 안심귀갓길까지는 좀 걸어야 해요."
    else:
        why += f" {'대신 경찰이 정한 안심귀갓길이' if better < 0 else '경찰이 정한 안심귀갓길도'} {safety[0]['word']}."
    if better > 0:
        return {"name": "치안", "level": "good", "line": "서울에서 치안 걱정이 덜한 편이에요", "why": why}
    if better < 0:
        care = "밤길은" if violence == "많은 편" else "문단속은"
        return {"name": "치안", "level": "bad", "line": f"{care} 조금 신경 쓰는 게 좋아요", "why": why}
    return {"name": "치안", "level": "normal", "line": "치안은 서울에서 보통이에요", "why": why}


def shops_point(places: list[Place]) -> Point:
    near = {p["name"] for p in places if p["meters"] is not None and p["meters"] <= 300}
    words: dict[str, list[str]] = {}
    for place in places:
        word = "근처에 없어요" if place["meters"] is None else "가까워요" if place["name"] in near else "좀 걸어요"
        words.setdefault(word, []).append(place["name"])
    why = " ".join(f"{', '.join(names)}{'는' if names[-1] == '마트·슈퍼' else '은'} {word}." for word, names in words.items())
    if len(near) == len(places):
        return {"name": "생활", "level": "good", "line": "필요한 가게가 다 걸어서 금방이에요", "why": why}
    if {"편의점", "마트·슈퍼"} <= near:
        return {"name": "생활", "level": "good", "line": "장 보기 편해요", "why": why}
    if near:
        return {"name": "생활", "level": "normal", "line": "가까운 가게가 많지는 않아요", "why": why}
    return {"name": "생활", "level": "bad", "line": "가게까지 걸어야 해요", "why": why}


def rents(conn: psycopg.Connection, area: str, size_m2: float | None, deposit: int | None) -> Rents:
    """같은 동에서 넓이와 보증금이 비슷한 새 월세 계약의 중간값. 보증금이 크면 월세가 내려가서 비슷한 것끼리만 견준다."""
    deposits = (500, 2000) if deposit is None else (deposit // 2, max(deposit * 2, 500))
    size = (round(size_m2 * 0.7), round(size_m2 * 1.4)) if size_m2 else (14, 33)
    rows = conn.execute(
        """
        SELECT kind, count(*), percentile_cont(ARRAY[0.25, 0.5, 0.75]) WITHIN GROUP (ORDER BY rent) FROM rents
        WHERE gu = %s AND dong = %s AND deposit BETWEEN %s AND %s AND area BETWEEN %s AND %s
        GROUP BY kind HAVING count(*) >= 10
        """,
        (*area.split(" "), *deposits, *size),
    ).fetchall()
    kinds: list[Rent] = [
        {"name": kind, "count": n, "low": round(low), "mid": round(mid), "high": round(high)} for kind, n, (low, mid, high) in sorted(rows)
    ]
    return {"deposit": deposits, "size": size, "kinds": kinds}


def rent_point(rent: int | None, kinds: list[Rent]) -> Point:
    """집이 빌라인지 오피스텔인지 모르므로, 둘의 답이 다르면 나눠서 말한다."""
    if rent is None:
        market = ", ".join(f"{k['name']} {k['mid']}만 원" for k in kinds)
        return {"name": "월세", "level": "normal", "line": f"보통 {market}쯤 하는 동네예요", "why": "넓이와 보증금이 비슷한 방의 월세예요."}
    usual = ", ".join(f"{k['name']} {k['low']}~{k['high']}만 원" for k in kinds)
    why = f"비슷한 방은 보통 {usual}이에요."
    words = ["싼 편" if rent < k["low"] else "비싼 편" if rent > k["high"] else "시세만큼" for k in kinds]
    if len(set(words)) > 1:
        line = ", ".join(f"{k['name']}이면 {word}" for k, word in zip(kinds, words))
        return {"name": "월세", "level": "normal", "line": f"{line}이에요", "why": why}
    if words[0] == "시세만큼":
        return {"name": "월세", "level": "normal", "line": "동네 시세만큼이에요", "why": why}
    return {"name": "월세", "level": "good" if words[0] == "싼 편" else "bad", "line": f"동네 비슷한 방보다 {words[0]}이에요", "why": why}


def view(conn: psycopg.Connection, area: str, floor: int | None) -> int | None:
    """같은 동에서 이 층보다 낮은 건물의 비율(%). 창 바로 앞 건물은 모르고, 건물이 몇 채뿐인 동은 비율이 뜻이 없어 뺀다."""
    if floor is None:
        return None
    lower, total = conn.execute(
        "SELECT coalesce(sum(buildings) FILTER (WHERE floors < %s), 0), coalesce(sum(buildings), 0)"
        " FROM dong_floors WHERE gu = %s AND dong = %s",
        (floor, *area.split(" ")),
    ).fetchone()
    return lower * 100 // total if total >= 30 else None


def floor_point(lower: int) -> Point:
    """창 방향을 모를 때만 쓴다. 알면 sun_point가 층까지 같이 본다."""
    why = f"동네 건물의 {lower}%{'만' if lower <= 30 else '가'} 이 층보다 낮아요."
    if lower <= 30:
        return {"name": "층", "level": "normal", "line": "낮은 층이라 해가 앞 건물에 가릴 수 있어요", "why": why}
    if lower >= 70:
        return {"name": "층", "level": "good", "line": "높은 층이라 앞이 트여 있을 수 있어요", "why": why}
    return {"name": "층", "level": "normal", "line": "동네 건물과 비슷한 높이예요", "why": why}


def sunlight(window_top: float | None, facing: Facing) -> list[Sun]:
    """앞을 가리는 건물이 없을 때 햇빛이 창으로 드는 시간과, 한낮에 바닥에 닿는 깊이. 창 높이를 모르면 시간만 낸다."""
    window = get_args(Facing).index(facing) * pi / 4
    out: list[Sun] = []
    for season, tilt in (("겨울", radians(-23.44)), ("여름", radians(23.44))):
        spans, depth = [], None
        for minute in range(SOLAR_NOON - 480, SOLAR_NOON + 481, 10):
            hour = radians((minute - SOLAR_NOON) / 4)
            altitude = asin(sin(LATITUDE) * sin(tilt) + cos(LATITUDE) * cos(tilt) * cos(hour))
            azimuth = pi + atan2(sin(hour), cos(hour) * sin(LATITUDE) - tan(tilt) * cos(LATITUDE))
            straight = cos(azimuth - window)
            if altitude <= MIN_ALTITUDE or straight <= 0.1:  # 창과 거의 나란한 빛은 들어오지 않는다
                continue
            if minute == SOLAR_NOON and window_top is not None:
                depth = round(window_top / tan(altitude) * straight, 1)
            if spans and spans[-1][1] == minute - 10:
                spans[-1] = (spans[-1][0], minute)
            else:
                spans.append((minute, minute))
        out.append({"season": season, "hours": round(sum(b - a for a, b in spans) / 60), "spans": spans, "depth": depth})
    return out


def sun_point(sun: Sun, facing: Facing, lower: int | None) -> Point:
    """겨울 햇빛으로 판단한다. 여름 햇빛은 좋고 나쁨이 갈려서 표에만 둔다."""
    floor = "" if lower is None or 30 < lower < 70 else " 동네에서 낮은 층이에요." if lower <= 30 else " 동네에서 높은 층이에요."
    if not sun["hours"]:
        return {"name": "햇빛", "level": "bad", "line": "겨울에는 해가 거의 안 들어요", "why": f"{facing}향이라 직사광이 들어오지 않아요.{floor}"}
    when = "오전에만" if sun["spans"][-1][1] < SOLAR_NOON else "오후에만" if sun["spans"][0][0] > SOLAR_NOON else "하루"
    deep = " 한낮에는 방 안쪽까지 닿아요." if (sun["depth"] or 0) >= 2 else ""
    why = f"{facing}향이라 앞이 트여 있으면 {when} {sun['hours']}시간쯤 들어요.{deep}{floor}"
    if sun["hours"] < 3:
        return {"name": "햇빛", "level": "bad", "line": "겨울에는 해가 잠깐만 들어요", "why": why}
    if sun["hours"] < 6:
        return {"name": "햇빛", "level": "normal", "line": f"겨울에는 해가 {'반나절쯤' if when == '하루' else when} 들어요", "why": why}
    if lower is not None and lower <= 30:
        return {"name": "햇빛", "level": "normal", "line": "방향은 좋지만 앞 건물에 가릴 수 있어요", "why": why}
    return {"name": "햇빛", "level": "good", "line": "겨울에도 해가 오래 들어요", "why": why}
