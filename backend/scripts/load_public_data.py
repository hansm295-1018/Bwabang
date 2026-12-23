"""공공데이터를 Postgres에 넣는다. 다시 돌리면 표를 새로 채운다.

    PUBLIC_DATA_URL=postgresql://... python scripts/load_public_data.py <상가정보 ZIP> <안심귀갓길 ZIP> <전월세 CSV> <표제부 CSV>

- 공공데이터포털 15083033 '소상공인시장진흥공단_상가(상권)정보' ZIP → places(가게), road_points(건물번호별 위치)
- 서울 열린데이터광장 OA-21696 '안심귀갓길 안전시설물 통합데이터_SHP' ZIP → places(안전시설)
- 서울 열린데이터광장 OA-21276 '부동산 전월세가 정보'에서 접수연도로 걸러 받은 CSV → rents(새 월세 계약)
- 서울 열린데이터광장 OA-22424 '서울시 건축물대장 표제부' CSV → dong_floors(동마다 층수별 건물 수)
"""
import csv
import io
import os
import re
import struct
import sys
import zipfile
from collections import Counter

import psycopg

SHOPS = {"편의점": "편의점", "슈퍼마켓": "마트·슈퍼", "약국": "약국", "셀프 빨래방": "빨래방"}
NOT_MART = re.compile("세븐일레븐|GS25|지에스25|이마트24|씨유|CU|아이스크림")  # 슈퍼마켓으로 등록된 편의점과 아이스크림 가게
SAFETY = {"301": "안심벨", "302": "CCTV"}  # 나머지(보안등, 표지판 등)는 안심귀갓길이 지나는 자리로만 쓴다


def read_shops(path: str) -> tuple[list[tuple], dict[tuple, tuple]]:
    # 한 가게가 본사와 점주 이름으로 두 번 등록된 곳이 많아, 같은 자리의 같은 종류는 한 곳으로 센다
    places, roads = set(), {}
    with zipfile.ZipFile(path, metadata_encoding="cp949") as z, z.open(next(n for n in z.namelist() if "_서울_" in n)) as f:
        for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig", newline="")):
            if not row["위도"]:
                continue
            spot = (float(row["위도"]), float(row["경도"]))
            kind = SHOPS.get(row["상권업종소분류명"])
            if kind and not (kind == "마트·슈퍼" and NOT_MART.search(row["상호명"])):
                places.add((kind, *spot, 1))
            if row["건물본번지"]:
                roads.setdefault((row["시군구명"], row["도로명"].split()[-1], int(row["건물본번지"])), (row["법정동명"], *spot))
    return list(places), roads


def read_safety(path: str) -> list[tuple]:
    with zipfile.ZipFile(path, metadata_encoding="cp949") as z:
        dbf = z.read(next(n for n in z.namelist() if n.endswith(".dbf")))
    count, head, size = struct.unpack("<IHH", dbf[4:12])
    widths = [dbf[at + 16] for at in range(32, head - 1, 32)]
    out = []
    for i in range(count):
        at, cells = head + i * size + 1, []
        for width in widths:
            cells.append(dbf[at:at + width].decode("cp949", "replace").strip())
            at += width
        if point := re.match(r"POINT ?\(([\d.]+) ([\d.]+)\)", cells[0]):
            out.append((SAFETY.get(cells[6], "안심귀갓길"), float(point[2]), float(point[1]), int(cells[9] or 1)))
    return out


def read_rents(path: str) -> list[tuple]:
    kinds = {"단독다가구": "빌라·원룸", "연립다세대": "빌라·원룸", "오피스텔": "오피스텔"}
    with open(path, encoding="cp949", errors="replace", newline="") as f:
        return [
            (row["자치구명"], row["법정동명"], kinds[row["건물용도"]],
             float(row["임대면적(㎡)"]), int(row["보증금(만원)"]), int(row["임대료(만원)"]))
            for row in csv.DictReader(f)
            # 갱신 계약은 예전 월세를 이어받아 지금 시세보다 낮다
            if row["건물용도"] in kinds and row["신규갱신여부"] == "신규" and int(row["임대료(만원)"] or 0) > 0
        ]


def read_floors(path: str) -> Counter:
    counts: Counter = Counter()
    with open(path, encoding="cp949", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            floors = int(row["지상층수"] or 0)
            if row["주부속구분코드명"] == "주건축물" and floors >= 1:
                counts[(row["시군구코드명"].split()[-1], row["법정동코드명"], floors)] += 1
    return counts


def main() -> None:
    shops, roads = read_shops(sys.argv[1])
    safety = read_safety(sys.argv[2])
    rents = read_rents(sys.argv[3])
    floors = read_floors(sys.argv[4])
    sizes = f"가게 {len(shops)}곳, 건물번호 {len(roads)}개, 안전시설 {len(safety)}곳, 월세 계약 {len(rents)}건, 층수 {len(floors)}줄"
    if len(shops) < 10000 or len(roads) < 50000 or len(safety) < 5000 or len(rents) < 50000 or len(floors) < 1000:
        sys.exit(f"받은 자료가 너무 적어 넣지 않았습니다: {sizes}")
    with psycopg.connect(os.environ["PUBLIC_DATA_URL"], connect_timeout=10) as conn, conn.cursor() as cur:
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS places (kind text NOT NULL, lat float8 NOT NULL, lng float8 NOT NULL, n int NOT NULL);
            CREATE TABLE IF NOT EXISTS road_points (
                gu text, road text, num int, dong text NOT NULL, lat float8 NOT NULL, lng float8 NOT NULL,
                PRIMARY KEY (road, gu, num));
            CREATE TABLE IF NOT EXISTS rents (
                gu text NOT NULL, dong text NOT NULL, kind text NOT NULL, area real NOT NULL, deposit int NOT NULL, rent int NOT NULL);
            CREATE INDEX IF NOT EXISTS rents_dong ON rents (gu, dong);
            CREATE TABLE IF NOT EXISTS dong_floors (
                gu text, dong text, floors int, buildings int NOT NULL, PRIMARY KEY (dong, gu, floors));
            TRUNCATE places, road_points, rents, dong_floors;
            """
        )
        with cur.copy("COPY places FROM STDIN") as copy:
            for row in shops + safety:
                copy.write_row(row)
        with cur.copy("COPY road_points FROM STDIN") as copy:
            for key, spot in roads.items():
                copy.write_row((*key, *spot))
        with cur.copy("COPY rents FROM STDIN") as copy:
            for row in rents:
                copy.write_row(row)
        with cur.copy("COPY dong_floors FROM STDIN") as copy:
            for key, n in floors.items():
                copy.write_row((*key, n))
    print(f"넣었습니다: {sizes}")


if __name__ == "__main__":
    main()
