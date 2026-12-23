from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent.genie import GenieAgent, SessionAccessError
from app.agent.llm import LLMAPIError, LLMRateLimitError
from app.auth import bearer_scheme, get_current_user
from app.database import get_db
from app.models import Profile, User
from app.services.metadata import MetadataPatchRequest

router = APIRouter(prefix="/api/chat", tags=["chat"])

_agent_ref: list[GenieAgent] = [GenieAgent()]


def set_genie_agent(agent: GenieAgent) -> None:
    _agent_ref[0] = agent


def get_genie_agent() -> GenieAgent:
    return _agent_ref[0]


class ChatRequest(BaseModel):
    session_id: str | None = None
    message: str = Field(min_length=1, max_length=4000)


class ChatConfirmRequest(BaseModel):
    session_id: str = Field(min_length=1)
    confirmation_id: str | None = None
    idempotency_key: str | None = None
    budget_acknowledged: bool = False
    high_value_confirmed: bool = False


def _extract_raw_bearer(credentials: HTTPAuthorizationCredentials | None) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Missing or invalid Bearer token.")
    return credentials.credentials


def _profile_dict(db: Session, user: User) -> dict | None:
    profile = db.execute(select(Profile).where(Profile.user_id == user.id)).scalar_one_or_none()
    if profile is None:
        return None
    return {
        "city": profile.city,
        "address": profile.address,
        "lat": profile.lat,
        "lng": profile.lng,
        "diet": profile.diet,
        "allergens": profile.allergens or [],
        "budget": float(profile.budget) if profile.budget is not None else None,
    }


def _sse_format(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post("")
async def chat(
    payload: ChatRequest,
    current_user: User = Depends(get_current_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
    agent: GenieAgent = Depends(get_genie_agent),
):
    raw_token = _extract_raw_bearer(credentials)
    profile = _profile_dict(db, current_user)
    try:
        return await agent.run_turn(
            user_id=current_user.id,
            bearer_token=raw_token,
            message=payload.message,
            session_id=payload.session_id,
            profile=profile,
        )
    except SessionAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    except LLMRateLimitError as exc:
        headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after is not None else None
        return JSONResponse(
            status_code=429,
            content={
                "error": exc.code,
                "message": exc.message,
                "retry_after": exc.retry_after,
            },
            headers=headers,
        )
    except LLMAPIError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": exc.code,
                "message": exc.message,
                "retry_after": exc.retry_after,
            },
        )


@router.post("/stream")
async def chat_stream(
    payload: ChatRequest,
    current_user: User = Depends(get_current_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
    agent: GenieAgent = Depends(get_genie_agent),
):
    raw_token = _extract_raw_bearer(credentials)
    profile = _profile_dict(db, current_user)

    async def event_gen() -> AsyncIterator[str]:
        try:
            async for event_name, data in agent.stream_turn(
                user_id=current_user.id,
                bearer_token=raw_token,
                message=payload.message,
                session_id=payload.session_id,
                profile=profile,
            ):
                yield _sse_format(event_name, data)
        except asyncio.CancelledError:
            return
        except SessionAccessError as exc:
            yield _sse_format(
                "error",
                {"code": "session_not_found", "message": exc.message, "retry_after": None},
            )

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/confirm")
async def chat_confirm(
    payload: ChatConfirmRequest,
    current_user: User = Depends(get_current_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    agent: GenieAgent = Depends(get_genie_agent),
):
    raw_token = _extract_raw_bearer(credentials)
    try:
        result = await agent.confirm_pending_order(
            user_id=current_user.id,
            bearer_token=raw_token,
            session_id=payload.session_id,
            confirmation_id=payload.confirmation_id,
            idempotency_key=payload.idempotency_key,
            budget_acknowledged=payload.budget_acknowledged,
            high_value_confirmed=payload.high_value_confirmed,
        )
    except SessionAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not result["ok"]:
        raise HTTPException(status_code=400, detail=result["error"])
    return result


@router.get("/trace")
def get_chat_trace(
    session_id: str = "",
    current_user: User = Depends(get_current_user),
    agent: GenieAgent = Depends(get_genie_agent),
) -> dict:
    """Read-only trace lookup; returns HTTP 200 with trace=null when missing or owned by another user."""
    sid = session_id.strip()
    if not sid:
        return {"trace": None, "traces": [], "in_memory": True}
    traces = agent.get_session_traces(current_user.id, sid)
    return {
        "trace": traces[-1] if traces else None,
        "traces": traces,
        "in_memory": True,
    }


@router.patch("/metadata")
def patch_chat_metadata(
    payload: MetadataPatchRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    agent: GenieAgent = Depends(get_genie_agent),
):
    profile = _profile_dict(db, current_user)
    try:
        return agent.patch_session_metadata(
            db=db,
            user=current_user,
            profile=profile,
            patch=payload,
        )
    except SessionAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
