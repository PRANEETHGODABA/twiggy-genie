from __future__ import annotations

import secrets
import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import create_api_token, get_current_user, hash_password, verify_password
from app.database import get_db
from app.models import Profile, User
from app.services.commerce import CommerceError, normalize_allergens, normalize_diet

router = APIRouter(prefix="/api", tags=["auth"])


class ProfilePayload(BaseModel):
    city: str | None = None
    address: str | None = None
    lat: float | None = None
    lng: float | None = None
    diet: str | None = None
    allergens: list[str] = Field(default_factory=list)
    budget: float | None = Field(default=None, ge=0)


class SignupRequest(ProfilePayload):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=72)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=72)


class EvalTokenRequest(BaseModel):
    city: str | None = None
    address: str | None = None
    lat: float | None = None
    lng: float | None = None
    diet: str | None = None
    allergens: list[str] | None = None
    budget: float | None = Field(default=None, ge=0)


def _serialize_profile(profile: Profile) -> dict:
    return {
        "user_id": profile.user_id,
        "city": profile.city,
        "address": profile.address,
        "lat": profile.lat,
        "lng": profile.lng,
        "diet": profile.diet,
        "allergens": profile.allergens or [],
        "budget": float(profile.budget) if profile.budget is not None else None,
    }


def _validate_diet_or_400(diet: str | None) -> str | None:
    try:
        return normalize_diet(diet)
    except CommerceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


@router.post("/auth/signup", status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, db: Session = Depends(get_db)) -> dict:
    email = payload.email.strip().lower()
    existing = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email is already registered.",
        )

    diet = _validate_diet_or_400(payload.diet)
    try:
        password_hash = hash_password(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    user = User(email=email, password_hash=password_hash, is_eval=False)
    db.add(user)
    db.flush()

    profile = Profile(
        user_id=user.id,
        city=payload.city.strip() if payload.city else None,
        address=payload.address,
        lat=payload.lat,
        lng=payload.lng,
        diet=diet,
        allergens=normalize_allergens(payload.allergens),
        budget=Decimal(str(payload.budget)) if payload.budget is not None else None,
    )
    db.add(profile)
    token = create_api_token(db, user, label="signup")
    db.commit()
    db.refresh(profile)

    return {
        "user_id": user.id,
        "email": user.email,
        "token": token,
        "profile": _serialize_profile(profile),
    }


@router.post("/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> dict:
    email = payload.email.strip().lower()
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    token = create_api_token(db, user, label="login")
    db.commit()
    return {
        "user_id": user.id,
        "email": user.email,
        "token": token,
    }


@router.get("/profile")
def get_profile(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    profile = db.execute(
        select(Profile).where(Profile.user_id == current_user.id)
    ).scalar_one_or_none()
    if profile is None:
        profile = Profile(user_id=current_user.id, allergens=[])
        db.add(profile)
        db.commit()
        db.refresh(profile)
    return _serialize_profile(profile)


@router.put("/profile")
def update_profile(
    payload: ProfilePayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    profile = db.execute(
        select(Profile).where(Profile.user_id == current_user.id)
    ).scalar_one_or_none()
    if profile is None:
        profile = Profile(user_id=current_user.id, allergens=[])
        db.add(profile)
        db.flush()

    diet = _validate_diet_or_400(payload.diet)
    profile.city = payload.city.strip() if payload.city else None
    profile.address = payload.address
    profile.lat = payload.lat
    profile.lng = payload.lng
    profile.diet = diet
    profile.allergens = normalize_allergens(payload.allergens)
    profile.budget = Decimal(str(payload.budget)) if payload.budget is not None else None
    db.commit()
    db.refresh(profile)
    return _serialize_profile(profile)


@router.post("/eval/token", status_code=status.HTTP_201_CREATED)
def issue_eval_token(
    payload: EvalTokenRequest | None = None,
    db: Session = Depends(get_db),
) -> dict:
    body = payload or EvalTokenRequest()
    diet = _validate_diet_or_400(body.diet)
    eval_id = uuid.uuid4().hex[:12]
    email = f"eval-{eval_id}@twiggy-eval.local"
    user = User(
        email=email,
        password_hash=hash_password(secrets.token_urlsafe(24)),
        is_eval=True,
    )
    db.add(user)
    db.flush()

    profile = Profile(
        user_id=user.id,
        city=body.city.strip() if body.city else None,
        address=body.address,
        lat=body.lat,
        lng=body.lng,
        diet=diet,
        allergens=normalize_allergens(body.allergens),
        budget=Decimal(str(body.budget)) if body.budget is not None else None,
    )
    db.add(profile)
    token = create_api_token(db, user, label="eval")
    db.commit()

    return {
        "user_id": user.id,
        "email": user.email,
        "token": token,
    }
