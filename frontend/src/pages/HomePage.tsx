import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { HealthOut, ProjectSummaryOut } from '../types/api';

const STATUS_LABEL: Record<string, string> = {
  draft: '사진 업로드 대기',
  queued: 'GPU 워커 대기',
  processing: '3D 생성 중',
  ready: '3D 보기 가능',
  failed: '생성 실패',
};

const ROOM_TYPES = ['오픈형 원룸', '분리형 원룸', '투룸', 'LH·SH 행복주택', '오피스텔'];

export default function HomePage() {
  const navigate = useNavigate();
  const [health, setHealth] = useState<HealthOut | null>(null);
  const [projects, setProjects] = useState<ProjectSummaryOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [roomType, setRoomType] = useState('오픈형 원룸');
  const [areaM2, setAreaM2] = useState('20');
  const [memo, setMemo] = useState('');
  const [creating, setCreating] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  function toggleCompare(projectId: string) {
    setCompareIds((prev) => {
      if (prev.includes(projectId)) return prev.filter((id) => id !== projectId);
      if (prev.length >= 2) return [prev[1], projectId];
      return [...prev, projectId];
    });
  }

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
        room_type: roomType,
        area_m2: parsedArea && parsedArea > 0 ? parsedArea : null,
        memo: memo.trim(),
      });
      navigate(`/rooms/${proj.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '방 등록 실패');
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
    if (!window.confirm('이 방을 삭제할까요?')) return;
    try {
      await api.deleteProject(projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      setCompareIds((prev) => prev.filter((id) => id !== projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : '삭제 실패');
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span>🏠 Bwabang (봐방)</span>
          {health ? (
            <>
              <span className="badge ready">API 연결됨 · {health.worker_mode}</span>
              {health.worker_mode === 'pull_queue' && (
                <span className={`badge ${health.gpu_worker_online ? 'ready' : 'warn'}`}>
                  {health.gpu_worker_online
                    ? `🟢 GPU 워커 온라인 (${health.last_worker_id ?? 'VGGT'})`
                    : '🟡 GPU 워커 대기 중'}
                </span>
              )}
            </>
          ) : (
            <span className="badge failed">백엔드 오프라인</span>
          )}
        </div>
        <div className="row">
          {projects.length >= 2 && (
            <Link to="/compare">
              <button>⚖️ 방 비교하기</button>
            </Link>
          )}
          <button onClick={handleSeedDemo}>⚡ 샘플 20㎡ 3D 방 보기</button>
        </div>
      </header>

      <main className="container">
        {error && <div className="error-bar">{error}</div>}

        <section className="card" style={{ marginBottom: 22 }}>
          <div className="card-title">새 방 등록하기</div>
          <p className="muted" style={{ marginBottom: 12 }}>
            직방·LH·SH 공고 사진과 전용면적을 올리면 VGGT가 3D 방을 만들고, 웹에서 바로 걸어 다니며 크기를 체감할 수 있습니다.
          </p>
          <form style={{ display: 'flex', flexDirection: 'column', gap: 10 }} onSubmit={handleCreate}>
            <div className="row">
              <input
                type="text"
                placeholder="방 이름 (예: 군자동 20㎡ 오픈형 원룸)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                style={{ flex: 2, minWidth: 220 }}
                required
              />
              <select value={roomType} onChange={(e) => setRoomType(e.target.value)}>
                {ROOM_TYPES.map((rt) => (
                  <option key={rt} value={rt}>
                    {rt}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.1"
                min="1"
                placeholder="전용면적 (㎡)"
                value={areaM2}
                onChange={(e) => setAreaM2(e.target.value)}
                style={{ width: 125 }}
              />
            </div>
            <div className="row">
              <input
                type="text"
                placeholder="메모 (선택: 보증금/월세, 역 거리, 입주 조건 등)"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                style={{ flex: 1, minWidth: 220 }}
              />
              <button type="submit" className="primary" disabled={creating}>
                {creating ? '등록 중...' : '+ 방 만들고 사진 올리기'}
              </button>
            </div>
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
                아직 등록한 방이 없습니다. 새 방을 만들거나 샘플 3D 방을 먼저 열어보세요.
              </p>
              <button className="primary" onClick={handleSeedDemo}>
                ⚡ 샘플 20㎡ 3D 방 열어보기
              </button>
            </div>
          ) : (
            <div className="grid-3">
              {projects.map((p) => {
                const cmpIdx = compareIds.indexOf(p.id);
                const isSelected = cmpIdx !== -1;
                return (
                  <div
                    key={p.id}
                    className={`card ${isSelected ? 'card-selected' : ''}`}
                    style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    {p.thumbnail_url && (
                      <img
                        src={p.thumbnail_url}
                        alt={p.title}
                        style={{ width: '100%', height: 140, objectFit: 'cover', borderRadius: 10 }}
                      />
                    )}
                    <div className="between">
                      <span className={`badge ${p.status}`}>{STATUS_LABEL[p.status] ?? p.status}</span>
                      <span className="badge">{p.room_type}</span>
                    </div>
                    <Link to={`/rooms/${p.id}`} style={{ fontWeight: 700, fontSize: 15 }}>
                      {p.title}
                    </Link>
                    <div className="muted">
                      {p.area_m2 ? `전용 ${p.area_m2}㎡` : '면적 미입력'} · 사진 {p.file_count}장
                    </div>
                    {p.dimensions_summary && (
                      <div style={{ fontSize: 12, color: '#93c5fd' }}>{p.dimensions_summary}</div>
                    )}
                    {p.memo && <div className="muted" style={{ fontSize: 12 }}>{p.memo}</div>}
                    <div className="between" style={{ marginTop: 'auto', paddingTop: 8 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <Link to={`/rooms/${p.id}`}>
                          <button className="primary">
                            {p.status === 'ready' ? '3D 방 보기' : '사진 올리기'}
                          </button>
                        </Link>
                        <button
                          className={isSelected ? 'primary' : ''}
                          onClick={() => toggleCompare(p.id)}
                          title="방 2개를 골라 나란히 3D로 비교합니다"
                        >
                          {isSelected ? `✓ 비교 ${cmpIdx === 0 ? 'A' : 'B'}` : '⚖️ 비교'}
                        </button>
                      </div>
                      <button className="danger" onClick={() => void handleDelete(p.id)}>
                        삭제
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {compareIds.length > 0 && (
          <div className="compare-dock">
            <div className="row" style={{ gap: 8 }}>
              <span className="badge processing">
                A: {projects.find((p) => p.id === compareIds[0])?.title ?? '선택됨'}
              </span>
              <span className="muted">vs</span>
              <span className={`badge ${compareIds[1] ? 'ready' : ''}`}>
                B: {compareIds[1] ? projects.find((p) => p.id === compareIds[1])?.title : '방 1개 더 선택하세요'}
              </span>
            </div>
            <div className="row">
              <button onClick={() => setCompareIds([])}>취소</button>
              <button
                className="primary"
                disabled={compareIds.length < 2}
                onClick={() => navigate(`/compare?a=${compareIds[0]}&b=${compareIds[1]}`)}
              >
                ⚖️ 2개 방 나란히 3D 비교
              </button>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
