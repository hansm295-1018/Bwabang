from typing import Literal
from pydantic import BaseModel, Field

InputMode = Literal["floorplan_only", "floorplan_and_photos", "photos_only"]
ProjectStatus = Literal["draft", "queued", "processing", "ready", "failed"]
ResultType = Literal["none", "viewer_html", "mesh_glb", "splat", "pointcloud_ply"]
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


class ProjectFileOut(BaseModel):
    id: int
    project_id: str
    file_kind: FileKind
    room_label: str | None = None
    original_filename: str
    public_url: str
    content_type: str
    size_bytes: int
    created_at: str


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
    worker_id: str = "vggt-gpu-1"


class ClaimedFileRef(BaseModel):
    id: int
    file_kind: FileKind
    room_label: str | None = None
    filename: str
    download_url: str


class ClaimedJobPayload(BaseModel):
    job_id: str
    project_id: str
    title: str
    room_type: str
    input_mode: InputMode
    area_m2: float | None = None
    callback_url: str
    files: list[ClaimedFileRef] = Field(default_factory=list)


class ClaimJobResponse(BaseModel):
    job: ClaimedJobPayload | None = None


class ProjectCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    room_type: str = Field(default="오픈형 원룸", max_length=40)
    area_m2: float | None = Field(default=None, gt=0)
    memo: str = Field(default="", max_length=300)


class ProjectPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    room_type: str | None = Field(default=None, max_length=40)
    area_m2: float | None = Field(default=None, gt=0)
    memo: str | None = Field(default=None, max_length=300)
    dimensions_summary: str | None = None
    hidden: bool | None = None  # 지우지 않고 목록에서만 내린다. 주소로는 계속 열린다


class ProjectSummaryOut(BaseModel):
    id: str
    title: str
    room_type: str
    area_m2: float | None = None
    memo: str
    input_mode: InputMode
    status: ProjectStatus
    result_type: ResultType
    asset_format: str | None = None
    dimensions_summary: str | None = None
    file_count: int = 0
    thumbnail_url: str | None = None
    created_at: str
    updated_at: str


class ProjectDetailOut(BaseModel):
    id: str
    title: str
    room_type: str
    area_m2: float | None = None
    memo: str
    input_mode: InputMode
    status: ProjectStatus
    result_type: ResultType
    asset_url: str | None = None
    asset_format: str | None = None
    dimensions_summary: str | None = None
    error_message: str | None = None
    share_path: str
    files: list[ProjectFileOut] = Field(default_factory=list)
    latest_job: JobOut | None = None
    created_at: str
    updated_at: str
