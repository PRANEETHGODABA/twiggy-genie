from __future__ import annotations

import hashlib
import json
import logging
import math
import threading
import time
import uuid
from collections import defaultdict, deque
from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.config import settings

http_logger = logging.getLogger("twiggy_genie.http")


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by bucket + IP/token hash."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check(self, key: str, limit: int) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._buckets[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, math.ceil(self.window_seconds - (now - q[0])))
                return False, retry_after
            q.append(now)
            return True, 0


rate_limiter = SlidingWindowRateLimiter(window_seconds=60.0)


def _client_identifier(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        raw = auth[7:].strip()
        if raw:
            # Never store or log the raw Bearer token — use a short SHA-256 digest prefix.
            return "tok:" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return "ip:" + forwarded.split(",")[0].strip()
    host = request.client.host if request.client else "unknown"
    return f"ip:{host}"


def _resolve_bucket(path: str) -> tuple[str, int] | None:
    if path == "/health" or path == "/docs" or path == "/openapi.json":
        return None
    if path == "/api/eval/token":
        return "eval", settings.rate_limit_eval_per_min
    if path == "/api/safety-demo/run":
        return "safety_demo", settings.rate_limit_mcp_per_min
    if path.startswith("/api/chat"):
        return "chat", settings.rate_limit_chat_per_min
    if path.startswith("/api/auth"):
        return "auth", settings.rate_limit_auth_per_min
    if path == "/mcp" or path.startswith("/mcp/"):
        return "mcp", settings.rate_limit_mcp_per_min
    return None


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: Any):
        if not settings.rate_limit_enabled or request.method == "OPTIONS":
            return await call_next(request)

        bucket_info = _resolve_bucket(request.url.path)
        if bucket_info is None:
            return await call_next(request)

        bucket_name, limit = bucket_info
        key = f"{bucket_name}:{_client_identifier(request)}"
        allowed, retry_after = rate_limiter.check(key, limit)
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={
                    "error": "rate_limited",
                    "detail": f"Rate limit exceeded for {bucket_name}. Try again in {retry_after}s.",
                    "retry_after": retry_after,
                },
                headers={"Retry-After": str(retry_after)},
            )
        return await call_next(request)


class StructuredLoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: Any):
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
        start = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = request_id
            return response
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
            # Log strictly sanitized metadata — never headers, bodies, passwords, or Bearer tokens.
            entry = {
                "event": "http_request",
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": status_code,
                "duration_ms": duration_ms,
            }
            http_logger.info(json.dumps(entry, separators=(",", ":")))
