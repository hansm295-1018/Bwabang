import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from app.config import settings

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    input_mode TEXT NOT NULL DEFAULT 'floorplan_and_photos',
    area_m2 REAL,
    scale_ref_wall_id TEXT,
    scale_ref_meters REAL,
    meters_per_unit REAL NOT NULL DEFAULT 1.0,
    status TEXT NOT NULL DEFAULT 'draft',
    result_type TEXT NOT NULL DEFAULT 'none',
    asset_url TEXT,
    asset_format TEXT,
    scene_json TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_kind TEXT NOT NULL,
    room_id TEXT,
    room_label TEXT,
    original_filename TEXT NOT NULL,
    stored_path TEXT NOT NULL,
    public_url TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    extracted_wall_color TEXT,
    extracted_floor_color TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reconstruction_jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    worker_mode TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    progress INTEGER NOT NULL DEFAULT 0,
    stage_message TEXT NOT NULL DEFAULT '대기 중',
    remote_job_id TEXT,
    result_type TEXT NOT NULL DEFAULT 'none',
    asset_url TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS placed_furniture (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    preset_type TEXT NOT NULL,
    label TEXT NOT NULL,
    width_cm REAL NOT NULL,
    depth_cm REAL NOT NULL,
    height_cm REAL NOT NULL,
    pos_x REAL NOT NULL DEFAULT 0.0,
    pos_y REAL NOT NULL DEFAULT 0.0,
    pos_z REAL NOT NULL DEFAULT 0.0,
    rot_y_deg REAL NOT NULL DEFAULT 0.0,
    updated_at TEXT NOT NULL
);
"""

_override_db_path: Path | None = None
_override_storage_dir: Path | None = None


def set_test_overrides(db_path: Path | None, storage_dir: Path | None) -> None:
    global _override_db_path, _override_storage_dir
    _override_db_path = db_path
    _override_storage_dir = storage_dir


def get_db_path() -> Path:
    return _override_db_path or settings.resolved_db_path()


def get_storage_dir() -> Path:
    return _override_storage_dir or settings.resolved_storage_dir()


def init_db() -> None:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    storage_dir = get_storage_dir()
    (storage_dir / "projects").mkdir(parents=True, exist_ok=True)
    (storage_dir / "results").mkdir(parents=True, exist_ok=True)

    with sqlite3.connect(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        conn.commit()


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(get_db_path())
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
