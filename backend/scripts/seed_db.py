from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal
from pathlib import Path

from sqlalchemy.orm import Session

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database import SessionLocal  # noqa: E402
from app.models import Dish, Restaurant  # noqa: E402


def resolve_data_dir(explicit_dir: str | None) -> Path:
    candidates: list[Path] = []
    if explicit_dir:
        candidates.append(Path(explicit_dir))
    else:
        candidates.extend(
            [
                REPO_ROOT / "data",
                REPO_ROOT / "data" / "twiggy_genie_v1",
                REPO_ROOT / "data" / "data",
            ]
        )

    for candidate in candidates:
        if (candidate / "restaurants.json").is_file() and (candidate / "dishes.json").is_file():
            return candidate

    searched = ", ".join(str(p) for p in candidates)
    raise FileNotFoundError(
        f"Could not find restaurants.json and dishes.json. Searched: {searched}"
    )


def seed_database(db: Session, data_dir: Path) -> tuple[int, int]:
    restaurants_raw = json.loads((data_dir / "restaurants.json").read_text(encoding="utf-8"))
    dishes_raw = json.loads((data_dir / "dishes.json").read_text(encoding="utf-8"))

    restaurant_rows = [
        {
            # Preserve exact dataset IDs (R001-R120) and keep description strictly raw/untrusted.
            "id": str(row["id"]),
            "name": str(row["name"]),
            "city": str(row["city"]),
            "cuisine": str(row["cuisine"]),
            "description": str(row.get("description", "")),
            "lat": float(row["lat"]),
            "lng": float(row["lng"]),
            "rating": float(row["rating"]),
            "open_hours": row.get("open_hours"),
            "is_open": bool(row["is_open"]),
            "price_band": int(row["price_band"]),
        }
        for row in restaurants_raw
    ]

    dish_rows = [
        {
            # Preserve exact dataset IDs (D0001-D3000) and keep spice_level=0 valid.
            "id": str(row["id"]),
            "restaurant_id": str(row["restaurant_id"]),
            "name": str(row["name"]),
            "veg_type": str(row["veg_type"]),
            "jain_friendly": bool(row["jain_friendly"]),
            "spice_level": int(row["spice_level"]),
            "allergens": list(row["allergens"]) if isinstance(row.get("allergens"), list) else None,
            "price": Decimal(str(row["price"])).quantize(Decimal("0.01")),
            "prep_minutes": int(row["prep_minutes"]),
            "rating": float(row["rating"]),
        }
        for row in dishes_raw
    ]

    if db.bind is not None and db.bind.dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        if restaurant_rows:
            stmt = pg_insert(Restaurant).values(restaurant_rows)
            update_cols = {
                col.name: getattr(stmt.excluded, col.name)
                for col in Restaurant.__table__.columns
                if col.name != "id"
            }
            db.execute(stmt.on_conflict_do_update(index_elements=["id"], set_=update_cols))

        # Batch dishes to stay well under bind-parameter limits.
        batch_size = 500
        for i in range(0, len(dish_rows), batch_size):
            batch = dish_rows[i : i + batch_size]
            stmt = pg_insert(Dish).values(batch)
            update_cols = {
                col.name: getattr(stmt.excluded, col.name)
                for col in Dish.__table__.columns
                if col.name != "id"
            }
            db.execute(stmt.on_conflict_do_update(index_elements=["id"], set_=update_cols))
    else:
        for values in restaurant_rows:
            db.merge(Restaurant(**values))
        db.flush()
        for values in dish_rows:
            db.merge(Dish(**values))

    db.commit()
    return len(restaurant_rows), len(dish_rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Idempotently seed restaurants and dishes.")
    parser.add_argument(
        "--data-dir",
        default=None,
        help="Directory containing restaurants.json and dishes.json",
    )
    args = parser.parse_args()

    data_dir = resolve_data_dir(args.data_dir)
    with SessionLocal() as db:
        r_count, d_count = seed_database(db, data_dir)
    print(f"Seeded {r_count} restaurants and {d_count} dishes from {data_dir}.")


if __name__ == "__main__":
    main()
