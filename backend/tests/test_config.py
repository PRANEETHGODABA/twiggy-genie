from app.agent.llm import GeminiAdapter, build_default_llm_adapter
from app.config import Settings, normalize_database_url


def test_normalize_database_url_schemes():
    assert (
        normalize_database_url("postgresql://user:pass@ep-demo-pooler.neon.tech/neondb?sslmode=require")
        == "postgresql+psycopg://user:pass@ep-demo-pooler.neon.tech/neondb?sslmode=require"
    )
    assert (
        normalize_database_url("postgres://user:pass@ep-demo.neon.tech/neondb?sslmode=require")
        == "postgresql+psycopg://user:pass@ep-demo.neon.tech/neondb?sslmode=require"
    )
    assert (
        normalize_database_url("postgresql+psycopg://user:pass@localhost:5432/db")
        == "postgresql+psycopg://user:pass@localhost:5432/db"
    )
    assert normalize_database_url("sqlite:///:memory:") == "sqlite:///:memory:"


def test_alembic_database_url_prefers_unpooled(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@host-pooler/db?sslmode=require")
    monkeypatch.setenv("DATABASE_URL_UNPOOLED", "postgres://u:p@host-direct/db?sslmode=require")
    s = Settings(_env_file=None)
    assert s.database_url == "postgresql+psycopg://u:p@host-pooler/db?sslmode=require"
    assert s.database_url_unpooled == "postgresql+psycopg://u:p@host-direct/db?sslmode=require"
    assert s.alembic_database_url == "postgresql+psycopg://u:p@host-direct/db?sslmode=require"


def test_env_local_overrides_env(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("DATABASE_URL_UNPOOLED", raising=False)
    monkeypatch.delenv("APP_NAME", raising=False)

    env_file = tmp_path / ".env"
    env_file.write_text(
        "APP_NAME=from-env\nDATABASE_URL=postgresql://u:p@from-env/db\n",
        encoding="utf-8",
    )
    env_local = tmp_path / ".env.local"
    env_local.write_text(
        "DATABASE_URL=postgresql://u:p@from-env-local-pooler/db\n"
        "DATABASE_URL_UNPOOLED=postgres://u:p@from-env-local/db\n"
        "NEON_BRANCH=production\n",
        encoding="utf-8",
    )

    s = Settings(_env_file=(env_file, env_local))
    assert s.app_name == "from-env"
    assert s.database_url == "postgresql+psycopg://u:p@from-env-local-pooler/db"
    assert s.alembic_database_url == "postgresql+psycopg://u:p@from-env-local/db"


def test_real_env_local_loads_and_normalizes():
    s = Settings()
    assert s.database_url.startswith("postgresql+psycopg://")
    assert s.database_url_unpooled is not None
    assert s.database_url_unpooled.startswith("postgresql+psycopg://")
    assert s.alembic_database_url == s.database_url_unpooled


def test_gemini_adapter_uses_supported_default_model(monkeypatch):
    monkeypatch.delenv("LLM_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")

    adapter = build_default_llm_adapter(Settings(_env_file=None))

    assert isinstance(adapter, GeminiAdapter)
    assert adapter.model == "gemini-3.5-flash-lite"


def test_gemini_model_env_var_overrides_default(monkeypatch):
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    adapter = build_default_llm_adapter(Settings(_env_file=None))

    assert isinstance(adapter, GeminiAdapter)
    assert adapter.model == "gemini-3.5-flash-lite"
