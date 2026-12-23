from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.agent.genie import GenieAgent
from app.agent.llm import LLMResponse, LLMUsage, ToolCallSpec
from app.agent.mcp_client import MCPClientBridge, ToolTrace
from app.database import Base, get_db
from app.main import app
from app.models import Dish, Restaurant
from app.routes.chat import get_genie_agent
from app.services.redaction import redact_metadata_summary, redact_value
from app.services.trace import BoundedTraceStore, ChatTrace


def _parse_sse(raw: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in raw.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


@pytest.fixture()
def trace_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    with TestingSessionLocal() as db:
        db.add(
            Restaurant(
                id="R400",
                name="Trace Bistro",
                city="Bengaluru",
                cuisine="South Indian",
                description="Clean kitchen",
                lat=12.9716,
                lng=77.5946,
                rating=4.5,
                open_hours="09:00-23:00",
                is_open=True,
                price_band=2,
            )
        )
        db.flush()
        db.add(
            Dish(
                id="D401",
                restaurant_id="R400",
                name="Idli Sambar",
                veg_type="veg",
                jain_friendly=False,
                spice_level=1,
                allergens=[],
                price=Decimal("120.00"),
                prep_minutes=10,
                rating=4.6,
            )
        )
        db.commit()

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.pop(get_genie_agent, None)
        engine.dispose()


def test_redaction_strips_secrets_thoughts_addresses_and_coords():
    raw = {
        "Authorization": "Bearer super-secret-token-12345",
        "gemini_api_key": "AIzaSyFakeSecretKey123456",
        "thought_signature": b"opaque-bytes",
        "thought": "internal reasoning",
        "address": "42 Secret Lane, Indiranagar",
        "lat": 12.9716,
        "lng": 77.5946,
        "restaurant_name": "Trace Bistro",
        "note": "Check postgresql://user:pass@host/db and Bearer abcdefghijk12345",
    }
    cleaned = redact_value(raw)
    assert cleaned["Authorization"] == "[REDACTED]"
    assert cleaned["gemini_api_key"] == "[REDACTED]"
    assert cleaned["thought_signature"] == "[REDACTED]"
    assert cleaned["thought"] == "[REDACTED]"
    assert cleaned["address"] == "[REDACTED]"
    assert cleaned["lat"] == "[REDACTED]"
    assert cleaned["lng"] == "[REDACTED]"
    assert cleaned["restaurant_name"] == "Trace Bistro"
    assert "user:pass@host" not in cleaned["note"]
    assert "abcdefghijk12345" not in cleaned["note"]

    meta_summary = redact_metadata_summary(
        {
            "food_preferences": {"diet": {"value": "veg", "source": "profile"}},
            "location_delivery": {
                "city": {"value": "Bengaluru"},
                "area": {"value": "unknown"},
                "delivery_address": {"value": "42 Secret Lane"},
            },
        }
    )
    assert meta_summary["city"] == "Bengaluru"
    assert meta_summary["delivery_address_present"] is True
    assert "42 Secret Lane" not in json.dumps(meta_summary)


def test_bounded_trace_store_enforces_limits():
    store = BoundedTraceStore(max_traces_per_session=2, max_sessions=2)
    for i in range(4):
        store.record(
            "u1",
            "s1",
            ChatTrace(trace_id=f"t{i}", request_id=f"r{i}", session_id="s1", user_message_summary=f"m{i}"),
        )
    s1 = store.get_session_traces("u1", "s1")
    assert [t.trace_id for t in s1] == ["t2", "t3"]

    store.record("u2", "s2", ChatTrace(trace_id="a", request_id="ra", session_id="s2", user_message_summary="x"))
    store.record("u3", "s3", ChatTrace(trace_id="b", request_id="rb", session_id="s3", user_message_summary="y"))
    # Oldest session (u1, s1) evicted
    assert store.get_session_traces("u1", "s1") == []
    assert store.get_latest_trace("u3", "s3") is not None


def test_trace_captures_real_mcp_calls_sse_order_and_safety_checks(trace_env):
    client = trace_env

    class ScriptedLLM:
        def __init__(self):
            self.step = 0

        async def generate(self, *, system_prompt, messages, tools, allow_tool_calls=True):
            self.step += 1
            if self.step == 1:
                return LLMResponse(
                    tool_calls=[
                        ToolCallSpec(
                            id="m1",
                            name="get_menu",
                            arguments={"restaurant_id": "R400"},
                        )
                    ],
                    usage=LLMUsage(),
                )
            if self.step == 2:
                return LLMResponse(
                    tool_calls=[
                        ToolCallSpec(
                            id="a1",
                            name="add_to_cart",
                            arguments={"dish_id": "D401", "quantity": 1},
                        )
                    ],
                    usage=LLMUsage(),
                )
            return LLMResponse(text="Added Idli Sambar!", usage=LLMUsage())

    agent = GenieAgent(mcp_client=MCPClientBridge(asgi_app=app), llm_adapter=ScriptedLLM())
    app.dependency_overrides[get_genie_agent] = lambda: agent

    tok_a = client.post("/api/eval/token", json={"city": "Bengaluru", "diet": "veg"}).json()["token"]
    tok_b = client.post("/api/eval/token", json={"city": "Mumbai", "diet": "nonveg"}).json()["token"]
    headers_a = {"Authorization": f"Bearer {tok_a}"}
    headers_b = {"Authorization": f"Bearer {tok_b}"}

    sse = client.post(
        "/api/chat/stream",
        headers=headers_a,
        json={"message": "Show me menu at R400 and add Idli Sambar"},
    )
    assert sse.status_code == 200
    events = _parse_sse(sse.text)
    names = [n for n, _ in events]

    assert "trace_start" in names
    assert "decision" in names
    assert "tool_start" in names
    assert "safety_check" in names
    assert "recommendation" in names
    assert "trace_complete" in names
    assert names[-1] == "done"

    # Verify monotonic seq & consistent trace_id across additive trace events
    trace_events = [d for n, d in events if n in {"trace_start", "decision", "tool_start", "safety_check", "recommendation", "trace_complete"}]
    trace_ids = {d["trace_id"] for d in trace_events}
    assert len(trace_ids) == 1
    seqs = [d["seq"] for d in trace_events]
    assert seqs == sorted(seqs)

    done_trace = events[-1][1]["trace"]
    assert [(t["sequence"], t["tool_name"]) for t in done_trace["tool_calls"]] == [
        (1, "get_menu"),
        (2, "add_to_cart"),
    ]
    assert all(t["duration_ms"] >= 0 for t in done_trace["tool_calls"])
    assert len(done_trace["recommendations"]) == 1
    assert done_trace["recommendations"][0]["dish_name"] == "Idli Sambar"
    # Only executed safety checks appear (high_value_confirmation did NOT run!)
    check_names = {c["check_name"] for c in done_trace["safety_checks"]}
    assert "restaurant_open" in check_names
    assert "allergen" in check_names
    assert "high_value_confirmation" not in check_names

    sid_a = events[-1][1]["session_id"]

    # GET /api/chat/trace requires auth (401)
    assert client.get(f"/api/chat/trace?session_id={sid_a}").status_code == 401

    # Member A retrieves their trace (200)
    get_a = client.get(f"/api/chat/trace?session_id={sid_a}", headers=headers_a)
    assert get_a.status_code == 200
    assert get_a.json()["in_memory"] is True
    assert get_a.json()["trace"]["trace_id"] == done_trace["trace_id"]

    # Member B requesting Member A's session_id gets HTTP 200 with trace=null (no probing leak!)
    get_b = client.get(f"/api/chat/trace?session_id={sid_a}", headers=headers_b)
    assert get_b.status_code == 200
    assert get_b.json()["trace"] is None
    assert get_b.json()["in_memory"] is True

    # Missing session_id also returns HTTP 200 with trace=null
    get_missing = client.get("/api/chat/trace?session_id=does-not-exist", headers=headers_a)
    assert get_missing.status_code == 200
    assert get_missing.json()["trace"] is None


def test_trace_captures_tool_error_category():
    class ErrorMCP:
        async def list_tools(self, bearer_token):
            return [{"name": "add_to_cart", "description": "", "inputSchema": {"type": "object"}}]

        async def call_tool(self, bearer_token, tool_name, arguments):
            msg = "ALLERGEN_INFO_UNAVAILABLE: missing allergen metadata"
            return True, msg, ToolTrace(
                tool_name=tool_name,
                arguments=arguments,
                result_summary=f"ERROR: {msg}",
                duration_ms=2.5,
                is_error=True,
                error=msg,
            )

    class OneCallLLM:
        def __init__(self):
            self.called = False

        async def generate(self, *, system_prompt, messages, tools, allow_tool_calls=True):
            if not self.called:
                self.called = True
                return LLMResponse(
                    tool_calls=[ToolCallSpec(id="e1", name="add_to_cart", arguments={"dish_id": "D999", "quantity": 1})],
                    usage=LLMUsage(),
                )
            return LLMResponse(text="Blocked due to missing metadata.", usage=LLMUsage())

    import asyncio

    agent = GenieAgent(mcp_client=ErrorMCP(), llm_adapter=OneCallLLM())
    res = asyncio.run(
        agent.run_turn(user_id="u-err", bearer_token="tok", message="Add unknown dish")
    )
    t = res["trace"]["tool_calls"][0]
    assert t["status"] == "error"
    assert t["error_category"] == "missing_allergen_metadata"
    assert any(c["check_name"] == "missing_allergen_metadata" for c in res["trace"]["safety_checks"])
