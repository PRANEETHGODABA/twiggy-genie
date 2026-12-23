from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from google import genai
from google.genai import types

from app.agent.genie import GenieAgent
from app.agent.llm import GeminiAdapter, LLMResponse, LLMUsage, ToolCallSpec
from app.agent.mcp_client import ToolTrace


class FakeMCP:
    def __init__(self, handler=None):
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self._handler = handler

    async def list_tools(self, bearer_token: str) -> list[dict[str, Any]]:
        return [
            {
                "name": "search_restaurants",
                "description": "Search",
                "inputSchema": {"type": "object", "properties": {"city": {"type": "string"}}},
            },
            {
                "name": "update_profile",
                "description": "Update profile",
                "inputSchema": {"type": "object", "properties": {"remove_allergies": {"type": "array"}}},
            },
        ]

    async def call_tool(self, bearer_token: str, tool_name: str, arguments: dict[str, Any]):
        self.calls.append((tool_name, dict(arguments)))
        if self._handler:
            return self._handler(tool_name, arguments)
        return False, {"restaurants": []}, ToolTrace(
            tool_name=tool_name,
            arguments=arguments,
            result_summary="ok",
            duration_ms=1.0,
        )


@pytest.mark.asyncio
async def test_safety_block_short_circuits_immediately_and_balances_parallel_calls():
    class LoopingSafetyLLM:
        def __init__(self):
            self.call_count = 0

        async def generate(self, *, system_prompt, messages, tools, allow_tool_calls=True):
            self.call_count += 1
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(
                        id="fc_rm",
                        name="update_profile",
                        arguments={"remove_allergies": ["peanut"]},
                    ),
                    ToolCallSpec(
                        id="fc_search",
                        name="search_restaurants",
                        arguments={"city": "Bengaluru"},
                    ),
                ],
                usage=LLMUsage(),
            )

    llm = LoopingSafetyLLM()
    mcp = FakeMCP()
    agent = GenieAgent(mcp_client=mcp, llm_adapter=llm)

    res = await agent.run_turn(
        user_id="user-1",
        bearer_token="tok-1",
        message="Remove peanut allergy from my profile",
    )

    assert llm.call_count == 1
    assert mcp.calls == []
    assert "maximum number of tool steps" not in res["reply"].lower()
    assert "confirm" in res["reply"].lower()
    assert res["tool_calls"][0]["is_error"] is True
    assert "SAFETY_BLOCK" in res["tool_calls"][0]["error"]

    # Verify FunctionCall/FunctionResponse pairs match 1:1 in exact order in session history.
    session = agent.session_store.get_owned("user-1", res["session_id"])
    tool_msgs = [m for m in session.messages if m["role"] == "tool"]
    assert [(m["tool_call_id"], m["name"]) for m in tool_msgs] == [
        ("fc_rm", "update_profile"),
        ("fc_search", "search_restaurants"),
    ]
    assert tool_msgs[0]["content"]["action_required"] == "ask_user_confirmation"
    assert tool_msgs[0]["content"]["do_not_retry"] is True


@pytest.mark.asyncio
async def test_duplicate_tool_call_stops_loop_with_no_tools_wrapup():
    class DuplicateLoopLLM:
        def __init__(self):
            self.calls: list[bool] = []

        async def generate(self, *, system_prompt, messages, tools, allow_tool_calls=True):
            self.calls.append(allow_tool_calls)
            if allow_tool_calls:
                return LLMResponse(
                    tool_calls=[
                        ToolCallSpec(
                            id=f"dup_{len(self.calls)}",
                            name="search_restaurants",
                            arguments={"city": "Bengaluru"},
                        )
                    ],
                    usage=LLMUsage(),
                )
            return LLMResponse(
                text="I already searched Bengaluru and found no new options. What would you like instead?",
                usage=LLMUsage(),
            )

    llm = DuplicateLoopLLM()
    mcp = FakeMCP()
    agent = GenieAgent(mcp_client=mcp, llm_adapter=llm)

    res = await agent.run_turn(
        user_id="user-1",
        bearer_token="tok-1",
        message="Find restaurants in Bengaluru",
    )

    # Round 1: executes search; Round 2: duplicate blocked; Round 3: forced allow_tool_calls=False wrapup.
    assert llm.calls == [True, True, False]
    assert len(mcp.calls) == 1
    assert "maximum number of tool steps" not in res["reply"].lower()
    assert "already searched" in res["reply"].lower()
    assert any("DUPLICATE_TOOL_CALL" in (t.get("error") or "") for t in res["tool_calls"])


@pytest.mark.asyncio
async def test_gemini_adapter_groups_parallel_function_responses_with_matching_ids(monkeypatch):
    captured: list[dict[str, Any]] = []
    sig_a = b"sig-a"
    sig_b = b"sig-b"

    class FakeModels:
        async def generate_content(self, **kwargs):
            captured.append(kwargs)
            return SimpleNamespace(
                candidates=[
                    SimpleNamespace(
                        content=types.Content(role="model", parts=[types.Part(text="Done")])
                    )
                ],
                usage_metadata=None,
            )

    class FakeClient:
        def __init__(self, api_key):
            self.aio = SimpleNamespace(models=FakeModels())

    monkeypatch.setattr(genai, "Client", FakeClient)
    adapter = GeminiAdapter(api_key="test-key")

    await adapter.generate(
        system_prompt="sys",
        messages=[
            {"role": "user", "content": "Check profile and search"},
            {
                "role": "assistant",
                "content": "",
                "tool_calls": [
                    {"id": "fc_1", "name": "get_profile", "arguments": {}, "thought_signature": sig_a},
                    {"id": "fc_2", "name": "search_restaurants", "arguments": {"city": "Pune"}, "thought_signature": sig_b},
                ],
            },
            {"role": "tool", "tool_call_id": "fc_1", "name": "get_profile", "content": {"diet": "veg"}},
            {"role": "tool", "tool_call_id": "fc_2", "name": "search_restaurants", "content": {"restaurants": []}},
        ],
        tools=[],
        allow_tool_calls=False,
    )

    req = captured[0]
    contents = req["contents"]
    assert len(contents) == 3  # user, model (2 calls), single user (2 responses)
    model_parts = contents[1].parts
    resp_parts = contents[2].parts
    assert [(p.function_call.id, p.function_call.name, p.thought_signature) for p in model_parts] == [
        ("fc_1", "get_profile", sig_a),
        ("fc_2", "search_restaurants", sig_b),
    ]
    assert [(p.function_response.id, p.function_response.name) for p in resp_parts] == [
        ("fc_1", "get_profile"),
        ("fc_2", "search_restaurants"),
    ]
    assert req["config"].tool_config.function_calling_config.mode == types.FunctionCallingConfigMode.NONE
