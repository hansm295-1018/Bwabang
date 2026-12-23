from datetime import datetime
import json
from pathlib import Path
from fastapi import APIRouter, HTTPException

from app.db import get_conn
from app.routers.projects import row_to_furniture_out
from app.schemas import FurnitureBulkPutRequest, FurniturePresetOut, PlacedFurnitureOut

router = APIRouter(tags=["furniture"])

PRESETS_FILE = Path(__file__).resolve().parent.parent / "data" / "furniture_presets.json"


@router.get("/api/furniture/presets", response_model=list[FurniturePresetOut])
def list_furniture_presets() -> list[FurniturePresetOut]:
    raw = json.loads(PRESETS_FILE.read_text(encoding="utf-8"))
    return [FurniturePresetOut(**item) for item in raw]


@router.get("/api/projects/{project_id}/furniture", response_model=list[PlacedFurnitureOut])
def get_project_furniture(project_id: str) -> list[PlacedFurnitureOut]:
    with get_conn() as conn:
        exists = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")
        rows = conn.execute(
            "SELECT * FROM placed_furniture WHERE project_id = ? ORDER BY id ASC",
            (project_id,),
        ).fetchall()
    return [row_to_furniture_out(r) for r in rows]


@router.put("/api/projects/{project_id}/furniture", response_model=list[PlacedFurnitureOut])
def replace_project_furniture(project_id: str, payload: FurnitureBulkPutRequest) -> list[PlacedFurnitureOut]:
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        exists = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")

        conn.execute("DELETE FROM placed_furniture WHERE project_id = ?", (project_id,))
        for item in payload.items:
            conn.execute(
                """
                INSERT INTO placed_furniture (
                    project_id, preset_type, label, width_cm, depth_cm, height_cm,
                    pos_x, pos_y, pos_z, rot_y_deg, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    project_id,
                    item.preset_type,
                    item.label,
                    item.width_cm,
                    item.depth_cm,
                    item.height_cm,
                    item.pos_x,
                    item.pos_y,
                    item.pos_z,
                    item.rot_y_deg,
                    now,
                ),
            )
        conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, project_id))
        rows = conn.execute(
            "SELECT * FROM placed_furniture WHERE project_id = ? ORDER BY id ASC",
            (project_id,),
        ).fetchall()
    return [row_to_furniture_out(r) for r in rows]
