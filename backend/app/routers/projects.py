from datetime import datetime
import json
import math
from pathlib import Path
import shutil
import uuid
from fastapi import APIRouter, HTTPException

from app.db import get_conn, get_storage_dir
from app.schemas import (
    JobOut,
    PlacedFurnitureOut,
    ProjectCreate,
    ProjectDetailOut,
    ProjectFileOut,
    ProjectPatch,
    ProjectSummaryOut,
    SceneData,
)

router = APIRouter(tags=["projects"])


def row_to_file_out(row) -> ProjectFileOut:
    return ProjectFileOut(
        id=row["id"],
        project_id=row["project_id"],
        file_kind=row["file_kind"],
        room_id=row["room_id"],
        room_label=row["room_label"],
        original_filename=row["original_filename"],
        public_url=row["public_url"],
        content_type=row["content_type"],
        size_bytes=row["size_bytes"],
        extracted_wall_color=row["extracted_wall_color"],
        extracted_floor_color=row["extracted_floor_color"],
        created_at=row["created_at"],
    )


def row_to_job_out(row) -> JobOut:
    return JobOut(
        id=row["id"],
        project_id=row["project_id"],
        worker_mode=row["worker_mode"],
        status=row["status"],
        progress=row["progress"],
        stage_message=row["stage_message"],
        remote_job_id=row["remote_job_id"],
        result_type=row["result_type"],
        asset_url=row["asset_url"],
        error_message=row["error_message"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def row_to_furniture_out(row) -> PlacedFurnitureOut:
    return PlacedFurnitureOut(
        id=row["id"],
        project_id=row["project_id"],
        preset_type=row["preset_type"],
        label=row["label"],
        width_cm=row["width_cm"],
        depth_cm=row["depth_cm"],
        height_cm=row["height_cm"],
        pos_x=row["pos_x"],
        pos_y=row["pos_y"],
        pos_z=row["pos_z"],
        rot_y_deg=row["rot_y_deg"],
        updated_at=row["updated_at"],
    )


def _rescale_scene_by_reference_wall(scene: dict, wall_id: str, target_meters: float) -> tuple[dict, float | None]:
    walls = scene.get("walls") or []
    target_wall = next((w for w in walls if w.get("id") == wall_id), None)
    if not target_wall:
        return scene, None
    sx, sz = target_wall["start"]
    ex, ez = target_wall["end"]
    cur_len = math.hypot(ex - sx, ez - sz)
    if cur_len <= 1e-6:
        return scene, None

    factor = target_meters / cur_len
    for w in walls:
        w["start"] = [round(v * factor, 4) for v in w["start"]]
        w["end"] = [round(v * factor, 4) for v in w["end"]]
    for r in scene.get("rooms") or []:
        r["polygon"] = [[round(c * factor, 4) for c in pt] for pt in r.get("polygon") or []]
        if r.get("area_m2"):
            r["area_m2"] = round(r["area_m2"] * (factor ** 2), 2)
    for d in scene.get("doors") or []:
        d["offset_m"] = round(d["offset_m"] * factor, 4)
    for win in scene.get("windows") or []:
        win["offset_m"] = round(win["offset_m"] * factor, 4)

    scale_meta = scene.setdefault("scale", {})
    scale_meta["reference_wall_id"] = wall_id
    scale_meta["reference_length_m"] = round(target_meters, 3)
    scale_meta["is_estimated"] = False
    return scene, round(factor, 4)


def load_project_detail(conn, project_id: str) -> ProjectDetailOut:
    row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")

    file_rows = conn.execute(
        "SELECT * FROM project_files WHERE project_id = ? ORDER BY id ASC",
        (project_id,),
    ).fetchall()
    job_row = conn.execute(
        "SELECT * FROM reconstruction_jobs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
        (project_id,),
    ).fetchone()
    furn_rows = conn.execute(
        "SELECT * FROM placed_furniture WHERE project_id = ? ORDER BY id ASC",
        (project_id,),
    ).fetchall()

    scene_data = json.loads(row["scene_json"]) if row["scene_json"] else None
    return ProjectDetailOut(
        id=row["id"],
        title=row["title"],
        input_mode=row["input_mode"],
        area_m2=row["area_m2"],
        scale_ref_wall_id=row["scale_ref_wall_id"],
        scale_ref_meters=row["scale_ref_meters"],
        meters_per_unit=row["meters_per_unit"],
        status=row["status"],
        result_type=row["result_type"],
        asset_url=row["asset_url"],
        asset_format=row["asset_format"],
        scene_json=scene_data,
        error_message=row["error_message"],
        share_path=f"/rooms/{row['id']}",
        files=[row_to_file_out(r) for r in file_rows],
        latest_job=row_to_job_out(job_row) if job_row else None,
        furniture=[row_to_furniture_out(r) for r in furn_rows],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@router.get("/api/projects", response_model=list[ProjectSummaryOut])
def list_projects() -> list[ProjectSummaryOut]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM projects ORDER BY updated_at DESC").fetchall()
        summaries: list[ProjectSummaryOut] = []
        for row in rows:
            files = conn.execute(
                "SELECT public_url, file_kind FROM project_files WHERE project_id = ? ORDER BY id ASC",
                (row["id"],),
            ).fetchall()
            thumb = next((f["public_url"] for f in files if f["file_kind"] == "floorplan"), None)
            if thumb is None and files:
                thumb = files[0]["public_url"]
            summaries.append(
                ProjectSummaryOut(
                    id=row["id"],
                    title=row["title"],
                    input_mode=row["input_mode"],
                    area_m2=row["area_m2"],
                    status=row["status"],
                    result_type=row["result_type"],
                    asset_format=row["asset_format"],
                    file_count=len(files),
                    thumbnail_url=thumb,
                    created_at=row["created_at"],
                    updated_at=row["updated_at"],
                )
            )
    return summaries


@router.post("/api/projects", response_model=ProjectDetailOut, status_code=201)
def create_project(payload: ProjectCreate) -> ProjectDetailOut:
    project_id = f"rm_{uuid.uuid4().hex[:8]}"
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO projects (id, title, input_mode, area_m2, status, result_type, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'draft', 'none', ?, ?)
            """,
            (project_id, payload.title.strip(), payload.input_mode, payload.area_m2, now, now),
        )
        return load_project_detail(conn, project_id)


@router.get("/api/projects/{project_id}", response_model=ProjectDetailOut)
def get_project(project_id: str) -> ProjectDetailOut:
    with get_conn() as conn:
        return load_project_detail(conn, project_id)


@router.patch("/api/projects/{project_id}", response_model=ProjectDetailOut)
def patch_project(project_id: str, payload: ProjectPatch) -> ProjectDetailOut:
    updates = payload.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(status_code=400, detail="수정할 필드가 없습니다.")

    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")

        # If reference wall length is provided and scene_json exists, rescale scene coordinates automatically
        ref_wall = updates.get("scale_ref_wall_id") or row["scale_ref_wall_id"]
        ref_m = updates.get("scale_ref_meters") or row["scale_ref_meters"]
        if ("scale_ref_wall_id" in updates or "scale_ref_meters" in updates) and ref_wall and ref_m and row["scene_json"]:
            scene = json.loads(row["scene_json"])
            rescaled, factor = _rescale_scene_by_reference_wall(scene, ref_wall, float(ref_m))
            if factor is not None:
                updates["scene_json"] = json.dumps(rescaled, ensure_ascii=False)

        updates["updated_at"] = now
        cols = [f"{k} = ?" for k in updates]
        vals = list(updates.values()) + [project_id]
        conn.execute(f"UPDATE projects SET {', '.join(cols)} WHERE id = ?", vals)
        return load_project_detail(conn, project_id)


@router.put("/api/projects/{project_id}/scene", response_model=ProjectDetailOut)
def replace_project_scene(project_id: str, payload: SceneData) -> ProjectDetailOut:
    now = datetime.now().isoformat(timespec="seconds")
    with get_conn() as conn:
        row = conn.execute("SELECT id, asset_format FROM projects WHERE id = ?", (project_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")
        new_result_type = "hybrid" if row["asset_format"] else "floorplan_json"
        conn.execute(
            """
            UPDATE projects
            SET scene_json = ?, result_type = ?, status = 'ready', updated_at = ?
            WHERE id = ?
            """,
            (json.dumps(payload.model_dump(), ensure_ascii=False), new_result_type, now, project_id),
        )
        return load_project_detail(conn, project_id)


@router.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> dict[str, bool]:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="프로젝트를 찾을 수 없습니다.")

    storage = get_storage_dir()
    for folder in (storage / "projects" / project_id, storage / "results" / project_id):
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
    return {"deleted": True}
