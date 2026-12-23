# GPU PC용 역방향 폴링 워커 가이드 (`worker_client/`)

GPU 컴퓨터(또는 Colab)에 **포트포워딩·방화벽 개방·고정 IP가 전혀 필요 없는** 연결 클라이언트입니다.  
GPU PC에서 이 스크립트 1개만 켜두면 웹 백엔드에 3초마다 접속해 새 작업을 받아가고, VGGT 실행이 끝난 `.glb` / `.ply` / `.splat` (또는 `scene.json`) 파일을 자동으로 웹 서버에 업로드합니다.

---

## 1. 백엔드 쪽 준비 (웹 담당자 PC)
1. `.env`에 아래 설정 후 FastAPI 실행:
   ```env
   WORKER_MODE=pull_queue
   AI_WORKER_API_KEY=원하는_공유_비밀키
   ```
2. GPU PC가 외부 네트워크에 있다면 백엔드 포트(8000)만 터널링으로 공개:
   ```powershell
   cloudflared tunnel --url http://localhost:8000
   ```
   → 발급된 `https://xxxx.trycloudflare.com` 주소를 3D 담당 팀원에게 전달.

---

## 2. GPU PC 쪽 실행 (3D/VGGT 담당자)
```bash
pip install httpx
```

### A. 먼저 연결 테스트 (VGGT 없이 10초 확인)
```bash
python vggt_worker_client.py \
  --server https://xxxx.trycloudflare.com \
  --api-key 원하는_공유_비밀키 \
  --dry-run
```
- 웹 홈 화면 상단에 **`🟢 GPU 워커 온라인`** 배지가 뜨면 연결 성공!

### B. 실제 VGGT 스크립트 연결
`--cmd`에 본인의 VGGT 추론 명령을 넣기만 하면 됩니다.

```bash
python vggt_worker_client.py \
  --server https://xxxx.trycloudflare.com \
  --api-key 원하는_공유_비밀키 \
  --cmd "python run_vggt.py --input_dir {photos_dir} --output_glb {output_glb}"
```

### `--cmd`에서 쓸 수 있는 자동 치환 변수
| 변수 | 내용 |
|---|---|
| `{photos_dir}` | 다운로드된 실내 사진들이 들어 있는 폴더 경로 |
| `{floorplan_dir}` | 다운로드된 평면도 이미지가 들어 있는 폴더 경로 |
| `{input_dir}` | 전체 입력 폴더 (`job_meta.json` 포함) |
| `{output_dir}` | 결과물을 저장할 폴더 (`.glb`/`.gltf`/`.ply`/`.splat`/`.obj` 중 무엇이든 자동 인식 업로드) |
| `{output_glb}` | `{output_dir}/model.glb` 경로 |
| `{output_scene}` | `{output_dir}/scene.json` 경로 (평면도 구조 JSON 함께 반환 시) |
| `{area_m2}` | 사용자가 입력한 전용면적 숫자 |
