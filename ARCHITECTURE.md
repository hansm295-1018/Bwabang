# 평면도와 사진으로 보는 3D 집 — 웹 백엔드 & 연동 아키텍처

- 작성일: 2026-12-23
- 원칙: **3D 출력 포맷(JSON / `.glb` / `.ply` / `.splat`)과 외부 AI 컴퓨터 방식이 미정인 상태에서도 웹 백엔드·프론트가 먼저 개발을 끝낼 수 있는 어댑터 구조**

---

## 1. 3파트 역할 경계

```mermaid
flowchart LR
    subgraph Frontend["웹 프론트엔드 (React + Vite + TS)"]
        UI["업로드 · 2D 보정 · 보관함"]
        Viewer["3D 뷰어 (추후 연결)\n걷기 · 가구 배치 · 충돌 · 광각↔실제눈"]
    end

    subgraph Backend["웹 백엔드 (FastAPI + SQLite) — 3D 코드 0줄"]
        API["REST API Routers"]
        Jobs["비동기 Job 큐\n(queued → processing → done)"]
        Adapter["Worker Adapter\n(mock | http_remote | push callback)"]
        Files["로컬 파일 스토리지\n(/storage 정적 서빙)"]
        DB[("SQLite DB")]
    end

    subgraph Worker["AI / 3D 워커 (별도 GPU 컴퓨터)"]
        AI["평면도 인식 · 사진 색 추출 · 3D 복원\n출력: scene_json 또는 .glb/.ply/.splat"]
    end

    UI <--> API
    Viewer <--> API
    Viewer <-- "3D 파일 / 사진 다운로드" --> Files
    API <--> DB
    API --> Jobs --> Adapter
    Adapter <-->|HTTP 추론 또는 Callback Push| AI
```

---

## 2. 포맷 무관(Format-Agnostic) 결과 모델

3D 팀원이 최종적으로 어떤 출력 포맷을 고르든 **DB와 API를 수정할 필요가 없도록** 프로젝트 결과 필드를 3개로 분리합니다.

| 필드 | 가능한 값 | 설명 |
|---|---|---|
| `result_type` | `none` / `floorplan_json` / `mesh_glb` / `splat` / `pointcloud_ply` / `hybrid` | 프론트 뷰어가 어떤 로더를 쓸지 결정 |
| `asset_url` | `/storage/results/{project_id}/model.{ext}` 또는 `null` | `.glb`, `.gltf`, `.ply`, `.splat`, `.obj` 등 바이너리 3D 파일 정적 URL |
| `scene_json` | 벽·문·창문·방·바닥/벽 색 구조 JSON 또는 `null` | 평면도 기반 3D 생성 및 2D 수정·스케일 보정 데이터 |

---

## 3. 외부 AI/3D 컴퓨터 연동 3가지 모드 (전부 지원)

1. **`WORKER_MODE=pull_queue` (권장 — 외부 접속 막힌 GPU PC용 역방향 폴링):**
   - GPU PC가 `worker_client/vggt_worker_client.py`를 켜고 3초마다 `POST /api/jobs/claim`으로 작업을 가져감 → 사진 다운로드 → VGGT 실행 → `POST /api/jobs/{job_id}/callback`으로 `.glb`/`.ply`/`.splat`·`scene_json` 업로드.
   - GPU PC에 포트포워딩·방화벽 해제·고정 IP가 전혀 필요 없으며, `GET /api/health`에서 실시간 `gpu_worker_online` 상태를 표시.
2. **`WORKER_MODE=mock` (로컬 단독 개발용):**
   - 다른 컴퓨터 없이 로컬에서 즉시 3D 생성 흐름 테스트 가능.
3. **`WORKER_MODE=http_remote` (공개 GPU 서버 직접 호출용):**
   - GPU 서버가 공개 URL을 가질 때 `.env`에 `AI_WORKER_URL`을 넣어 직접 추론 요청.

---

## 4. 백엔드 디렉터리 구조

```text
backend/
├── requirements.txt
├── pytest.ini
├── tests/
│   └── test_api.py
└── app/
    ├── main.py              # FastAPI 진입점, CORS, /storage 정적 마운트, 데모 시드
    ├── config.py            # .env 설정 (WORKER_MODE, AI_WORKER_URL 등)
    ├── db.py                # SQLite 4개 테이블 초기화 및 커넥션
    ├── schemas.py           # Pydantic 입출력 계약 (frontend/src/types/api.ts와 1:1)
    ├── routers/
    │   ├── projects.py      # 프로젝트 CRUD, 2D 보정 scene_json 저장, 공유 조회
    │   ├── uploads.py       # 평면도·실내 사진 다중 업로드, 방 연결 수정
    │   ├── jobs.py          # 비동기 복원 시작, 상태 폴링, AI 워커 결과 콜백
    │   └── furniture.py     # 실측 가구 프리셋 조회, 배치 가구 저장/조회
    ├── workers/
    │   ├── base.py          # ReconstructionWorker 인터페이스
    │   ├── mock_worker.py   # 개발·데모용 Mock 워커
    │   └── remote_worker.py # 별도 GPU 컴퓨터 HTTP 연동 워커
    └── data/
        ├── furniture_presets.json  # 한국 표준 실측 가구 (cm)
        └── sample_scene_20m2.json  # 샘플 20㎡ 원룸 구조 JSON
```

---

## 5. REST API 계약 요약 (16개 엔드포인트)

| 그룹 | Method & Path | 역할 |
|---|---|---|
| **시스템** | `GET /api/health` | 서버 상태 및 현재 워커 모드 확인 |
| | `POST /api/demo/seed` | 시연용 샘플 방 프로젝트 생성 |
| **프로젝트** | `GET /api/projects` | 생성한 방 프로젝트 목록 조회 |
| | `POST /api/projects` | 새 방 프로젝트 생성 (제목·전용면적·입력모드) |
| | `GET /api/projects/{id}` | 프로젝트 전체 상세 (파일+최신Job+scene_json+asset_url+배치가구) — 공유 링크 겸용 |
| | `PATCH /api/projects/{id}` | 제목·전용면적·기준 벽 길이/스케일 보정 저장 |
| | `PUT /api/projects/{id}/scene` | 2D 보정 결과(`scene_json`) 저장 |
| | `DELETE /api/projects/{id}` | 프로젝트 및 업로드 파일 삭제 |
| **파일** | `POST /api/projects/{id}/files` | 평면도 또는 실내 사진 다중 업로드 (`multipart/form-data`) |
| | `PATCH /api/projects/{id}/files/{file_id}` | 사진 ↔ 방 연결(`room_id`, `room_label`) 및 색상 수정 |
| | `DELETE /api/projects/{id}/files/{file_id}` | 파일 삭제 |
| **3D Job** | `POST /api/projects/{id}/reconstruct` | 비동기 3D 생성 요청 → 즉시 `job_id` 반환 |
| | `GET /api/jobs/{job_id}` | 생성 진행률·상태 폴링 |
| | `POST /api/jobs/{job_id}/callback` | 외부 AI/3D 컴퓨터가 결과 파일(`.glb`/`.ply`/`.splat`) 또는 `scene_json` 제출 |
| **가구** | `GET /api/furniture/presets` | 실측 가구 프리셋 목록 (싱글/퀸 침대, 책상, 옷장, 170cm 사람 등) |
| | `PUT /api/projects/{id}/furniture` | 뷰어에서 배치한 가구 목록 일괄 저장 |
