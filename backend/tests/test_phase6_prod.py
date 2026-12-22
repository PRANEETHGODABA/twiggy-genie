from __future__ import annotations

import json
import logging

from fastapi.testclient import TestClient

from app.config import settings
from app.database import get_db
from app.main import app
from app.middleware import rate_limiter
from app.services.guardrails import normalize_allergens


class _DummySession:
    def execute(self, *_args, **_kwargs):
        return 1


def _dummy_db():
    yield _DummySession()


def test_health_phase6_and_request_id_logging(caplog):
    app.dependency_overrides[get_db] = _dummy_db
    rate_limiter.reset()
    try:
        with caplog.at_level(logging.INFO, logger="twiggy_genie.http"):
            with TestClient(app) as client:
                resp = client.get(
                    "/health",
                    headers={"Authorization": "Bearer super-secret-token-value"},
                )
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "ok"
        assert body["db"] == "ok"
        assert body["phase"] == "6"
        assert body["version"] == "0.6.0"
        assert "llm_provider" in body
        assert resp.headers.get("x-request-id")

        log_text = " ".join(r.getMessage() for r in caplog.records)
        assert "super-secret-token-value" not in log_text
        parsed = json.loads(caplog.records[-1].getMessage())
        assert parsed["event"] == "http_request"
        assert parsed["path"] == "/health"
        assert parsed["status_code"] == 200
        assert parsed["request_id"] == resp.headers["x-request-id"]
    finally:
        app.dependency_overrides.clear()
        rate_limiter.reset()


def test_rate_limit_returns_429_with_retry_after(monkeypatch):
    app.dependency_overrides[get_db] = _dummy_db
    rate_limiter.reset()
    monkeypatch.setattr(settings, "rate_limit_enabled", True)
    monkeypatch.setattr(settings, "rate_limit_mcp_per_min", 2)
    try:
        with TestClient(app) as client:
            # First 2 calls pass rate limiter (401 from MCP auth is fine — limiter allowed them).
            r1 = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
            r2 = client.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
            r3 = client.post("/mcp", json={"jsonrpc": "2.0", "id": 3, "method": "tools/list"})
            assert r1.status_code == 401
            assert r2.status_code == 401
            assert r3.status_code == 429
            assert int(r3.headers["retry-after"]) >= 1
            assert r3.json()["error"] == "rate_limited"

            # /health stays exempt from rate limiting
            assert client.get("/health").status_code == 200
    finally:
        app.dependency_overrides.clear()
        rate_limiter.reset()


def test_allergen_alias_normalization():
    assert normalize_allergens(["peanuts", "Eggs", "tree nuts", "dairy"]) == [
        "dairy",
        "egg",
        "peanut",
        "tree_nut",
    ]
