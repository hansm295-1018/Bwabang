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
    room_type TEXT NOT NULL DEFAULT '오픈형 원룸',
    area_m2 REAL,
    memo TEXT NOT NULL DEFAULT '',
    input_mode TEXT NOT NULL DEFAULT 'photos_only',
    status TEXT NOT NULL DEFAULT 'draft',
    result_type TEXT NOT NULL DEFAULT 'none',
    asset_url TEXT,
    asset_format TEXT,
    dimensions_summary TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS project_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_kind TEXT NOT NULL,
    room_label TEXT,
    original_filename TEXT NOT NULL,
    stored_path TEXT NOT NULL,
    public_url TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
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

CREATE TABLE IF NOT EXISTS summary_usage (
    day TEXT PRIMARY KEY,
    n INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_info (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    facing TEXT,
    floor INTEGER,
    deposit INTEGER,
    rent INTEGER,
    area TEXT,
    nearby TEXT NOT NULL DEFAULT '{}',
    summary TEXT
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
        # 층수와 숨김은 나중에 생긴 칸이라 먼저 배포된 표에는 없다
        if "floor" not in {column[1] for column in conn.execute("PRAGMA table_info(room_info)")}:
            conn.execute("ALTER TABLE room_info ADD COLUMN floor INTEGER")
        if "hidden" not in {column[1] for column in conn.execute("PRAGMA table_info(projects)")}:
            conn.execute("ALTER TABLE projects ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0")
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
