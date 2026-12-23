import type {
  FileKind,
  HealthOut,
  JobOut,
  ProjectDetailOut,
  ProjectFileOut,
  ProjectSummaryOut,
  RoomInfoOut,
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
      // ignore non-JSON body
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

  createProject: (payload: {
    title: string;
    room_type?: string;
    area_m2?: number | null;
    memo?: string;
  }) =>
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
      room_type?: string;
      area_m2?: number;
      memo?: string;
      dimensions_summary?: string;
    },
  ) =>
    request<ProjectDetailOut>(`/api/projects/${projectId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteProject: (projectId: string) =>
    request<{ deleted: boolean }>(`/api/projects/${projectId}`, { method: 'DELETE' }),

  uploadFiles: (projectId: string, files: File[], fileKind: FileKind, roomLabel?: string) => {
    const form = new FormData();
    form.append('file_kind', fileKind);
    if (roomLabel) form.append('room_label', roomLabel);
    files.forEach((f) => form.append('files', f));
    return request<ProjectFileOut[]>(`/api/projects/${projectId}/files`, {
      method: 'POST',
      body: form,
    });
  },

  deleteFile: (projectId: string, fileId: number) =>
    request<{ deleted: boolean }>(`/api/projects/${projectId}/files/${fileId}`, {
      method: 'DELETE',
    }),

  uploadResultHtml: (projectId: string, htmlFile: File, dimensionsSummary?: string) => {
    const form = new FormData();
    form.append('html_file', htmlFile);
    if (dimensionsSummary) form.append('dimensions_summary', dimensionsSummary);
    return request<ProjectDetailOut>(`/api/projects/${projectId}/result-html`, {
      method: 'POST',
      body: form,
    });
  },

  startReconstruct: (projectId: string) =>
    request<JobOut>(`/api/projects/${projectId}/reconstruct`, {
      method: 'POST',
    }),

  getJob: (jobId: string) => request<JobOut>(`/api/jobs/${jobId}`),

  listRoomInfo: () => request<RoomInfoOut[]>('/api/room-info'),

  saveRoomInfo: (roomId: string, info: { address: string; facing: string | null; floor: number | null; deposit: number | null; rent: number | null }) =>
    request<RoomInfoOut>(`/api/room-info/${roomId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(info),
    }),
};
