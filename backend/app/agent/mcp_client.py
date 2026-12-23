from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any

import httpx


@dataclass
class ToolTrace:
    tool_name: str
    arguments: dict[str, Any]
    result_summary: str
    duration_ms: float
    is_error: bool = False
    error: str | None = None
    raw_result: Any = None

    def to_dict(self, *, include_raw: bool = False) -> dict[str, Any]:
        data: dict[str, Any] = {
            "tool_name": self.tool_name,
            "arguments": self.arguments,
            "result_summary": self.result_summary,
            "duration_ms": round(self.duration_ms, 2),
            "is_error": self.is_error,
            "error": self.error,
        }
        if include_raw:
            data["raw_result"] = self.raw_result
        return data


def _summarize_tool_result(tool_name: str, is_error: bool, result: Any) -> str:
    if is_error:
        text = str(result)
        return f"ERROR: {text[:240]}"
    if not isinstance(result, dict):
        return str(result)[:240]
    if tool_name == "search_restaurants":
        count = result.get("count", len(result.get("restaurants", [])))
        names = [r.get("name", r.get("id", "?")) for r in result.get("restaurants", [])[:3]]
        suffix = f" ({', '.join(names)})" if names else ""
        return f"Found {count} restaurant(s){suffix}"
    if tool_name == "get_menu":
        r = result.get("restaurant", {})
        dishes = result.get("dishes", [])
        return f"{r.get('name', r.get('id', '?'))}: {len(dishes)} safe dish(es)"
    if tool_name in ("add_to_cart", "view_cart"):
        items = result.get("items", [])
        total = result.get("total", 0)
        return f"Cart has {len(items)} item type(s), total ₹{total}"
    if tool_name == "preview_order":
        return (
            f"Preview {result.get('confirmation_id', '')[:8]}... "
            f"total ₹{result.get('total', 0)}, "
            f"budget_exceeded={result.get('budget_exceeded')}, "
            f"extra_confirm={result.get('extra_confirm_required')}"
        )
    if tool_name == "get_profile":
        allergens = ", ".join(result.get("allergens") or []) or "none"
        return f"Profile loaded (diet={result.get('diet') or 'unset'}, allergens={allergens})"
    if tool_name == "update_profile":
        allergens = ", ".join(result.get("allergens") or []) or "none"
        return f"Profile saved (diet={result.get('diet') or 'unset'}, allergens={allergens})"
    if tool_name in ("place_order", "track_order", "cancel_order"):
        return f"Order {result.get('order_id', '')[:8]}... status={result.get('status')}"
    return json.dumps(result)[:240]


def _parse_mcp_http_response(response: httpx.Response) -> dict[str, Any]:
    """Parse JSON or SSE-framed MCP Streamable HTTP response body."""
    content_type = response.headers.get("content-type", "")
    if "text/event-stream" in content_type:
        for line in response.text.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                if payload:
                    return json.loads(payload)
        raise RuntimeError("Empty SSE response from MCP server.")
    return response.json()


class MCPClientBridge:
    """Connects the Genie Agent to /mcp using Streamable HTTP JSON-RPC + Bearer auth."""

    def __init__(
        self,
        *,
        base_url: str = "http://127.0.0.1:8000/mcp",
        asgi_app: Any | None = None,
        timeout: float = 30.0,
    ) -> None:
        self.base_url = base_url
        self.asgi_app = asgi_app
        self.timeout = timeout
        self._cached_tools: list[dict[str, Any]] | None = None

    def _client(self) -> httpx.AsyncClient:
        if self.asgi_app is not None:
            return httpx.AsyncClient(
                transport=httpx.ASGITransport(app=self.asgi_app),
                base_url="http://mcp.local",
                timeout=self.timeout,
            )
        return httpx.AsyncClient(timeout=self.timeout)

    def _url(self) -> str:
        return "/mcp" if self.asgi_app is not None else self.base_url

    async def _post_rpc(
        self,
        bearer_token: str,
        method: str,
        params: dict[str, Any] | None = None,
        req_id: int = 1,
    ) -> dict[str, Any]:
        headers = {
            "Authorization": f"Bearer {bearer_token}",
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        }
        payload = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params or {},
        }
        async with self._client() as client:
            response = await client.post(self._url(), headers=headers, json=payload)
        if response.status_code == 401:
            raise PermissionError("MCP server rejected Bearer token (401 Unauthorized).")
        response.raise_for_status()
        body = _parse_mcp_http_response(response)
        if "error" in body and body["error"] is not None:
            err = body["error"]
            raise RuntimeError(f"MCP RPC error {err.get('code')}: {err.get('message')}")
        return body["result"]

    async def list_tools(self, bearer_token: str, *, use_cache: bool = True) -> list[dict[str, Any]]:
        if use_cache and self._cached_tools is not None:
            return self._cached_tools
        result = await self._post_rpc(bearer_token, "tools/list", {})
        tools = result.get("tools", [])
        self._cached_tools = tools
        return tools

    async def call_tool(
        self,
        bearer_token: str,
        tool_name: str,
        arguments: dict[str, Any] | None = None,
    ) -> tuple[bool, Any, ToolTrace]:
        args = dict(arguments or {})
        start = time.perf_counter()
        try:
            result = await self._post_rpc(
                bearer_token,
                "tools/call",
                {"name": tool_name, "arguments": args},
            )
            duration_ms = (time.perf_counter() - start) * 1000.0
            is_error = bool(result.get("isError", False))
            if not is_error and result.get("structuredContent") is not None:
                parsed: Any = result["structuredContent"]
            else:
                content = result.get("content", [])
                text = content[0].get("text", "") if content else ""
                if is_error:
                    parsed = text
                else:
                    try:
                        parsed = json.loads(text)
                    except Exception:
                        parsed = text

            trace = ToolTrace(
                tool_name=tool_name,
                arguments=args,
                result_summary=_summarize_tool_result(tool_name, is_error, parsed),
                duration_ms=duration_ms,
                is_error=is_error,
                error=str(parsed) if is_error else None,
                raw_result=parsed,
            )
            return is_error, parsed, trace
        except Exception as exc:
            duration_ms = (time.perf_counter() - start) * 1000.0
            err_msg = str(exc)
            trace = ToolTrace(
                tool_name=tool_name,
                arguments=args,
                result_summary=f"ERROR: {err_msg[:240]}",
                duration_ms=duration_ms,
                is_error=True,
                error=err_msg,
                raw_result=None,
            )
            return True, err_msg, trace
