# 3D / VGGT 담당자 연동 행동강령 (GPU PC용)

> 이 문서는 **GPU PC에서 VGGT로 `room_3d.html`을 생성하는 3D 담당자**가 웹 서버(Bwabang)와 연결하기 위해 따라 하는 실행 매뉴얼입니다.

---

## 0. 핵심 원리 (3줄 요약)
1. **GPU PC는 포트포워딩·방화벽 해제·터널 설치가 전혀 필요 없습니다.** (인터넷만 되면 OK)
2. GPU PC에서 `vggt_worker_client.py`만 켜두면 3초마다 웹 서버에 새 방 요청이 있는지 물어봅니다.
3. 요청이 오면 **사진을 자동 다운로드 → VGGT 실행 → 완성된 `room_3d.html` 자동 업로드**까지 전부 처리됩니다.

---

## 1. 사전 준비 (최초 1회)

### 1-1. 레포 받기 및 패키지 설치
```bash
git clone https://github.com/hansm295-1018/Bwabang.git
cd Bwabang/worker_client
pip install httpx
```
*(이미 클론했다면 `git pull`만 실행)*

### 1-2. 웹 담당자에게 받을 값 2가지
- **서버 주소:** `https://xxxx-xxxx.trycloudflare.com`
- **공유 비밀키 (`API_KEY`):** 예) `bwabang1234`

---

## 2. 1단계: 10초 연결 테스트 (VGGT 연결 전 필수)

이미 만들어 둔 `room_3d.html` 파일로 **통신이 뚫리는지부터** 확인합니다.

### Windows (PowerShell)
```powershell
python vggt_worker_client.py `
  --server https://여기에_받은_터널주소 `
  --api-key 여기에_받은_비밀키 `
  --dry-run `
  --dry-run-html "C:\Users\hsc06\Projects\room-3d\room_3d\room_3d.html"
```

### Mac / Linux / Colab
```bash
python vggt_worker_client.py \
  --server https://여기에_받은_터널주소 \
  --api-key 여기에_받은_비밀키 \
  --dry-run \
  --dry-run-html "/경로/room_3d.html"
```

### 성공 확인 기준
1. GPU PC 콘솔에 `[START] GPU Worker 'vggt-gpu-1' polling ...` 출력
2. 웹 담당자 화면 상단에 **`🟢 GPU 워커 온라인`** 배지 표시
3. 웹에서 사진 올려 **`🚀 3D 방 만들기`** 클릭 시:
   - GPU PC 콘솔: `[JOB] Claimed ...` → `[DONE] Uploaded room_3d.html`
   - 웹 브라우저: 3D 방이 임베디드 뷰어에 자동으로 열리면 **1단계 통과!**

---

## 3. 2단계: 실제 VGGT 스크립트 연결 (`--cmd`)

1단계가 통과되면 `--dry-run`을 빼고 **`--cmd`에 본인 VGGT 실행 명령**을 넣습니다.

```powershell
python vggt_worker_client.py `
  --server https://여기에_받은_터널주소 `
  --api-key 여기에_받은_비밀키 `
  --cmd "python 본인_vggt_스크립트.py --input_dir {photos_dir} --area {area_m2} --output_html {output_html}"
```

### `--cmd`에서 자동으로 채워지는 변수 목록
| 변수 | 실제 들어가는 값 |
|---|---|
| `{photos_dir}` | 사용자가 올린 **방 실내 사진들**이 저장된 임시 폴더 경로 |
| `{floorplan_dir}` | 사용자가 평면도를 올렸을 경우 저장된 폴더 경로 (없으면 빈 폴더) |
| `{input_dir}` | 전체 입력 폴더 (`job_meta.json`에 방 제목·유형·전용면적 포함) |
| `{output_html}` | **최종 `room_3d.html`을 저장해야 할 파일 경로** |
| `{output_dir}` | 출력 폴더 (여기에 `.html` 파일이 1개 생기면 자동 감지해 업로드) |
| `{area_m2}` | 사용자가 웹에 입력한 전용면적 숫자 (예: `20`) |

### *(선택)* 웹 카드에 치수 요약 띄우기
스크립트가 `{output_dir}/result_meta.json` 파일을 함께 저장하면 웹 방 카드와 뷰어 상단에 자동 표시됩니다.
```json
{
  "dimensions_summary": "큰방 약 3.4 × 3.9m · 천장 약 2.35m"
}
```

### *(참고)* 기존 스크립트가 CLI 인자를 안 받는다면?
아래 10줄짜리 래퍼(`run_for_bwabang.py`)를 만들어 `--cmd "python run_for_bwabang.py {photos_dir} {area_m2} {output_html}"`로 감싸면 기존 코드를 안 뜯어고쳐도 됩니다.
```python
import sys
from pathlib import Path
# from your_vggt_module import generate_room_html

photos_dir = Path(sys.argv[1])
area_m2 = float(sys.argv[2])
output_html = Path(sys.argv[3])

# generate_room_html(image_dir=photos_dir, total_area_m2=area_m2, out_path=output_html)
```

---

## 4. `room_3d.html` 출력 시 주의사항

- **파일 크기 100MB 미만 유지:** Cloudflare 무료 터널의 단일 업로드 제한이 **100MB**입니다. 현재 `room_3d.html`(약 5MB) 수준이면 1초 만에 올라가므로 아주 안전합니다.

---

## 5. 오류 났을 때 10초 해결표

| 증상 / 콘솔 로그 | 원인 | 해결 방법 |
|---|---|---|
| `401 Unauthorized` | `--api-key`가 백엔드 `.env`와 다름 | 웹 담당자에게 비밀키 다시 확인 |
| `[WARN] Poll failed` 계속 출력 | 웹 담당자가 `cloudflared` 터널을 껐다 켜서 주소가 바뀜 | 새 `https://...trycloudflare.com` 주소 받아 재실행 |
| `room_3d.html이 생성되지 않았습니다` | VGGT 스크립트가 다른 폴더에 저장함 | `{output_html}` 경로로 저장하게 수정 |
| 특정 방 처리 중 VGGT 에러 발생 | 입력 사진 부족·VRAM 부족 등 | 워커는 안 꺼지고 웹에 실패 메시지만 보낸 뒤 다음 작업을 계속 대기함 |

---

## 6. 시연 당일 규칙
- 발표 시작 10분 전부터 **웹 담당자 터널 + GPU PC 워커를 끄지 말고 켜둔 상태**를 유지합니다.
- 실시간 생성(30초~2분) 중에도 발표가 끊기지 않게, **사전에 잘 나온 방 `room_3d.html` 2개 이상**을 웹에 미리 올려 보관함/비교 화면에 준비해 둡니다.
