import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { HealthOut, ProjectSummaryOut } from '../types/api';

const STATUS_LABEL: Record<string, string> = {
  draft: '작성 중',
  queued: '대기 중',
  processing: '생성 중',
  ready: '3D 준비됨',
  failed: '오류',
};

const RESULT_LABEL: Record<string, string> = {
  none: '미생성',
  floorplan_json: '평면도 JSON',
  mesh_glb: '3D 메쉬 (.glb)',
  splat: 'Gaussian Splat',
  pointcloud_ply: 'Point Cloud (.ply)',
  hybrid: 'JSON + 3D 파일',
};

export default function HomePage() {
  const navigate = useNavigate();
  const [health, setHealth] = useState<HealthOut | null>(null);
  const [projects, setProjects] = useState<ProjectSummaryOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [areaM2, setAreaM2] = useState('20');
  const [creating, setCreating] = useState(false);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [h, list] = await Promise.all([api.health(), api.listProjects()]);
      setHealth(h);
      setProjects(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : '백엔드 서버(localhost:8000)에 연결할 수 없습니다.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const parsedArea = areaM2.trim() ? Number(areaM2) : null;
      const proj = await api.createProject({
        title: title.trim(),
        area_m2: parsedArea && parsedArea > 0 ? parsedArea : null,
      });
      navigate(`/rooms/${proj.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '프로젝트 생성 실패');
    } finally {
      setCreating(false);
    }
  }

  async function handleSeedDemo() {
    setError(null);
    try {
      const res = await api.seedDemo();
      navigate(res.share_path);
    } catch (err) {
      setError(err instanceof Error ? err.message : '샘플 생성 실패');
    }
  }

  async function handleDelete(projectId: string) {
    if (!window.confirm('이 방 프로젝트를 삭제할까요?')) return;
    try {
      await api.deleteProject(projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : '삭제 실패');
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span>🏠 평면도와 사진으로 보는 3D 집</span>
          {health ? (
            <>
              <span className="badge ready">API 연결됨 · 모드: {health.worker_mode}</span>
              {health.worker_mode === 'pull_queue' && (
                <span className={`badge ${health.gpu_worker_online ? 'ready' : 'warn'}`}>
                  {health.gpu_worker_online
                    ? `🟢 GPU 워커 온라인 (${health.last_worker_id ?? '연결됨'})`
                    : '🟡 GPU 워커 대기 중'}
                </span>
              )}
            </>
          ) : (
            <span className="badge failed">백엔드 오프라인</span>
          )}
        </div>
        <button onClick={handleSeedDemo}>⚡ 샘플 20㎡ 방 바로 열기</button>
      </header>

      <main className="container">
        {error && <div className="error-bar">{error}</div>}

        <section className="card" style={{ marginBottom: 20 }}>
          <div className="card-title">새 방 프로젝트 만들기</div>
          <p className="muted" style={{ marginBottom: 12 }}>
            평면도나 실내 사진을 올리고 크기를 맞춘 뒤, 3D 뷰어에서 가구 배치를 확인할 수 있습니다.
          </p>
          <form className="row" onSubmit={handleCreate}>
            <input
              type="text"
              placeholder="방 이름 (예: 군자동 20㎡ 오픈형 원룸)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              style={{ flex: 2, minWidth: 220 }}
              required
            />
            <input
              type="number"
              step="0.1"
              min="1"
              placeholder="전용면적 (㎡)"
              value={areaM2}
              onChange={(e) => setAreaM2(e.target.value)}
              style={{ width: 130 }}
            />
            <button type="submit" className="primary" disabled={creating}>
              {creating ? '생성 중...' : '+ 프로젝트 만들기'}
            </button>
          </form>
        </section>

        <section>
          <div className="between" style={{ marginBottom: 12 }}>
            <h2 style={{ fontSize: 16 }}>내 방 보관함 ({projects.length})</h2>
            <button onClick={() => void loadAll()}>새로고침</button>
          </div>

          {loading ? (
            <div className="card muted">불러오는 중...</div>
          ) : projects.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 36 }}>
              <p className="muted" style={{ marginBottom: 12 }}>
                아직 만든 방 프로젝트가 없습니다. 새 방을 만들거나 샘플 방을 바로 열어보세요.
              </p>
              <button className="primary" onClick={handleSeedDemo}>
                ⚡ 샘플 20㎡ 원룸 생성해 보기
              </button>
            </div>
          ) : (
            <div className="grid-3">
              {projects.map((p) => (
                <div key={p.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="between">
                    <span className={`badge ${p.status}`}>{STATUS_LABEL[p.status] ?? p.status}</span>
                    <span className="badge">{RESULT_LABEL[p.result_type] ?? p.result_type}</span>
                  </div>
                  <Link to={`/rooms/${p.id}`} style={{ fontWeight: 700, fontSize: 15 }}>
                    {p.title}
                  </Link>
                  <div className="muted">
                    {p.area_m2 ? `전용 ${p.area_m2}㎡` : '면적 미입력'} · 파일 {p.file_count}개
                  </div>
                  <div className="between" style={{ marginTop: 'auto', paddingTop: 8 }}>
                    <Link to={`/rooms/${p.id}`}>
                      <button className="primary">열기</button>
                    </Link>
                    <button className="danger" onClick={() => void handleDelete(p.id)}>
                      삭제
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </>
  );
}
