# 평면도와 사진으로 보는 3D 집 (가제)

평면도와 실내 사진을 올리면 3D 공간으로 만들어 방의 실제 크기와 가구 배치를 미리 체감할 수 있는 웹 서비스입니다.

## 역할 분담
- **웹 백엔드 (`backend/`):** FastAPI + SQLite + 파일 스토리지 + 비동기 3D 워커 브릿지 (포맷 무관: JSON / `.glb` / `.gltf` / `.ply` / `.splat` 전부 수용)
- **웹 프론트엔드 (`frontend/`):** React + Vite + TypeScript + Three.js 3D 뷰어 (추후 연결)
- **AI / 3D 워커 (별도 GPU 서버):** 평면도 인식(벽·문·창문·방), 실내 사진 색상 추출, 사진 기반 3D 복원

## 빠른 실행

### 1. 백엔드 (FastAPI)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
- Swagger API 문서: `http://localhost:8000/docs`
- 테스트 실행: `pytest` (`backend/` 폴더에서)

### 2. 프론트엔드 (React + Vite)
```powershell
cd frontend
npm install
npm run dev
```
- 접속 주소: `http://localhost:5173` (`/api`, `/storage` 요청은 자동으로 `localhost:8000`으로 프록시)
- 3D 뷰어 연결 위치: `frontend/src/components/RoomViewerSlot.tsx`

## 참고
- 3D 워커가 아직 연결되지 않은 상태에서는 `WORKER_MODE=mock`으로 동작하며, 데모용 평면도 구조 JSON과(존재 시) 샘플 `.glb`를 반환합니다.
- 모든 치수와 3D 결과물은 참고용이며 실제 실측 치수와 다를 수 있습니다.
