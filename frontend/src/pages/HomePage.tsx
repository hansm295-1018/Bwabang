import BrandLogo from '../components/BrandLogo';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { HealthOut, ProjectSummaryOut } from '../types/api';
import MakingRooms from '../components/MakingRooms';
import RoomInfo from '../components/RoomInfo';
import RoomArchive, { Arrow, RoomImage, ROOM_STATUS } from '../components/RoomArchive';
import IntroHero from '../components/IntroHero';
import HomeShowcase from '../components/HomeShowcase';
import '../archive.css';

const ROOM_TYPES = ['오픈형 원룸', '분리형 원룸', '투룸', '행복주택', '오피스텔'];

export default function HomePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [health, setHealth] = useState<HealthOut | null>(null);
  const [projects, setProjects] = useState<ProjectSummaryOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [roomType, setRoomType] = useState(ROOM_TYPES[0]);
  const [areaM2, setAreaM2] = useState('20');
  const [memo, setMemo] = useState('');
  const [creating, setCreating] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const [view, setView] = useState<'gallery' | 'grid'>('gallery');
  const [showInfo, setShowInfo] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(location.state?.roomId ?? null);

  const visibleRooms = useMemo(() => projects.filter((room) => {
    const matches = `${room.title} ${room.room_type} ${room.memo}`.toLocaleLowerCase().includes(query.toLocaleLowerCase());
    return matches && (filter === 'all' || (filter === 'ready' ? room.status === 'ready' : room.status !== 'ready'));
  }).sort((a, b) => sort === 'area'
    ? (a.area_m2 ?? Infinity) - (b.area_m2 ?? Infinity)
    : b.created_at.localeCompare(a.created_at)), [projects, query, filter, sort]);
  const activeIndex = Math.max(0, visibleRooms.findIndex((room) => room.id === activeId));

  async function loadAll() {
    setLoading(true); setError(null);
    const [list, connection] = await Promise.allSettled([api.listProjects(), api.health()]);
    if (list.status === 'fulfilled') setProjects(list.value);
    else setError(list.reason instanceof Error ? list.reason.message : '보관함을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
    setHealth(connection.status === 'fulfilled' ? connection.value : null);
    setLoading(false);
  }
  useEffect(() => { void loadAll(); }, []);
  const refreshRooms = useCallback(async () => {
    try { setProjects(await api.listProjects()); } catch { /* 다음 확인 때 다시 받는다 */ }
  }, []);
  // 3D 생성을 시작하고 돌아온 경우에는 인트로를 건너뛰고 보관함(진행률)부터 보여준다.
  const returnedRoomId = location.state?.roomId;
  useEffect(() => {
    if (loading || !returnedRoomId) return;
    const header = document.querySelector<HTMLElement>('.archive-header');
    if (header) window.scrollTo({ top: header.offsetTop, behavior: 'instant' });
  }, [loading, returnedRoomId]);
  function toggleCompare(id: string) {
    setCompareIds((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev.slice(-1), id]);
  }
  function openCreate() { setFormError(null); dialogRef.current?.showModal(); }
  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) { setFormError('방 이름을 입력해 주세요.'); return; }
    const area = areaM2.trim() ? Number(areaM2) : null;
    if (area !== null && (!Number.isFinite(area) || area <= 0)) { setFormError('전용면적은 0보다 큰 숫자로 입력해 주세요.'); return; }
    setCreating(true); setFormError(null);
    try {
      const project = await api.createProject({ title: title.trim(), room_type: roomType, area_m2: area, memo: memo.trim() });
      dialogRef.current?.close(); navigate(`/rooms/${project.id}`);
    } catch (err) { setFormError(err instanceof Error ? err.message : '방을 등록하지 못했어요.'); }
    finally { setCreating(false); }
  }
  async function handleSeedDemo() {
    setSampleError(null); setSeeding(true);
    try { const result = await api.seedDemo(); navigate(result.share_path); }
    catch (err) { setSampleError(err instanceof Error ? err.message : '샘플을 열지 못했어요.'); }
    finally { setSeeding(false); }
  }
  async function handleDelete(id: string) {
    if (!window.confirm('이 방과 업로드한 사진, 생성된 3D 결과를 삭제할까요?')) return;
    try {
      await api.deleteProject(id);
      setProjects((prev) => prev.filter((room) => room.id !== id));
      setCompareIds((prev) => prev.filter((item) => item !== id));
    } catch (err) { setError(err instanceof Error ? err.message : '삭제하지 못했어요.'); }
  }

  return <div className="archive-page">
    <a className="archive-skip" href="#room-library">보관함으로 바로가기</a>
    <IntroHero roomCount={projects.length} onCreate={openCreate} />
    <HomeShowcase onSample={() => void handleSeedDemo()} seeding={seeding} error={sampleError} onCompare={() => navigate('/compare')} />
    <header className="archive-header">
      <BrandLogo />
      <nav aria-label="주 메뉴"><a className="active" href="#room-library">내 방 보관함<span>{String(projects.length).padStart(2, '0')}</span></a><Link to="/compare">방 비교하기<Arrow /></Link></nav>
      <button className="archive-add" onClick={openCreate}><span>+</span>새 방 담기</button>
    </header>
    <main>
      <MakingRooms rooms={projects} onChange={refreshRooms} />
      <section id="room-library" className="archive-library" aria-label="내 방 보관함">
        <div className="library-toolbar">
          <div className="library-filters" aria-label="보관함 보기">{[['all', '모든 방'], ['ready', '3D 준비 완료'], ['pending', '준비 중']].map(([value, label]) => <button key={value} className={!showInfo && filter === value ? 'active' : ''} onClick={() => { setShowInfo(false); setFilter(value); }} aria-pressed={!showInfo && filter === value}>{label}{value === 'all' && <span>{projects.length}</span>}</button>)}<button className={`library-info ${showInfo ? 'active' : ''}`} onClick={() => setShowInfo(true)} aria-pressed={showInfo}>방 정보</button></div>
          {!showInfo && <div className="library-tools">
            <label className="archive-search"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" strokeWidth="1.3" /><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.3" /></svg><input type="search" placeholder="어떤 방을 찾으세요?" aria-label="보관함 검색" value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button aria-label="검색어 지우기" onClick={() => setQuery('')}>×</button>}</label>
            <select aria-label="방 정렬" value={sort} onChange={(event) => setSort(event.target.value)}><option value="recent">최근 담은 순</option><option value="area">면적 작은 순</option></select>
            <div className="view-switch" aria-label="보기 방식"><button className={view === 'gallery' ? 'active' : ''} onClick={() => setView('gallery')} aria-pressed={view === 'gallery'} aria-label="입체 보관함"><svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m4 2 12 2M4 18l12-2M2.5 6h15v8h-15z" stroke="currentColor" strokeWidth="1.2" /></svg></button><button className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} aria-pressed={view === 'grid'} aria-label="전체 목록"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M2.5 2.5h5v5h-5zm10 0h5v5h-5zm-10 10h5v5h-5zm10 0h5v5h-5z" stroke="currentColor" strokeWidth="1.2" /></svg></button></div>
          </div>}
        </div>
        {error && <div className="archive-error" role="alert"><span>보관함을 불러오는 중 문제가 생겼어요. {error}</span><button onClick={() => void loadAll()}>다시 시도<Arrow /></button></div>}
        {showInfo ? <RoomInfo />
          : loading ? <div className="archive-loading" role="status"><div className="loading-line" /><span>나의 공간을 꺼내고 있어요.</span></div>
          : visibleRooms.length > 0 ? view === 'gallery' ? <RoomArchive rooms={visibleRooms} activeIndex={activeIndex} onSelect={(index) => setActiveId(visibleRooms[index]?.id ?? null)} compareIds={compareIds} onCompare={toggleCompare} onDelete={(id) => void handleDelete(id)} />
          : <div className="archive-grid">{visibleRooms.map((room, index) => <article className="archive-grid-card" key={room.id}><Link to={`/rooms/${room.id}`} className="grid-room-photo"><RoomImage room={room} /><span>{String(index + 1).padStart(2, '0')}</span></Link><div className="grid-room-info"><p>{room.room_type}<span>{room.area_m2 ?? '—'} m²</span></p><Link to={`/rooms/${room.id}`}><h2>{room.title}</h2></Link><div className="grid-room-bottom"><span><i className={room.status === 'ready' ? 'is-ready' : ''} />{ROOM_STATUS[room.status]}</span><button onClick={() => toggleCompare(room.id)} aria-pressed={compareIds.includes(room.id)}>{compareIds.includes(room.id) ? '✓ 비교 선택' : '+ 비교'}</button></div></div></article>)}</div>
          : <div className="archive-empty">{projects.length === 0 && !error ? <><div className="empty-room-art" aria-hidden="true"><span /><span /><span>YOUR NEXT<br />SPACE.</span></div><p className="micro-label">A NEW CHAPTER STARTS HERE</p><h2>마음에 든 첫 번째 방을 담아보세요.</h2><p>사진과 전용면적을 모아두면, 공간을 더 쉽게 비교할 수 있어요.</p><button className="archive-primary" onClick={openCreate}>첫 번째 방 담기<Arrow /></button></> : <><span className="empty-search-symbol" aria-hidden="true">⌕</span><h2>{error ? '보관함에 연결하지 못했어요.' : '찾으시는 방이 아직 없어요.'}</h2><p>{error ? '연결 상태를 확인한 뒤 다시 불러와 주세요.' : '다른 검색어나 필터로 다시 둘러보세요.'}</p><button className="archive-primary" onClick={() => { if (error) void loadAll(); else { setQuery(''); setFilter('all'); } }}>{error ? '다시 불러오기' : '모든 방 보기'}<Arrow /></button></>}</div>}
      </section>
    </main>
    <footer className="archive-footer"><span>SMALL ROOMS. BIG POSSIBILITIES.</span><p><i className={health ? 'is-ready' : ''} />{loading ? '보관함 연결 중' : health ? '나의 공간이 연결되어 있어요' : '연결을 확인해 주세요'}<button onClick={() => void loadAll()} disabled={loading}>새로고침 ↗</button></p><span>봐방 © {new Date().getFullYear()}</span></footer>
    {compareIds.length > 0 && <aside className="archive-compare-dock" aria-label="선택한 방 비교"><div><span className="micro-label">SIDE BY SIDE</span><p>{compareIds.length}개 방을 골랐어요<span>{compareIds.length < 2 ? '비교할 방을 하나 더 선택해 주세요.' : '두 공간을 나란히 둘러볼 준비가 됐어요.'}</span></p><div className="dock-room-names">{compareIds.map((id, index) => <span key={id}>{index === 0 ? 'A' : 'B'} · {projects.find((room) => room.id === id)?.title}</span>)}</div></div><button onClick={() => setCompareIds([])} className="dock-cancel">선택 해제</button><button className="archive-primary" disabled={compareIds.length !== 2} onClick={() => navigate(`/compare?a=${compareIds[0]}&b=${compareIds[1]}`)}>나란히 비교하기<Arrow /></button></aside>}
    <dialog ref={dialogRef} className="archive-dialog" onCancel={(event) => { if (creating) event.preventDefault(); }}>
      <div className="dialog-heading"><span className="micro-label">ADD TO YOUR ARCHIVE</span><button aria-label="새 방 등록 닫기" onClick={() => dialogRef.current?.close()} disabled={creating}>×</button></div>
      <h2>다음 공간을 담아볼까요?</h2><p>방 이름과 전용면적을 적고, 사진을 올려주세요.</p>
      <form onSubmit={handleCreate}>
        <label>방 이름<input autoFocus type="text" placeholder="예: 군자역 햇살 좋은 원룸" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} /></label>
        <div className="dialog-form-row"><label>방 유형<select value={roomType} onChange={(event) => setRoomType(event.target.value)}>{ROOM_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label><label>전용면적 (m²)<input type="number" min="0.01" step="0.01" placeholder="예: 19.83" value={areaM2} onChange={(event) => setAreaM2(event.target.value)} /></label></div>
        <label>기억할 것들 <span>선택</span><textarea placeholder="보증금과 월세, 역에서의 거리, 마음에 든 점…" rows={3} value={memo} onChange={(event) => setMemo(event.target.value)} /></label>
        {formError && <div className="archive-form-error" role="alert">{formError}</div>}
        <button type="submit" className="archive-primary" disabled={creating}>{creating ? '보관함에 담는 중…' : '방 담고 사진 올리기'}<Arrow /></button>
      </form>
    </dialog>
  </div>;
}
