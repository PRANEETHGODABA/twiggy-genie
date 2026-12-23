from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.models import utc_now
from app.services.redaction import redact_metadata_summary, redact_text, redact_value

MAX_TRACES_PER_SESSION = 10
MAX_TRACKED_SESSIONS = 200

SafetyCheckStatus = Literal["passed", "blocked", "warning", "unknown", "skipped"]
ToolStatus = Literal["running", "ok", "error", "blocked"]


class DecisionTrace(BaseModel):
    seq: int
    trace_id: str
    request_id: str
    summary: str
    intent: str
    active_filters: dict[str, Any] = Field(default_factory=dict)
    clarification_required: bool = False
    timestamp: str = Field(default_factory=lambda: utc_now().isoformat())


class MCPToolTrace(BaseModel):
    seq: int
    sequence: int
    trace_id: str
    request_id: str
    tool_name: str
    started_at: str
    completed_at: str | None = None
    duration_ms: float = 0.0
    status: ToolStatus = "running"
    input_summary: dict[str, Any] = Field(default_factory=dict)
    output_summary: str = ""
    error_category: str | None = None


class SafetyTrace(BaseModel):
    seq: int
    trace_id: str
    request_id: str
    check_name: str
    status: SafetyCheckStatus
    explanation: str
    timestamp: str = Field(default_factory=lambda: utc_now().isoformat())


class RecommendationTrace(BaseModel):
    seq: int
    trace_id: str
    request_id: str
    restaurant_name: str = "Unknown"
    dish_name: str = "Not available"
    price: float | None = None
    diet_compatibility: str = "Unknown"
    jain_friendly: bool | None = None
    allergen_status: str = "Unknown"
    matching_preferences: list[str] = Field(default_factory=list)
    eta: str = "Not available"
    reason: str = ""
    exclusion_reasons: list[str] = Field(default_factory=list)


class ChatTrace(BaseModel):
    trace_id: str
    request_id: str
    session_id: str
    user_message_summary: str
    started_at: str = Field(default_factory=lambda: utc_now().isoformat())
    completed_at: str | None = None
    total_duration_ms: float = 0.0
    metadata_summary: dict[str, Any] | None = None
    decisions: list[DecisionTrace] = Field(default_factory=list)
    tool_calls: list[MCPToolTrace] = Field(default_factory=list)
    safety_checks: list[SafetyTrace] = Field(default_factory=list)
    recommendations: list[RecommendationTrace] = Field(default_factory=list)
    next_seq: int = 0
    tool_sequence: int = 0

    def alloc_seq(self) -> int:
        self.next_seq += 1
        return self.next_seq


class BoundedTraceStore:
    """Thread-safe bounded LRU in-memory trace store scoped strictly to (user_id, session_id)."""

    def __init__(
        self,
        *,
        max_traces_per_session: int = MAX_TRACES_PER_SESSION,
        max_sessions: int = MAX_TRACKED_SESSIONS,
    ) -> None:
        self._lock = threading.Lock()
        self._max_traces = max_traces_per_session
        self._max_sessions = max_sessions
        self._data: OrderedDict[tuple[str, str], list[ChatTrace]] = OrderedDict()

    def record(self, user_id: str, session_id: str, trace: ChatTrace) -> None:
        key = (user_id, session_id)
        with self._lock:
            bucket = self._data.get(key)
            if bucket is None:
                bucket = []
                self._data[key] = bucket
            else:
                self._data.move_to_end(key)
            # Replace existing trace with same trace_id or append.
            for idx, existing in enumerate(bucket):
                if existing.trace_id == trace.trace_id:
                    bucket[idx] = trace
                    break
            else:
                bucket.append(trace)
            if len(bucket) > self._max_traces:
                del bucket[: len(bucket) - self._max_traces]
            while len(self._data) > self._max_sessions:
                self._data.popitem(last=False)

    def get_session_traces(self, user_id: str, session_id: str) -> list[ChatTrace]:
        key = (user_id, session_id)
        with self._lock:
            bucket = self._data.get(key)
            if not bucket:
                return []
            self._data.move_to_end(key)
            return [t.model_copy(deep=True) for t in bucket]

    def get_latest_trace(self, user_id: str, session_id: str) -> ChatTrace | None:
        traces = self.get_session_traces(user_id, session_id)
        return traces[-1] if traces else None

    def clear_session(self, user_id: str, session_id: str) -> None:
        with self._lock:
            self._data.pop((user_id, session_id), None)


