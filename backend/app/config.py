from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    sqlite_db_path: str = "local.db"
    storage_dir: str = "storage"
    worker_mode: str = "mock"  # mock | pull_queue | http_remote
    ai_worker_url: str = ""
    ai_worker_api_key: str = ""
    ai_worker_timeout_sec: float = 180.0
    anthropic_api_key: str = ""  # 방 정보 한줄평
    public_data_url: str = ""  # 공공데이터 Postgres (scripts/load_public_data.py)
    public_base_url: str = "http://localhost:8000"

    model_config = SettingsConfigDict(
        env_file=(str(REPO_ROOT / ".env"), str(BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    def resolved_db_path(self) -> Path:
        raw = Path(self.sqlite_db_path)
        return raw if raw.is_absolute() else BACKEND_DIR / raw

    def resolved_storage_dir(self) -> Path:
        raw = Path(self.storage_dir)
        return raw if raw.is_absolute() else BACKEND_DIR / raw


settings = Settings()
