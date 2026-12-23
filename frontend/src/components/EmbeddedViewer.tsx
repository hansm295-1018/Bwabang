import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectDetailOut } from '../types/api';
import { useWalkKeys } from '../useWalkKeys';

type IconName = 'cube' | 'photo' | 'share' | 'expand' | 'orbit' | 'top' | 'walk' | 'arrow' | 'grid';
export function SpaceIcon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    cube: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5M12 12 3 7m9 5v10',
    photo: 'M3 4h18v16H3V4Zm0 12 5-5 4 4 3-3 6 6M8 8h.01',
    share: 'M5 14v6h14v-6M12 16V3m-5 5 5-5 5 5',
    expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
    orbit: 'M19 7c-2-3-9-4-13-1s-3 8 0 11 10 4 13 1M19 3v5h-5M7 12l5-3 5 3-5 3-5-3Zm5 3v4',
    top: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
    walk: 'M12 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm-4 20v-7H6v-4l6-2 6 2v4h-2v7m-4-6v6',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    grid: 'M3 3h18v18H3V3Zm6 0v18m6-18v18M3 9h18M3 15h18',
  };
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d={paths[name]} stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

type ViewMode = 'orbit' | 'top' | 'walk';
const VIEW_MODES: ViewMode[] = ['orbit', 'top', 'walk'];

/** 예전 뷰어는 #b-orbit, 지금 샘플과 GPU PC 결과물은 [data-m=orbit] 버튼을 쓴다. */
function viewButton(frame: HTMLIFrameElement | null, mode: ViewMode) {
  const doc = frame?.contentDocument;
  return doc?.getElementById(`b-${mode}`) ?? doc?.querySelector<HTMLElement>(`#modes [data-m="${mode}"]`) ?? null;
}

/** 뷰어를 새 화면에 맞추고, 뷰어 안에서 보기 방식이 바뀌면 onView로 알린다. */
export function prepareRoomFrame(frame: HTMLIFrameElement | null, onView: (mode: ViewMode) => void): boolean {
  try {
    const doc = frame?.contentDocument;
    const supported = VIEW_MODES.every((mode) => viewButton(frame, mode));
    if (supported && doc?.title === 'Bwabang 샘플 3D 방' && !doc.getElementById('bwabang-viewer-shell')) {
      const style = doc.createElement('style');
      style.id = 'bwabang-viewer-shell';
      style.textContent = '#info,#bar{display:none!important}body{background:#eceee7!important}canvas{filter:saturate(.5)}';
      doc.head.appendChild(style);
    }
    const modes = doc?.getElementById('modes');
    if (supported && doc && modes && !doc.getElementById('bwabang-viewer-shell')) {
      const style = doc.createElement('style');
      style.id = 'bwabang-viewer-shell';
      style.textContent = `#modes,.grp:has(#eh),.info p:nth-of-type(n+2){display:none!important}
        .info,.sel{top:60px!important}.info b{font-size:14px}.info p{font-size:12px}
        .bar{bottom:96px!important;gap:6px;font-size:12px}.bar button{padding:4px 9px}
        button[aria-pressed=true]{background:#eceafb!important;color:#5a54bc!important}
        @media(max-width:600px){.info,#shots span{display:none}#shots{max-width:100%;overflow-x:auto}}`;
      doc.head.appendChild(style);
      new MutationObserver(() => {
        const current = VIEW_MODES.find((mode) => viewButton(frame, mode)?.getAttribute('aria-pressed') === 'true');
        if (current) onView(current);
      }).observe(modes, { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] });
      // GPU PC 결과물에는 높이 입력칸이 없어 SET_USER_HEIGHT를 받아 줄 코드를 넣는다. Wk·dirty는 뷰어 안의 스크립트에서만 닿는다.
      if (!doc.getElementById('eh')) {
        const script = doc.createElement('script');
        script.textContent = `{
          let height = 0;
          const apply = () => { if (height && typeof Wk !== 'undefined' && Wk.e[2] !== height) { Wk.e[2] = height; dirty = true; } };
          addEventListener('message', (e) => { if (e.data?.type === 'SET_USER_HEIGHT') { height = e.data.eyeHeightM; apply(); } });
          addEventListener('pointermove', apply); // 사진 위치에서 끌면 뷰어가 높이를 1.55로 되돌린다
        }`;
        doc.head.appendChild(script);
      }
      // GPU PC 결과물은 걷기를 켜야만 WASD가 먹으므로, 키를 누르면 걷기를 대신 켠다.
      doc.defaultView?.addEventListener('keydown', (e) => {
        const walk = viewButton(frame, 'walk');
        if (/^Key[WASD]$/.test(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey && walk?.getAttribute('aria-pressed') !== 'true') walk?.click();
      });
    }
    return supported;
  } catch { return false; }
}

