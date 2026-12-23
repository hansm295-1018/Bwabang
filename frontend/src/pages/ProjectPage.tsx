import BrandLogo from '../components/BrandLogo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import EmbeddedViewer, { SpaceIcon } from '../components/EmbeddedViewer';
import UploadPanel from '../components/UploadPanel';
import PhotoOrbit from '../components/PhotoOrbit';
import RoomInfo from '../components/RoomInfo';
import type { JobOut, ProjectDetailOut } from '../types/api';
import '../archive.css';
import '../project.css';

type ViewTab = 'viewer' | 'upload';
const STATUS_LABEL: Record<string, string> = { draft: '사진을 모으는 중', queued: '생성을 기다리는 중', processing: '공간을 만드는 중', ready: '둘러볼 준비가 됐어요', failed: '다시 생성해 주세요' };

export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectDetailOut | null>(null);
  const [activeJob, setActiveJob] = useState<JobOut | null>(null);
  const [tab, setTab] = useState<ViewTab>('upload');
  const [infoOpens, setInfoOpens] = useState(0);
  const [infoWide, setInfoWide] = useState(false);
  const infoRef = useRef<HTMLElement>(null);
  const initializedTab = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [shareError, setShareError] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);

  const fetchProject = useCallback(async () => {
    if (!projectId) return;
    try {
      const data = await api.getProject(projectId);
      setProject(data); setActiveJob(data.latest_job);
      if (!initializedTab.current) {
        initializedTab.current = true;
        setTab(data.status === 'ready' && data.asset_url ? 'viewer' : 'upload');
      }
      setError(null);
    } catch (err) { setError(err instanceof Error ? err.message : '방 정보를 불러오지 못했어요.'); }
    finally { setLoading(false); }
  }, [projectId]);

  useEffect(() => {
    initializedTab.current = false; setLoading(true); setProject(null); setActiveJob(null);
    void fetchProject();
  }, [fetchProject]);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  useEffect(() => {
    if (!activeJob || (activeJob.status !== 'queued' && activeJob.status !== 'processing')) return;
    const timer = window.setInterval(async () => {
      try {
        const updated = await api.getJob(activeJob.id);
        setActiveJob(updated);
        if (updated.status === 'done') { await fetchProject(); setTab('viewer'); }
        else if (updated.status === 'failed') await fetchProject();
      } catch { /* Retry transient connection failures on the next poll. */ }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [activeJob, fetchProject]);

  // 방에 들어오면 정보 창을 열어 둔다. 휴대폰에서는 3D를 다 가려서 닫아 둔다
  useEffect(() => { if (window.innerWidth > 600) infoRef.current?.togglePopover(true); }, [project?.id]);

  async function handleCopyShareLink() {
    setShareError(false);
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true); window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch { setShareError(true); }
  }

  return <div className="archive-page project-page">
    <a className="archive-skip" href="#room-space">공간으로 바로가기</a>
    <header className="archive-header">
      <BrandLogo />
      <nav aria-label="주 메뉴"><Link to="/">내 방 보관함</Link><span className="project-nav-current">나의 공간</span></nav>
      <button className="archive-add share-room" onClick={() => void handleCopyShareLink()}><SpaceIcon name="share" />{copied ? '복사했어요' : '공간 공유하기'}</button>
    </header>
    <main id="room-space" className="project-main">
      <div className="project-breadcrumb"><Link to="/">← 내 방 보관함</Link><span>/</span><span>{project?.title ?? '나의 공간'}</span></div>
      <section className="project-heading">
        <div><p className="micro-label"><span />A CLOSER LOOK AT YOUR SPACE</p><h1>공간을,<br className="project-mobile-break" /> <span>내 눈높이로.</span></h1></div>
        {project && <div className="project-heading-aside"><PhotoOrbit files={project.files} /><div className="project-heading-detail"><h2>{project.title}</h2><p>{project.room_type}<span>전용 {project.area_m2 ?? '—'} m²</span></p></div></div>}
      </section>
      {shareError && <p className="space-inline-error" role="alert">링크를 복사하지 못했어요. 브라우저 주소창의 주소를 복사해 주세요.</p>}
      {loading ? <div className="archive-loading" role="status"><div className="loading-line" /><span>나의 공간을 열고 있어요.</span></div>
        : error || !project ? <div className="space-error-state" role="alert"><span className="micro-label">LET’S TRY AGAIN</span><h2>공간을 불러오지 못했어요.</h2><p>{error ?? '방을 찾을 수 없습니다.'}</p><button className="archive-primary" onClick={() => void fetchProject()}>다시 불러오기 <span>↗</span></button><Link to="/">보관함으로 돌아가기</Link></div>
        : <>
          <div className="project-tabbar"><nav aria-label="방 상세 메뉴"><button className={tab === 'viewer' ? 'active' : ''} onClick={() => setTab('viewer')} disabled={!project.asset_url} aria-pressed={tab === 'viewer'}><SpaceIcon name="cube" />공간 둘러보기</button><button className={tab === 'upload' ? 'active' : ''} onClick={() => setTab('upload')} aria-pressed={tab === 'upload'}><SpaceIcon name="photo" />사진 · 공간 관리<span>{project.files.length.toString().padStart(2, '0')}</span></button></nav><span className="project-status"><i className={project.status === 'ready' ? 'is-ready' : ''} />{STATUS_LABEL[project.status] ?? project.status}</span></div>
          {tab === 'viewer' ? <EmbeddedViewer key={project.id} project={project} onGoUpload={() => setTab('upload')} />
            : <section className="space-upload"><div className="space-upload-intro"><span className="micro-label">BUILD YOUR SPACE</span><h2>사진에서 시작되는 나의 공간.</h2><p>여러 각도의 사진을 모아두면 방의 구조를 더 자세히 살펴볼 수 있어요.</p></div><UploadPanel project={project} activeJob={activeJob} onRefresh={fetchProject} onJobStarted={() => { navigate('/', { state: { roomId: project.id } }); window.scrollTo(0, 0); }} onOpenViewer={() => setTab('viewer')} /></section>}
        </>}
    </main>
    {project && <>
      <button className="info-open" popoverTarget="room-info" aria-label="방 정보" title="방 정보"><img src="/bwabang-logo.png" alt="" /></button>
      <aside id="room-info" ref={infoRef} className={`info-panel ${infoWide ? 'is-wide' : ''}`} popover="manual" aria-label="방 정보" onToggle={(event) => { if (event.newState === 'open') setInfoOpens((count) => count + 1); }} onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.hidePopover(); }}>
        <div className="info-tools"><span>방 정보</span><button className="info-size" aria-label={infoWide ? '창 줄이기' : '창 키우기'} title={infoWide ? '창 줄이기' : '창 키우기'} onClick={() => setInfoWide(!infoWide)}><SpaceIcon name={infoWide ? 'shrink' : 'expand'} /></button><button popoverTarget="room-info" popoverTargetAction="hide" aria-label="창 닫기" title="창 닫기"><SpaceIcon name="close" /></button></div>
        {infoOpens > 0 && <RoomInfo key={project.id} roomId={project.id} opens={infoOpens} />}
      </aside>
    </>}
    <footer className="archive-footer"><span>SMALL ROOMS. BIG POSSIBILITIES.</span><Link to="/">다른 공간도 둘러볼까요? ↗</Link><span>봐방 © {new Date().getFullYear()}</span></footer>
    <span className="sr-only" role="status" aria-live="polite">{copied ? '공간 링크를 복사했습니다.' : ''}</span>
  </div>;
}
