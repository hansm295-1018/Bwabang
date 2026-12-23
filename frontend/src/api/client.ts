import type {
  FileKind,
  FurniturePresetOut,
  HealthOut,
  InputMode,
  JobOut,
  PlacedFurnitureIn,
  PlacedFurnitureOut,
  ProjectDetailOut,
  ProjectFileOut,
  ProjectSummaryOut,
  ResultType,
  SceneData,
} from '../types/api';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) {
        detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<HealthOut>('/api/health'),

  seedDemo: () =>
    request<{ seeded: boolean; project_id: string; share_path: string }>('/api/demo/seed', {
      method: 'POST',
    }),

  listProjects: () => request<ProjectSummaryOut[]>('/api/projects'),

  createProject: (payload: { title: string; area_m2?: number | null; input_mode?: InputMode }) =>
    request<ProjectDetailOut>('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getProject: (projectId: string) => request<ProjectDetailOut>(`/api/projects/${projectId}`),

  patchProject: (
    projectId: string,
    payload: {
      title?: string;
      area_m2?: number;
      input_mode?: InputMode;
      scale_ref_wall_id?: string;
      scale_ref_meters?: number;
      meters_per_unit?: number;
    },
  ) =>
    request<ProjectDetailOut>(`/api/projects/${projectId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  replaceScene: (projectId: string, scene: SceneData) =>
    request<ProjectDetailOut>(`/api/projects/${projectId}/scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(scene),
    }),

  deleteProject: (projectId: string) =>
    request<{ deleted: boolean }>(`/api/projects/${projectId}`, { method: 'DELETE' }),

  uploadFiles: (
    projectId: string,
    files: File[],
    fileKind: FileKind,
    roomId?: string,
    roomLabel?: string,
  ) => {
    const form = new FormData();
    form.append('file_kind', fileKind);
    if (roomId) form.append('room_id', roomId);
    if (roomLabel) form.append('room_label', roomLabel);
    files.forEach((f) => form.append('files', f));
    return request<ProjectFileOut[]>(`/api/projects/${projectId}/files`, {
      method: 'POST',
      body: form,
    });
  },

  patchFile: (
    projectId: string,
    fileId: number,
    payload: {
      room_id?: string;
      room_label?: string;
      extracted_wall_color?: string;
      extracted_floor_color?: string;
    },
  ) =>
    request<ProjectFileOut>(`/api/projects/${projectId}/files/${fileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteFile: (projectId: string, fileId: number) =>
    request<{ deleted: boolean }>(`/api/projects/${projectId}/files/${fileId}`, {
      method: 'DELETE',
    }),

  startReconstruct: (projectId: string, preferredResultType?: ResultType) =>
    request<JobOut>(`/api/projects/${projectId}/reconstruct`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        preferredResultType ? { preferred_result_type: preferredResultType } : {},
      ),
    }),

  getJob: (jobId: string) => request<JobOut>(`/api/jobs/${jobId}`),

  listFurniturePresets: () => request<FurniturePresetOut[]>('/api/furniture/presets'),

  saveFurniture: (projectId: string, items: PlacedFurnitureIn[]) =>
    request<PlacedFurnitureOut[]>(`/api/projects/${projectId}/furniture`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }),
};
