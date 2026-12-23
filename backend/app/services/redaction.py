from __future__ import annotations

import re
from typing import Any

_SENSITIVE_KEY_EXACT = frozenset(
    {
        "authorization",
        "bearer",
        "bearer_token",
        "token",
        "api_token",
        "api_key",
        "gemini_api_key",
        "groq_api_key",
        "password",
        "password_hash",
        "secret",
        "jwt_secret",
        "database_url",
        "database_url_unpooled",
        "thought",
        "thought_signature",
        "address",
        "delivery_address",
        "street_address",
        "lat",
        "lng",
        "latitude",
        "longitude",
        "user_lat",
        "user_lng",
    }
)

_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._\-+/=]{8,}", re.IGNORECASE)
_DSN_RE = re.compile(r"(postgres(?:ql)?(?:\+psycopg)?://)[^\s'\"<>]+", re.IGNORECASE)
_KEY_RE = re.compile(r"\b(AIza[0-9A-Za-z_\-]{12,}|gsk_[0-9A-Za-z]{12,}|sk-[0-9A-Za-z_\-]{12,})\b")
_SECRET_ASSIGN_RE = re.compile(
    r"((?:gemini_api_key|groq_api_key|database_url|password|jwt_secret|authorization)\s*[=:]\s*)[^\s,;'\"]+",
    re.IGNORECASE,
)


def redact_text(value: str | None, *, max_len: int = 240) -> str:
    if not value:
        return ""
    cleaned = _BEARER_RE.sub(r"\1[REDACTED]", value)
    cleaned = _DSN_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = _KEY_RE.sub("[REDACTED_KEY]", cleaned)
    cleaned = _SECRET_ASSIGN_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = " ".join(cleaned.split())
    if len(cleaned) > max_len:
        return cleaned[: max_len - 1] + "…"
    return cleaned


def redact_value(value: Any, *, key_name: str = "", depth: int = 0) -> Any:
    """Recursively strip secrets, auth headers, thoughts, addresses, and raw coordinates."""
    if depth > 4:
        return "[TRUNCATED]"

    norm_key = key_name.strip().lower()
    if norm_key in _SENSITIVE_KEY_EXACT:
        return "[REDACTED]"

    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, bytes):
        return "[REDACTED]"
    if isinstance(value, str):
        return redact_text(value, max_len=240)
    if isinstance(value, list):
        return [redact_value(item, depth=depth + 1) for item in value[:20]]
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in list(value.items())[:25]:
            k_str = str(k)
            if k_str.strip().lower() in _SENSITIVE_KEY_EXACT:
                out[k_str] = "[REDACTED]"
            else:
                out[k_str] = redact_value(v, key_name=k_str, depth=depth + 1)
        return out
    return redact_text(str(value), max_len=200)


def redact_metadata_summary(meta_dict: dict[str, Any] | None) -> dict[str, Any] | None:
    """Return privacy-safe metadata summary omitting full street address and exact lat/lng."""
    if not isinstance(meta_dict, dict):
        return None

    fp = meta_dict.get("food_preferences") or {}
    ds = meta_dict.get("dietary_safety") or {}
    bg = meta_dict.get("budget") or {}
    loc = meta_dict.get("location_delivery") or {}
    mp = meta_dict.get("meal_preferences") or {}

    return {
        "diet": (fp.get("diet") or {}).get("value", "unknown"),
        "diet_source": (fp.get("diet") or {}).get("source", "unknown"),
        "cuisines": (fp.get("cuisine_preferences") or {}).get("value") or [],
        "spice_preference": (fp.get("spice_preference") or {}).get("value", "unknown"),
        "allergens": (ds.get("allergens") or {}).get("value") or [],
        "dietary_restrictions": (ds.get("dietary_restrictions") or {}).get("value") or [],
        "allergy_safety_status": (ds.get("allergy_safety_status") or {}).get("value", "unknown"),
        "budget": (bg.get("budget") or {}).get("value"),
        "budget_type": (bg.get("budget_type") or {}).get("value", "unknown"),
        "serving_count": (mp.get("serving_count") or {}).get("value"),
        "city": (loc.get("city") or {}).get("value"),
        "area": (loc.get("area") or {}).get("value", "unknown"),
        "delivery_address_present": bool((loc.get("delivery_address") or {}).get("value")),
    }
