import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectDetailOut } from '../types/api';
import { useWalkKeys } from '../useWalkKeys';

interface EmbeddedViewerProps {
  project: ProjectDetailOut;
  onGoUpload: () => void;
}

export default function EmbeddedViewer({ project, onGoUpload }: EmbeddedViewerProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [heightCm, setHeightCm] = useState<number>(170);

  const eyeHeightM = Number(((heightCm - 11) / 100).toFixed(2));
  const hasInteracted = useRef(false);

  useWalkKeys();

  function pushHeightToIframe(applyDirectInput: boolean) {
    const frame = frameRef.current;
    if (!frame) return;
    frame.contentWindow?.postMessage({ type: 'SET_USER_HEIGHT', heightCm, eyeHeightM }, '*');

    // Compatible with teammate's standalone room_3d.html (#eh numeric input)
    if (applyDirectInput) {
      try {
        const eh = frame.contentDocument?.getElementById('eh') as HTMLInputElement | null;
        if (eh) {
          eh.value = String(Math.round(eyeHeightM * 100));
          eh.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } catch {
        // cross-origin fallback handled by postMessage
      }
    }
  }

  useEffect(() => {
    pushHeightToIframe(hasInteracted.current);
  }, [heightCm, eyeHeightM]);

  const photos = project.files.filter((f) => f.file_kind === 'room_photo');
  const floorplans = project.files.filter((f) => f.file_kind === 'floorplan');

  function handleFullscreen() {
    const el = frameRef.current;
    if (el?.requestFullscreen) {
      void el.requestFullscreen();
    }
  }

  if (!project.asset_url) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 40 }}>
        <p className="muted" style={{ marginBottom: 14 }}>
          아직 생성된 3D 방(`room_3d.html`)이 없습니다. 먼저 사진을 올리고 3D 방을 만들어 주세요.
        </p>
        <button className="primary" onClick={onGoUpload}>
          사진 업로드로 이동
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="disclaimer-bar">
        ⚠️ <strong>참고용 3D 공간</strong>입니다. 사진 기반 복원 결과이므로 실제 실측 치수와 다를 수 있습니다.
        {project.dimensions_summary && <> · <strong>{project.dimensions_summary}</strong></>}
      </div>

      {/* 임베디드 3D 뷰어 카드 */}
      <div className="card" style={{ padding: 12 }}>
        <div className="between" style={{ marginBottom: 10, padding: '0 4px' }}>
          <div className="row">
            <span className="badge ready">임베디드 3D 뷰어</span>
            <span className="muted">
              {project.room_type} {project.area_m2 ? `· 전용 ${project.area_m2}㎡` : ''}
            </span>
          </div>
          <div className="row">
            <div className="height-control">
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                내 키 {heightCm}cm <span className="muted">(눈 {Math.round(eyeHeightM * 100)}cm)</span>
              </span>
              <input
                type="range"
                min={145}
                max={195}
                step={1}
                value={heightCm}
                onChange={(e) => {
                  hasInteracted.current = true;
                  setHeightCm(Number(e.target.value));
                }}
                style={{ width: 105 }}
              />
            </div>
            <Link to={`/compare?a=${project.id}`}>
              <button>⚖️ 다른 방과 비교</button>
            </Link>
            <button onClick={handleFullscreen}>⛶ 전체 화면</button>
            <a href={project.asset_url} target="_blank" rel="noreferrer">
              <button>↗ 새 탭 열기</button>
            </a>
            <button onClick={onGoUpload}>사진 수정 / 다시 생성</button>
          </div>
        </div>

        <iframe
          ref={frameRef}
          src={project.asset_url}
          title={`${project.title} 3D 뷰어`}
          sandbox="allow-scripts allow-same-origin allow-pointer-lock"
          allow="fullscreen"
          onLoad={() => {
            frameRef.current?.contentWindow?.postMessage(
              { type: 'SET_USER_HEIGHT', heightCm, eyeHeightM },
              '*',
            );
          }}
          style={{
            width: '100%',
            height: '68vh',
            minHeight: 480,
            border: '1px solid var(--border)',
            borderRadius: 10,
            background: '#0f1117',
            display: 'block',
          }}
        />
      </div>

      {/* 원본 사진 / 평면도 나란히 비교 */}
      {(photos.length > 0 || floorplans.length > 0) && (
        <div className="card">
          <div className="card-title">업로드한 원본 사진 ({photos.length + floorplans.length}장) — 클릭해서 비교</div>
          <div className="thumb-grid">
            {floorplans.map((f) => (
              <div
                key={f.id}
                className="thumb-card"
                style={{ cursor: 'pointer' }}
                onClick={() => setLightboxUrl(f.public_url)}
              >
                <img src={f.public_url} alt={f.original_filename} />
                <div className="thumb-body">
                  <span className="badge">평면도</span>
                </div>
              </div>
            ))}
            {photos.map((f, idx) => (
              <div
                key={f.id}
                className="thumb-card"
                style={{ cursor: 'pointer' }}
                onClick={() => setLightboxUrl(f.public_url)}
              >
                <img src={f.public_url} alt={f.original_filename} />
                <div className="thumb-body">
                  <span>사진 #{idx + 1}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
            padding: 24,
            cursor: 'zoom-out',
          }}
        >
          <img
            src={lightboxUrl}
            alt="원본 사진 확대"
            style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: 12, boxShadow: '0 20px 50px rgba(0,0,0,0.6)' }}
          />
        </div>
      )}
    </div>
  );
}
