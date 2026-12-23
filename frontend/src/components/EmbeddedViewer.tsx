import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import type { ProjectDetailOut } from '../types/api';
import { useWalkKeys } from '../useWalkKeys';

type IconName = 'cube' | 'photo' | 'share' | 'expand' | 'orbit' | 'top' | 'walk' | 'arrow' | 'save' | 'shrink' | 'close';
export function SpaceIcon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    cube: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5M12 12 3 7m9 5v10',
    photo: 'M3 4h18v16H3V4Zm0 12 5-5 4 4 3-3 6 6M8 8h.01',
    share: 'M5 14v6h14v-6M12 16V3m-5 5 5-5 5 5',
    expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
    shrink: 'M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6',
    close: 'M6 6l12 12M18 6 6 18',
    orbit: 'M19 7c-2-3-9-4-13-1s-3 8 0 11 10 4 13 1M19 3v5h-5M7 12l5-3 5 3-5 3-5-3Zm5 3v4',
    top: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
    walk: 'M12 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm-4 20v-7H6v-4l6-2 6 2v4h-2v7m-4-6v6',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    save: 'M5 14v6h14v-6M12 3v13m-5-5 5 5 5-5',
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

/** 비교 화면은 좁아서 뷰어의 메뉴를 줄이고 바깥 버튼을 쓴다. */
const COMPARE_STYLE = `#modes,.grp:has(#eh),.info p:nth-of-type(n+2){display:none!important}
  .info,.sel{top:60px!important}.info b{font-size:14px}.info p{font-size:12px}
  .bar{bottom:96px!important;gap:6px;font-size:12px}.bar button{padding:4px 9px}
  button[aria-pressed=true]{background:#eceafb!important;color:#5a54bc!important}
  @media(max-width:600px){.info,#shots span{display:none}#shots{max-width:100%;overflow-x:auto}}`;

/** 방 화면은 뷰어의 안내 카드와 메뉴를 그대로 쓰고, 카메라 높이 칸만 키 슬라이더로 바꾼다. */
const ROOM_STYLE = `.grp:has(#eh){display:none!important}.sel,#ph{top:64px!important}
  #my-height{gap:10px;padding:4px 14px}#my-height label{color:#56636a}#my-height b{font-size:14px;min-width:46px;text-align:right}
  #my-height input{width:120px;margin:0;padding:0;accent-color:#1f4e5f;cursor:pointer}
  @media(max-width:640px){.bar{left:8px;right:8px;bottom:8px;gap:6px;font-size:13px}.info{left:8px;top:8px;max-width:62vw;padding:10px 12px}
    #ph{max-width:42vw}#shots{flex-wrap:nowrap;max-width:100%;overflow-x:auto}#shots span{white-space:nowrap}}`;

/** 뷰어의 변수(O·Wk·D 등)는 뷰어 안의 스크립트에서만 닿는다. */
const ROOM_SCRIPT = `{
  let height = 0;
  const start = JSON.stringify([O, Wk]);
  const apply = () => { if (height && Wk.e[2] !== height) { Wk.e[2] = height; dirty = true; } };
  addEventListener('message', (e) => { if (e.data?.type === 'SET_USER_HEIGHT') { height = e.data.eyeHeightM; apply(); } });
  addEventListener('pointermove', apply); // 예전 결과물은 사진 위치에서 끌면 높이를 1.55로 되돌린다
  // 뷰어의 '전체 되돌리기'는 가구만 되돌리므로 시점과 보기 방식도 처음으로 돌린다
  document.getElementById('rst')?.addEventListener('click', () => {
    const [o, w] = JSON.parse(start);
    Object.assign(O, o); Object.assign(Wk, w); apply();
    const eh = document.getElementById('eh');
    if (eh) eh.value = Math.round(Wk.e[2] * 100);
    document.querySelectorAll('#modes [data-m=orbit],#kind [data-k=model],#dim[aria-pressed=false]').forEach((b) => b.click());
  });
  // GPU PC 결과물의 제목은 '방 이름 + 방 종류'라서 샘플처럼 방 크기로 바꾼다
  if (typeof D !== 'undefined' && D.title && D.rooms) document.getElementById('t').textContent = document.querySelector('.lab')?.textContent.replace('\\n', ' ') ?? '';
  if (document.getElementById('bwabang-viewer-shell') && typeof H !== 'undefined' && H.walk) H.walk = '끌어서 둘러보고, W A S D나 방향키로 움직입니다. 눈높이는 아래 내 키로 맞춥니다.';
}`;

