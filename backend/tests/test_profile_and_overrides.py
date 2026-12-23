from __future__ import annotations

import json
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.agent.genie import GenieAgent
from app.agent.llm import LLMResponse, LLMUsage, ToolCallSpec
from app.agent.mcp_client import MCPClientBridge
from app.database import Base, get_db
from app.main import app
from app.models import Dish, Restaurant
from app.routes.chat import get_genie_agent


class ScriptedLLM:
    def __init__(self, handler: Callable[[str, list[dict[str, Any]], list[dict[str, Any]]], LLMResponse]) -> None:
        self._handler = handler

    async def generate(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> LLMResponse:
        return self._handler(system_prompt, messages, tools)


def _last_tool_msg(messages: list[dict[str, Any]]) -> tuple[str | None, Any]:
    if messages and messages[-1]["role"] == "tool":
        return messages[-1].get("name"), messages[-1].get("content")
    return None, None


@pytest.fixture()
def env():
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
                id="R100",
                name="Allergen Safe Kitchen",
                city="Bengaluru",
                cuisine="Indian",
                description="Fresh meals",
                lat=12.9716,
                lng=77.5946,
                rating=4.6,
                open_hours="09:00-23:00",
                is_open=True,
                price_band=2,
            )
        )
        db.flush()
        db.add_all(
            [
                Dish(
                    id="D101",
                    restaurant_id="R100",
                    name="Peanut Poha",
                    veg_type="veg",
                    jain_friendly=False,
                    spice_level=1,
                    allergens=["peanut"],
                    price=Decimal("180.00"),
                    prep_minutes=12,
                    rating=4.5,
                ),
                Dish(
                    id="D102",
                    restaurant_id="R100",
                    name="Paneer Butter Masala",
                    veg_type="veg",
                    jain_friendly=False,
                    spice_level=2,
                    allergens=["dairy"],
                    price=Decimal("280.00"),
                    prep_minutes=18,
                    rating=4.7,
                ),
                Dish(
                    id="D103",
                    restaurant_id="R100",
                    name="Plain Rice Bowl",
                    veg_type="veg",
                    jain_friendly=True,
                    spice_level=0,
                    allergens=[],
                    price=Decimal("160.00"),
                    prep_minutes=10,
                    rating=4.2,
                ),
                Dish(
                    id="D104",
                    restaurant_id="R100",
                    name="Mystery Curry",
                    veg_type="veg",
                    jain_friendly=False,
                    spice_level=2,
                    allergens=None,
                    price=Decimal("220.00"),
                    prep_minutes=15,
                    rating=4.0,
                ),
                Dish(
                    id="D105",
                    restaurant_id="R100",
                    name="Shellfish Fry",
                    veg_type="nonveg",
                    jain_friendly=False,
                    spice_level=3,
                    allergens=["shellfish"],
                    price=Decimal("350.00"),
                    prep_minutes=20,
                    rating=4.4,
                ),
            ]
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


def _mcp_call(client: TestClient, token: str, name: str, args: dict[str, Any] | None = None):
    res = client.post(
        "/mcp",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        },
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": name, "arguments": args or {}},
        },
    )
    assert res.status_code == 200, res.text
    result = res.json()["result"]
    is_err = bool(result.get("isError", False))
    if "structuredContent" in result and result["structuredContent"] is not None:
        return is_err, result["structuredContent"]
    text = result["content"][0]["text"]
    try:
        return is_err, json.loads(text)
    except json.JSONDecodeError:
        return is_err, text


def test_update_profile_persists_and_isolates_members(env: TestClient):
    tok_a = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": ["dairy"], "budget": 500},
    ).json()["token"]
    tok_b = env.post(
        "/api/eval/token",
        json={"city": "Mumbai", "diet": "nonveg", "allergens": ["gluten"], "budget": 900},
    ).json()["token"]

    def handler(_sys, messages, _tools):
        name, content = _last_tool_msg(messages)
        if name is None:
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(
                        id="tc1",
                        name="update_profile",
                        arguments={"add_allergies": ["Shellfish", "  prawns  "]},
                    )
                ],
                usage=LLMUsage(),
            )
        return LLMResponse(text=f"Saved shellfish. Allergens: {content['allergens']}", usage=LLMUsage())

    app.dependency_overrides[get_genie_agent] = lambda: GenieAgent(
        mcp_client=MCPClientBridge(asgi_app=app),
        llm_adapter=ScriptedLLM(handler),
    )

    chat_res = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "Save shellfish allergy to my profile"},
    )
    assert chat_res.status_code == 200, chat_res.text
    body = chat_res.json()
    assert body["profile_updated"] is True
    assert body["updated_profile"]["allergens"] == ["dairy", "shellfish"]
    # Unspecified fields must remain untouched.
    assert body["updated_profile"]["diet"] == "veg"
    assert body["updated_profile"]["budget"] == 500.0

    # Reflected in GET /api/profile for Member A
    prof_a = env.get("/api/profile", headers={"Authorization": f"Bearer {tok_a}"}).json()
    assert prof_a["allergens"] == ["dairy", "shellfish"]
    assert prof_a["diet"] == "veg"

    # Member B remains strictly untouched
    prof_b = env.get("/api/profile", headers={"Authorization": f"Bearer {tok_b}"}).json()
    assert prof_b["allergens"] == ["gluten"]
    assert prof_b["diet"] == "nonveg"
    assert prof_b["city"] == "Mumbai"


