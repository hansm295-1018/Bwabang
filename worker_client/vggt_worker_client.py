"""Reverse-polling GPU worker client for VGGT / 3D reconstruction.

Runs on the GPU PC (or Google Colab) behind NAT/firewall with NO incoming ports needed.
It polls the web backend (POST /api/jobs/claim), downloads uploaded images,
runs the 3D teammate's command or Python hook, and uploads the resulting 3D file
(.glb/.gltf/.ply/.splat/.obj) and/or scene.json back to POST /api/jobs/{job_id}/callback.

Quick test (dry-run, no GPU needed):
    python vggt_worker_client.py --server https://<backend-url> --dry-run

Real VGGT CLI hook:
    python vggt_worker_client.py --server https://<backend-url> \
        --cmd "python run_vggt.py --input_dir {input_dir} --output_glb {output_glb}"
"""

import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import httpx

SUPPORTED_3D_EXTS = (".glb", ".gltf", ".splat", ".spz", ".ply", ".obj")


def build_headers(api_key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {api_key}"} if api_key else {}


def report_progress(
    client: httpx.Client,
    server: str,
    callback_url: str,
    headers: dict[str, str],
    progress: int,
    message: str,
) -> None:
    try:
        client.post(
            f"{server}{callback_url}",
            headers=headers,
            data={"status": "processing", "progress": str(progress), "stage_message": message},
            timeout=15.0,
        )
    except httpx.HTTPError:
        pass


def report_failure(
    client: httpx.Client,
    server: str,
    callback_url: str,
    headers: dict[str, str],
    error_message: str,
) -> None:
    try:
        client.post(
            f"{server}{callback_url}",
            headers=headers,
            data={
                "status": "failed",
                "stage_message": "GPU 워커 처리 중 오류 발생",
                "error_message": error_message[:500],
            },
            timeout=15.0,
        )
    except httpx.HTTPError as exc:
        print(f"[WARN] failed to send failure callback: {exc}")


def run_vggt_hook(
    job: dict,
    input_dir: Path,
    output_dir: Path,
    cmd_template: str | None,
    dry_run: bool,
    dry_run_sample_glb: Path | None,
) -> tuple[Path | None, Path | None]:
    """Run VGGT / 3D reconstruction and return (model_file_path, scene_json_path).

    Teammates can either pass --cmd on the CLI OR directly edit this function.
    """
    output_glb = output_dir / "model.glb"
    output_scene = output_dir / "scene.json"

    if dry_run:
        time.sleep(1.5)
        if dry_run_sample_glb and dry_run_sample_glb.exists():
            shutil.copy2(dry_run_sample_glb, output_glb)
        else:
            output_glb.write_bytes(b"glTF_DRY_RUN_PLACEHOLDER")
        return output_glb, None

    if cmd_template:
        floorplan_dir = input_dir / "floorplan"
        photos_dir = input_dir / "photos"
        formatted = cmd_template.format(
            input_dir=str(input_dir),
            floorplan_dir=str(floorplan_dir),
            photos_dir=str(photos_dir),
            output_dir=str(output_dir),
            output_glb=str(output_glb),
            output_scene=str(output_scene),
            area_m2=job.get("area_m2") or "",
            project_id=job["project_id"],
            job_id=job["job_id"],
        )
        print(f"[RUN] {formatted}")
        proc = subprocess.run(formatted, shell=True, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"3D 추론 커맨드가 종료 코드 {proc.returncode}로 실패했습니다.")

        model_file: Path | None = None
        for ext in SUPPORTED_3D_EXTS:
            found = sorted(output_dir.glob(f"*{ext}"))
            if found:
                model_file = found[0]
                break
        scene_file = output_scene if output_scene.exists() else None
        if model_file is None and scene_file is None:
            raise RuntimeError(f"출력 폴더({output_dir})에 3D 파일({SUPPORTED_3D_EXTS}) 또는 scene.json이 생성되지 않았습니다.")
        return model_file, scene_file

    raise RuntimeError(
        "실행할 VGGT 명령(--cmd)이 지정되지 않았습니다. 테스트하려면 --dry-run을 붙이세요."
    )


def process_job(
    client: httpx.Client,
    server: str,
    headers: dict[str, str],
    job: dict,
    cmd_template: str | None,
    dry_run: bool,
    dry_run_sample_glb: Path | None,
) -> None:
    job_id = job["job_id"]
    callback_url = job["callback_url"]
    print(f"\n[JOB] Claimed {job_id} (project={job['project_id']}, files={len(job['files'])})")

    with tempfile.TemporaryDirectory(prefix=f"jachi_{job_id}_") as tmp:
        root = Path(tmp)
        input_dir = root / "inputs"
        floorplan_dir = input_dir / "floorplan"
        photos_dir = input_dir / "photos"
        output_dir = root / "outputs"
        floorplan_dir.mkdir(parents=True, exist_ok=True)
        photos_dir.mkdir(parents=True, exist_ok=True)
        output_dir.mkdir(parents=True, exist_ok=True)

        # Save job metadata so external scripts can inspect area_m2, room labels, etc.
        (input_dir / "job_meta.json").write_text(
            json.dumps(job, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        # 1) Download all uploaded files from backend
        report_progress(client, server, callback_url, headers, 25, "GPU 워커로 사진 다운로드 중...")
        for idx, fref in enumerate(job["files"], start=1):
            dl_url = f"{server}{fref['download_url']}"
            res = client.get(dl_url, headers=headers, timeout=60.0)
            res.raise_for_status()
            target_dir = floorplan_dir if fref["file_kind"] == "floorplan" else photos_dir
            safe_name = f"{idx:02d}_{Path(fref['filename']).name}"
            (target_dir / safe_name).write_bytes(res.content)
            # Also mirror into flat input_dir/ for scripts expecting a single folder of images
            if fref["file_kind"] == "room_photo":
                (input_dir / safe_name).write_bytes(res.content)

        # 2) Run VGGT / 3D reconstruction
        report_progress(client, server, callback_url, headers, 45, "VGGT 3D 복원 계산 중...")
        model_file, scene_file = run_vggt_hook(
            job=job,
            input_dir=input_dir,
            output_dir=output_dir,
            cmd_template=cmd_template,
            dry_run=dry_run,
            dry_run_sample_glb=dry_run_sample_glb,
        )

        # 3) Push results back to backend callback
        report_progress(client, server, callback_url, headers, 85, "3D 결과 파일 웹 서버로 업로드 중...")
        form_data: dict[str, str] = {
            "status": "done",
            "progress": "100",
            "stage_message": "VGGT 3D 복원 완료",
        }
        if scene_file and scene_file.exists():
            form_data["scene_json"] = scene_file.read_text(encoding="utf-8")

        files_param = None
        fh = None
        try:
            if model_file and model_file.exists():
                fh = model_file.open("rb")
                files_param = {"model_file": (model_file.name, fh, "application/octet-stream")}
            res = client.post(
                f"{server}{callback_url}",
                headers=headers,
                data=form_data,
                files=files_param,
                timeout=180.0,
            )
            res.raise_for_status()
            print(f"[DONE] Uploaded result for {job_id} -> {res.json().get('asset_url') or 'scene_json'}")
        finally:
            if fh is not None:
                fh.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Reverse-polling GPU 3D worker client")
    parser.add_argument("--server", required=True, help="웹 백엔드 주소 (예: https://xxx.trycloudflare.com 또는 http://localhost:8000)")
    parser.add_argument("--worker-id", default="vggt-gpu-1", help="워커 식별 이름")
    parser.add_argument("--api-key", default="", help="백엔드 .env의 AI_WORKER_API_KEY (설정 시)")
    parser.add_argument("--poll-sec", type=float, default=3.0, help="폴링 주기(초)")
    parser.add_argument("--cmd", default="", help="실행할 VGGT 커맨드 템플릿 (예: 'python run_vggt.py --input_dir {photos_dir} --output_glb {output_glb}')")
    parser.add_argument("--dry-run", action="store_true", help="VGGT 없이 연결·업로드 흐름만 테스트")
    parser.add_argument("--dry-run-glb", default="", help="--dry-run 시 반환할 샘플 .glb 경로 (선택)")
    args = parser.parse_args()

    server = args.server.rstrip("/")
    headers = build_headers(args.api_key)
    sample_glb = Path(args.dry_run_glb) if args.dry_run_glb else None

    print(f"[START] GPU Worker '{args.worker_id}' polling {server}/api/jobs/claim every {args.poll_sec}s")
    if args.dry_run:
        print("[MODE] DRY-RUN (테스트용 더미/샘플 .glb 반환)")

    with httpx.Client() as client:
        while True:
            try:
                res = client.post(
                    f"{server}/api/jobs/claim",
                    headers=headers,
                    json={"worker_id": args.worker_id},
                    timeout=15.0,
                )
                res.raise_for_status()
                job = res.json().get("job")
                if job:
                    try:
                        process_job(
                            client=client,
                            server=server,
                            headers=headers,
                            job=job,
                            cmd_template=args.cmd or None,
                            dry_run=args.dry_run,
                            dry_run_sample_glb=sample_glb,
                        )
                    except Exception as exc:
                        print(f"[ERROR] Job {job['job_id']} failed: {exc}")
                        report_failure(client, server, job["callback_url"], headers, str(exc))
                    continue
            except KeyboardInterrupt:
                print("\n[STOP] Worker terminated by user.")
                break
            except Exception as exc:
                print(f"[WARN] Poll failed ({exc}); retrying in {args.poll_sec}s...")

            time.sleep(args.poll_sec)


if __name__ == "__main__":
    main()
