import { ChangeEvent, useState } from 'react';
import { api } from '../api/client';
import type { JobOut, ProjectDetailOut } from '../types/api';

interface UploadPanelProps {
  project: ProjectDetailOut;
  activeJob: JobOut | null;
  onRefresh: () => Promise<void>;
  onJobStarted: (job: JobOut) => void;
  onGoStep: (step: 'editor' | 'viewer') => void;
}

const ROOM_OPTIONS = [
  { id: 'room_main', label: '메인방' },
  { id: 'room_kitchen', label: '주방' },
  { id: 'room_bath', label: '욕실' },
  { id: 'room_entry', label: '현관' },
];

export default function UploadPanel({
  project,
  activeJob,
  onRefresh,
  onJobStarted,
  onGoStep,
}: UploadPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const floorplans = project.files.filter((f) => f.file_kind === 'floorplan');
  const photos = project.files.filter((f) => f.file_kind === 'room_photo');

  async function handleUpload(e: ChangeEvent<HTMLInputElement>, kind: 'floorplan' | 'room_photo') {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await api.uploadFiles(
        project.id,
        Array.from(fileList),
        kind,
        kind === 'room_photo' ? 'room_main' : undefined,
        kind === 'room_photo' ? '메인방' : undefined,
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '업로드 실패');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  async function handleAssignRoom(fileId: number, roomId: string) {
    const opt = ROOM_OPTIONS.find((r) => r.id === roomId);
    try {
      await api.patchFile(project.id, fileId, { room_id: roomId, room_label: opt?.label ?? roomId });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '방 연결 수정 실패');
    }
  }

  async function handleColorChange(fileId: number, field: 'extracted_wall_color' | 'extracted_floor_color', value: string) {
    try {
      await api.patchFile(project.id, fileId, { [field]: value });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '색상 저장 실패');
    }
  }

  async function handleDeleteFile(fileId: number) {
    try {
      await api.deleteFile(project.id, fileId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '파일 삭제 실패');
    }
  }

  async function handleStartReconstruct() {
    setBusy(true);
    setError(null);
    try {
      const job = await api.startReconstruct(project.id);
      onJobStarted(job);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '3D 생성 요청 실패');
    } finally {
      setBusy(false);
    }
  }

  const isRunning = activeJob?.status === 'queued' || activeJob?.status === 'processing';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {error && <div className="error-bar">{error}</div>}

      <div className="grid-2">
        {/* 평면도 업로드 */}
        <div className="card">
          <div className="between">
            <div>
              <div className="card-title">1. 평면도 업로드 (구조용)</div>
              <p className="muted">벽·문·창문·방 구조를 인식하는 위에서 본 도면 이미지</p>
            </div>
            <label className="btn-label" htmlFor="fp-upload">
              + 평면도 추가
            </label>
            <input
              id="fp-upload"
              type="file"
              accept="image/*"
              onChange={(e) => void handleUpload(e, 'floorplan')}
              disabled={busy}
            />
          </div>

          {floorplans.length === 0 ? (
            <div className="dropzone muted">
              평면도가 없다면 실내 사진만 올려서 진행할 수도 있습니다.
            </div>
          ) : (
            <div className="thumb-grid">
              {floorplans.map((f) => (
                <div key={f.id} className="thumb-card">
                  <img src={f.public_url} alt={f.original_filename} />
                  <div className="thumb-body">
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {f.original_filename}
                    </span>
                    <button className="danger" onClick={() => void handleDeleteFile(f.id)}>
                      삭제
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 실내 사진 업로드 */}
        <div className="card">
          <div className="between">
            <div>
              <div className="card-title">2. 실내 사진 업로드 (분위기·색상·원본 연결)</div>
              <p className="muted">각 사진이 어느 방인지 선택하면 바닥·벽 색과 원본 사진이 연결됩니다.</p>
            </div>
            <label className="btn-label" htmlFor="photo-upload">
              + 사진 여러 장 추가
            </label>
            <input
              id="photo-upload"
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => void handleUpload(e, 'room_photo')}
              disabled={busy}
            />
          </div>

          {photos.length === 0 ? (
            <div className="dropzone muted">
              실내 사진을 올리면 방별 색상과 원본 사진을 3D 공간에 연결할 수 있습니다.
            </div>
          ) : (
            <div className="thumb-grid">
              {photos.map((f) => (
                <div key={f.id} className="thumb-card">
                  <img src={f.public_url} alt={f.original_filename} />
                  <div className="thumb-body">
                    <select
                      value={f.room_id ?? 'room_main'}
                      onChange={(e) => void handleAssignRoom(f.id, e.target.value)}
                    >
                      {ROOM_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <div className="between">
                      <label className="row" style={{ gap: 4, fontSize: 11 }}>
                        벽
                        <input
                          type="color"
                          value={f.extracted_wall_color ?? '#f4f4f0'}
                          onChange={(e) => void handleColorChange(f.id, 'extracted_wall_color', e.target.value)}
                        />
                      </label>
                      <label className="row" style={{ gap: 4, fontSize: 11 }}>
                        바닥
                        <input
                          type="color"
                          value={f.extracted_floor_color ?? '#d6c7b2'}
                          onChange={(e) => void handleColorChange(f.id, 'extracted_floor_color', e.target.value)}
                        />
                      </label>
                    </div>
                    <button className="danger" onClick={() => void handleDeleteFile(f.id)}>
                      삭제
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 비동기 3D 생성 실행 */}
      <div className="card">
        <div className="between">
          <div>
            <div className="card-title">3. 3D 공간 생성 (비동기 워커 요청)</div>
            <p className="muted">
              업로드된 파일 {project.files.length}개 · 입력 모드: <strong>{project.input_mode}</strong>
            </p>
          </div>
          <div className="row">
            <button
              className="primary"
              disabled={busy || isRunning || project.files.length === 0}
              onClick={() => void handleStartReconstruct()}
            >
              {isRunning ? '3D 생성 중...' : '🚀 3D 공간 생성하기'}
            </button>
            {project.status === 'ready' && (
              <>
                <button onClick={() => onGoStep('editor')}>2D 보정으로 →</button>
                <button className="primary" onClick={() => onGoStep('viewer')}>
                  3D 뷰어 슬롯 열기 →
                </button>
              </>
            )}
          </div>
        </div>

        {activeJob && (
          <div style={{ marginTop: 12 }}>
            <div className="between" style={{ fontSize: 12 }}>
              <span>
                상태: <strong>{activeJob.status}</strong> · {activeJob.stage_message}
              </span>
              <span>{activeJob.progress}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${activeJob.progress}%` }} />
            </div>
            {activeJob.error_message && (
              <div className="error-bar" style={{ marginTop: 10, marginBottom: 0 }}>
                {activeJob.error_message}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
