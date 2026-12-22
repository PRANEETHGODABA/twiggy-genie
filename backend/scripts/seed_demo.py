from __future__ import annotations

import sys
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.auth import hash_password  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.models import Profile, User  # noqa: E402
from app.services.guardrails import normalize_allergens  # noqa: E402

DEMO_EMAIL = "demo@twiggygenie.app"
DEMO_PASSWORD = "Demo@1234"
DEMO_CITY = "Bengaluru"
DEMO_DIET = "veg"
# Normalized to canonical dataset allergen label ("peanuts" -> "peanut").
DEMO_ALLERGENS = normalize_allergens(["peanuts"])
DEMO_BUDGET = Decimal("500.00")


def seed_demo_account() -> str:
    with SessionLocal() as db:
        user = db.execute(select(User).where(User.email == DEMO_EMAIL)).scalar_one_or_none()
        if user is None:
            user = User(
                email=DEMO_EMAIL,
                password_hash=hash_password(DEMO_PASSWORD),
                is_eval=False,
            )
            db.add(user)
            db.flush()
            action = "Created"
        else:
            user.password_hash = hash_password(DEMO_PASSWORD)
            action = "Updated"

        profile = db.execute(select(Profile).where(Profile.user_id == user.id)).scalar_one_or_none()
        if profile is None:
            profile = Profile(
                user_id=user.id,
                city=DEMO_CITY,
                diet=DEMO_DIET,
                allergens=DEMO_ALLERGENS,
                budget=DEMO_BUDGET,
            )
            db.add(profile)
        else:
            profile.city = DEMO_CITY
            profile.diet = DEMO_DIET
            profile.allergens = DEMO_ALLERGENS
            profile.budget = DEMO_BUDGET

        db.commit()
        return f"{action} demo account {DEMO_EMAIL} (city={DEMO_CITY}, diet={DEMO_DIET}, allergens={DEMO_ALLERGENS}, budget={DEMO_BUDGET})"


if __name__ == "__main__":
    print(seed_demo_account())
