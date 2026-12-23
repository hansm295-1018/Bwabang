# GPU PC용 역방향 폴링 워커 가이드 (`worker_client/`)

GPU 컴퓨터에 **포트포워딩·방화벽 개방·고정 IP가 전혀 필요 없는** 연결 클라이언트입니다.  
GPU PC에서 이 스크립트 1개만 켜두면 웹 백엔드에 3초마다 접속해 새 작업을 받아가고, VGGT가 생성한 **`room_3d.html`**을 웹 서버로 자동 업로드해 임베디드 뷰어에 바로 띄워줍니다.

---

## 1. 웹 백엔드 PC 준비
1. `.env` 설정 후 FastAPI 실행:
   ```env
   WORKER_MODE=pull_queue
   AI_WORKER_API_KEY=팀원끼리_정할_비밀키
   ```
2. 터널 공개:
   ```powershell
   cloudflared tunnel --url http://127.0.0.1:8000
   ```
   → 발급된 `https://xxxx.trycloudflare.com` 주소를 GPU 팀원에게 전달.

---

## 2. GPU PC (3D / VGGT 담당자) 실행
```bash
pip install httpx
```

### A. 이미 만들어 둔 `room_3d.html`로 10초 왕복 테스트
```bash
python vggt_worker_client.py \
  --server https://xxxx.trycloudflare.com \
  --api-key 팀원끼리_정할_비밀키 \
  --dry-run \
  --dry-run-html "C:\Users\hsc06\Projects\room-3d\room_3d\room_3d.html"
```
- 웹 홈 상단에 **`🟢 GPU 워커 온라인`**이 뜨고, 사진 올려서 생성 누르면 바로 임베디드 뷰어에 뜹니다!

### B. 실제 VGGT 스크립트 연결
```bash
python vggt_worker_client.py \
  --server https://xxxx.trycloudflare.com \
  --api-key 팀원끼리_정할_비밀키 \
  --cmd "python run_vggt.py --input_dir {photos_dir} --area {area_m2} --output_html {output_html}"
```

### `--cmd` 자동 치환 변수
| 변수 | 내용 |
|---|---|
| `{photos_dir}` | 다운로드된 실내 사진 폴더 |
| `{floorplan_dir}` | 다운로드된 평면도 폴더 (선택 업로드 시) |
| `{input_dir}` | 전체 입력 폴더 (`job_meta.json` 포함) |
| `{output_dir}` | 출력 폴더 (`.html` 파일이 생성되면 자동 감지해 업로드) |
| `{output_html}` | `{output_dir}/room_3d.html` 경로 |
| `{area_m2}` | 사용자가 입력한 전용면적 숫자 (예: `20`) |