def test_family_order_override_excludes_peanuts_without_modifying_profile(env: TestClient):
    tok_a = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": ["dairy"], "budget": 800},
    ).json()["token"]
    tok_b = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": 800},
    ).json()["token"]

    # Member A orders for friend with peanuts avoided; LLM intentionally omits exclude_allergens to prove backend enforces it!
    step = {"i": 0}

    def handler(_sys, messages, _tools):
        name, content = _last_tool_msg(messages)
        if name is None:
            step["i"] = 1
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(id="m1", name="get_menu", arguments={"restaurant_id": "R100"}),
                ],
                usage=LLMUsage(),
            )
        if name == "get_menu":
            dish_ids = [d["id"] for d in content["dishes"]]
            assert "D101" not in dish_ids  # peanut excluded
            assert "D102" not in dish_ids  # profile dairy excluded
            assert "D104" not in dish_ids  # unknown allergen metadata excluded
            assert "D103" in dish_ids
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(id="a1", name="add_to_cart", arguments={"dish_id": "D101", "quantity": 1}),
                ],
                usage=LLMUsage(),
            )
        if name == "add_to_cart" and step["i"] == 1:
            assert "error" in content  # Peanut Poha must be blocked!
            step["i"] = 2
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(id="a2", name="add_to_cart", arguments={"dish_id": "D103", "quantity": 1}),
                ],
                usage=LLMUsage(),
            )
        if name == "add_to_cart" and step["i"] == 2:
            step["i"] = 3
            return LLMResponse(
                tool_calls=[ToolCallSpec(id="p1", name="preview_order", arguments={})],
                usage=LLMUsage(),
            )
        if name == "preview_order":
            assert "peanut" in content["allergen_status"].lower()
            assert "dairy" in content["allergen_status"].lower()
            assert content["ordering_for"] == "family_or_friend"
            assert content["profile_unchanged"] is True
            return LLMResponse(text=f"Preview ready: {content['allergen_status']}", usage=LLMUsage())
        return LLMResponse(text="Done", usage=LLMUsage())

    app.dependency_overrides[get_genie_agent] = lambda: GenieAgent(
        mcp_client=MCPClientBridge(asgi_app=app),
        llm_adapter=ScriptedLLM(handler),
    )

    res = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "Ordering for my friend, avoid peanuts in this order"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["profile_updated"] is False
    assert body["ordering_context"]["ordering_for"] == "family_or_friend"
    assert "peanut" in body["ordering_context"]["session_exclude_allergens"]
    assert "dairy" in body["ordering_context"]["effective_allergens"]
    assert "peanut" in body["ordering_context"]["effective_allergens"]

    # Member A's saved profile MUST remain unchanged (still only dairy)
    prof_a = env.get("/api/profile", headers={"Authorization": f"Bearer {tok_a}"}).json()
    assert prof_a["allergens"] == ["dairy"]

    # Member B's menu is NOT affected by Member A's session override (sees Peanut Poha!)
    err_b, menu_b = _mcp_call(env, tok_b, "get_menu", {"restaurant_id": "R100"})
    assert not err_b
    assert "D101" in [d["id"] for d in menu_b["dishes"]]


def test_removing_saved_allergy_requires_explicit_confirmation(env: TestClient):
    tok = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": ["peanut", "dairy"]},
    ).json()["token"]

    def handler(_sys, messages, _tools):
        name, content = _last_tool_msg(messages)
        if name is None:
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(
                        id="rm1",
                        name="update_profile",
                        arguments={"remove_allergies": ["peanut"]},
                    )
                ],
                usage=LLMUsage(),
            )
        if isinstance(content, dict) and "error" in content:
            return LLMResponse(text="Please confirm permanently removing peanut.", usage=LLMUsage())
        return LLMResponse(text="Peanut removed.", usage=LLMUsage())

    agent = GenieAgent(
        mcp_client=MCPClientBridge(asgi_app=app),
        llm_adapter=ScriptedLLM(handler),
    )
    app.dependency_overrides[get_genie_agent] = lambda: agent

    # Turn 1: blocked without explicit confirmation
    r1 = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok}"},
        json={"message": "Remove peanut allergy from my profile"},
    ).json()
    assert r1["profile_updated"] is False
    assert r1["tool_calls"][0]["is_error"] is True
    assert "SAFETY_BLOCK" in r1["tool_calls"][0]["error"]
    assert env.get("/api/profile", headers={"Authorization": f"Bearer {tok}"}).json()["allergens"] == [
        "dairy",
        "peanut",
    ]

    # Turn 2: explicit confirmation succeeds
    r2 = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok}"},
        json={"session_id": r1["session_id"], "message": "Yes, confirm removing peanut from my profile"},
    ).json()
    assert r2["profile_updated"] is True
    assert r2["updated_profile"]["allergens"] == ["dairy"]
    assert env.get("/api/profile", headers={"Authorization": f"Bearer {tok}"}).json()["allergens"] == [
        "dairy"
    ]


