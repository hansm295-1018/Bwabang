import copy
import json
from pathlib import Path
import shutil
from typing import Any

from app.config import REPO_ROOT
from app.db import get_storage_dir
from app.workers.base import ReconstructionWorker, WorkerResult, infer_result_type

SAMPLE_SCENE_FILE = Path(__file__).resolve().parent.parent / "data" / "sample_scene_20m2.json"
OPTIONAL_SAMPLE_GLB = REPO_ROOT / "viewer_test" / "output_room.glb"


class MockReconstructionWorker(ReconstructionWorker):
    """Local mock worker used while the separate GPU 3D worker format/host is undecided."""

    async def run(
        self,
        job_id: str,
        project: dict[str, Any],
        files: list[dict[str, Any]],
        preferred_result_type: str | None = None,
    ) -> WorkerResult:
        project_id = project["id"]
        input_mode = project["input_mode"]
        area_m2 = project.get("area_m2")

        scene = copy.deepcopy(json.loads(SAMPLE_SCENE_FILE.read_text(encoding="utf-8")))
        if area_m2 and area_m2 > 0:
            # Adjust sample scale proportionally to requested area (base sample is 20m2)
            factor = (area_m2 / 20.0) ** 0.5
            for wall in scene["walls"]:
                wall["start"] = [round(v * factor, 3) for v in wall["start"]]
                wall["end"] = [round(v * factor, 3) for v in wall["end"]]
            for room in scene["rooms"]:
                room["polygon"] = [[round(c * factor, 3) for c in pt] for pt in room["polygon"]]
                if room.get("area_m2"):
                    room["area_m2"] = round(room["area_m2"] * (area_m2 / 20.0), 1)
            for door in scene["doors"]:
                door["offset_m"] = round(door["offset_m"] * factor, 3)
            for win in scene["windows"]:
                win["offset_m"] = round(win["offset_m"] * factor, 3)

        # Apply any uploaded room photo extracted colors into matching rooms
        for f in files:
            if f["file_kind"] != "room_photo":
                continue
            target_room_id = f.get("room_id") or "room_main"
            for room in scene["rooms"]:
                if room["id"] == target_room_id:
                    if f.get("extracted_wall_color"):
                        room["wall_color"] = f["extracted_wall_color"]
                    if f.get("extracted_floor_color"):
                        room["floor_color"] = f["extracted_floor_color"]

        asset_url: str | None = None
        asset_format: str | None = None

        wants_glb = (
            preferred_result_type in ("mesh_glb", "hybrid")
            or input_mode == "photos_only"
        )
        if wants_glb and OPTIONAL_SAMPLE_GLB.exists():
            dst_dir = get_storage_dir() / "results" / project_id
            dst_dir.mkdir(parents=True, exist_ok=True)
            dst_file = dst_dir / "model.glb"
            shutil.copy2(OPTIONAL_SAMPLE_GLB, dst_file)
            asset_url = f"/storage/results/{project_id}/model.glb"
            asset_format = "glb"

        result_type = infer_result_type(asset_format, has_scene_json=True)
        return WorkerResult(
            status="done",
            result_type=result_type,
            asset_url=asset_url,
            asset_format=asset_format,
            scene_json=scene,
            stage_message="Mock 3D 공간 생성 완료 (외부 3D 워커 연결 전 테스트 데이터)",
        )
