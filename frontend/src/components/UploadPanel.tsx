import { ChangeEvent, useState } from 'react';
import { api } from '../api/client';
import type { JobOut, ProjectDetailOut } from '../types/api';

interface UploadPanelProps {
  project: ProjectDetailOut;
  activeJob: JobOut | null;
  onRefresh: () => Promise<void>;
  onJobStarted: (job: JobOut) => void;
  onOpenViewer: () => void;
}

export default function UploadPanel({
  project,
  activeJob,
  onRefresh,
  onJobStarted,
  onOpenViewer,
}: UploadPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const photos = project.files.filter((f) => f.file_kind === 'room_photo');
  const floorplans = project.files.filter((f) => f.file_kind === 'floorplan');

  async function handleUploadImages(e: ChangeEvent<HTMLInputElement>, kind: 'room_photo' | 'floorplan') {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await api.uploadFiles(project.id, Array.from(fileList), kind);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '업로드 실패');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  async function handleUploadDirectHtml(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await api.uploadResultHtml(project.id, file);
      await onRefresh();
      onOpenViewer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'HTML 업로드 실패');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  async function handleDeleteFile(fileId: number) {
    try {
      await api.deleteFile(project.id, fileId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '삭제 실패');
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
        {/* 실내 사진 업로드 (메인 입력) */}
        <div className="card">
          <div className="between">
            <div>
              <div className="card-title">1. 방 실내 사진 업로드 (필수 · 3~8장 권장)</div>
              <p className="muted">방 안이 겹치게 찍힌 사진 여러 장을 올리면 VGGT 정합이 잘 됩니다.</p>
            </div>
            <label className="btn-label" htmlFor="photo-upload">
              + 방 사진 추가
            </label>
            <input
              id="photo-upload"
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => void handleUploadImages(e, 'room_photo')}
              disabled={busy}
            />
          </div>

          {photos.length === 0 ? (
            <div className="dropzone muted">
              직방·LH·SH 공고 방 사진을 여러 장 선택해 올려주세요. (싱크대 탑뷰 같은 단독 컷은 빼면 더 깔끔합니다)
            </div>
          ) : (
            <div className="thumb-grid">
              {photos.map((f, idx) => (
                <div key={f.id} className="thumb-card">
                  <img src={f.public_url} alt={f.original_filename} />
                  <div className="thumb-body">
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      #{idx + 1} {f.original_filename}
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

        {/* 평면도 업로드 (선택) */}
        <div className="card">
          <div className="between">
            <div>
              <div className="card-title">2. 평면도 업로드 (선택)</div>
              <p className="muted">공고에 평면도가 있다면 참고 자료로 함께 보관·전달할 수 있습니다.</p>
            </div>
            <label className="btn-label" htmlFor="fp-upload">
              + 평면도 추가
            </label>
            <input
              id="fp-upload"
              type="file"
              accept="image/*"
              onChange={(e) => void handleUploadImages(e, 'floorplan')}
              disabled={busy}
            />
          </div>

          {floorplans.length === 0 ? (
            <div className="dropzone muted">평면도 없이 방 사진만으로도 3D 방을 생성할 수 있습니다.</div>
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
      </div>

      {/* VGGT 3D 생성 실행 + 직접 HTML 업로드 백업 */}
      <div className="card">
        <div className="between">
          <div>
            <div className="card-title">3. VGGT 3D 방 만들기</div>
            <p className="muted">
              업로드 사진 {photos.length}장 · 평면도 {floorplans.length}장 · 전용{' '}
              <strong>{project.area_m2 ? `${project.area_m2}㎡` : '미입력'}</strong>
            </p>
          </div>
          <div className="row">
            <label className="btn-label" htmlFor="direct-html-upload" title="이미 생성된 room_3d.html 파일이 있으면 바로 임베드합니다">
              📄 room_3d.html 직접 올리기
            </label>
            <input
              id="direct-html-upload"
              type="file"
              accept=".html,.htm"
              onChange={(e) => void handleUploadDirectHtml(e)}
              disabled={busy}
            />
            <button
              className="primary"
              disabled={busy || isRunning || project.files.length === 0}
              onClick={() => void handleStartReconstruct()}
            >
              {isRunning ? 'VGGT 3D 생성 중...' : '🚀 3D 방 만들기'}
            </button>
            {project.status === 'ready' && (
              <button className="primary" onClick={onOpenViewer}>
                임베디드 3D 뷰어 보기 →
              </button>
            )}
          </div>
        </div>

        {activeJob && (
          <div style={{ marginTop: 14 }}>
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