def build_safe_user_summary(message: str) -> str:
    return redact_text(message, max_len=160)


def build_safe_metadata_summary(meta_dump: dict[str, Any] | None) -> dict[str, Any] | None:
    return redact_metadata_summary(meta_dump)


def build_safe_input_summary(arguments: dict[str, Any]) -> dict[str, Any]:
    cleaned = redact_value(arguments or {})
    return cleaned if isinstance(cleaned, dict) else {}


def build_safe_output_summary(result_summary: str) -> str:
    return redact_text(result_summary, max_len=240)


def classify_error_category(error_text: str | None) -> str | None:
    if not error_text:
        return None
    low = error_text.lower()
    if "safety_block" in low:
        return "safety_block"
    if "duplicate_tool_call" in low:
        return "duplicate_call"
    if "allergen_info_unavailable" in low or "missing/unknown allergen" in low:
        return "missing_allergen_metadata"
    if "allergen" in low:
        return "allergen_conflict"
    if "diet" in low or "jain" in low:
        return "diet_conflict"
    if "closed" in low:
        return "restaurant_closed"
    if "confirmation" in low:
        return "confirmation_error"
    if "budget" in low:
        return "budget_error"
    if "unauthorized" in low or "401" in low:
        return "unauthorized"
    return "tool_error"


def derive_safety_checks_from_tool(
    trace: ChatTrace,
    *,
    tool_name: str,
    is_error: bool,
    result: Any,
    error_text: str | None,
) -> list[SafetyTrace]:
    """Emit ONLY safety checks that actually ran during this tool call."""
    checks: list[SafetyTrace] = []
    err_low = (error_text or "").lower()

    if tool_name in ("add_to_cart", "preview_order", "place_order", "get_menu"):
        if is_error:
            if "allergen_info_unavailable" in err_low or "missing/unknown allergen" in err_low:
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="missing_allergen_metadata",
                        status="blocked",
                        explanation=redact_text(error_text, max_len=180),
                    )
                )
            elif "allergen" in err_low:
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="allergen",
                        status="blocked",
                        explanation=redact_text(error_text, max_len=180),
                    )
                )
            if "jain" in err_low:
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="jain",
                        status="blocked",
                        explanation=redact_text(error_text, max_len=180),
                    )
                )
            elif "vegetarian" in err_low or "eggetarian" in err_low or "diet" in err_low:
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="diet",
                        status="blocked",
                        explanation=redact_text(error_text, max_len=180),
                    )
                )
            if "closed" in err_low:
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="restaurant_open",
                        status="blocked",
                        explanation=redact_text(error_text, max_len=180),
                    )
                )
            if "confirmation" in err_low:
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="confirmation_validity",
                        status="blocked",
                        explanation=redact_text(error_text, max_len=180),
                    )
                )
            if "profile_changed" in err_low:
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="profile_hash_binding",
                        status="blocked",
                        explanation=redact_text(error_text, max_len=180),
                    )
                )
        elif isinstance(result, dict):
            if tool_name == "preview_order":
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="allergen",
                        status="warning" if result.get("allergen_info_unavailable") else "passed",
                        explanation=redact_text(
                            result.get("allergen_status") or "Allergen validation executed.",
                            max_len=180,
                        ),
                    )
                )
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="budget",
                        status="warning" if result.get("budget_exceeded") else "passed",
                        explanation=redact_text(
                            result.get("budget_warning") or "Within configured budget.",
                            max_len=180,
                        ),
                    )
                )
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="high_value_confirmation",
                        status="warning" if result.get("extra_confirm_required") else "passed",
                        explanation=(
                            "Order exceeds INR 2,000; extra confirmation required."
                            if result.get("extra_confirm_required")
                            else "Order total does not require high-value extra confirmation."
                        ),
                    )
                )
                if result.get("profile_hash"):
                    checks.append(
                        SafetyTrace(
                            seq=trace.alloc_seq(),
                            trace_id=trace.trace_id,
                            request_id=trace.request_id,
                            check_name="profile_hash_binding",
                            status="passed",
                            explanation="Effective diet & allergen hash bound to confirmation.",
                        )
                    )
            elif tool_name == "add_to_cart":
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="restaurant_open",
                        status="passed" if result.get("restaurant_is_open") else "unknown",
                        explanation="Restaurant open status verified during cart add.",
                    )
                )
                checks.append(
                    SafetyTrace(
                        seq=trace.alloc_seq(),
                        trace_id=trace.trace_id,
                        request_id=trace.request_id,
                        check_name="allergen",
                        status="warning" if result.get("allergen_warnings") else "passed",
                        explanation=redact_text(
                            result.get("allergen_status") or "Dish checked against effective allergens.",
                            max_len=180,
                        ),
                    )
                )

    return checks


