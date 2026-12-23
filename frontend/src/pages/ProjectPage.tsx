import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import FloorplanEditor2D from '../components/FloorplanEditor2D';
import RoomViewerSlot from '../components/RoomViewerSlot';
import UploadPanel from '../components/UploadPanel';
import type { JobOut, ProjectDetailOut } from '../types/api';

type StepTab = 'upload' | 'editor' | 'viewer';

export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [project, setProject] = useState<ProjectDetailOut | null>(null);
  const [activeJob, setActiveJob] = useState<JobOut | null>(null);
  const [tab, setTab] = useState<StepTab>('upload');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const fetchProject = useCallback(async () => {
    if (!projectId) return;
    try {
      const data = await api.getProject(projectId);
      setProject(data);
      setActiveJob(data.latest_job);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '프로젝트를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void fetchProject();
  }, [fetchProject]);

  // Poll job while queued / processing
  useEffect(() => {
    if (!activeJob || (activeJob.status !== 'queued' && activeJob.status !== 'processing')) {
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const updated = await api.getJob(activeJob.id);
        setActiveJob(updated);
        if (updated.status === 'done' || updated.status === 'failed') {
          await fetchProject();
        }
      } catch {
        // ignore transient polling error
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [activeJob, fetchProject]);

  async function handleCopyShareLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked fallback
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="row">
          <Link to="/">
            <button>← 보관함</button>
          </Link>
          {project && (
            <>
              <span style={{ fontWeight: 700, fontSize: 15 }}>{project.title}</span>
              {project.area_m2 && <span className="badge">전용 {project.area_m2}㎡</span>}
              <span className={`badge ${project.status}`}>{project.status}</span>
            </>
          )}
        </div>
        <button onClick={() => void handleCopyShareLink()}>
          {copied ? '✅ 링크 복사됨' : '🔗 공유 링크 복사'}
        </button>
      </header>

      <main className="container">
        {loading ? (
          <div className="card muted">불러오는 중...</div>
        ) : error || !project ? (
          <div className="error-bar">{error ?? '프로젝트를 찾을 수 없습니다.'}</div>
        ) : (
          <>
            <nav className="tabs">
              <button
                className={`tab-btn ${tab === 'upload' ? 'active' : ''}`}
                onClick={() => setTab('upload')}
              >
                1. 업로드 · 3D 생성 ({project.files.length})
              </button>
              <button
                className={`tab-btn ${tab === 'editor' ? 'active' : ''}`}
                onClick={() => setTab('editor')}
              >
                2. 2D 보정 · 크기 맞추기
              </button>
              <button
                className={`tab-btn ${tab === 'viewer' ? 'active' : ''}`}
                onClick={() => setTab('viewer')}
              >
                3. 3D 뷰어 슬롯 · 가구 배치 ({project.furniture.length})
              </button>
            </nav>

            {tab === 'upload' && (
              <UploadPanel
                project={project}
                activeJob={activeJob}
                onRefresh={fetchProject}
                onJobStarted={(job) => setActiveJob(job)}
                onGoStep={(next) => setTab(next)}
              />
            )}

            {tab === 'editor' && (
              <FloorplanEditor2D
                project={project}
                onRefresh={fetchProject}
                onGoViewer={() => setTab('viewer')}
              />
            )}

            {tab === 'viewer' && <RoomViewerSlot project={project} onRefresh={fetchProject} />}
          </>
        )}
      </main>
    </>
  );
}
