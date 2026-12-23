from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

from app.schemas import ResultType

ALLOWED_RESULT_EXTENSIONS = {".html", ".htm", ".glb", ".gltf", ".ply", ".splat", ".spz", ".obj"}


def infer_result_type(asset_format: str | None) -> ResultType:
    fmt = (asset_format or "").lower().lstrip(".")
    if fmt in ("html", "htm"):
        return "viewer_html"
    if fmt in ("glb", "gltf", "obj"):
        return "mesh_glb"
    if fmt in ("splat", "spz"):
        return "splat"
    if fmt in ("ply", "pcd"):
        return "pointcloud_ply"
    return "none"


@dataclass
class WorkerResult:
    status: str  # "done" | "processing" | "failed"
    result_type: ResultType = "none"
    asset_url: str | None = None
    asset_format: str | None = None
    dimensions_summary: str | None = None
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
    ) -> WorkerResult:
        raise NotImplementedError
