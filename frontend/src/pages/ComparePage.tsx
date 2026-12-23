import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { ProjectDetailOut, ProjectSummaryOut } from '../types/api';
import { useWalkKeys } from '../useWalkKeys';

export default function ComparePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState<ProjectSummaryOut[]>([]);
  const [idA, setIdA] = useState<string>(searchParams.get('a') ?? '');
  const [idB, setIdB] = useState<string>(searchParams.get('b') ?? '');
  const [roomA, setRoomA] = useState<ProjectDetailOut | null>(null);
  const [roomB, setRoomB] = useState<ProjectDetailOut | null>(null);
  const [heightCm, setHeightCm] = useState<number>(170);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const frameARef = useRef<HTMLIFrameElement | null>(null);
  const frameBRef = useRef<HTMLIFrameElement | null>(null);

  useWalkKeys();

  // Load project list and pre-select two rooms if URL params are empty
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      try {
        const list = await api.listProjects();
        if (cancelled) return;
        setProjects(list);

        const readyFirst = [...list].sort((x, y) => (x.status === 'ready' ? -1 : 1) - (y.status === 'ready' ? -1 : 1));
        const nextA = searchParams.get('a') || readyFirst[0]?.id || '';
        const nextB = searchParams.get('b') || readyFirst.find((p) => p.id !== nextA)?.id || '';
        setIdA(nextA);
        setIdB(nextB);
        if (nextA || nextB) {
          const params: Record<string, string> = {};
          if (nextA) params.a = nextA;
          if (nextB) params.b = nextB;
          setSearchParams(params, { replace: true });
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '방 목록을 불러오지 못했습니다.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch room A detail
  useEffect(() => {
    if (!idA) {
      setRoomA(null);
      return;
    }
    let cancelled = false;
    void api
      .getProject(idA)
      .then((d) => {
        if (!cancelled) setRoomA(d);
      })
      .catch(() => {
        if (!cancelled) setRoomA(null);
      });
    return () => {
      cancelled = true;
    };
  }, [idA]);

  // Fetch room B detail
  useEffect(() => {
    if (!idB) {
      setRoomB(null);
      return;
    }
    let cancelled = false;
    void api
      .getProject(idB)
      .then((d) => {
        if (!cancelled) setRoomB(d);
      })
      .catch(() => {
        if (!cancelled) setRoomB(null);
      });
    return () => {
      cancelled = true;
    };
  }, [idB]);

  const eyeHeightM = Number(((heightCm - 11) / 100).toFixed(2));
  const hasInteracted = useRef(false);

  function syncFrameHeight(frame: HTMLIFrameElement | null, applyDirectInput: boolean) {
    if (!frame) return;
    frame.contentWindow?.postMessage({ type: 'SET_USER_HEIGHT', heightCm, eyeHeightM }, '*');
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

  // Broadcast user height to both iframes in real time
  useEffect(() => {
    syncFrameHeight(frameARef.current, hasInteracted.current);
    syncFrameHeight(frameBRef.current, hasInteracted.current);
  }, [heightCm, eyeHeightM]);

  function updatePair(nextA: string, nextB: string) {
    setIdA(nextA);
    setIdB(nextB);
    const params: Record<string, string> = {};
    if (nextA) params.a = nextA;
    if (nextB) params.b = nextB;
    setSearchParams(params, { replace: true });
  }

  function handleSwap() {
    updatePair(idB, idA);
  }

  async function handleCopyCompareLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  const areaComparison = useMemo(() => {
    if (!roomA?.area_m2 || !roomB?.area_m2) return null;
    const diff = roomB.area_m2 - roomA.area_m2;
    if (Math.abs(diff) < 0.05) return '두 방의 전용면적이 같습니다.';
    if (diff > 0) {
      const pct = Math.round((diff / roomA.area_m2) * 100);
      return `방 B가 방 A보다 ${diff.toFixed(1)}㎡ (+${pct}%) 더 넓습니다.`;
    }
    const pct = Math.round((Math.abs(diff) / roomB.area_m2) * 100);
    return `방 A가 방 B보다 ${Math.abs(diff).toFixed(1)}㎡ (+${pct}%) 더 넓습니다.`;
  }, [roomA, roomB]);

  return (
    <>
      <header className="topbar">
        <div className="row">
          <Link to="/">
            <button>← 보관함</button>
          </Link>
          <span style={{ fontWeight: 800, fontSize: 16 }}>⚖️ 방 A vs 방 B 나란히 3D 비교</span>
        </div>
        <div className="row">
          <button onClick={handleSwap} disabled={!idA && !idB}>
            ⇄ 좌우 바꾸기
          </button>
          <button onClick={() => void handleCopyCompareLink()}>
            {copied ? '✅ 비교 링크 복사됨' : '🔗 비교 링크 복사'}
          </button>
        </div>
      </header>

      <main className="container" style={{ maxWidth: 1440 }}>
        {error && <div className="error-bar">{error}</div>}

        {loading ? (
          <div className="card muted">불러오는 중...</div>
        ) : projects.length < 2 ? (
          <div className="card" style={{ textAlign: 'center', padding: 40 }}>
            <p className="muted" style={{ marginBottom: 14 }}>
              비교하려면 보관함에 방이 2개 이상 필요합니다. (현재 {projects.length}개)
            </p>
            <Link to="/">
              <button className="primary">보관함에서 방 추가하기</button>
            </Link>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* 상단 컨트롤 바: 방 A/B 선택 + 내 키 눈높이 동기화 */}
            <div className="card">
              <div className="between" style={{ gap: 14 }}>
                <div className="row" style={{ flex: 1 }}>
                  <span className="badge processing">방 A</span>
                  <select
                    value={idA}
                    onChange={(e) => updatePair(e.target.value, idB)}
                    style={{ flex: 1, minWidth: 180 }}
                  >
                    <option value="">방 A 선택...</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} {p.area_m2 ? `(${p.area_m2}㎡)` : ''} {p.status === 'ready' ? '✓' : '(미생성)'}
                      </option>
                    ))}
                  </select>

                  <span className="muted" style={{ fontWeight: 700 }}>VS</span>

                  <span className="badge ready">방 B</span>
                  <select
                    value={idB}
                    onChange={(e) => updatePair(idA, e.target.value)}
                    style={{ flex: 1, minWidth: 180 }}
                  >
                    <option value="">방 B 선택...</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} {p.area_m2 ? `(${p.area_m2}㎡)` : ''} {p.status === 'ready' ? '✓' : '(미생성)'}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="height-control">
                  <span style={{ fontSize: 12, fontWeight: 700 }}>
                    내 키 {heightCm}cm <span className="muted">(눈높이 {Math.round(eyeHeightM * 100)}cm)</span>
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
                    style={{ width: 130 }}
                  />
                </div>
              </div>

              {areaComparison && (
                <div style={{ marginTop: 10, fontSize: 13, color: '#93c5fd', fontWeight: 600 }}>
                  📐 {areaComparison}
                </div>
              )}
            </div>

            {/* 좌우 50:50 듀얼 3D 임베디드 뷰어 */}
            <div className="compare-grid">
              {[
                { tag: '방 A', badgeCls: 'processing', room: roomA, ref: frameARef },
                { tag: '방 B', badgeCls: 'ready', room: roomB, ref: frameBRef },
              ].map(({ tag, badgeCls, room, ref }) => (
                <div key={tag} className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="between">
                    <div className="row">
                      <span className={`badge ${badgeCls}`}>{tag}</span>
                      <strong style={{ fontSize: 15 }}>{room?.title ?? '방을 선택해 주세요'}</strong>
                    </div>
                    {room && (
                      <div className="row">
                        {room.asset_url && (
                          <button
                            onClick={() => {
                              if (ref.current?.requestFullscreen) void ref.current.requestFullscreen();
                            }}
                          >
                            ⛶ 확대
                          </button>
                        )}
                        <Link to={`/rooms/${room.id}`}>
                          <button>상세</button>
                        </Link>
                      </div>
                    )}
                  </div>

                  {/* 핵심 스펙 요약 칩 */}
                  {room && (
                    <div className="compare-meta">
                      <span>유형: <strong>{room.room_type}</strong></span>
                      <span>전용: <strong>{room.area_m2 ? `${room.area_m2}㎡` : '미입력'}</strong></span>
                      {room.dimensions_summary && (
                        <span style={{ color: '#93c5fd' }}>{room.dimensions_summary}</span>
                      )}
                      {room.memo && <span className="muted">{room.memo}</span>}
                    </div>
                  )}

                  {/* 3D 임베디드 뷰어 */}
                  {room?.asset_url ? (
                    <iframe
                      ref={ref}
                      src={room.asset_url}
                      title={`${tag} ${room.title} 3D 뷰어`}
                      sandbox="allow-scripts allow-same-origin allow-pointer-lock"
                      allow="fullscreen"
                      onLoad={() => {
                        ref.current?.contentWindow?.postMessage(
                          { type: 'SET_USER_HEIGHT', heightCm, eyeHeightM },
                          '*',
                        );
                      }}
                      className="compare-iframe"
                    />
                  ) : (
                    <div className="compare-empty">
                      <p className="muted" style={{ marginBottom: 10 }}>
                        {room
                          ? '아직 3D 방(room_3d.html)이 생성되지 않았습니다.'
                          : '상단에서 비교할 방을 선택해 주세요.'}
                      </p>
                      {room && (
                        <Link to={`/rooms/${room.id}`}>
                          <button className="primary">사진 / HTML 올리러 가기</button>
                        </Link>
                      )}
                    </div>
                  )}

                  {/* 원본 사진 미니 스트립 */}
                  {room && room.files.length > 0 && (
                    <div className="mini-strip">
                      {room.files.slice(0, 6).map((f) => (
                        <a key={f.id} href={f.public_url} target="_blank" rel="noreferrer">
                          <img src={f.public_url} alt={f.original_filename} />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="disclaimer-bar" style={{ marginBottom: 0 }}>
              ⚠️ 두 방의 3D 공간과 치수는 사진 기반 복원 참고용이며 실제 실측 치수와 다를 수 있습니다.
            </div>
          </div>
        )}
      </main>
    </>
  );
}
