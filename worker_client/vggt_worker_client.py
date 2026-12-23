"""Reverse-polling GPU worker client for Bwabang (VGGT -> room_3d.html).

Runs on the GPU PC (or Colab) behind NAT/firewall with NO incoming ports required.
Polls POST /api/jobs/claim, downloads uploaded photos/floorplan, runs the 3D teammate's
VGGT script to generate a standalone room_3d.html, and uploads it back to
POST /api/jobs/{job_id}/callback.

Quick test with an existing room_3d.html (no GPU run needed):
    python vggt_worker_client.py --server https://<tunnel-url> --api-key <key> \
        --dry-run --dry-run-html path/to/room_3d.html

Real VGGT execution:
    python vggt_worker_client.py --server https://<tunnel-url> --api-key <key> \
        --cmd "python run_vggt.py --input_dir {photos_dir} --area {area_m2} --output_html {output_html}"
"""

import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import httpx

SUPPORTED_OUTPUT_EXTS = (".html", ".htm", ".glb", ".gltf", ".splat", ".spz", ".ply", ".obj")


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
    dry_run_html: Path | None,
) -> tuple[Path, str | None]:
    """Run VGGT script and return (output_html_or_3d_path, optional_dimensions_summary)."""
    output_html = output_dir / "room_3d.html"
    output_glb = output_dir / "model.glb"
    meta_out = output_dir / "result_meta.json"

    if dry_run:
        time.sleep(1.5)
        if dry_run_html and dry_run_html.exists():
            shutil.copy2(dry_run_html, output_html)
        else:
            output_html.write_text(
                f"<!doctype html><html lang='ko'><body style='font-family:sans-serif;padding:32px;'>"
                f"<h2>{job['title']} (DRY-RUN)</h2><p>GPU 워커 연결 테스트 성공! 실제 --cmd를 연결하면 여기에 VGGT 3D 방이 표시됩니다.</p>"
                f"</body></html>",
                encoding="utf-8",
            )
        return output_html, f"전용 {job.get('area_m2') or 20}㎡ (DRY-RUN)"

    if cmd_template:
        floorplan_dir = input_dir / "floorplan"
        photos_dir = input_dir / "photos"
        formatted = cmd_template.format(
            input_dir=str(input_dir),
            floorplan_dir=str(floorplan_dir),
            photos_dir=str(photos_dir),
            output_dir=str(output_dir),
            output_html=str(output_html),
            output_glb=str(output_glb),
            area_m2=job.get("area_m2") or 20,
            project_id=job["project_id"],
            job_id=job["job_id"],
        )
        print(f"[RUN] {formatted}")
        proc = subprocess.run(formatted, shell=True, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"VGGT 커맨드가 종료 코드 {proc.returncode}로 실패했습니다.")

        found_file: Path | None = None
        for ext in SUPPORTED_OUTPUT_EXTS:
            candidates = sorted(output_dir.glob(f"*{ext}"))
            if candidates:
                found_file = candidates[0]
                break
        if found_file is None:
            raise RuntimeError(f"출력 폴더({output_dir})에 room_3d.html(또는 3D 파일)이 생성되지 않았습니다.")

        dims: str | None = None
        if meta_out.exists():
            try:
                dims = json.loads(meta_out.read_text(encoding="utf-8")).get("dimensions_summary")
            except Exception:
                pass
        return found_file, dims

    raise RuntimeError("실행할 VGGT 명령(--cmd)이 지정되지 않았습니다. 연결 테스트는 --dry-run을 사용하세요.")


