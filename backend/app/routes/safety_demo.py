from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import User
from app.services.safety_demo import (
    SafetyDemoResult,
    SafetyDemoRunRequest,
    list_scenarios,
    run_scenario,
)

router = APIRouter(prefix="/api/safety-demo", tags=["safety-demo"])


@router.get("/scenarios")
def get_safety_demo_scenarios(
    _current_user: User = Depends(get_current_user),
) -> dict:
    scenarios = list_scenarios()
    return {"scenarios": scenarios, "count": len(scenarios), "order_created": False}


@router.post("/run", response_model=SafetyDemoResult)
def execute_safety_demo_scenario(
    payload: SafetyDemoRunRequest,
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SafetyDemoResult:
    return run_scenario(db, payload.scenario_id)
