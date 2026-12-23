import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { ProjectDetailOut, SceneData } from '../types/api';

interface FloorplanEditor2DProps {
  project: ProjectDetailOut;
  onRefresh: () => Promise<void>;
  onGoViewer: () => void;
}

function wallLengthM(start: [number, number], end: [number, number]): number {
  return Math.hypot(end[0] - start[0], end[1] - start[1]);
}

export default function FloorplanEditor2D({ project, onRefresh, onGoViewer }: FloorplanEditor2DProps) {
  const [draft, setDraft] = useState<SceneData | null>(project.scene_json);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [refMetersInput, setRefMetersInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(project.scene_json);
  }, [project.scene_json]);

  const selectedWall = useMemo(
    () => draft?.walls.find((w) => w.id === selectedWallId) ?? null,
    [draft, selectedWallId],
  );

  useEffect(() => {
    if (selectedWall) {
      setRefMetersInput(wallLengthM(selectedWall.start, selectedWall.end).toFixed(2));
    }
  }, [selectedWall]);

  const viewBox = useMemo(() => {
    if (!draft || draft.walls.length === 0) return '-1 -1 6 6';
    const xs: number[] = [];
    const zs: number[] = [];
    draft.walls.forEach((w) => {
      xs.push(w.start[0], w.end[0]);
      zs.push(w.start[1], w.end[1]);
    });
    const minX = Math.min(...xs) - 0.8;
    const maxX = Math.max(...xs) + 0.8;
    const minZ = Math.min(...zs) - 0.8;
    const maxZ = Math.max(...zs) + 0.8;
    return `${minX} ${minZ} ${Math.max(2, maxX - minX)} ${Math.max(2, maxZ - minZ)}`;
  }, [draft]);

  if (!draft) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 36 }}>
        <p className="muted">
          아직 2D 평면도 구조(`scene_json`)가 없습니다. 먼저 1단계에서 평면도/사진을 올리고 3D 생성을 실행해 주세요.
        </p>
      </div>
    );
  }

  async function handleCalibrateWall() {
    if (!selectedWall) return;
    const meters = Number(refMetersInput);
    if (!Number.isFinite(meters) || meters <= 0) {
      setError('유효한 벽 길이(m)를 입력해 주세요.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.patchProject(project.id, {
        scale_ref_wall_id: selectedWall.id,
        scale_ref_meters: meters,
      });
      await onRefresh();
      setNotice(`기준 벽(${selectedWall.id})을 ${meters.toFixed(2)}m로 맞춰 전체 크기를 보정했습니다.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '스케일 보정 실패');
    } finally {
      setSaving(false);
    }
  }

  function handleDeleteSelectedWall() {
    if (!draft || !selectedWallId) return;
    setDraft({
      ...draft,
      walls: draft.walls.filter((w) => w.id !== selectedWallId),
      doors: draft.doors.filter((d) => d.wall_id !== selectedWallId),
      windows: draft.windows.filter((w) => w.wall_id !== selectedWallId),
    });
    setSelectedWallId(null);
  }

  function handleRoomColor(roomId: string, field: 'floor_color' | 'wall_color', color: string) {
    if (!draft) return;
    setDraft({
      ...draft,
      rooms: draft.rooms.map((r) => (r.id === roomId ? { ...r, [field]: color } : r)),
    });
  }

  async function handleSaveScene() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.replaceScene(project.id, draft);
      await onRefresh();
      setNotice('2D 평면도 보정 내용을 저장했습니다.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {error && <div className="error-bar">{error}</div>}
      {notice && <div className="disclaimer-bar" style={{ color: '#86efac', borderColor: 'rgba(34,197,94,0.4)', background: 'rgba(34,197,94,0.12)' }}>{notice}</div>}

      <div className="workspace-grid">
        {/* 좌측: 2D SVG 평면도 */}
        <div className="card">
          <div className="between" style={{ marginBottom: 10 }}>
            <div>
              <div className="card-title">2D 인식 결과 미리보기 (벽을 클릭해 크기 맞추기)</div>
              <p className="muted">
                벽 {draft.walls.length}개 · 문 {draft.doors.length}개 · 창문 {draft.windows.length}개 · 스케일:{' '}
                {draft.scale.is_estimated ? '추정치' : `보정됨 (${draft.scale.reference_length_m}m 기준)`}
              </p>
            </div>
            <button className="primary" onClick={onGoViewer}>
              3D 뷰어 슬롯으로 →
            </button>
          </div>

          <svg className="svg-stage" viewBox={viewBox}>
            {/* Rooms */}
            {draft.rooms.map((room) => (
              <g key={room.id}>
                <polygon
                  points={room.polygon.map((p) => `${p[0]},${p[1]}`).join(' ')}
                  fill={room.floor_color}
                  fillOpacity={0.35}
                  stroke={room.wall_color}
                  strokeWidth={0.02}
                />
                {room.polygon.length > 0 && (
                  <text
                    x={room.polygon.reduce((s, p) => s + p[0], 0) / room.polygon.length}
                    y={room.polygon.reduce((s, p) => s + p[1], 0) / room.polygon.length}
                    fill="#e2e8f0"
                    fontSize={0.24}
                    textAnchor="middle"
                  >
                    {room.name} {room.area_m2 ? `(${room.area_m2}㎡)` : ''}
                  </text>
                )}
              </g>
            ))}

            {/* Walls */}
            {draft.walls.map((w) => {
              const isSelected = w.id === selectedWallId;
              const len = wallLengthM(w.start, w.end);
              const mx = (w.start[0] + w.end[0]) / 2;
              const mz = (w.start[1] + w.end[1]) / 2;
              return (
                <g key={w.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedWallId(w.id)}>
                  <line
                    x1={w.start[0]}
                    y1={w.start[1]}
                    x2={w.end[0]}
                    y2={w.end[1]}
                    stroke={isSelected ? '#3b82f6' : '#f8fafc'}
                    strokeWidth={isSelected ? 0.14 : 0.09}
                    strokeLinecap="round"
                  />
                  <text x={mx} y={mz - 0.12} fill={isSelected ? '#93c5fd' : '#94a3b8'} fontSize={0.18} textAnchor="middle">
                    {len.toFixed(2)}m
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* 우측: 벽 스케일 보정 & 방 색상 편집 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card">
            <div className="card-title">기준 벽 길이로 크기 맞추기</div>
            {selectedWall ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
                <div className="muted">
                  선택된 벽: <strong>{selectedWall.id}</strong> (현재{' '}
                  {wallLengthM(selectedWall.start, selectedWall.end).toFixed(2)}m)
                </div>
                <div className="row">
                  <input
                    type="number"
                    step="0.05"
                    min="0.2"
                    value={refMetersInput}
                    onChange={(e) => setRefMetersInput(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <span className="muted">m</span>
                </div>
                <div className="row">
                  <button className="primary" style={{ flex: 1 }} disabled={saving} onClick={() => void handleCalibrateWall()}>
                    크기 보정 적용
                  </button>
                  <button className="danger" onClick={handleDeleteSelectedWall}>
                    잘못된 벽 삭제
                  </button>
                </div>
              </div>
            ) : (
              <p className="muted">좌측 평면도에서 벽 선을 클릭하면 실제 길이(예: 3.2m)를 입력할 수 있습니다.</p>
            )}
          </div>

          <div className="card">
            <div className="card-title">방별 바닥·벽 색상</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
              {draft.rooms.map((room) => (
                <div key={room.id} className="list-item">
                  <span>{room.name}</span>
                  <div className="row" style={{ gap: 8 }}>
                    <label className="row" style={{ gap: 4, fontSize: 11 }}>
                      벽
                      <input
                        type="color"
                        value={room.wall_color}
                        onChange={(e) => handleRoomColor(room.id, 'wall_color', e.target.value)}
                      />
                    </label>
                    <label className="row" style={{ gap: 4, fontSize: 11 }}>
                      바닥
                      <input
                        type="color"
                        value={room.floor_color}
                        onChange={(e) => handleRoomColor(room.id, 'floor_color', e.target.value)}
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
            <button
              className="primary"
              style={{ width: '100%', marginTop: 12 }}
              disabled={saving}
              onClick={() => void handleSaveScene()}
            >
              {saving ? '저장 중...' : '2D 보정 내용 저장'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