export function sendRoomHeight(frame: HTMLIFrameElement | null, heightCm: number, applyDirectInput: boolean) {
  const eyeHeightM = Number(((heightCm - 11) / 100).toFixed(2));
  frame?.contentWindow?.postMessage({ type: 'SET_USER_HEIGHT', heightCm, eyeHeightM }, '*');
  if (frame && applyDirectInput) {
    try {
      const input = frame.contentDocument?.getElementById('eh') as HTMLInputElement | null;
      if (input) { input.value = String(Math.round(eyeHeightM * 100)); input.dispatchEvent(new Event('change', { bubbles: true })); }
      else frame.contentDocument?.querySelector<HTMLElement>('#modes [data-m="walk"]')?.click();
    } catch { /* The viewer still receives the height message. */ }
  }
}

export function setRoomView(frame: HTMLIFrameElement | null, mode: ViewMode) {
  try { viewButton(frame, mode)?.click(); } catch { /* Keep the viewer's native controls available. */ }
}

export function SceneDrafting({ label = 'SPATIAL STUDY' }: { label?: string }) {
  return <div className="scene-drafting" aria-hidden="true"><span className="draft-corner draft-corner-tl" /><span className="draft-corner draft-corner-tr" /><span className="draft-corner draft-corner-bl" /><span className="draft-corner draft-corner-br" /><div className="draft-ruler" /><span className="draft-vertical">{label}</span><span className="draft-node draft-node-one" /><span className="draft-node draft-node-two" /></div>;
}

interface EmbeddedViewerProps { project: ProjectDetailOut; onGoUpload: () => void; }

