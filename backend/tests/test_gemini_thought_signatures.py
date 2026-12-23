from types import SimpleNamespace
from typing import Any

import pytest
from google import genai
from google.genai import types

from app.agent.genie import GenieAgent
from app.agent.llm import GeminiAdapter, LLMResponse, ToolCallSpec
from app.agent.mcp_client import ToolTrace


@pytest.mark.asyncio
async def test_gemini_adapter_preserves_thought_signature(monkeypatch):
    signature = b"opaque-signature"
    function_call_part = types.Part(
        function_call=types.FunctionCall(
            name="search_restaurants",
            args={"city": "Bengaluru"},
        ),
        thought_signature=signature,
    )
    response = SimpleNamespace(
        candidates=[
            SimpleNamespace(
                content=types.Content(role="model", parts=[function_call_part])
            )
        ],
        usage_metadata=None,
    )
    final_response = SimpleNamespace(
        candidates=[
            SimpleNamespace(
                content=types.Content(role="model", parts=[types.Part(text="Done")])
            )
        ],
        usage_metadata=None,
    )

    class FakeModels:
        def __init__(self):
            self.requests: list[dict[str, Any]] = []
            self.responses = [response, final_response]

        async def generate_content(self, **kwargs):
            self.requests.append(kwargs)
            return self.responses.pop(0)

    fake_models = FakeModels()

    class FakeClient:
        def __init__(self, api_key):
            self.api_key = api_key
            self.aio = SimpleNamespace(models=fake_models)

    monkeypatch.setattr(genai, "Client", FakeClient)
    adapter = GeminiAdapter(api_key="test-key")
    assert adapter.api_key == "test-key"
    tools = [
        {
            "name": "search_restaurants",
            "description": "",
            "inputSchema": {"type": "object", "properties": {"city": {"type": "string"}}},
        }
    ]

    first_response = await adapter.generate(
        system_prompt="system",
        messages=[{"role": "user", "content": "Find restaurants"}],
        tools=tools,
    )
    tool_call = first_response.tool_calls[0]
    assert tool_call.thought_signature == signature

    await adapter.generate(
        system_prompt="system",
        messages=[
            {"role": "user", "content": "Find restaurants"},
            {
                "role": "assistant",
                "content": "",
                "tool_calls": [
                    {
                        "id": tool_call.id,
                        "name": tool_call.name,
                        "arguments": tool_call.arguments,
                        "thought_signature": tool_call.thought_signature,
                    }
                ],
            },
            {
                "role": "tool",
                "tool_call_id": tool_call.id,
                "name": tool_call.name,
                "content": {"restaurants": []},
            },
        ],
        tools=tools,
    )

    assistant_content = fake_models.requests[1]["contents"][1]
    assert assistant_content.parts[0].function_call.name == "search_restaurants"
    assert assistant_content.parts[0].thought_signature == signature


@pytest.mark.asyncio
async def test_genie_keeps_thought_signature_in_session_history():
    signature = b"opaque-signature"

    class FakeMCPClient:
        async def list_tools(self, bearer_token):
            assert bearer_token == "token"
            return []

        async def call_tool(self, bearer_token, tool_name, arguments):
            assert bearer_token == "token"
            trace = ToolTrace(
                tool_name=tool_name,
                arguments=arguments,
                result_summary="ok",
                duration_ms=0,
            )
            return False, {"ok": True}, trace

    class CapturingAdapter:
        def __init__(self):
            self.calls: list[dict[str, Any]] = []

        async def generate(self, *, system_prompt, messages, tools):
            self.calls.append(
                {
                    "system_prompt": system_prompt,
                    "messages": [dict(message) for message in messages],
                    "tools": tools,
                }
            )
            if len(self.calls) == 1:
                return LLMResponse(
                    tool_calls=[
                        ToolCallSpec(
                            id="call-1",
                            name="search_restaurants",
                            thought_signature=signature,
                        )
                    ]
                )
            return LLMResponse(text="Done")

    adapter = CapturingAdapter()
    agent = GenieAgent(mcp_client=FakeMCPClient(), llm_adapter=adapter)

    events: list[tuple[str, dict[str, Any]]] = []
    async for event_name, event_data in agent.stream_turn(
        user_id="user-1",
        bearer_token="token",
        message="Find restaurants",
    ):
        events.append((event_name, event_data))

    assistant_message = next(
        message
        for message in adapter.calls[1]["messages"]
        if message["role"] == "assistant"
    )
    assert assistant_message["tool_calls"][0]["thought_signature"] == signature
    assert events[-1][0] == "done"


@pytest.mark.asyncio
async def test_gemini_35_flash_lite_config_and_no_trailing_model_turn(monkeypatch):
    captured: list[dict[str, Any]] = []

    class FakeModels:
        async def generate_content(self, **kwargs):
            captured.append(kwargs)
            return SimpleNamespace(
                candidates=[
                    SimpleNamespace(
                        content=types.Content(role="model", parts=[types.Part(text="Ok")])
                    )
                ],
                usage_metadata=None,
            )

    class FakeClient:
        def __init__(self, api_key):
            self.aio = SimpleNamespace(models=FakeModels())

    monkeypatch.setattr(genai, "Client", FakeClient)
    adapter = GeminiAdapter(api_key="test-key")
    assert adapter.model == "gemini-3.5-flash-lite"

    await adapter.generate(
        system_prompt="system",
        messages=[
            {"role": "user", "content": "Hello"},
            {"role": "assistant", "content": "Stale trailing model turn"},
        ],
        tools=[],
    )

    req = captured[0]
    assert req["model"] == "gemini-3.5-flash-lite"
    assert req["contents"][-1].role != "model"

    config = req["config"]
    assert config.temperature is None
    assert config.top_p is None
    assert config.top_k is None
    assert config.frequency_penalty is None
    assert config.presence_penalty is None
    assert config.thinking_config is not None
    assert config.thinking_config.thinking_level == types.ThinkingLevel.MEDIUM