def derive_recommendations_from_tool(
    trace: ChatTrace,
    *,
    tool_name: str,
    result: Any,
    arguments: dict[str, Any],
) -> list[RecommendationTrace]:
    """Capture ONLY fields actually returned by search_restaurants / get_menu."""
    if not isinstance(result, dict):
        return []
    recs: list[RecommendationTrace] = []
    if tool_name == "search_restaurants":
        for row in (result.get("restaurants") or [])[:5]:
            if not isinstance(row, dict):
                continue
            eta_val = row.get("estimated_eta_minutes")
            prefs: list[str] = []
            if row.get("cuisine"):
                prefs.append(str(row["cuisine"]))
            if arguments.get("veg_only"):
                prefs.append("veg_only")
            recs.append(
                RecommendationTrace(
                    seq=trace.alloc_seq(),
                    trace_id=trace.trace_id,
                    request_id=trace.request_id,
                    restaurant_name=str(row.get("name") or "Unknown"),
                    dish_name="Not available",
                    price=None,
                    diet_compatibility="Filtered by search" if arguments.get("veg_only") else "Unknown",
                    jain_friendly=None,
                    allergen_status="Checked server-side",
                    matching_preferences=prefs,
                    eta=f"{eta_val} min" if eta_val is not None else "Not available",
                    reason=f"Returned by search_restaurants ({row.get('matching_dishes', 'Unknown')} matching dishes).",
                )
            )
    elif tool_name == "get_menu":
        rest_name = str((result.get("restaurant") or {}).get("name") or "Unknown")
        for dish in (result.get("dishes") or [])[:5]:
            if not isinstance(dish, dict):
                continue
            eta_val = dish.get("eta_minutes")
            missing = bool(dish.get("allergen_info_unavailable"))
            allergen_status = (
                "Unknown (metadata unavailable)"
                if missing
                else ("Safe for active rules" if dish.get("is_safe") else "Blocked")
            )
            recs.append(
                RecommendationTrace(
                    seq=trace.alloc_seq(),
                    trace_id=trace.trace_id,
                    request_id=trace.request_id,
                    restaurant_name=rest_name,
                    dish_name=str(dish.get("name") or "Not available"),
                    price=float(dish["price"]) if dish.get("price") is not None else None,
                    diet_compatibility=str(dish.get("veg_type") or "Unknown"),
                    jain_friendly=bool(dish["jain_friendly"]) if dish.get("jain_friendly") is not None else None,
                    allergen_status=allergen_status,
                    matching_preferences=[str(x) for x in (dish.get("allergens") or [])[:4]] if dish.get("allergens") else [],
                    eta=f"{eta_val} min" if eta_val is not None else "Not available",
                    reason="Returned by get_menu under active diet & allergen filters.",
                    exclusion_reasons=[str(r) for r in (dish.get("blocked_reasons") or [])],
                )
            )
    return recs