/** 뷰어를 새 화면에 맞춘다. onView를 주면(비교 화면) 뷰어 안에서 바뀐 보기 방식을 알린다. */
export function prepareRoomFrame(frame: HTMLIFrameElement | null, onView?: (mode: ViewMode) => void): boolean {
  try {
    const doc = frame?.contentDocument;
    const supported = VIEW_MODES.every((mode) => viewButton(frame, mode));
    const modes = doc?.getElementById('modes');
    if (!supported || !doc || doc.getElementById('bwabang-viewer-shell')) return supported;
    const style = doc.createElement('style');
    style.id = 'bwabang-viewer-shell';
    if (!modes) {
      if (onView && doc.title === 'Bwabang 샘플 3D 방') style.textContent = '#info,#bar{display:none!important}body{background:#eceee7!important}canvas{filter:saturate(.5)}';
      doc.head.appendChild(style);
      return supported;
    }
    style.textContent = onView ? COMPARE_STYLE : ROOM_STYLE;
    doc.head.appendChild(style);
    const script = doc.createElement('script');
    script.textContent = ROOM_SCRIPT;
    doc.head.appendChild(script);
    if (onView) new MutationObserver(() => {
      const current = VIEW_MODES.find((mode) => viewButton(frame, mode)?.getAttribute('aria-pressed') === 'true');
      if (current) onView(current);
    }).observe(modes, { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] });
    // GPU PC 결과물은 걷기를 켜야만 WASD가 먹으므로, 키를 누르면 걷기를 대신 켠다.
    doc.defaultView?.addEventListener('keydown', (e) => {
      const walk = viewButton(frame, 'walk');
      if (/^Key[WASD]$/.test(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey && walk?.getAttribute('aria-pressed') !== 'true') walk?.click();
    });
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

const DEFAULT_HEIGHT_CM = 170;

interface EmbeddedViewerProps { project: ProjectDetailOut; onGoUpload: () => void; }

export default function EmbeddedViewer({ project, onGoUpload }: EmbeddedViewerProps) {
  useWalkKeys();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const lightboxRef = useRef<HTMLDialogElement>(null);
  const [photoIndex, setPhotoIndex] = useState<number | null>(null);
  const [heightCm, setHeightCm] = useState(DEFAULT_HEIGHT_CM);
  const [slots, setSlots] = useState<{ area: HTMLElement; height: HTMLElement } | null>(null);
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
    setFrameLoaded(true); setViewerError(null); setSlots(null); pushHeight(hasInteracted.current);
    try {
      const doc = frameRef.current?.contentDocument;
      const title = doc?.getElementById('t');
      const modes = doc?.getElementById('modes');
      if (!prepareRoomFrame(frameRef.current) || !doc || !title || !modes) return;
      const area = doc.createElement('p');
      title.after(area);
      const height = doc.createElement('div');
      height.id = 'my-height'; height.className = 'grp';
      modes.after(height);
      doc.getElementById('rst')?.addEventListener('click', () => { hasInteracted.current = false; setHeightCm(DEFAULT_HEIGHT_CM); });
      setSlots({ area, height });
    } catch { /* 뷰어 안의 기본 메뉴는 그대로 쓸 수 있다. */ }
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
  /** 뷰어 HTML은 파일 하나로 열리므로, 사이트에서 고친 제목·되돌리기만 덧붙여 저장한다. */
  async function saveHtml() {
    try {
      const response = await fetch(project.asset_url!);
      if (!response.ok) throw new Error();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([await response.text(), `<script>${ROOM_SCRIPT}</script>`], { type: 'text/html' }));
      link.download = `${project.title}.html`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      setViewerError(null);
    } catch { setViewerError('파일을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.'); }
  }
  function movePhoto(step: number) {
    setPhotoIndex((current) => current === null || sources.length === 0 ? current : (current + step + sources.length) % sources.length);
  }

  if (!project.asset_url) return <div className="space-error-state"><SpaceIcon name="cube" /><h2>사진 속 공간을 열어볼까요?</h2><p>방 사진을 올리고 3D 공간을 만들어 주세요.</p><button className="archive-primary" onClick={onGoUpload}>사진 올리기<SpaceIcon name="arrow" /></button></div>;

  return <div className="space-viewer-layout">
    <section className="space-dashboard" aria-label="3D 공간 탐색">
      <div className={`space-scene ${expanded ? 'is-expanded' : ''}`} ref={sceneRef}>
        <button className="scene-expand" aria-label={isFullscreen || expanded ? '전체 화면 닫기' : '3D 공간 전체 화면'} onClick={() => void handleFullscreen()}><SpaceIcon name="expand" /></button>
        <iframe ref={frameRef} src={project.asset_url} title={`${project.title} 3D 뷰어`} sandbox="allow-scripts allow-same-origin allow-pointer-lock" allow="fullscreen" onLoad={handleFrameLoad} onError={() => { setFrameLoaded(true); setViewerError('3D 뷰어를 불러오지 못했어요. 새 탭에서 다시 열어주세요.'); }} />
        {!frameLoaded && <div className="scene-loading" role="status"><div className="loading-line" /><span>공간을 펼치고 있어요.</span></div>}
        {slots && project.area_m2 && createPortal(`전용 ${project.area_m2}m² · 약 ${(project.area_m2 / 3.3058).toFixed(1)}평`, slots.area)}
        {slots && createPortal(<><label htmlFor="space-height">내 키</label><input id="space-height" type="range" min={145} max={195} step={1} value={heightCm} onChange={(event) => { hasInteracted.current = true; setHeightCm(Number(event.target.value)); }} onKeyDown={(event) => { if (event.key.startsWith('Arrow')) event.stopPropagation(); }} aria-valuetext={`키 ${heightCm}센티미터, 눈높이 ${Math.round(eyeHeightM * 100)}센티미터`} /><b>{heightCm}cm</b></>, slots.height)}
      </div>
      <div className="space-dashboard-footer"><p><i />{isSample ? '샘플 3D 공간 · 실제 방 복원 결과가 아닙니다.' : '사진으로 재구성한 참고용 공간입니다. 실제 치수와 다를 수 있어요.'}</p><span className="micro-label">LOOK CLOSER. FEEL THE SPACE.</span></div>
    </section>
    {viewerError && <div className="space-inline-error" role="alert">{viewerError}</div>}
    <div className="space-action-strip"><Link to={`/compare?a=${project.id}`}><SpaceIcon name="cube" /><span>다른 방과 나란히 비교</span><span>↗</span></Link><button onClick={onGoUpload}><SpaceIcon name="photo" /><span>사진 관리 · 공간 다시 만들기</span><span>↗</span></button><a href={project.asset_url} target="_blank" rel="noreferrer"><SpaceIcon name="expand" /><span>새 탭에서 크게 보기</span><span>↗</span></a><button onClick={() => void saveHtml()}><SpaceIcon name="save" /><span>HTML 파일로 저장</span><span>↓</span></button></div>
    {(sources.length > 0 || project.memo) && <section className="space-source-section" id="room-originals"><div className="space-source-heading"><div><p className="micro-label">BACK TO THE DETAILS</p><h2>사진으로 한 번 더.</h2></div><span>{photos.length}장의 방 사진{floorplans.length > 0 ? ` · ${floorplans.length}장의 평면도` : ''}</span></div><div className="space-source-grid">{sources.map((file, index) => <button key={file.id} className="space-source-photo" onClick={() => setPhotoIndex(index)} aria-label={`${file.file_kind === 'floorplan' ? '평면도' : '방 사진'} ${index + 1} 크게 보기`}><div><img src={file.public_url} alt={file.original_filename} loading="lazy" /><SpaceIcon name="expand" /></div><span><b>{String(index + 1).padStart(2, '0')}</b>{file.file_kind === 'floorplan' ? '평면도' : '방 사진'}<span>↗</span></span></button>)}</div>{project.memo && <p className="space-project-memo"><span className="micro-label">A NOTE TO REMEMBER</span>{project.memo}</p>}</section>}
    <dialog ref={lightboxRef} className="space-lightbox" onClose={() => setPhotoIndex(null)} onClick={(event) => { if (event.target === event.currentTarget) lightboxRef.current?.close(); }} onKeyDown={(event) => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); movePhoto(event.key === 'ArrowRight' ? 1 : -1); } }} aria-label="원본 사진 크게 보기">
      {photoIndex !== null && sources[photoIndex] && <div className="lightbox-content"><div className="lightbox-header"><span className="micro-label">THE ORIGINAL · {String(photoIndex + 1).padStart(2, '0')} / {String(sources.length).padStart(2, '0')}</span><button aria-label="원본 사진 닫기" onClick={() => lightboxRef.current?.close()}>×</button></div><img src={sources[photoIndex].public_url} alt={sources[photoIndex].original_filename} /><div className="lightbox-footer"><button aria-label="이전 원본 사진" onClick={() => movePhoto(-1)} disabled={sources.length < 2}>← 이전</button><span>{sources[photoIndex].file_kind === 'floorplan' ? '평면도' : '방 사진'}</span><button aria-label="다음 원본 사진" onClick={() => movePhoto(1)} disabled={sources.length < 2}>다음 →</button></div></div>}
    </dialog>
  </div>;
}