export default function EmbeddedViewer({ project, onGoUpload }: EmbeddedViewerProps) {
  useWalkKeys();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const lightboxRef = useRef<HTMLDialogElement>(null);
  const [photoIndex, setPhotoIndex] = useState<number | null>(null);
  const [heightCm, setHeightCm] = useState(170);
  const [viewMode, setViewMode] = useState<ViewMode>('orbit');
  const [hasViewControls, setHasViewControls] = useState(false);
  const [hasFovControl, setHasFovControl] = useState(false);
  const [hasGridControl, setHasGridControl] = useState(false);
  const [wideView, setWideView] = useState(false);
  const [gridVisible, setGridVisible] = useState(true);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const hasInteracted = useRef(false);
  const eyeHeightM = Number(((heightCm - 11) / 100).toFixed(2));
  const photos = project.files.filter((file) => file.file_kind === 'room_photo');
  const floorplans = project.files.filter((file) => file.file_kind === 'floorplan');
  const sources = [...photos, ...floorplans];
  const isSample = /mock|샘플/i.test(project.dimensions_summary ?? '');

  const pushHeight = useCallback((applyDirectInput: boolean) => {
    sendRoomHeight(frameRef.current, heightCm, applyDirectInput);
  }, [heightCm]);
  useEffect(() => { pushHeight(hasInteracted.current); }, [pushHeight]);
  useEffect(() => {
    const onFullscreen = () => setIsFullscreen(document.fullscreenElement === sceneRef.current);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const closeExpanded = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    document.addEventListener('keydown', closeExpanded);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', closeExpanded); };
  }, [expanded]);
  useEffect(() => { if (photoIndex !== null && !lightboxRef.current?.open) lightboxRef.current?.showModal(); }, [photoIndex]);

  function handleFrameLoad() {
    setFrameLoaded(true); setViewerError(null); pushHeight(hasInteracted.current);
    try {
      const doc = frameRef.current?.contentDocument;
      setHasViewControls(prepareRoomFrame(frameRef.current, setViewMode));
      setHasGridControl(Boolean(doc?.getElementById('b-grid')));
      setHasFovControl(Boolean(doc?.getElementById('b-fov')));
    } catch { setHasViewControls(false); setHasFovControl(false); setHasGridControl(false); }
  }
  function activateView(mode: ViewMode) {
    try {
      const button = viewButton(frameRef.current, mode);
      if (!button) return;
      button.click(); setViewMode(mode); setViewerError(null);
    } catch { setViewerError('보기 방식을 바꾸지 못했어요. 뷰어 안의 조작 메뉴를 이용해 주세요.'); }
  }
  function toggleGrid() {
    try {
      const button = frameRef.current?.contentDocument?.getElementById('b-grid');
      if (!button) return;
      button.click(); setGridVisible(button.classList.contains('active'));
    } catch { setViewerError('격자는 뷰어 안의 메뉴에서 조절해 주세요.'); }
  }
  function toggleFov() {
    try {
      const button = frameRef.current?.contentDocument?.getElementById('b-fov');
      if (!button) return;
      button.click(); setWideView(button.textContent?.includes('105') ?? false);
    } catch { setViewerError('시야각은 뷰어 안의 메뉴에서 조절해 주세요.'); }
  }
  async function handleFullscreen() {
    try {
      setViewerError(null);
      if (expanded) { setExpanded(false); return; }
      if (document.fullscreenElement === sceneRef.current) await document.exitFullscreen();
      else if (sceneRef.current?.requestFullscreen) await sceneRef.current.requestFullscreen();
      else setExpanded(true);
    } catch { setExpanded(true); }
  }
  function movePhoto(step: number) {
    setPhotoIndex((current) => current === null || sources.length === 0 ? current : (current + step + sources.length) % sources.length);
  }

  if (!project.asset_url) return <div className="space-error-state"><SpaceIcon name="cube" /><h2>사진 속 공간을 열어볼까요?</h2><p>방 사진을 올리고 3D 공간을 만들어 주세요.</p><button className="archive-primary" onClick={onGoUpload}>사진 올리기<SpaceIcon name="arrow" /></button></div>;

  return <div className="space-viewer-layout">
    <section className="space-dashboard" aria-label="3D 공간 탐색">
      <div className="space-coordinate-art" aria-hidden="true"><div /><span /><span /></div>
      <article className="space-info-tile space-room-tile"><div className="tile-heading"><span className="tile-number">01</span><span className="micro-label">THE SPACE</span><SpaceIcon name="cube" /></div><p className="tile-room-type">{project.room_type}</p><p className="tile-area">{project.area_m2 ?? '—'}<span>m²</span></p><div className="tile-area-foot"><span>전용면적</span><span>{project.area_m2 ? `약 ${(project.area_m2 / 3.3058).toFixed(1)}평` : '면적 미입력'}</span></div></article>
      <article className="space-info-tile space-height-tile"><div className="tile-heading"><span className="tile-number">02</span><span className="micro-label">YOUR PERSPECTIVE</span><SpaceIcon name="walk" /></div><label htmlFor="space-height">나의 눈높이로 느껴보기</label><div className="height-value"><strong>{heightCm}<small> cm</small></strong><span>눈높이 {Math.round(eyeHeightM * 100)}cm</span></div><input id="space-height" type="range" min={145} max={195} step={1} value={heightCm} onChange={(event) => { hasInteracted.current = true; setHeightCm(Number(event.target.value)); }} aria-valuetext={`키 ${heightCm}센티미터, 눈높이 ${Math.round(eyeHeightM * 100)}센티미터`} /><div className="height-range-labels"><span>145</span><span>195 cm</span></div></article>
      <article className="space-info-tile space-source-tile"><div className="tile-heading"><span className="tile-number">03</span><span className="micro-label">THE ORIGINAL</span><span className="source-count">{String(sources.length).padStart(2, '0')}</span></div><div className="tile-source-title"><p>사진 속 그 공간.</p><button onClick={onGoUpload} aria-label="원본 사진 관리">↗</button></div>{sources.length > 0 ? <button className="tile-source-cover" onClick={() => setPhotoIndex(0)} aria-label="첫 번째 원본 사진 크게 보기"><img src={sources[0].public_url} alt={sources[0].original_filename} /><span>원본 사진 보기 <SpaceIcon name="expand" /></span></button> : <button className="source-empty" onClick={onGoUpload}><SpaceIcon name="photo" />사진 추가하기</button>}</article>
      <div className={`space-scene ${expanded ? 'is-expanded' : ''}`} ref={sceneRef}>
        <div className="scene-topline"><span className="micro-label"><i />{isSample ? 'SAMPLE SPACE' : 'YOUR ROOM IN 3D'}</span><div className="scene-top-actions">{hasFovControl && <button className="scene-fov" onClick={toggleFov} aria-label={wideView ? '표준 시야각으로 돌아가기' : '시야각 넓히기'} aria-pressed={wideView}>{wideView ? '넓은 시야' : '표준 시야'}<span>{wideView ? '105°' : '55°'}</span></button>}<button aria-label={isFullscreen || expanded ? '전체 화면 닫기' : '3D 공간 전체 화면'} onClick={() => void handleFullscreen()}><SpaceIcon name="expand" /></button></div></div>
        <iframe ref={frameRef} src={project.asset_url} title={`${project.title} 3D 뷰어`} sandbox="allow-scripts allow-same-origin allow-pointer-lock" allow="fullscreen" onLoad={handleFrameLoad} onError={() => { setFrameLoaded(true); setViewerError('3D 뷰어를 불러오지 못했어요. 새 탭에서 다시 열어주세요.'); }} />
        <SceneDrafting label={`SPACE STUDY / ${viewMode === 'top' ? 'PLAN VIEW' : viewMode === 'walk' ? 'EYE LEVEL' : 'ORBIT VIEW'}`} />
        {!frameLoaded && <div className="scene-loading" role="status"><div className="loading-line" /><span>공간을 펼치고 있어요.</span></div>}
        <div className="scene-bottomline"><span className="scene-gesture">드래그로 회전 · 스크롤로 확대</span>{hasViewControls && <div className="scene-mode-switch" aria-label="3D 보기 방식">{([['orbit', 'orbit', '돌려 보기'], ['top', 'top', '위에서 보기'], ['walk', 'walk', '눈높이로 보기']] as const).map(([mode, icon, label]) => <button key={mode} onClick={() => activateView(mode)} className={viewMode === mode ? 'active' : ''} aria-pressed={viewMode === mode} title={label}><SpaceIcon name={icon} /><span>{label}</span></button>)}</div>}<span className="scene-axis" aria-hidden="true"><b>Y</b><span>└</span>X</span></div>
      </div>
      <div className="space-dashboard-footer"><p><i />{isSample ? '샘플 3D 공간 · 실제 방 복원 결과가 아닙니다.' : '사진으로 재구성한 참고용 공간입니다. 실제 치수와 다를 수 있어요.'}</p><span className="micro-label">LOOK CLOSER. FEEL THE SPACE.</span></div>
    </section>
    {viewerError && <div className="space-inline-error" role="alert">{viewerError}</div>}
    <div className="space-action-strip"><Link to={`/compare?a=${project.id}`}><SpaceIcon name="cube" /><span>다른 방과 나란히 비교</span><span>↗</span></Link><button onClick={onGoUpload}><SpaceIcon name="photo" /><span>사진 관리 · 공간 다시 만들기</span><span>↗</span></button>{hasGridControl && <button onClick={toggleGrid} aria-pressed={gridVisible}><SpaceIcon name="grid" /><span>1m 격자 {gridVisible ? '켜짐' : '꺼짐'}</span><i className={gridVisible ? 'is-ready' : ''} /></button>}<a href={project.asset_url} target="_blank" rel="noreferrer"><SpaceIcon name="expand" /><span>새 탭에서 크게 보기</span><span>↗</span></a></div>
    {(sources.length > 0 || project.memo) && <section className="space-source-section" id="room-originals"><div className="space-source-heading"><div><p className="micro-label">BACK TO THE DETAILS</p><h2>사진으로 한 번 더.</h2></div><span>{photos.length}장의 방 사진{floorplans.length > 0 ? ` · ${floorplans.length}장의 평면도` : ''}</span></div><div className="space-source-grid">{sources.map((file, index) => <button key={file.id} className="space-source-photo" onClick={() => setPhotoIndex(index)} aria-label={`${file.file_kind === 'floorplan' ? '평면도' : '방 사진'} ${index + 1} 크게 보기`}><div><img src={file.public_url} alt={file.original_filename} loading="lazy" /><SpaceIcon name="expand" /></div><span><b>{String(index + 1).padStart(2, '0')}</b>{file.file_kind === 'floorplan' ? '평면도' : '방 사진'}<span>↗</span></span></button>)}</div>{project.memo && <p className="space-project-memo"><span className="micro-label">A NOTE TO REMEMBER</span>{project.memo}</p>}</section>}
    <dialog ref={lightboxRef} className="space-lightbox" onClose={() => setPhotoIndex(null)} onClick={(event) => { if (event.target === event.currentTarget) lightboxRef.current?.close(); }} onKeyDown={(event) => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); movePhoto(event.key === 'ArrowRight' ? 1 : -1); } }} aria-label="원본 사진 크게 보기">
      {photoIndex !== null && sources[photoIndex] && <div className="lightbox-content"><div className="lightbox-header"><span className="micro-label">THE ORIGINAL · {String(photoIndex + 1).padStart(2, '0')} / {String(sources.length).padStart(2, '0')}</span><button aria-label="원본 사진 닫기" onClick={() => lightboxRef.current?.close()}>×</button></div><img src={sources[photoIndex].public_url} alt={sources[photoIndex].original_filename} /><div className="lightbox-footer"><button aria-label="이전 원본 사진" onClick={() => movePhoto(-1)} disabled={sources.length < 2}>← 이전</button><span>{sources[photoIndex].file_kind === 'floorplan' ? '평면도' : '방 사진'}</span><button aria-label="다음 원본 사진" onClick={() => movePhoto(1)} disabled={sources.length < 2}>다음 →</button></div></div>}
    </dialog>
  </div>;
}
