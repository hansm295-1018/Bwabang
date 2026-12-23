import base64
import json
from pathlib import Path
import shutil
from typing import Any

from app.db import get_storage_dir
from app.workers.base import ReconstructionWorker, WorkerResult

SAMPLE_HTML_FILE = Path(__file__).resolve().parent.parent / "data" / "sample_room_3d.html"


# sample_room_3d.html에 들어 있는 방의 치수. 파일을 바꾸면 함께 바꾼다
SAMPLE_DIMENSIONS = "큰방 약 4.1 × 4.8m · 천장 약 2.7m (샘플)"


def write_sample_viewer_html(project_id: str) -> str:
    dst_dir = get_storage_dir() / "results" / project_id
    dst_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SAMPLE_HTML_FILE, dst_dir / "room_3d.html")
    return f"/storage/results/{project_id}/room_3d.html"


def sample_photos() -> list[bytes]:
    """샘플 HTML에 들어 있는 원본 사진. 방 전체가 보이는 다섯 번째를 표지로 맨 앞에 둔다."""
    html = SAMPLE_HTML_FILE.read_text(encoding="utf-8")
    views = json.JSONDecoder().raw_decode(html, html.index("const D=") + len("const D="))[0]["views"]
    photos = [base64.b64decode(v["jpg"]) for v in views]
    return [photos.pop(4), *photos]


class MockReconstructionWorker(ReconstructionWorker):
    """Generates a standalone interactive room_3d.html preview when GPU worker is not connected."""

    async def run(
        self,
        job_id: str,
        project: dict[str, Any],
        files: list[dict[str, Any]],
    ) -> WorkerResult:
        asset_url = write_sample_viewer_html(project["id"])
        return WorkerResult(
            status="done",
            result_type="viewer_html",
            asset_url=asset_url,
            asset_format="html",
            dimensions_summary=SAMPLE_DIMENSIONS,
            stage_message="샘플 3D 방 생성 완료",
        )
