from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = REPO_ROOT / ".env"
ENV_LOCAL_FILE = REPO_ROOT / ".env.local"


def normalize_database_url(url: str) -> str:
    """Normalize Postgres URL schemes to SQLAlchemy's psycopg v3 dialect."""
    stripped = url.strip()
    if stripped.startswith("postgres://"):
        return "postgresql+psycopg://" + stripped.removeprefix("postgres://")
    if stripped.startswith("postgresql://"):
        return "postgresql+psycopg://" + stripped.removeprefix("postgresql://")
    return stripped


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        # Later files override earlier ones: .env.local takes precedence over .env.
        env_file=(ENV_FILE, ENV_LOCAL_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    app_name: str = "twiggy-genie"
    api_host: str = "127.0.0.1"
    api_port: int = 8000

    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/twiggy_genie"
    database_url_unpooled: str | None = None

    jwt_secret: str = "replace-with-a-long-random-secret"
    llm_provider: str = "gemini"
    gemini_api_key: str = ""
    gemini_model: str = ""
    groq_api_key: str = ""
    llm_model: str = "gemini-3.5-flash-lite"
    mcp_bearer_token: str = ""
    mcp_base_url: str = "http://127.0.0.1:8000/mcp"

    # ALLOWED_ORIGINS is the primary production CORS env var; CORS_ORIGINS kept as fallback.
    allowed_origins: str = ""
    cors_origins: str = "http://localhost:3000"

    rate_limit_enabled: bool = True
    rate_limit_chat_per_min: int = 30
    rate_limit_auth_per_min: int = 20
    rate_limit_mcp_per_min: int = 120
    rate_limit_eval_per_min: int = 120

    @field_validator("database_url", mode="before")
    @classmethod
    def _normalize_database_url(cls, value: str) -> str:
        if isinstance(value, str):
            return normalize_database_url(value)
        return value

    @field_validator("database_url_unpooled", mode="before")
    @classmethod
    def _normalize_database_url_unpooled(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if isinstance(value, str):
            stripped = value.strip()
            return normalize_database_url(stripped) if stripped else None
        return value

    @property
    def alembic_database_url(self) -> str:
        """Direct (unpooled) URL for Alembic migrations, falling back to database_url."""
        return self.database_url_unpooled or self.database_url

    @property
    def resolved_cors_origins(self) -> list[str]:
        raw = self.allowed_origins.strip() or self.cors_origins.strip() or "http://localhost:3000"
        origins = [item.strip() for item in raw.split(",") if item.strip()]
        if "http://localhost:3000" not in origins and self.app_env == "development":
            origins.append("http://localhost:3000")
        return origins


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
