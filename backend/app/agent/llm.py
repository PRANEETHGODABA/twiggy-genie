from __future__ import annotations

import json
import re
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.config import Settings


@dataclass
class ToolCallSpec:
    id: str
    name: str
    arguments: dict[str, Any] = field(default_factory=dict)
    thought_signature: bytes | None = None


@dataclass
class LLMUsage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    latency_ms: float = 0.0
    provider: str = ""
    model: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "total_tokens": self.total_tokens,
            "latency_ms": round(self.latency_ms, 2),
            "provider": self.provider,
            "model": self.model,
        }

    def add(self, other: LLMUsage) -> None:
        self.prompt_tokens += other.prompt_tokens
        self.completion_tokens += other.completion_tokens
        self.total_tokens += other.total_tokens
        self.latency_ms += other.latency_ms
        if other.provider:
            self.provider = other.provider
        if other.model:
            self.model = other.model


@dataclass
class LLMResponse:
    text: str | None = None
    tool_calls: list[ToolCallSpec] = field(default_factory=list)
    usage: LLMUsage = field(default_factory=LLMUsage)


class LLMAPIError(Exception):
    def __init__(
        self,
        message: str,
        *,
        status_code: int = 502,
        code: str = "llm_error",
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.retry_after = retry_after


class LLMRateLimitError(LLMAPIError):
    def __init__(
        self,
        message: str = "The AI model is temporarily rate-limited. Please retry shortly.",
        *,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(
            message,
            status_code=429,
            code="rate_limited",
            retry_after=retry_after,
        )


class BaseLLMAdapter(Protocol):
    async def generate(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        allow_tool_calls: bool = True,
    ) -> LLMResponse: ...


def _extract_retry_after(err_text: str) -> float | None:
    match = re.search(r"retry[-_ ]?(?:after|in)?\s*[:=]?\s*(\d+(?:\.\d+)?)", err_text, re.I)
    if match:
        try:
            return float(match.group(1))
        except ValueError:
            return None
    return None


def _clean_schema_for_gemini(schema: dict[str, Any], defs: dict[str, Any] | None = None) -> dict[str, Any]:
    """Simplify JSON Schema to the subset accepted by Gemini function declarations."""
    if defs is None:
        defs = schema.get("$defs", {})

    if "$ref" in schema:
        ref_name = schema["$ref"].split("/")[-1]
        if ref_name in defs:
            return _clean_schema_for_gemini(defs[ref_name], defs)

    if "anyOf" in schema:
        non_null = [s for s in schema["anyOf"] if s.get("type") != "null"]
        if non_null:
            merged = _clean_schema_for_gemini(non_null[0], defs)
            if "description" in schema and "description" not in merged:
                merged["description"] = schema["description"]
            return merged

    out: dict[str, Any] = {}
    schema_type = schema.get("type")
    if isinstance(schema_type, list):
        non_null_types = [t for t in schema_type if t != "null"]
        schema_type = non_null_types[0] if non_null_types else "string"

    if schema_type:
        out["type"] = schema_type.upper()
    if "description" in schema:
        out["description"] = schema["description"]
    if "enum" in schema:
        out["enum"] = schema["enum"]
    if schema_type == "object" or "properties" in schema:
        out["type"] = "OBJECT"
        props = schema.get("properties", {})
        out["properties"] = {k: _clean_schema_for_gemini(v, defs) for k, v in props.items()}
        if "required" in schema:
            out["required"] = [r for r in schema["required"] if r in props]
    if schema_type == "array" and "items" in schema:
        out["items"] = _clean_schema_for_gemini(schema["items"], defs)
    return out


class GeminiAdapter:
    def __init__(self, api_key: str, model: str = "gemini-3.5-flash-lite") -> None:
        if not api_key:
            raise LLMAPIError(
                "GEMINI_API_KEY is not configured.",
                status_code=503,
                code="llm_not_configured",
            )
        self.api_key = api_key
        self.model = model or "gemini-3.5-flash-lite"

    def _build_gemini_request(
        self,
        *,
        types: Any,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        allow_tool_calls: bool = True,
    ) -> tuple[list[Any], Any]:
        declarations = [
            types.FunctionDeclaration(
                name=t["name"],
                description=t.get("description", ""),
                parameters=_clean_schema_for_gemini(t.get("inputSchema", {"type": "object"})),
            )
            for t in tools
        ]

        contents: list[types.Content] = []
        i = 0
        while i < len(messages):
            msg = messages[i]
            role = msg["role"]
            if role == "user":
                contents.append(
                    types.Content(
                        role="user",
                        parts=[types.Part.from_text(text=msg.get("content") or "")],
                    )
                )
                i += 1
            elif role == "assistant":
                parts: list[types.Part] = []
                if msg.get("content"):
                    parts.append(types.Part.from_text(text=msg["content"]))
                for tc in msg.get("tool_calls", []):
                    fc_kwargs: dict[str, Any] = {
                        "name": tc["name"],
                        "args": tc.get("arguments", {}),
                    }
                    if tc.get("id"):
                        fc_kwargs["id"] = tc["id"]
                    parts.append(
                        types.Part(
                            function_call=types.FunctionCall(**fc_kwargs),
                            thought_signature=tc.get("thought_signature"),
                        )
                    )
                if parts:
                    contents.append(types.Content(role="model", parts=parts))
                i += 1
            elif role == "tool":
                # Group consecutive tool responses into a single user Content block
                # preserving exact FunctionCall id/name ordering for parallel tool calls.
                resp_parts: list[types.Part] = []
                while i < len(messages) and messages[i]["role"] == "tool":
                    tmsg = messages[i]
                    payload = tmsg.get("content")
                    if not isinstance(payload, dict):
                        payload = {"result": payload}
                    fr_kwargs: dict[str, Any] = {
                        "name": tmsg["name"],
                        "response": payload,
                    }
                    if tmsg.get("tool_call_id"):
                        fr_kwargs["id"] = tmsg["tool_call_id"]
                    resp_parts.append(
                        types.Part(function_response=types.FunctionResponse(**fr_kwargs))
                    )
                    i += 1
                contents.append(types.Content(role="user", parts=resp_parts))
            else:
                i += 1

        # Gemini 3.5 Flash-Lite must not end a GenerateContent request on a model role turn.
        while contents and contents[-1].role == "model":
            contents.pop()
        if not contents:
            raise LLMAPIError(
                "Gemini request must include at least one user or tool turn.",
                status_code=400,
                code="invalid_llm_messages",
            )

        thinking_config = None
        if hasattr(types, "ThinkingConfig") and "thinking_level" in getattr(
            types.ThinkingConfig, "model_fields", {}
        ):
            level_value = (
                types.ThinkingLevel.MEDIUM
                if hasattr(types, "ThinkingLevel") and hasattr(types.ThinkingLevel, "MEDIUM")
                else "medium"
            )
            thinking_config = types.ThinkingConfig(thinking_level=level_value)

        config_kwargs: dict[str, Any] = {
            "system_instruction": system_prompt,
            "tools": [types.Tool(function_declarations=declarations)] if declarations else None,
        }
        if not allow_tool_calls and hasattr(types, "ToolConfig") and hasattr(
            types, "FunctionCallingConfig"
        ):
            mode_val = (
                types.FunctionCallingConfigMode.NONE
                if hasattr(types, "FunctionCallingConfigMode")
                and hasattr(types.FunctionCallingConfigMode, "NONE")
                else "NONE"
            )
            config_kwargs["tool_config"] = types.ToolConfig(
                function_calling_config=types.FunctionCallingConfig(mode=mode_val)
            )
        if thinking_config is not None:
            config_kwargs["thinking_config"] = thinking_config
        return contents, types.GenerateContentConfig(**config_kwargs)

    async def generate(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        allow_tool_calls: bool = True,
    ) -> LLMResponse:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=self.api_key)
        contents, config = self._build_gemini_request(
            types=types,
            system_prompt=system_prompt,
            messages=messages,
            tools=tools,
            allow_tool_calls=allow_tool_calls,
        )

        start = time.perf_counter()
        try:
            resp = await client.aio.models.generate_content(
                model=self.model,
                contents=contents,
                config=config,
            )
        except Exception as exc:
            err_str = str(exc)
            if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str or "quota" in err_str.lower():
                raise LLMRateLimitError(retry_after=_extract_retry_after(err_str)) from exc
            raise LLMAPIError(f"Gemini API error: {err_str}") from exc
        latency_ms = (time.perf_counter() - start) * 1000.0

        tool_calls: list[ToolCallSpec] = []
        text_parts: list[str] = []
        if resp.candidates:
            content = resp.candidates[0].content
            if content and content.parts:
                for part in content.parts:
                    if getattr(part, "function_call", None):
                        fc = part.function_call
                        tool_calls.append(
                            ToolCallSpec(
                                id=getattr(fc, "id", None) or f"call_{uuid.uuid4().hex[:10]}",
                                name=fc.name,
                                arguments=dict(fc.args or {}),
                                thought_signature=getattr(part, "thought_signature", None),
                            )
                        )
                    elif getattr(part, "text", None) and not getattr(part, "thought", False):
                        text_parts.append(part.text)

        meta = getattr(resp, "usage_metadata", None)
        usage = LLMUsage(
            prompt_tokens=int(getattr(meta, "prompt_token_count", 0) or 0),
            completion_tokens=int(getattr(meta, "candidates_token_count", 0) or 0),
            total_tokens=int(getattr(meta, "total_token_count", 0) or 0),
            latency_ms=latency_ms,
            provider="gemini",
            model=self.model,
        )
        return LLMResponse(
            text="".join(text_parts) if text_parts else None,
            tool_calls=tool_calls,
            usage=usage,
        )

    async def generate_stream(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        allow_tool_calls: bool = True,
    ) -> AsyncIterator[tuple[str, Any]]:
        """Yield ('delta', text_chunk) immediately as Gemini streams, then ('done', LLMResponse)."""
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=self.api_key)
        contents, config = self._build_gemini_request(
            types=types,
            system_prompt=system_prompt,
            messages=messages,
            tools=tools,
            allow_tool_calls=allow_tool_calls,
        )

        start = time.perf_counter()
        tool_calls: list[ToolCallSpec] = []
        text_parts: list[str] = []
        last_meta: Any = None
        try:
            stream = await client.aio.models.generate_content_stream(
                model=self.model,
                contents=contents,
                config=config,
            )
            async for chunk in stream:
                if getattr(chunk, "usage_metadata", None) is not None:
                    last_meta = chunk.usage_metadata
                if not chunk.candidates:
                    continue
                content = chunk.candidates[0].content
                if not content or not content.parts:
                    continue
                for part in content.parts:
                    if getattr(part, "function_call", None):
                        fc = part.function_call
                        tool_calls.append(
                            ToolCallSpec(
                                id=getattr(fc, "id", None) or f"call_{uuid.uuid4().hex[:10]}",
                                name=fc.name,
                                arguments=dict(fc.args or {}),
                                thought_signature=getattr(part, "thought_signature", None),
                            )
                        )
                    elif getattr(part, "text", None) and not getattr(part, "thought", False):
                        text_chunk = part.text
                        text_parts.append(text_chunk)
                        yield ("delta", text_chunk)
        except Exception as exc:
            err_str = str(exc)
            if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str or "quota" in err_str.lower():
                raise LLMRateLimitError(retry_after=_extract_retry_after(err_str)) from exc
            raise LLMAPIError(f"Gemini API error: {err_str}") from exc

        latency_ms = (time.perf_counter() - start) * 1000.0
        usage = LLMUsage(
            prompt_tokens=int(getattr(last_meta, "prompt_token_count", 0) or 0),
            completion_tokens=int(getattr(last_meta, "candidates_token_count", 0) or 0),
            total_tokens=int(getattr(last_meta, "total_token_count", 0) or 0),
            latency_ms=latency_ms,
            provider="gemini",
            model=self.model,
        )
        yield (
            "done",
            LLMResponse(
                text="".join(text_parts) if text_parts else None,
                tool_calls=tool_calls,
                usage=usage,
            ),
        )


