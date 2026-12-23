import BrandLogo from '../components/BrandLogo';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { prepareRoomFrame, SceneDrafting, sendRoomHeight, setRoomView, SpaceIcon } from '../components/EmbeddedViewer';
import type { ProjectDetailOut, ProjectSummaryOut } from '../types/api';
import { useWalkKeys } from '../useWalkKeys';
import '../archive.css';
import '../project.css';
import '../compare.css';

type Mode = 'orbit' | 'top' | 'walk';
const MODES = [['orbit', 'orbit', '돌려 보기'], ['top', 'top', '위에서 보기'], ['walk', 'walk', '눈높이로 보기']] as const;
function area(value: number) { return Number(value.toFixed(2)).toString(); }
function useRoom(id: string) {
  const [room, setRoom] = useState<ProjectDetailOut | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setRoom(null); setError(null); setLoading(Boolean(id));
    if (!id) return;
    void api.getProject(id).then((data) => { if (!cancelled) setRoom(data); })
      .catch(() => { if (!cancelled) setError('방을 불러오지 못했어요. 다른 방을 선택해 주세요.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id]);
  return { room, loading, error };
}

function AreaStudy({ roomA, roomB }: { roomA: ProjectDetailOut | null; roomB: ProjectDetailOut | null }) {
  if (!roomA?.area_m2 || !roomB?.area_m2) return <div className="compare-area-study study-awaiting"><SpaceIcon name="cube" /><span className="micro-label">TWO SPACES. ONE PERSPECTIVE.</span></div>;
  const maximum = Math.max(roomA.area_m2, roomB.area_m2);
  const sizeA = 67 * Math.sqrt(roomA.area_m2 / maximum), sizeB = 67 * Math.sqrt(roomB.area_m2 / maximum);
  const diamond = (cx: number, cy: number, size: number) => `${cx},${cy-size*.48} ${cx+size},${cy} ${cx},${cy+size*.48} ${cx-size},${cy}`;
  return <figure className="compare-area-study" aria-label={`전용면적 비율 도식. 방 A ${roomA.area_m2}제곱미터, 방 B ${roomB.area_m2}제곱미터`}><svg viewBox="0 0 310 135" role="img" aria-label="두 방의 전용면적 비율"><defs><pattern id="area-hatch-a" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 5 5 0" stroke="#adb79d" strokeWidth=".6" /></pattern><pattern id="area-hatch-b" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 5 5 0" stroke="#b5a8df" strokeWidth=".6" /></pattern></defs><path d="M19 76h269M104 7v92m104-92v102" stroke="#dce0d4" strokeWidth=".7" strokeDasharray="2 4" /><polygon points={diamond(104,53,sizeA)} fill="url(#area-hatch-a)" stroke="#59664c" strokeWidth="1" /><polygon points={diamond(208,72,sizeB)} fill="url(#area-hatch-b)" stroke="#8170d7" strokeWidth="1" /><path d={`M${104-sizeA} 53v9l${sizeA} ${sizeA*.48} ${sizeA} ${-sizeA*.48}v-9M104 ${53+sizeA*.48}v9`} fill="none" stroke="#a5af99" strokeWidth=".7" /><path d={`M${208-sizeB} 72v9l${sizeB} ${sizeB*.48} ${sizeB} ${-sizeB*.48}v-9M208 ${72+sizeB*.48}v9`} fill="none" stroke="#b2a1e0" strokeWidth=".7" /><circle cx="104" cy="53" r="2" fill="#59664c" /><circle cx="208" cy="72" r="2" fill="#8170d7" /><text x="48" y="110" fontSize="9" fill="#59664c" fontFamily="monospace">A / {area(roomA.area_m2)} m²</text><text x="178" y="128" fontSize="9" fill="#8b76c4" fontFamily="monospace">B / {area(roomB.area_m2)} m²</text></svg><figcaption>AREA STUDY <span>전용면적 비율</span></figcaption></figure>;
}

type PanelProps = { tag: 'A' | 'B'; room: ProjectDetailOut | null; loading: boolean; error: string | null; frameRef: RefObject<HTMLIFrameElement | null>; heightCm: number; heightTouched: boolean; mode: Mode; onMode: (mode: Mode) => void; onView: (mode: Mode) => void; onSupport: (supported: boolean) => void; };
function ComparisonPanel({ tag, room, loading, error, frameRef, heightCm, heightTouched, mode, onMode, onView, onSupport }: PanelProps) {
  const [supported, setSupported] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [frameError, setFrameError] = useState(false);
  useEffect(() => { setSupported(false); setFrameLoaded(false); setFrameError(false); onSupport(false); }, [room?.id, onSupport]);
  useEffect(() => {
    if (!expanded) return;
    const old = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    document.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = old; document.removeEventListener('keydown', onKey); };
  }, [expanded]);
  const photos = room?.files.filter((file) => file.file_kind === 'room_photo') ?? [];
  function onLoad() {
    const supports = prepareRoomFrame(frameRef.current, onView);
    setSupported(supports); onSupport(supports); setFrameLoaded(true);
    sendRoomHeight(frameRef.current, heightCm, heightTouched); setRoomView(frameRef.current, mode);
  }
  return <article className={`compare-room-panel panel-${tag.toLowerCase()}`} aria-label={`방 ${tag}`}>
    <header className="compare-room-heading"><span className="compare-room-letter">{tag}</span><div><span className="micro-label">SPACE {tag === 'A' ? '01' : '02'}</span><h2>{loading ? '공간을 불러오는 중…' : room?.title ?? '비교할 방을 선택해 주세요'}</h2><p>{room?.room_type ?? 'YOUR NEXT SPACE'}</p></div><strong>{room?.area_m2 ?? '—'}<small> m²</small></strong></header>
    <div className={`space-scene compare-model-scene ${expanded ? 'is-expanded' : ''}`}>
      {room?.asset_url ? <><iframe key={room.id} ref={frameRef} src={room.asset_url} title={`방 ${tag} ${room.title} 3D 뷰어`} sandbox="allow-scripts allow-same-origin allow-pointer-lock" allow="fullscreen" onLoad={onLoad} onError={() => { setFrameError(true); setFrameLoaded(true); }} />{!frameLoaded && <div className="scene-loading" role="status"><div className="loading-line" /><span>공간을 펼치고 있어요.</span></div>}<SceneDrafting label={`SPACE ${tag} / ${mode === 'top' ? 'PLAN VIEW' : mode === 'walk' ? 'EYE LEVEL' : 'ORBIT VIEW'}`} /><div className="scene-topline"><span className="micro-label"><i />{/mock|샘플/i.test(room.dimensions_summary ?? '') ? 'SAMPLE SPACE' : 'YOUR ROOM IN 3D'}</span><button aria-label={expanded ? `방 ${tag} 확대 닫기` : `방 ${tag} 크게 보기`} onClick={() => setExpanded(!expanded)}><SpaceIcon name="expand" /></button></div>{supported && <div className="scene-bottomline compare-panel-modes"><div className="scene-mode-switch" aria-label={`방 ${tag} 보기 방식`}>{MODES.map(([value,icon,label]) => <button key={value} aria-label={`방 ${tag} ${label}`} aria-pressed={mode === value} className={mode === value ? 'active' : ''} onClick={() => onMode(value)}><SpaceIcon name={icon} /><span>{label}</span></button>)}</div></div>}{frameError && <div className="compare-frame-error" role="alert">뷰어를 불러오지 못했어요. 방 상세에서 다시 확인해 주세요.</div>}</>
        : <div className="compare-model-empty">{photos[0] && <img src={photos[0].public_url} alt="" />}<div><SpaceIcon name="cube" /><span className="micro-label">{loading ? 'OPENING YOUR SPACE' : 'A SPACE IN THE MAKING'}</span><h3>{loading ? '공간을 열고 있어요.' : error ?? (room ? '사진을 3D 공간으로.' : '다음 공간을 골라주세요.')}</h3><p>{room ? '사진을 올리고 3D를 만들면 여기서 나란히 둘러볼 수 있어요.' : '위의 목록에서 비교할 방을 선택해 주세요.'}</p>{room && <Link className="archive-primary" to={`/rooms/${room.id}`}>방 사진 확인하기<SpaceIcon name="arrow" /></Link>}</div></div>}
    </div>
    <div className="compare-room-footer"><div className="compare-photo-strip">{photos.slice(0,4).map((photo,index) => <a key={photo.id} href={photo.public_url} target="_blank" rel="noreferrer" aria-label={`방 ${tag} 원본 사진 ${index + 1} 보기`}><img src={photo.public_url} alt="" /></a>)}<span>{photos.length.toString().padStart(2,'0')} PHOTOS</span></div>{room && <Link className="compare-detail-link" to={`/rooms/${room.id}`}>이 방 자세히<SpaceIcon name="arrow" /></Link>}</div>
  </article>;
}

export default function ComparePage() {
  useWalkKeys();
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState<ProjectSummaryOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [heightCm, setHeightCm] = useState(170);
  const [modeA, setModeA] = useState<Mode>('orbit'), [modeB, setModeB] = useState<Mode>('orbit');
  const [supportA, setSupportA] = useState(false), [supportB, setSupportB] = useState(false);
  const [copied, setCopied] = useState(false), [copyError, setCopyError] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const frameARef = useRef<HTMLIFrameElement>(null), frameBRef = useRef<HTMLIFrameElement>(null);
  const heightTouched = useRef(false);
  const idA = searchParams.get('a') ?? '', idB = searchParams.get('b') ?? '';
  const a = useRoom(idA), b = useRoom(idB);
  const eyeHeight = heightCm - 11;
  async function loadProjects() {
    setLoading(true); setListError(null);
    try { setProjects(await api.listProjects()); } catch (error) { setListError(error instanceof Error ? error.message : '보관함을 불러오지 못했어요.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadProjects(); return () => window.clearTimeout(copyTimer.current); }, []);
  useEffect(() => {
    if (!projects.length) return;
    const order = [...projects].sort((x,y) => Number(y.status === 'ready') - Number(x.status === 'ready'));
    const nextA = searchParams.has('a') ? idA : order[0]?.id ?? '';
    const nextB = searchParams.has('b') && idB !== nextA ? idB : order.find((room) => room.id !== nextA)?.id ?? '';
    if (!searchParams.has('a') || !searchParams.has('b') || (idA && idA === idB)) setSearchParams({ a: nextA, b: nextB }, { replace: true });
  }, [projects,searchParams,idA,idB,setSearchParams]);
  useEffect(() => { sendRoomHeight(frameARef.current,heightCm,heightTouched.current); sendRoomHeight(frameBRef.current,heightCm,heightTouched.current); }, [heightCm]);
  function updatePair(nextA: string, nextB: string) {
    if (nextA && nextA === nextB) nextB = projects.find((room) => room.id !== nextA)?.id ?? '';
    setSearchParams({ a: nextA, b: nextB }, { replace: true });
  }
  function changeMode(tag: 'A' | 'B', value: Mode) { setRoomView(tag === 'A' ? frameARef.current : frameBRef.current,value); (tag === 'A' ? setModeA : setModeB)(value); }
  async function copyLink() {
    setCopyError(false);
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); window.clearTimeout(copyTimer.current); copyTimer.current = window.setTimeout(() => setCopied(false),1800); }
    catch { setCopyError(true); }
  }
  const comparison = useMemo(() => {
    if (!a.room?.area_m2 || !b.room?.area_m2) return null;
    const diff = b.room.area_m2 - a.room.area_m2;
    if (Math.abs(diff) < .005) return { same: true, larger: '', difference: '0', percent: 0, text: '두 방의 전용면적이 같아요.' };
    const larger = diff > 0 ? 'B' : 'A';
    return { same: false, larger, difference: area(Math.abs(diff)), percent: Math.round(Math.abs(diff)/Math.min(a.room.area_m2,b.room.area_m2)*100), text: `방 ${larger}가 ${area(Math.abs(diff))}m² 더 넓어요.` };
  }, [a.room,b.room]);
  const hasSamples = [a.room,b.room].some((room) => /mock|샘플/i.test(room?.dimensions_summary ?? ''));

  return <div className="archive-page compare-page"><a className="archive-skip" href="#compare-spaces">두 공간으로 바로가기</a><header className="archive-header"><BrandLogo /><nav aria-label="주 메뉴"><Link to="/">내 방 보관함</Link><span className="project-nav-current">공간 비교</span></nav><button className="archive-add share-room" onClick={() => void copyLink()}><SpaceIcon name="share" />{copied ? '복사했어요' : '비교 링크 공유'}</button></header>
    <main id="compare-spaces"><div className="project-breadcrumb"><Link to="/">← 내 방 보관함</Link><span>/</span><span>두 공간 비교하기</span></div><section className="compare-intro"><div><p className="micro-label"><span />SIDE BY SIDE, AT YOUR OWN PACE.</p><h1>두 공간을,<br /><span>같은 눈높이로.</span></h1></div><div className="compare-intro-aside"><p>좋아하는 장면을 넘어,<br />나에게 맞는 공간을 찾아보세요.</p><AreaStudy roomA={a.room} roomB={b.room} /></div></section>
    {copyError && <p className="space-inline-error" role="alert">링크를 복사하지 못했어요. 주소창의 주소를 복사해 주세요.</p>}
    {loading ? <div className="archive-loading" role="status"><div className="loading-line" />두 공간을 꺼내고 있어요.</div> : listError ? <div className="space-error-state" role="alert"><h2>보관함을 불러오지 못했어요.</h2><p>{listError}</p><button className="archive-primary" onClick={() => void loadProjects()}>다시 불러오기<SpaceIcon name="arrow" /></button></div> : projects.length < 2 ? <div className="space-error-state"><SpaceIcon name="cube" /><h2>함께 볼 공간을 하나 더 담아주세요.</h2><p>방 두 개가 모이면 크기와 분위기를 나란히 비교할 수 있어요.</p><Link className="archive-primary" to="/">내 방 보관함으로<SpaceIcon name="arrow" /></Link></div> : <>
      <div className="compare-selection">{(['A','B'] as const).map((tag) => <label key={tag} className={`compare-select-room select-${tag.toLowerCase()}`}><span className="compare-select-tag">{tag}</span><div><span className="micro-label">{tag === 'A' ? 'THE FIRST SPACE' : 'ANOTHER POSSIBILITY'}</span><select aria-label={`방 ${tag} 선택`} value={tag === 'A' ? idA : idB} onChange={(event) => tag === 'A' ? updatePair(event.target.value,idB) : updatePair(idA,event.target.value)}><option value="">비교할 방을 선택해 주세요</option>{(tag === 'A' ? idA : idB) && !projects.some((room) => room.id === (tag === 'A' ? idA : idB)) && <option value={tag === 'A' ? idA : idB}>선택한 방을 찾을 수 없어요</option>}{projects.map((room) => <option key={room.id} value={room.id} disabled={room.id === (tag === 'A' ? idB : idA)}>{room.title}{room.area_m2 ? ` · ${room.area_m2}m²` : ''}{room.status === 'ready' ? '' : ' · 3D 준비 전'}</option>)}</select></div></label>)}<button className="compare-swap" onClick={() => updatePair(idB,idA)} disabled={!idA && !idB} aria-label="두 방 좌우 바꾸기">⇄</button></div>
      <section className="compare-perspective" aria-label="두 방 공통 보기 설정"><div className="compare-height"><SpaceIcon name="walk" /><div><label htmlFor="pair-height">나의 눈높이</label><span>{heightCm}<small> cm</small></span></div><input id="pair-height" aria-label="두 방 공통 키" type="range" min={145} max={195} value={heightCm} aria-valuetext={`키 ${heightCm}센티미터, 눈높이 ${eyeHeight}센티미터`} onChange={(event) => { heightTouched.current = true; setHeightCm(Number(event.target.value)); }} /><span className="pair-eye-height">눈높이 {eyeHeight}cm</span></div><div className="compare-common-modes"><span className="micro-label">ONE PERSPECTIVE</span><div>{MODES.map(([value,icon,label]) => <button key={value} disabled={!supportA || !supportB} aria-label={`두 방 ${label}`} aria-pressed={modeA === value && modeB === value} className={modeA === value && modeB === value ? 'active' : ''} onClick={() => { changeMode('A',value); changeMode('B',value); }}><SpaceIcon name={icon} /><span>{label}</span></button>)}</div></div></section>
      <div className="compare-view-grid"><ComparisonPanel tag="A" room={a.room} loading={a.loading} error={a.error} frameRef={frameARef} heightCm={heightCm} heightTouched={heightTouched.current} mode={modeA} onMode={(value) => changeMode('A',value)} onView={setModeA} onSupport={setSupportA} /><ComparisonPanel tag="B" room={b.room} loading={b.loading} error={b.error} frameRef={frameBRef} heightCm={heightCm} heightTouched={heightTouched.current} mode={modeB} onMode={(value) => changeMode('B',value)} onView={setModeB} onSupport={setSupportB} /></div>
      <section className="compare-difference" aria-label="두 방 면적 차이"><span className="micro-label">A LITTLE MORE ROOM.</span><h2>{comparison?.text ?? '전용면적을 입력하면 크기를 비교할 수 있어요.'}</h2>{comparison && !comparison.same && <div><strong>+{comparison.difference}<small> m²</small></strong><span>방 {comparison.larger}의 여유 · 약 {comparison.percent}% 더 넓은 전용면적</span></div>}<div className="area-ratio-lines" aria-hidden="true"><span style={{ width: a.room?.area_m2 && b.room?.area_m2 ? `${a.room.area_m2/Math.max(a.room.area_m2,b.room.area_m2)*100}%` : '0%' }} /><span style={{ width: a.room?.area_m2 && b.room?.area_m2 ? `${b.room.area_m2/Math.max(a.room.area_m2,b.room.area_m2)*100}%` : '0%' }} /></div></section>
      <section className="compare-details"><div><p className="micro-label">THE DETAILS THAT MATTER</p><h2>내가 기억할 차이.</h2><p>면적과 사진, 남겨둔 메모까지.<br />나의 기준으로 한 번 더 살펴보세요.</p></div><table><caption className="sr-only">방 A와 방 B의 상세 정보 비교</caption><thead><tr><th scope="col">살펴볼 것</th><th scope="col">A <span>{a.room?.title ?? '선택 전'}</span></th><th scope="col">B <span>{b.room?.title ?? '선택 전'}</span></th></tr></thead><tbody>{[['전용면적',a.room?.area_m2 ? `${a.room.area_m2} m²` : '미입력',b.room?.area_m2 ? `${b.room.area_m2} m²` : '미입력'],['방 유형',a.room?.room_type ?? '—',b.room?.room_type ?? '—'],['방 사진',a.room ? `${a.room.files.filter((file) => file.file_kind === 'room_photo').length}장` : '—',b.room ? `${b.room.files.filter((file) => file.file_kind === 'room_photo').length}장` : '—'],['나의 메모',a.room?.memo || '남긴 메모가 없어요.',b.room?.memo || '남긴 메모가 없어요.']].map(([label,valueA,valueB]) => <tr key={label}><th scope="row">{label}</th><td>{valueA}</td><td>{valueB}</td></tr>)}</tbody></table></section>
      <p className="compare-accuracy-note">{hasSamples ? '현재 3D는 샘플 모형입니다. 면적 비교는 입력한 전용면적을 기준으로 합니다.' : '사진으로 재구성한 참고용 공간입니다. 실제 구조와 치수는 실측과 다를 수 있어요.'}</p>
    </>}
    </main><footer className="archive-footer"><span>SMALL ROOMS. BIG POSSIBILITIES.</span><Link to="/">나의 다음 공간 찾기 ↗</Link><span>봐방 © {new Date().getFullYear()}</span></footer><span className="sr-only" role="status" aria-live="polite">{copied ? '비교 링크를 복사했습니다.' : ''}</span>
  </div>;
}
