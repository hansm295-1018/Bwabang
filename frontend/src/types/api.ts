// Shared API contract matching backend/app/schemas.py 1:1.
// Format-agnostic: supports floorplan_json, mesh_glb, splat, pointcloud_ply, and hybrid.

export type InputMode = 'floorplan_only' | 'floorplan_and_photos' | 'photos_only';
export type ProjectStatus = 'draft' | 'queued' | 'processing' | 'ready' | 'failed';
export type ResultType = 'none' | 'floorplan_json' | 'mesh_glb' | 'splat' | 'pointcloud_ply' | 'hybrid';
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

export interface SceneScale {
  meters_per_pixel: number;
  reference_wall_id: string | null;
  reference_length_m: number | null;
  is_estimated: boolean;
}

export interface SceneRoom {
  id: string;
  name: string;
  area_m2: number | null;
  floor_color: string;
  wall_color: string;
  polygon: [number, number][];
}

export interface SceneWall {
  id: string;
  start: [number, number];
  end: [number, number];
  thickness_m: number;
}

export interface SceneDoor {
  id: string;
  wall_id: string;
  offset_m: number;
  width_m: number;
  height_m: number;
  swing: 'inward_left' | 'inward_right' | 'outward_left' | 'outward_right' | 'sliding';
}

export interface SceneWindow {
  id: string;
  wall_id: string;
  offset_m: number;
  width_m: number;
  height_m: number;
  sill_height_m: number;
}

export interface SceneData {
  unit: 'meter';
  ceiling_height_m: number;
  scale: SceneScale;
  rooms: SceneRoom[];
  walls: SceneWall[];
  doors: SceneDoor[];
  windows: SceneWindow[];
  disclaimer: string;
  extra: Record<string, unknown>;
}

export interface ProjectFileOut {
  id: number;
  project_id: string;
  file_kind: FileKind;
  room_id: string | null;
  room_label: string | null;
  original_filename: string;
  public_url: string;
  content_type: string;
  size_bytes: number;
  extracted_wall_color: string | null;
  extracted_floor_color: string | null;
  created_at: string;
}

export interface FurniturePresetOut {
  preset_type: string;
  label: string;
  width_cm: number;
  depth_cm: number;
  height_cm: number;
  color_hex: string;
}

export interface PlacedFurnitureIn {
  preset_type: string;
  label: string;
  width_cm: number;
  depth_cm: number;
  height_cm: number;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  rot_y_deg: number;
}

export interface PlacedFurnitureOut extends PlacedFurnitureIn {
  id: number;
  project_id: string;
  updated_at: string;
}

export interface JobOut {
  id: string;
  project_id: string;
  worker_mode: string;
  status: JobStatus;
  progress: number;
  stage_message: string;
  remote_job_id: string | null;
  result_type: ResultType;
  asset_url: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectSummaryOut {
  id: string;
  title: string;
  input_mode: InputMode;
  area_m2: number | null;
  status: ProjectStatus;
  result_type: ResultType;
  asset_format: string | null;
  file_count: number;
  thumbnail_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetailOut {
  id: string;
  title: string;
  input_mode: InputMode;
  area_m2: number | null;
  scale_ref_wall_id: string | null;
  scale_ref_meters: number | null;
  meters_per_unit: number;
  status: ProjectStatus;
  result_type: ResultType;
  asset_url: string | null;
  asset_format: string | null;
  scene_json: SceneData | null;
  error_message: string | null;
  share_path: string;
  files: ProjectFileOut[];
  latest_job: JobOut | null;
  furniture: PlacedFurnitureOut[];
  created_at: string;
  updated_at: string;
}