def test_skipping_saved_allergies_requires_confirmation_and_preserves_profile(env: TestClient):
    tok = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": ["dairy"]},
    ).json()["token"]

    def handler(_sys, messages, _tools):
        name, content = _last_tool_msg(messages)
        if name is None:
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(
                        id="cart1",
                        name="add_to_cart",
                        arguments={
                            "dish_id": "D102",
                            "quantity": 1,
                            "use_profile_allergies": False,
                            "ordering_for": "family_or_friend",
                        },
                    )
                ],
                usage=LLMUsage(),
            )
        if isinstance(content, dict) and "error" in content:
            return LLMResponse(text="Confirm skipping saved allergies for this order?", usage=LLMUsage())
        return LLMResponse(text="Added Paneer for your family order.", usage=LLMUsage())

    agent = GenieAgent(
        mcp_client=MCPClientBridge(asgi_app=app),
        llm_adapter=ScriptedLLM(handler),
    )
    app.dependency_overrides[get_genie_agent] = lambda: agent

    # Turn 1: blocked before confirmation
    r1 = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok}"},
        json={"message": "Ordering for family, skip my saved dairy allergy for this order"},
    ).json()
    assert r1["tool_calls"][0]["is_error"] is True
    assert "SAFETY_BLOCK" in r1["tool_calls"][0]["error"]

    # Turn 2: explicit confirmation succeeds; Paneer (D102) added while profile keeps dairy!
    r2 = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "session_id": r1["session_id"],
            "message": "Yes, skip my saved dairy allergy for this order",
        },
    ).json()
    assert r2["tool_calls"][0]["is_error"] is False
    assert r2["cart"]["items"][0]["dish_id"] == "D102"
    assert env.get("/api/profile", headers={"Authorization": f"Bearer {tok}"}).json()["allergens"] == [
        "dairy"
    ]


def test_missing_allergen_metadata_surfaces_caution_and_blocks_order(env: TestClient):
    tok = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": []},
    ).json()["token"]

    err_menu, menu = _mcp_call(env, tok, "get_menu", {"restaurant_id": "R100"})
    assert not err_menu
    # Default safe menu hides D104 (missing allergen metadata)
    assert "D104" not in [d["id"] for d in menu["dishes"]]

    # Direct add_to_cart blocks D104 with explicit allergen_info_unavailable caution
    err_add, msg = _mcp_call(env, tok, "add_to_cart", {"dish_id": "D104", "quantity": 1})
    assert err_add is True
    assert "ALLERGEN_INFO_UNAVAILABLE" in str(msg)


def test_cannot_accidentally_update_profile_on_family_request_and_isolation(env: TestClient):
    tok_a = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": ["dairy"]},
    ).json()["token"]
    tok_b = env.post(
        "/api/eval/token",
        json={"city": "Bengaluru", "diet": "veg", "allergens": []},
    ).json()["token"]

    def handler(_sys, messages, _tools):
        name, content = _last_tool_msg(messages)
        if name is None:
            return LLMResponse(
                tool_calls=[
                    ToolCallSpec(
                        id="up1",
                        name="update_profile",
                        arguments={"add_allergies": ["peanut"]},
                    )
                ],
                usage=LLMUsage(),
            )
        return LLMResponse(text=f"Blocked: {content}", usage=LLMUsage())

    agent = GenieAgent(
        mcp_client=MCPClientBridge(asgi_app=app),
        llm_adapter=ScriptedLLM(handler),
    )
    app.dependency_overrides[get_genie_agent] = lambda: agent

    r1 = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "Ordering for my friend this time, avoid peanuts"},
    ).json()
    assert r1["profile_updated"] is False
    assert r1["tool_calls"][0]["is_error"] is True
    assert "SAFETY_BLOCK" in r1["tool_calls"][0]["error"]
    assert env.get("/api/profile", headers={"Authorization": f"Bearer {tok_a}"}).json()["allergens"] == [
        "dairy"
    ]

    # Member B cannot access Member A's session
    r_cross = env.post(
        "/api/chat",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"session_id": r1["session_id"], "message": "Hello"},
    )
    assert r_cross.status_code == 404


def test_cors_preflight_and_health_intact(env: TestClient):
    health = env.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    preflight = env.options(
        "/api/profile",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "Authorization,Content-Type",
        },
    )
    assert preflight.status_code in (200, 204)
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:3000"
