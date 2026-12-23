// Shared API contract matching backend/app/schemas.py 1:1.

export type InputMode = 'floorplan_only' | 'floorplan_and_photos' | 'photos_only';
export type ProjectStatus = 'draft' | 'queued' | 'processing' | 'ready' | 'failed';
export type ResultType = 'none' | 'viewer_html' | 'mesh_glb' | 'splat' | 'pointcloud_ply';
export type FileKind = 'floorplan' | 'room_photo';
export type JobStatus = 'queued' | 'processing' | 'done' | 'failed';

export interface HealthOut {
  status: string;
  worker_mode: string;
  ai_worker_configured: boolean;
  gpu_worker_online: boolean;
  last_worker_id: string | null;
  last_worker_seen_at: string | null;
  queued_jobs_count: number;
  db_path: string;
  storage_dir: string;
}

export interface ProjectFileOut {
  id: number;
  project_id: string;
  file_kind: FileKind;
  room_label: string | null;
  original_filename: string;
  public_url: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
}

export interface JobOut {
  id: string;
  project_id: string;
  worker_mode: string;
  status: JobStatus;
  progress: int;
  stage_message: string;
  remote_job_id: string | null;
  result_type: ResultType;
  asset_url: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

type int = number;

export interface ProjectSummaryOut {
  id: string;
  title: string;
  room_type: string;
  area_m2: number | null;
  memo: string;
  input_mode: InputMode;
  status: ProjectStatus;
  result_type: ResultType;
  asset_format: string | null;
  dimensions_summary: string | null;
  file_count: number;
  thumbnail_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetailOut {
  id: string;
  title: string;
  room_type: string;
  area_m2: number | null;
  memo: string;
  input_mode: InputMode;
  status: ProjectStatus;
  result_type: ResultType;
  asset_url: string | null;
  asset_format: string | null;
  dimensions_summary: string | null;
  error_message: string | null;
  share_path: string;
  files: ProjectFileOut[];
  latest_job: JobOut | null;
  created_at: string;
  updated_at: string;
}
