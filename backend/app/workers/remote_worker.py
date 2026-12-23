import json
from pathlib import Path
from typing import Any
import httpx

from app.config import settings
from app.db import get_storage_dir
from app.workers.base import ALLOWED_RESULT_EXTENSIONS, ReconstructionWorker, WorkerResult, infer_result_type


class RemoteHttpWorker(ReconstructionWorker):
    """Direct HTTP bridge when the GPU server has a reachable URL."""

    async def run(
        self,
        job_id: str,
        project: dict[str, Any],
        files: list[dict[str, Any]],
    ) -> WorkerResult:
        if not settings.ai_worker_url:
            return WorkerResult(
                status="failed",
                stage_message="외부 AI 워커 URL 미설정",
                error_message="AI_WORKER_URL이 .env에 설정되어 있지 않습니다.",
            )

        endpoint = f"{settings.ai_worker_url.rstrip('/')}/reconstruct"
        callback_url = f"{settings.public_base_url.rstrip('/')}/api/jobs/{job_id}/callback"
        meta = {
            "job_id": job_id,
            "project_id": project["id"],
            "title": project["title"],
            "room_type": project.get("room_type", "오픈형 원룸"),
            "input_mode": project["input_mode"],
            "area_m2": project.get("area_m2"),
            "callback_url": callback_url,
        }

        headers: dict[str, str] = {}
        if settings.ai_worker_api_key:
            headers["Authorization"] = f"Bearer {settings.ai_worker_api_key}"

        multipart_files = []
        opened = []
        try:
            for f in files:
                p = Path(f["stored_path"])
                if p.exists():
                    fh = p.open("rb")
                    opened.append(fh)
                    multipart_files.append(("files", (f["original_filename"], fh, f["content_type"])))

            async with httpx.AsyncClient(timeout=settings.ai_worker_timeout_sec) as client:
                res = await client.post(
                    endpoint,
                    headers=headers,
                    data={"metadata": json.dumps(meta, ensure_ascii=False)},
                    files=multipart_files or None,
                )
        except httpx.HTTPError as exc:
            return WorkerResult(
                status="failed",
                stage_message="외부 AI 워커 통신 실패",
                error_message=f"외부 AI 서버({endpoint}) 요청 실패: {exc}",
            )
        finally:
            for fh in opened:
                fh.close()

        if res.status_code >= 400:
            return WorkerResult(
                status="failed",
                stage_message="외부 AI 워커 오류",
                error_message=f"HTTP {res.status_code}: {res.text[:400]}",
            )

        ctype = res.headers.get("content-type", "").lower()
        if "application/json" in ctype:
            body = res.json()
            if res.status_code == 202 or body.get("status") in ("queued", "processing", "accepted"):
                return WorkerResult(
                    status="processing",
                    remote_job_id=body.get("remote_job_id") or body.get("job_id"),
                    stage_message=body.get("message") or "외부 GPU 서버에서 VGGT 3D 복원 중...",
                )
            asset_url = body.get("asset_url")
            asset_fmt = body.get("asset_format") or "html"
            return WorkerResult(
                status="done",
                result_type=body.get("result_type") or infer_result_type(asset_fmt),
                asset_url=asset_url,
                asset_format=asset_fmt,
                dimensions_summary=body.get("dimensions_summary"),
                stage_message="외부 AI 워커 3D 생성 완료",
            )

        ext = ".html" if "text/html" in ctype else ".glb"
        disp = res.headers.get("content-disposition", "").lower()
        for candidate in ALLOWED_RESULT_EXTENSIONS:
            if candidate in disp:
                ext = candidate
                break

        filename = "room_3d.html" if ext in (".html", ".htm") else f"model{ext}"
        dst_dir = get_storage_dir() / "results" / project["id"]
        dst_dir.mkdir(parents=True, exist_ok=True)
        (dst_dir / filename).write_bytes(res.content)
        asset_fmt = "html" if ext in (".html", ".htm") else ext.lstrip(".")
        return WorkerResult(
            status="done",
            result_type=infer_result_type(asset_fmt),
            asset_url=f"/storage/results/{project['id']}/{filename}",
            asset_format=asset_fmt,
            stage_message="외부 AI 워커 3D 결과 수신 완료",
        )
