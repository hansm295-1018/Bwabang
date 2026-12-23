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

/** 주변 시설 하나. meters는 1km를 넘으면 null, count는 300m 안에 있는 수. */
export interface RoomPlace {
  name: string;
  meters: number | null;
  word: string;
  count: number;
}

/** 구에 있는 사람 1만 명당 한 해 범죄 건수와 서울 25개 구의 중간값. */
export interface RoomCrime {
  name: string;
  rate: number;
  seoul: number;
}

/** 같은 동 비슷한 방의 월세(만원). low와 high 사이에 계약의 절반이 있다. */
export interface RoomRent {
  name: string;
  count: number;
  low: number;
  mid: number;
  high: number;
}

/** 큰 창으로 햇빛이 드는 때. spans는 자정부터 센 분, depth는 한낮에 닿는 깊이(m). */
export interface RoomSun {
  season: string;
  hours: number;
  spans: [number, number][];
  depth: number | null;
}

/** 항목별 판단. 표의 숫자가 살 사람에게 무슨 뜻인지 서버가 정해 준다. */
export interface RoomPoint { name: string; level: 'good' | 'normal' | 'bad'; line: string; why: string }

export interface RoomInfoOut {
  id: string;
  title: string;
  summary: string | null;
  points: RoomPoint[];
  area: string | null;
  facing: string | null;
  floor: number | null;
  deposit: number | null;
  rent: number | null;
  rents: { deposit: [number, number]; size: [number, number]; kinds: RoomRent[] } | null;
  places: RoomPlace[];
  crime: RoomCrime[];
  safety: RoomPlace[];
  /** 같은 동에서 이 층보다 낮은 건물의 비율(%) */
  view: number | null;
  /** 창 방향을 모르면 null, 3D 방에 창이 없으면 빈 목록 */
  sun: RoomSun[] | null;
}
