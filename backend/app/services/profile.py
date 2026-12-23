from __future__ import annotations

from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Profile, User
from app.services.guardrails import GuardrailError, normalize_allergens, normalize_diet


class ProfileError(Exception):
    def __init__(self, status_code: int, message: str, *, code: str = "profile_error") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.code = code


def _validate_diet(diet: str | None) -> str | None:
    try:
        return normalize_diet(diet)
    except GuardrailError as exc:
        raise ProfileError(exc.status_code, exc.message, code=exc.code) from exc


def serialize_profile(profile: Profile) -> dict[str, Any]:
    return {
        "user_id": profile.user_id,
        "city": profile.city,
        "address": profile.address,
        "lat": profile.lat,
        "lng": profile.lng,
        "diet": profile.diet,
        "allergens": normalize_allergens(profile.allergens or []),
        "budget": float(profile.budget) if profile.budget is not None else None,
    }


def get_or_create_profile(db: Session, user: User) -> Profile:
    profile = db.execute(select(Profile).where(Profile.user_id == user.id)).scalar_one_or_none()
    if profile is None:
        profile = Profile(user_id=user.id, allergens=[])
        db.add(profile)
        db.commit()
        db.refresh(profile)
    return profile


def get_profile_data(db: Session, user: User) -> dict[str, Any]:
    return serialize_profile(get_or_create_profile(db, user))


def replace_profile(
    db: Session,
    user: User,
    *,
    city: str | None = None,
    address: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    diet: str | None = None,
    allergens: list[str] | None = None,
    budget: float | None = None,
) -> dict[str, Any]:
    """Full replacement matching PUT /api/profile semantics."""
    profile = get_or_create_profile(db, user)
    norm_diet = _validate_diet(diet)
    if budget is not None and budget < 0:
        raise ProfileError(400, "Budget must be 0 or greater.", code="invalid_budget")

    profile.city = city.strip() if city and city.strip() else None
    profile.address = address
    profile.lat = lat
    profile.lng = lng
    profile.diet = norm_diet
    profile.allergens = normalize_allergens(allergens)
    profile.budget = Decimal(str(budget)) if budget is not None else None
    db.commit()
    db.refresh(profile)
    return serialize_profile(profile)


def update_profile_partial(
    db: Session,
    user: User,
    *,
    add_allergies: list[str] | None = None,
    remove_allergies: list[str] | None = None,
    diet_preference: str | None = None,
    city: str | None = None,
    address: str | None = None,
    budget: float | None = None,
) -> dict[str, Any]:
    """Safe partial profile update that never wipes unspecified fields."""
    profile = get_or_create_profile(db, user)
    current_allergens = set(normalize_allergens(profile.allergens or []))
    added: list[str] = []
    removed: list[str] = []

    if add_allergies:
        to_add = normalize_allergens(add_allergies)
        for item in to_add:
            if item not in current_allergens:
                current_allergens.add(item)
                added.append(item)

    if remove_allergies:
        to_remove = normalize_allergens(remove_allergies)
        for item in to_remove:
            if item in current_allergens:
                current_allergens.remove(item)
                removed.append(item)

    profile.allergens = sorted(current_allergens)

    if diet_preference is not None:
        profile.diet = _validate_diet(diet_preference)
    if city is not None:
        profile.city = city.strip() if city.strip() else None
    if address is not None:
        profile.address = address.strip() if address.strip() else None
    if budget is not None:
        if budget < 0:
            raise ProfileError(400, "Budget must be 0 or greater.", code="invalid_budget")
        profile.budget = Decimal(str(budget))

    db.commit()
    db.refresh(profile)
    serialized = serialize_profile(profile)
    return {
        **serialized,
        "added_allergies": sorted(added),
        "removed_allergies": sorted(removed),
        "profile_updated": True,
    }