def process_job(
    client: httpx.Client,
    server: str,
    headers: dict[str, str],
    job: dict,
    cmd_template: str | None,
    dry_run: bool,
    dry_run_html: Path | None,
) -> None:
    job_id = job["job_id"]
    callback_url = job["callback_url"]
    print(f"\n[JOB] Claimed {job_id} (project={job['project_id']}, files={len(job['files'])})")

    with tempfile.TemporaryDirectory(prefix=f"bwabang_{job_id}_") as tmp:
        root = Path(tmp)
        input_dir = root / "inputs"
        floorplan_dir = input_dir / "floorplan"
        photos_dir = input_dir / "photos"
        output_dir = root / "outputs"
        floorplan_dir.mkdir(parents=True, exist_ok=True)
        photos_dir.mkdir(parents=True, exist_ok=True)
        output_dir.mkdir(parents=True, exist_ok=True)

        (input_dir / "job_meta.json").write_text(json.dumps(job, ensure_ascii=False, indent=2), encoding="utf-8")

        report_progress(client, server, callback_url, headers, 25, "GPU PC로 방 사진 다운로드 중...")
        for idx, fref in enumerate(job["files"], start=1):
            res = client.get(f"{server}{fref['download_url']}", headers=headers, timeout=60.0)
            res.raise_for_status()
            target_dir = floorplan_dir if fref["file_kind"] == "floorplan" else photos_dir
            safe_name = f"{idx:02d}_{Path(fref['filename']).name}"
            (target_dir / safe_name).write_bytes(res.content)
            if fref["file_kind"] == "room_photo":
                (input_dir / safe_name).write_bytes(res.content)

        report_progress(client, server, callback_url, headers, 45, "VGGT 3D 방(room_3d.html) 생성 중...")
        result_file, dims = run_vggt_hook(
            job=job,
            input_dir=input_dir,
            output_dir=output_dir,
            cmd_template=cmd_template,
            dry_run=dry_run,
            dry_run_html=dry_run_html,
        )

        report_progress(client, server, callback_url, headers, 85, f"{result_file.name} 웹 서버로 업로드 중...")
        form_data: dict[str, str] = {
            "status": "done",
            "progress": "100",
            "stage_message": "VGGT 3D 방 생성 완료",
        }
        if dims:
            form_data["dimensions_summary"] = dims

        mime = "text/html" if result_file.suffix.lower() in (".html", ".htm") else "application/octet-stream"
        with result_file.open("rb") as fh:
            res = client.post(
                f"{server}{callback_url}",
                headers=headers,
                data=form_data,
                files={"model_file": (result_file.name, fh, mime)},
                timeout=180.0,
            )
            res.raise_for_status()
            print(f"[DONE] Uploaded {result_file.name} -> {res.json().get('asset_url')}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Bwabang reverse-polling GPU worker client (VGGT -> room_3d.html)")
    parser.add_argument("--server", required=True, help="웹 백엔드 주소 (예: https://xxx.trycloudflare.com)")
    parser.add_argument("--worker-id", default="vggt-gpu-1", help="워커 식별 이름")
    parser.add_argument("--api-key", default="", help="백엔드 .env의 AI_WORKER_API_KEY")
    parser.add_argument("--poll-sec", type=float, default=3.0, help="폴링 주기(초)")
    parser.add_argument("--cmd", default="", help="VGGT 실행 커맨드 (예: 'python run_vggt.py --input_dir {photos_dir} --output_html {output_html}')")
    parser.add_argument("--dry-run", action="store_true", help="VGGT 없이 연결·HTML 업로드 테스트")
    parser.add_argument("--dry-run-html", default="", help="--dry-run 시 업로드할 기존 room_3d.html 경로")
    args = parser.parse_args()

    server = args.server.rstrip("/")
    headers = build_headers(args.api_key)
    dry_html = Path(args.dry_run_html) if args.dry_run_html else None

    print(f"[START] GPU Worker '{args.worker_id}' polling {server}/api/jobs/claim every {args.poll_sec}s")
    if args.dry_run:
        print(f"[MODE] DRY-RUN (sample={dry_html or 'built-in'})")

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
                            dry_run_html=dry_html,
                        )
                    except Exception as exc:
                        print(f"[ERROR] Job {job['job_id']} failed: {exc}")
                        report_failure(client, server, job["callback_url"], headers, str(exc))
                    continue
            except KeyboardInterrupt:
                print("\n[STOP] Worker terminated.")
                break
            except Exception as exc:
                print(f"[WARN] Poll failed ({exc}); retrying in {args.poll_sec}s...")

            time.sleep(args.poll_sec)


if __name__ == "__main__":
    main()