class GroqAdapter:
    def __init__(self, api_key: str, model: str = "llama-3.3-70b-versatile") -> None:
        if not api_key:
            raise LLMAPIError(
                "GROQ_API_KEY is not configured.",
                status_code=503,
                code="llm_not_configured",
            )
        self.api_key = api_key
        self.model = model or "llama-3.3-70b-versatile"

    async def generate(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        allow_tool_calls: bool = True,
    ) -> LLMResponse:
        import groq

        client = groq.AsyncGroq(api_key=self.api_key)
        groq_tools = [
            {
                "type": "function",
                "function": {
                    "name": t["name"],
                    "description": t.get("description", ""),
                    "parameters": t.get("inputSchema", {"type": "object", "properties": {}}),
                },
            }
            for t in tools
        ]

        groq_messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        for msg in messages:
            role = msg["role"]
            if role == "user":
                groq_messages.append({"role": "user", "content": msg.get("content") or ""})
            elif role == "assistant":
                entry: dict[str, Any] = {"role": "assistant", "content": msg.get("content") or ""}
                if msg.get("tool_calls"):
                    entry["tool_calls"] = [
                        {
                            "id": tc["id"],
                            "type": "function",
                            "function": {
                                "name": tc["name"],
                                "arguments": json.dumps(tc.get("arguments", {})),
                            },
                        }
                        for tc in msg["tool_calls"]
                    ]
                groq_messages.append(entry)
            elif role == "tool":
                groq_messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": msg.get("tool_call_id", ""),
                        "content": json.dumps(msg.get("content")),
                    }
                )

        start = time.perf_counter()
        try:
            resp = await client.chat.completions.create(
                model=self.model,
                messages=groq_messages,
                tools=groq_tools if groq_tools else None,
                temperature=0.1,
            )
        except groq.RateLimitError as exc:
            retry_after = None
            response_obj = getattr(exc, "response", None)
            if response_obj is not None:
                raw_ra = response_obj.headers.get("retry-after")
                if raw_ra:
                    try:
                        retry_after = float(raw_ra)
                    except ValueError:
                        retry_after = None
            raise LLMRateLimitError(retry_after=retry_after) from exc
        except Exception as exc:
            raise LLMAPIError(f"Groq API error: {exc}") from exc
        latency_ms = (time.perf_counter() - start) * 1000.0

        choice = resp.choices[0].message
        tool_calls: list[ToolCallSpec] = []
        for tc in choice.tool_calls or []:
            try:
                args = json.loads(tc.function.arguments or "{}")
            except Exception:
                args = {}
            tool_calls.append(ToolCallSpec(id=tc.id, name=tc.function.name, arguments=args))

        raw_usage = resp.usage
        usage = LLMUsage(
            prompt_tokens=int(getattr(raw_usage, "prompt_tokens", 0) or 0),
            completion_tokens=int(getattr(raw_usage, "completion_tokens", 0) or 0),
            total_tokens=int(getattr(raw_usage, "total_tokens", 0) or 0),
            latency_ms=latency_ms,
            provider="groq",
            model=self.model,
        )
        return LLMResponse(text=choice.content, tool_calls=tool_calls, usage=usage)


def build_default_llm_adapter(settings: Settings) -> BaseLLMAdapter:
    provider = (settings.llm_provider or "gemini").strip().lower()
    if provider == "groq":
        return GroqAdapter(
            api_key=settings.groq_api_key,
            model=settings.llm_model or "llama-3.3-70b-versatile",
        )
    if provider == "gemini":
        return GeminiAdapter(
            api_key=settings.gemini_api_key,
            model=(settings.gemini_model or settings.llm_model or "gemini-3.5-flash-lite").strip(),
        )
    raise LLMAPIError(
        f"Unsupported LLM_PROVIDER '{settings.llm_provider}'. Expected 'gemini' or 'groq'.",
        status_code=500,
        code="invalid_llm_provider",
    )
