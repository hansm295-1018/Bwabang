from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

from app.schemas import ResultType

ALLOWED_3D_EXTENSIONS = {".glb", ".gltf", ".ply", ".splat", ".spz", ".obj"}


def infer_result_type(asset_format: str | None, has_scene_json: bool) -> ResultType:
    fmt = (asset_format or "").lower().lstrip(".")
    if fmt and has_scene_json:
        return "hybrid"
    if fmt in ("glb", "gltf", "obj"):
        return "mesh_glb"
    if fmt in ("splat", "spz"):
        return "splat"
    if fmt in ("ply", "pcd"):
        return "pointcloud_ply"
    if has_scene_json:
        return "floorplan_json"
    return "none"


@dataclass
class WorkerResult:
    status: str  # "done" | "processing" (awaiting async callback) | "failed"
    result_type: ResultType = "none"
    asset_url: str | None = None
    asset_format: str | None = None
    scene_json: dict[str, Any] | None = None
    remote_job_id: str | None = None
    stage_message: str = "완료"
    error_message: str | None = None


class ReconstructionWorker(ABC):
    @abstractmethod
    async def run(
        self,
        job_id: str,
        project: dict[str, Any],
        files: list[dict[str, Any]],
        preferred_result_type: str | None = None,
    ) -> WorkerResult:
        raise NotImplementedError
