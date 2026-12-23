import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { FurniturePresetOut, PlacedFurnitureIn, ProjectDetailOut } from '../types/api';

/**
 * 3D 뷰어 팀원이 Three.js / Gaussian Splat 뷰어를 이 컴포넌트 안에 그대로 꽂을 수 있는 공식 Props 계약.
 */
export interface RoomViewerSlotProps {
  project: ProjectDetailOut;
  onRefresh: () => Promise<void>;
}

export default function RoomViewerSlot({ project, onRefresh }: RoomViewerSlotProps) {
  const [presets, setPresets] = useState<FurniturePresetOut[]>([]);
  const [items, setItems] = useState<PlacedFurnitureIn[]>(
    project.furniture.map(({ id: _id, project_id: _pid, updated_at: _u, ...rest }) => rest),
  );
  const [selectedIdx, setSelectedIdx] = useState<number | null>(project.furniture.length > 0 ? 0 : null);
  const [scaleInput, setScaleInput] = useState(String(project.meters_per_unit));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(project.furniture.map(({ id: _id, project_id: _pid, updated_at: _u, ...rest }) => rest));
    setScaleInput(String(project.meters_per_unit));
  }, [project.furniture, project.meters_per_unit]);

  useEffect(() => {
    void api.listFurniturePresets().then(setPresets).catch(() => {});
  }, []);

  function addPreset(preset: FurniturePresetOut) {
    const next: PlacedFurnitureIn = {
      preset_type: preset.preset_type,
      label: preset.label,
      width_cm: preset.width_cm,
      depth_cm: preset.depth_cm,
      height_cm: preset.height_cm,
      pos_x: 1.5,
      pos_y: 0,
      pos_z: 1.5,
      rot_y_deg: 0,
    };
    setItems((prev) => {
      const updated = [...prev, next];
      setSelectedIdx(updated.length - 1);
      return updated;
    });
  }

  function updateSelected(patch: Partial<PlacedFurnitureIn>) {
    if (selectedIdx === null) return;
    setItems((prev) => prev.map((it, idx) => (idx === selectedIdx ? { ...it, ...patch } : it)));
  }

  function removeSelected() {
    if (selectedIdx === null) return;
    setItems((prev) => prev.filter((_, idx) => idx !== selectedIdx));
    setSelectedIdx(null);
  }

  async function handleSaveFurniture() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.saveFurniture(project.id, items);
      await onRefresh();
      setNotice('배치된 가구를 서버에 저장했습니다. 공유 링크에도 그대로 반영됩니다.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '가구 저장 실패');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveScale() {
    const val = Number(scaleInput);
    if (!Number.isFinite(val) || val <= 0) return;
    setSaving(true);
    setError(null);
    try {
      await api.patchProject(project.id, { meters_per_unit: val });
      await onRefresh();
      setNotice(`3D 뷰어 스케일 배율(${val})을 저장했습니다.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '스케일 저장 실패');
    } finally {
      setSaving(false);
    }
  }

  const selected = selectedIdx !== null ? items[selectedIdx] ?? null : null;

  return (
    <div>
      <div className="disclaimer-bar">
        ⚠️ <strong>참고용 3D 공간</strong>입니다. 평면도·사진 기반 추정치이므로 실제 실측 치수와 다를 수 있습니다.
      </div>
      {error && <div className="error-bar">{error}</div>}
      {notice && (
        <div
          className="disclaimer-bar"
          style={{ color: '#86efac', borderColor: 'rgba(34,197,94,0.4)', background: 'rgba(34,197,94,0.12)' }}
        >
          {notice}
        </div>
      )}

      <div className="workspace-grid">
        {/* 좌측: 3D 뷰어가 꽂힐 플러그인 슬롯 */}
        <div className="viewer-slot">
          <span className="badge processing">3D VIEWER PLUGIN SLOT</span>
          <h2 style={{ fontSize: 18 }}>여기에 Three.js / Splat 3D 뷰어가 연결됩니다</h2>
          <p className="muted" style={{ maxWidth: 480 }}>
            백엔드에서 내려온 <code>result_type</code>에 따라 <strong>평면도 JSON 렌더러</strong> 또는{' '}
            <strong>3D 파일 로더(.glb / .ply / .splat)</strong>를 이 컴포넌트(
            <code>RoomViewerSlot.tsx</code>) 안에 꽂기만 하면 나머지 업로드·보정·가구 저장·링크 공유가 즉시 연동됩니다.
          </p>

          <div className="code-box">
            <div>result_type: <strong>{project.result_type}</strong></div>
            <div>asset_format: <strong>{project.asset_format ?? 'null'}</strong></div>
            <div>
              asset_url:{' '}
              {project.asset_url ? (
                <a href={project.asset_url} target="_blank" rel="noreferrer" style={{ color: '#60a5fa', textDecoration: 'underline' }}>
                  {project.asset_url}
                </a>
              ) : (
                'null'
              )}
            </div>
            <div>meters_per_unit: <strong>{project.meters_per_unit}</strong></div>
            <div>
              scene_json:{' '}
              {project.scene_json
                ? `방 ${project.scene_json.rooms.length}개 · 벽 ${project.scene_json.walls.length}개 · 문 ${project.scene_json.doors.length}개 · 창문 ${project.scene_json.windows.length}개`
                : 'null'}
            </div>
            <div>배치 가구: <strong>{items.length}개</strong> · 연결된 실내 사진: <strong>{project.files.filter((f) => f.file_kind === 'room_photo').length}장</strong></div>
          </div>

          <div className="row">
            <span className="badge">예정 기능: 1인칭 걷기</span>
            <span className="badge">예정 기능: 광각(105°) ↔ 실제눈(55°)</span>
            <span className="badge">예정 기능: 가구 충돌(‘안 들어감’) 판정</span>
          </div>
        </div>

        {/* 우측: 가구 배치 & 스케일 컨트롤 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card">
            <div className="card-title">실측 가구 추가 (cm)</div>
            <div className="row" style={{ marginTop: 8 }}>
              {presets.map((p) => (
                <button key={p.preset_type} onClick={() => addPreset(p)} style={{ fontSize: 12 }}>
                  + {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="between" style={{ marginBottom: 8 }}>
              <div className="card-title" style={{ marginBottom: 0 }}>
                배치된 가구 ({items.length})
              </div>
              <button className="primary" disabled={saving} onClick={() => void handleSaveFurniture()}>
                {saving ? '저장 중...' : '배치 저장'}
              </button>
            </div>

            {items.length === 0 ? (
              <p className="muted">위 프리셋 버튼을 눌러 침대·책상·사람 실루엣을 추가해 보세요.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {items.map((it, idx) => (
                  <div
                    key={`${it.preset_type}-${idx}`}
                    className={`list-item ${idx === selectedIdx ? 'selected' : ''}`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedIdx(idx)}
                  >
                    <span>
                      {idx + 1}. {it.label}
                    </span>
                    <span className="muted">
                      ({it.pos_x.toFixed(1)}, {it.pos_z.toFixed(1)}) · {it.rot_y_deg}°
                    </span>
                  </div>
                ))}
              </div>
            )}

            {selected && (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="muted">선택: {selected.label}</div>
                <div className="row">
                  <label className="muted" style={{ fontSize: 12 }}>
                    X(m)
                    <input
                      type="number"
                      step="0.1"
                      value={selected.pos_x}
                      onChange={(e) => updateSelected({ pos_x: Number(e.target.value) })}
                      style={{ width: 72, marginLeft: 4 }}
                    />
                  </label>
                  <label className="muted" style={{ fontSize: 12 }}>
                    Z(m)
                    <input
                      type="number"
                      step="0.1"
                      value={selected.pos_z}
                      onChange={(e) => updateSelected({ pos_z: Number(e.target.value) })}
                      style={{ width: 72, marginLeft: 4 }}
                    />
                  </label>
                </div>
                <div className="row">
                  <button onClick={() => updateSelected({ rot_y_deg: (selected.rot_y_deg + 90) % 360 })} style={{ flex: 1 }}>
                    ↻ 90° 회전 ({selected.rot_y_deg}°)
                  </button>
                  <button className="danger" onClick={removeSelected}>
                    제거
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">3D 파일 스케일 배율 (meters_per_unit)</div>
            <p className="muted" style={{ marginBottom: 8 }}>
              .glb / .splat 파일 크기를 뷰어에서 미세 조정할 때 사용합니다.
            </p>
            <div className="row">
              <input
                type="number"
                step="0.05"
                min="0.1"
                value={scaleInput}
                onChange={(e) => setScaleInput(e.target.value)}
                style={{ flex: 1 }}
              />
              <button disabled={saving} onClick={() => void handleSaveScale()}>
                저장
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
