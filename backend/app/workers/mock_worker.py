import html
from pathlib import Path
from typing import Any

from app.db import get_storage_dir
from app.workers.base import ReconstructionWorker, WorkerResult

SAMPLE_HTML_FILE = Path(__file__).resolve().parent.parent / "data" / "sample_room_3d.html"


def write_sample_viewer_html(project_id: str, title: str, area_m2: float | None) -> str:
    template = SAMPLE_HTML_FILE.read_text(encoding="utf-8")
    rendered = (
        template.replace("__TITLE__", html.escape(title))
        .replace("__AREA__", f"{area_m2:g}" if area_m2 else "20")
    )
    dst_dir = get_storage_dir() / "results" / project_id
    dst_dir.mkdir(parents=True, exist_ok=True)
    (dst_dir / "room_3d.html").write_text(rendered, encoding="utf-8")
    return f"/storage/results/{project_id}/room_3d.html"


class MockReconstructionWorker(ReconstructionWorker):
    """Generates a standalone interactive room_3d.html preview when GPU worker is not connected."""

    async def run(
        self,
        job_id: str,
        project: dict[str, Any],
        files: list[dict[str, Any]],
    ) -> WorkerResult:
        area = project.get("area_m2") or 20.0
        asset_url = write_sample_viewer_html(project["id"], project["title"], area)
        return WorkerResult(
            status="done",
            result_type="viewer_html",
            asset_url=asset_url,
            asset_format="html",
            dimensions_summary=f"큰방 추정 약 3.6 × 3.9m · 전용 {area:g}㎡ (Mock 샘플)",
            stage_message="샘플 3D 뷰어(room_3d.html) 생성 완료",
        )
