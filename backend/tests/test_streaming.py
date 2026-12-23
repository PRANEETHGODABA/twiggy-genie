from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google import genai
from google.genai import types
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.agent.genie import GenieAgent
from app.agent.llm import GeminiAdapter, LLMResponse, LLMUsage, ToolCallSpec
from app.agent.mcp_client import ToolTrace
from app.database import Base, get_db
from app.main import app
from app.routes.chat import get_genie_agent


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
def stream_client():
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


class FakeStreamingMCP:
    async def list_tools(self, bearer_token: str) -> list[dict[str, Any]]:
        return [{"name": "get_profile", "description": "Get profile", "inputSchema": {"type": "object"}}]

    async def call_tool(self, bearer_token: str, tool_name: str, arguments: dict[str, Any]):
        return False, {"diet": "veg", "allergens": ["peanut"]}, ToolTrace(
            tool_name=tool_name,
            arguments=arguments,
            result_summary="Profile loaded",
            duration_ms=1.0,
        )


def test_chat_stream_headers_live_status_and_incremental_chunks(stream_client: TestClient):
    class StreamingLLM:
        def __init__(self):
            self.round = 0

        async def generate_stream(self, *, system_prompt, messages, tools, allow_tool_calls=True):
            self.round += 1
            if self.round == 1:
                yield (
                    "done",
                    LLMResponse(
                        tool_calls=[ToolCallSpec(id="p1", name="get_profile", arguments={})],
                        usage=LLMUsage(),
                    ),
                )
                return
            for chunk in ["Hello ", "from ", "real-time ", "streaming!"]:
                yield ("delta", chunk)
            yield (
                "done",
                LLMResponse(
                    text="Hello from real-time streaming!",
                    usage=LLMUsage(prompt_tokens=10, completion_tokens=4, total_tokens=14),
                ),
            )

    agent = GenieAgent(mcp_client=FakeStreamingMCP(), llm_adapter=StreamingLLM())
    app.dependency_overrides[get_genie_agent] = lambda: agent

    tok = stream_client.post("/api/eval/token", json={"diet": "veg", "allergens": ["peanut"]}).json()["token"]
    resp = stream_client.post(
        "/api/chat/stream",
        headers={"Authorization": f"Bearer {tok}"},
        json={"message": "Check my profile"},
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    assert resp.headers.get("x-accel-buffering") == "no"
    assert "no-cache" in resp.headers.get("cache-control", "")

    events = _parse_sse(resp.text)
    names = [e[0] for e in events]
    assert names[0] == "status"
    assert events[0][1]["message"] == "Thinking..."
    status_msgs = [d["message"] for n, d in events if n == "status"]
    assert "Checking your profile..." in status_msgs

    chunks = [d.get("delta") for n, d in events if n == "token"]
    assert chunks == ["Hello ", "from ", "real-time ", "streaming!"]
    assert names[-1] == "done"
    assert events[-1][1]["reply"] == "Hello from real-time streaming!"
    assert names.index("status") < names.index("token") < len(names) - 1


@pytest.mark.asyncio
async def test_gemini_adapter_generate_stream_skips_thoughts_and_keeps_signature(monkeypatch):
    sig = b"stream-sig"

    async def fake_stream():
        yield SimpleNamespace(
            candidates=[
                SimpleNamespace(
                    content=types.Content(
                        role="model",
                        parts=[types.Part(text="internal thought", thought=True)],
                    )
                )
            ],
            usage_metadata=None,
        )
        yield SimpleNamespace(
            candidates=[
                SimpleNamespace(
                    content=types.Content(role="model", parts=[types.Part(text="Chunk 1 ")])
                )
            ],
            usage_metadata=None,
        )
        yield SimpleNamespace(
            candidates=[
                SimpleNamespace(
                    content=types.Content(
                        role="model",
                        parts=[
                            types.Part(text="Chunk 2"),
                            types.Part(
                                function_call=types.FunctionCall(
                                    id="fc_s1",
                                    name="get_profile",
                                    args={},
                                ),
                                thought_signature=sig,
                            ),
                        ],
                    )
                )
            ],
            usage_metadata=SimpleNamespace(
                prompt_token_count=12,
                candidates_token_count=6,
                total_token_count=18,
            ),
        )

    class FakeModels:
        async def generate_content_stream(self, **kwargs):
            return fake_stream()

    class FakeClient:
        def __init__(self, api_key):
            self.aio = SimpleNamespace(models=FakeModels())

    monkeypatch.setattr(genai, "Client", FakeClient)
    adapter = GeminiAdapter(api_key="test-key")

    emitted: list[tuple[str, Any]] = []
    async for item in adapter.generate_stream(
        system_prompt="sys",
        messages=[{"role": "user", "content": "Hi"}],
        tools=[],
    ):
        emitted.append(item)

    deltas = [payload for kind, payload in emitted if kind == "delta"]
    assert deltas == ["Chunk 1 ", "Chunk 2"]
    done_kind, resp = emitted[-1]
    assert done_kind == "done"
    assert resp.text == "Chunk 1 Chunk 2"
    assert resp.tool_calls[0].id == "fc_s1"
    assert resp.tool_calls[0].thought_signature == sig
    assert resp.usage.total_tokens == 18


def test_chat_stream_short_circuits_on_safety_block(stream_client: TestClient):
    class SafetyLoopLLM:
        def __init__(self):
            self.rounds = 0

        async def generate_stream(self, *, system_prompt, messages, tools, allow_tool_calls=True):
            self.rounds += 1
            yield (
                "done",
                LLMResponse(
                    tool_calls=[
                        ToolCallSpec(
                            id="rm_s1",
                            name="update_profile",
                            arguments={"remove_allergies": ["peanut"]},
                        )
                    ],
                    usage=LLMUsage(),
                ),
            )

    llm = SafetyLoopLLM()
    agent = GenieAgent(mcp_client=FakeStreamingMCP(), llm_adapter=llm)
    app.dependency_overrides[get_genie_agent] = lambda: agent

    tok = stream_client.post("/api/eval/token", json={"diet": "veg", "allergens": ["peanut"]}).json()["token"]
    resp = stream_client.post(
        "/api/chat/stream",
        headers={"Authorization": f"Bearer {tok}"},
        json={"message": "Remove peanut allergy from my profile"},
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    assert llm.rounds == 1
    assert events[-1][0] == "done"
    assert "maximum number of tool steps" not in events[-1][1]["reply"].lower()
    assert "confirm" in events[-1][1]["reply"].lower()
