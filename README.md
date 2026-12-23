# Bwabang (봐방)

직방·LH·SH 원룸 사진과 전용면적을 올리면, VGGT로 생성한 3D 방(`room_3d.html`)을 웹 임베디드 뷰어에서 바로 걸어 다니며 크기를 체감하고 링크로 공유하는 웹 서비스입니다.

## 구성
- `backend/` — FastAPI + SQLite + 사진/HTML 스토리지 + GPU 역방향 폴링 큐
- `frontend/` — React + Vite + TypeScript (매물 보관함, 사진 업로드, `<iframe />` 임베디드 3D 뷰어, 원본 사진 비교, 링크 공유)
- `worker_client/` — 외부 접속이 막힌 GPU PC에서 실행하는 역방향 폴링 클라이언트 ([worker_client/README.md](worker_client/README.md))

## 빠른 실행

### 1. 백엔드 (FastAPI)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```
- Swagger: `http://localhost:8000/docs`
- 테스트: `pytest` (`backend/` 폴더)

### 2. 프론트엔드 (React + Vite)
```powershell
cd frontend
npm install
npm run dev
```
- 접속: `http://localhost:5173` (`/api`, `/storage`는 `localhost:8000`으로 자동 프록시)

### 3. GPU PC 연결 (역방향 폴링)
1. `.env`에 `WORKER_MODE=pull_queue`, `AI_WORKER_API_KEY=<비밀키>` 설정
2. 백엔드 PC에서 `cloudflared tunnel --url http://127.0.0.1:8000` 실행
3. GPU PC에서 `worker_client/vggt_worker_client.py` 실행 ([가이드 참고](worker_client/README.md))

## 주의
- 3D 공간과 치수는 사진 기반 복원 참고용이며 실제 실측 치수와 다를 수 있습니다.
