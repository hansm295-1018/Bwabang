# Bwabang (봐방) — 시스템 아키텍처

> 직방·LH·SH 방 사진을 올리면 GPU PC의 VGGT가 단독 실행되는 `room_3d.html` 3D 방을 생성하고, 웹에서 임베디드 뷰어로 바로 걸어 다니며 크기를 체감·비교·공유하는 서비스

---

## 1. 전체 흐름

```mermaid
flowchart LR
    subgraph Front["웹 프론트 (React + Vite + TS)"]
        Home["매물 보관함 · 새 방 등록"]
        Upload["사진/평면도 업로드 · 진행률"]
        Iframe["임베디드 3D 뷰어\n(&lt;iframe src=room_3d.html /&gt;)\n+ 원본 사진 비교 · 링크 공유"]
    end

    subgraph Back["웹 백엔드 (FastAPI + SQLite)"]
        API["REST API + /storage 정적 서빙"]
        Queue["비동기 Job 큐\n(POST /api/jobs/claim)"]
        Callback["결과 수신\n(POST /api/jobs/{id}/callback)"]
        DB[("SQLite DB")]
    end

    subgraph GPU["GPU PC (외부 접속 차단 OK)"]
        Worker["vggt_worker_client.py\n① 3초 폴링 → ② 사진 다운로드\n③ VGGT 실행 → ④ room_3d.html 업로드"]
    end

    Home & Upload & Iframe <--> API
    API <--> DB
    API --> Queue
    Worker -->|역방향 HTTPS 폴링| Queue
    Worker -->|room_3d.html 업로드| Callback --> API
```

---

## 2. 핵심 API (13개)

| 그룹 | Method & Path | 역할 |
|---|---|---|
| **시스템** | `GET /api/health` | 서버 상태, `worker_mode`, `gpu_worker_online` 실시간 하트비트 |
| | `POST /api/demo/seed` | 샘플 20㎡ 방 + 인터랙티브 `room_3d.html` 1클릭 생성 |
| **방(매물)** | `GET /api/projects` | 매물 보관함 목록 |
| | `POST /api/projects` | 새 방 등록 (이름 · 유형 · 전용면적 · 메모) |
| | `GET /api/projects/{id}` | 방 상세 + 업로드 사진 + 임베디드 뷰어 URL (공유 링크 `/rooms/{id}` 겸용) |
| | `PATCH /api/projects/{id}` | 방 정보·치수 요약 수정 |
| | `POST /api/projects/{id}/result-html` | 미리 생성한 `room_3d.html` 직접 업로드 (데모 백업/즉시 프리뷰) |
| | `DELETE /api/projects/{id}` | 방 및 파일 삭제 |
| **파일** | `POST /api/projects/{id}/files` | 방 사진 다중 업로드 · 평면도 선택 업로드 |
| | `DELETE /api/projects/{id}/files/{file_id}` | 업로드 파일 삭제 |
| **VGGT Job** | `POST /api/projects/{id}/reconstruct` | 비동기 3D 생성 요청 → `job_id` 반환 |
| | `POST /api/jobs/claim` | GPU PC 역방향 폴링 (원자적 작업 수령) |
| | `GET /api/jobs/{id}` | 진행률·상태 폴링 |
| | `POST /api/jobs/{id}/callback` | GPU PC 진행률 보고 및 최종 `room_3d.html` 업로드 |
