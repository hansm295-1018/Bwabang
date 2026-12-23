import json
from pathlib import Path
from typing import Any
import httpx

from app.config import settings
from app.db import get_storage_dir
from app.workers.base import ALLOWED_3D_EXTENSIONS, ReconstructionWorker, WorkerResult, infer_result_type


class RemoteHttpWorker(ReconstructionWorker):
    """Bridge to an external GPU 3D/AI inference server running on another machine.

    Supports three response conventions from the remote computer:
      1) HTTP 202 JSON {remote_job_id} -> stays 'processing' until remote pushes /api/jobs/{job_id}/callback
      2) HTTP 200 JSON {scene_json?, asset_url?, asset_format?, result_type?}
      3) HTTP 200 binary 3D file stream (.glb/.gltf/.ply/.splat/.obj)
    """

    async def run(
        self,
        job_id: str,
        project: dict[str, Any],
        files: list[dict[str, Any]],
        preferred_result_type: str | None = None,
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
            "input_mode": project["input_mode"],
            "area_m2": project.get("area_m2"),
            "preferred_result_type": preferred_result_type,
            "callback_url": callback_url,
            "files": [
                {
                    "id": f["id"],
                    "file_kind": f["file_kind"],
                    "room_id": f.get("room_id"),
                    "room_label": f.get("room_label"),
                    "filename": f["original_filename"],
                    "public_url": f"{settings.public_base_url.rstrip('/')}{f['public_url']}",
                }
                for f in files
            ],
        }

        headers: dict[str, str] = {}
        if settings.ai_worker_api_key:
            headers["Authorization"] = f"Bearer {settings.ai_worker_api_key}"

        multipart_files = []
        opened_handles = []
        try:
            for f in files:
                p = Path(f["stored_path"])
                if p.exists():
                    fh = p.open("rb")
                    opened_handles.append(fh)
                    multipart_files.append(
                        ("files", (f["original_filename"], fh, f["content_type"]))
                    )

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
            for fh in opened_handles:
                fh.close()

        if res.status_code >= 400:
            return WorkerResult(
                status="failed",
                stage_message="외부 AI 워커 오류 응답",
                error_message=f"HTTP {res.status_code}: {res.text[:400]}",
            )

        content_type = res.headers.get("content-type", "").lower()

        # Case 1 & 2: JSON response
        if "application/json" in content_type:
            body = res.json()
            if res.status_code == 202 or body.get("status") in ("queued", "processing", "accepted"):
                return WorkerResult(
                    status="processing",
                    remote_job_id=body.get("remote_job_id") or body.get("job_id"),
                    stage_message=body.get("message") or "외부 GPU 서버에서 3D 복원 처리 중...",
                )
            scene_json = body.get("scene_json")
            asset_url = body.get("asset_url")
            asset_format = body.get("asset_format")
            result_type = body.get("result_type") or infer_result_type(asset_format, scene_json is not None)
            return WorkerResult(
                status="done",
                result_type=result_type,
                asset_url=asset_url,
                asset_format=asset_format,
                scene_json=scene_json,
                remote_job_id=body.get("remote_job_id"),
                stage_message="외부 AI 워커 3D 생성 완료",
            )

        # Case 3: Direct binary 3D asset response
        ext = ".glb"
        disp = res.headers.get("content-disposition", "")
        for candidate_ext in ALLOWED_3D_EXTENSIONS:
            if candidate_ext in disp.lower():
                ext = candidate_ext
                break
        dst_dir = get_storage_dir() / "results" / project["id"]
        dst_dir.mkdir(parents=True, exist_ok=True)
        dst_file = dst_dir / f"model{ext}"
        dst_file.write_bytes(res.content)

        asset_fmt = ext.lstrip(".")
        return WorkerResult(
            status="done",
            result_type=infer_result_type(asset_fmt, has_scene_json=False),
            asset_url=f"/storage/results/{project['id']}/model{ext}",
            asset_format=asset_fmt,
            stage_message="외부 AI 워커 3D 파일 수신 완료",
        )
