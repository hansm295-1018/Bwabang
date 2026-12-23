from typing import Any, Literal
from pydantic import BaseModel, Field

InputMode = Literal["floorplan_only", "floorplan_and_photos", "photos_only"]
ProjectStatus = Literal["draft", "queued", "processing", "ready", "failed"]
ResultType = Literal["none", "floorplan_json", "mesh_glb", "splat", "pointcloud_ply", "hybrid"]
AssetFormat = Literal["glb", "gltf", "ply", "splat", "spz", "obj"]
FileKind = Literal["floorplan", "room_photo"]
JobStatus = Literal["queued", "processing", "done", "failed"]


class HealthOut(BaseModel):
    status: str = "ok"
    worker_mode: str
    ai_worker_configured: bool
    gpu_worker_online: bool = False
    last_worker_id: str | None = None
    last_worker_seen_at: str | None = None
    queued_jobs_count: int = 0
    db_path: str
    storage_dir: str


# --- Scene JSON (Floorplan 2D/3D structure contract) ---


class SceneScale(BaseModel):
    meters_per_pixel: float = 0.01
    reference_wall_id: str | None = None
    reference_length_m: float | None = None
    is_estimated: bool = True


class SceneRoom(BaseModel):
    id: str
    name: str
    area_m2: float | None = None
    floor_color: str = "#d6c7b2"
    wall_color: str = "#f4f4f0"
    polygon: list[list[float]] = Field(default_factory=list)


class SceneWall(BaseModel):
    id: str
    start: list[float]  # [x_m, z_m]
    end: list[float]    # [x_m, z_m]
    thickness_m: float = 0.12


class SceneDoor(BaseModel):
    id: str
    wall_id: str
    offset_m: float
    width_m: float = 0.85
    height_m: float = 2.05
    swing: Literal["inward_left", "inward_right", "outward_left", "outward_right", "sliding"] = "inward_right"


class SceneWindow(BaseModel):
    id: str
    wall_id: str
    offset_m: float
    width_m: float = 1.2
    height_m: float = 1.1
    sill_height_m: float = 0.85


class SceneData(BaseModel):
    unit: Literal["meter"] = "meter"
    ceiling_height_m: float = 2.35
    scale: SceneScale = Field(default_factory=SceneScale)
    rooms: list[SceneRoom] = Field(default_factory=list)
    walls: list[SceneWall] = Field(default_factory=list)
    doors: list[SceneDoor] = Field(default_factory=list)
    windows: list[SceneWindow] = Field(default_factory=list)
    disclaimer: str = "참고용 3D 공간이며 실제 실측 치수와 다를 수 있습니다."
    extra: dict[str, Any] = Field(default_factory=dict)


# --- Project Files ---


class ProjectFileOut(BaseModel):
    id: int
    project_id: str
    file_kind: FileKind
    room_id: str | None = None
    room_label: str | None = None
    original_filename: str
    public_url: str
    content_type: str
    size_bytes: int
    extracted_wall_color: str | None = None
    extracted_floor_color: str | None = None
    created_at: str


class ProjectFilePatch(BaseModel):
    room_id: str | None = None
    room_label: str | None = None
    extracted_wall_color: str | None = None
    extracted_floor_color: str | None = None


# --- Furniture ---


class FurniturePresetOut(BaseModel):
    preset_type: str
    label: str
    width_cm: float
    depth_cm: float
    height_cm: float
    color_hex: str


class PlacedFurnitureIn(BaseModel):
    preset_type: str
    label: str
    width_cm: float = Field(..., gt=0)
    depth_cm: float = Field(..., gt=0)
    height_cm: float = Field(..., gt=0)
    pos_x: float = 0.0
    pos_y: float = 0.0
    pos_z: float = 0.0
    rot_y_deg: float = 0.0


class PlacedFurnitureOut(PlacedFurnitureIn):
    id: int
    project_id: str
    updated_at: str


class FurnitureBulkPutRequest(BaseModel):
    items: list[PlacedFurnitureIn] = Field(default_factory=list)


# --- Jobs ---


class ReconstructRequest(BaseModel):
    preferred_result_type: ResultType | None = None
    note: str | None = None


class JobOut(BaseModel):
    id: str
    project_id: str
    worker_mode: str
    status: JobStatus
    progress: int
    stage_message: str
    remote_job_id: str | None = None
    result_type: ResultType
    asset_url: str | None = None
    error_message: str | None = None
    created_at: str
    updated_at: str


class ClaimJobRequest(BaseModel):
    worker_id: str = "gpu-worker-1"


class ClaimedFileRef(BaseModel):
    id: int
    file_kind: FileKind
    room_id: str | None = None
    room_label: str | None = None
    filename: str
    download_url: str


class ClaimedJobPayload(BaseModel):
    job_id: str
    project_id: str
    title: str
    input_mode: InputMode
    area_m2: float | None = None
    callback_url: str
    files: list[ClaimedFileRef] = Field(default_factory=list)


class ClaimJobResponse(BaseModel):
    job: ClaimedJobPayload | None = None


# --- Projects ---


class ProjectCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    area_m2: float | None = Field(default=None, gt=0)
    input_mode: InputMode = "floorplan_and_photos"


class ProjectPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    area_m2: float | None = Field(default=None, gt=0)
    input_mode: InputMode | None = None
    scale_ref_wall_id: str | None = None
    scale_ref_meters: float | None = Field(default=None, gt=0)
    meters_per_unit: float | None = Field(default=None, gt=0)


class ProjectSummaryOut(BaseModel):
    id: str
    title: str
    input_mode: InputMode
    area_m2: float | None = None
    status: ProjectStatus
    result_type: ResultType
    asset_format: str | None = None
    file_count: int = 0
    thumbnail_url: str | None = None
    created_at: str
    updated_at: str


class ProjectDetailOut(BaseModel):
    id: str
    title: str
    input_mode: InputMode
    area_m2: float | None = None
    scale_ref_wall_id: str | None = None
    scale_ref_meters: float | None = None
    meters_per_unit: float
    status: ProjectStatus
    result_type: ResultType
    asset_url: str | None = None
    asset_format: str | None = None
    scene_json: dict[str, Any] | None = None
    error_message: str | None = None
    share_path: str
    files: list[ProjectFileOut] = Field(default_factory=list)
    latest_job: JobOut | None = None
    furniture: list[PlacedFurnitureOut] = Field(default_factory=list)
    created_at: str
    updated_at: str
