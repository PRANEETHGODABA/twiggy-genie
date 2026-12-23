from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.models import (
    Cart,
    CartItem,
    Confirmation,
    Dish,
    Order,
    OrderEvent,
    OrderItem,
    Profile,
    Restaurant,
    User,
    utc_now,
)
from app.services.guardrails import (
    CANCELLABLE_STATUSES,
    CONFIRMATION_TTL_MINUTES,
    HIGH_VALUE_THRESHOLD,
    VALID_DIETS,
    VALID_VEG_TYPES,
    GuardrailError,
    check_dish_safety,
    compute_profile_hash,
    has_missing_allergen_metadata,
    normalize_allergens,
    normalize_diet as _guardrail_normalize_diet,
    resolve_effective_allergens,
    stricter_diet,
)

DELIVERY_SPEED_KMH = 25.0
DELIVERY_BUFFER_MINUTES = 5.0
DEFAULT_DELIVERY_FEE = Decimal("0.00")


class CommerceError(Exception):
    def __init__(self, status_code: int, message: str, *, code: str = "commerce_error") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.code = code


def normalize_diet(diet: str | None) -> str | None:
    try:
        return _guardrail_normalize_diet(diet)
    except GuardrailError as exc:
        raise CommerceError(exc.status_code, exc.message, code=exc.code) from exc


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _money(value: Decimal | int | float | str) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"))


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    return 2.0 * earth_radius_km * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def compute_travel_time_minutes(
    restaurant: Restaurant,
    user_lat: float | None,
    user_lng: float | None,
) -> tuple[float | None, int | None]:
    if user_lat is None or user_lng is None:
        return None, None
    dist_km = haversine_km(user_lat, user_lng, restaurant.lat, restaurant.lng)
    travel_min = math.ceil((dist_km / DELIVERY_SPEED_KMH) * 60.0 + DELIVERY_BUFFER_MINUTES)
    return round(dist_km, 2), travel_min


def compute_eta_minutes(
    prep_minutes: int,
    restaurant: Restaurant,
    user_lat: float | None,
    user_lng: float | None,
) -> tuple[float | None, int | None, int]:
    dist_km, travel_min = compute_travel_time_minutes(restaurant, user_lat, user_lng)
    if travel_min is None:
        return None, None, prep_minutes
    return dist_km, travel_min, prep_minutes + travel_min


def _get_profile(db: Session, user: User | None) -> Profile | None:
    if user is None:
        return None
    return db.execute(select(Profile).where(Profile.user_id == user.id)).scalar_one_or_none()


def _get_or_create_cart(db: Session, user: User) -> Cart:
    cart = db.execute(select(Cart).where(Cart.user_id == user.id)).scalar_one_or_none()
    if cart is None:
        cart = Cart(user_id=user.id, restaurant_id=None)
        db.add(cart)
        db.flush()
    return cart


def _load_cart_items(db: Session, cart: Cart) -> list[tuple[CartItem, Dish]]:
    rows = db.execute(
        select(CartItem, Dish)
        .join(Dish, CartItem.dish_id == Dish.id)
        .where(CartItem.cart_id == cart.id)
        .order_by(Dish.id)
    ).all()
    return [(item, dish) for item, dish in rows]


def compute_cart_hash(
    user_id: str,
    restaurant_id: str | None,
    items: list[tuple[CartItem, Dish]],
) -> str:
    payload = {
        "user_id": user_id,
        "restaurant_id": restaurant_id,
        "items": [
            {
                "dish_id": dish.id,
                "quantity": item.quantity,
                "unit_price": f"{_money(dish.price):.2f}",
            }
            for item, dish in sorted(items, key=lambda pair: pair[1].id)
        ],
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _serialize_restaurant(
    restaurant: Restaurant,
    *,
    distance_km: float | None = None,
    travel_time_minutes: int | None = None,
    estimated_eta_minutes: int | None = None,
    matching_dishes: int | None = None,
) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": restaurant.id,
        "name": restaurant.name,
        "city": restaurant.city,
        "cuisine": restaurant.cuisine,
        "description": restaurant.description,
        "lat": restaurant.lat,
        "lng": restaurant.lng,
        "rating": restaurant.rating,
        "open_hours": restaurant.open_hours,
        "is_open": restaurant.is_open,
        "price_band": restaurant.price_band,
    }
    if distance_km is not None:
        data["distance_km"] = distance_km
    if travel_time_minutes is not None:
        data["travel_time_minutes"] = travel_time_minutes
    if estimated_eta_minutes is not None:
        data["estimated_eta_minutes"] = estimated_eta_minutes
    if matching_dishes is not None:
        data["matching_dishes"] = matching_dishes
    return data


def _serialize_dish(
    dish: Dish,
    *,
    restaurant: Restaurant,
    user_lat: float | None,
    user_lng: float | None,
    is_safe: bool,
    blocked_reasons: list[str],
) -> dict[str, Any]:
    dist_km, travel_min, eta_min = compute_eta_minutes(
        dish.prep_minutes, restaurant, user_lat, user_lng
    )
    missing_allergens = has_missing_allergen_metadata(dish)
    allergen_warning = (
        "Allergen metadata is unavailable for this dish; cannot be guaranteed allergen-free."
        if missing_allergens
        else None
    )
    return {
        "id": dish.id,
        "restaurant_id": dish.restaurant_id,
        "name": dish.name,
        "veg_type": dish.veg_type,
        "jain_friendly": dish.jain_friendly,
        "spice_level": dish.spice_level,
        "allergens": dish.allergens,
        "allergen_info_unavailable": missing_allergens,
        "allergen_warning": allergen_warning,
        "price": float(_money(dish.price)),
        "prep_minutes": dish.prep_minutes,
        "rating": dish.rating,
        "distance_km": dist_km,
        "travel_time_minutes": travel_min,
        "eta_minutes": eta_min,
        "is_safe": is_safe,
        "blocked_reasons": blocked_reasons,
    }


def _resolve_location(
    profile: Profile | None,
    user_lat: float | None,
    user_lng: float | None,
) -> tuple[float | None, float | None]:
    if user_lat is not None and user_lng is not None:
        return user_lat, user_lng
    if profile is not None and profile.lat is not None and profile.lng is not None:
        return profile.lat, profile.lng
    return None, None


def _effective_diet_and_allergens(
    profile: Profile | None,
    requested_diet: str | None,
    requested_allergens: list[str] | None,
    *,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
) -> tuple[str | None, dict[str, Any]]:
    profile_diet = profile.diet if profile else None
    profile_allergens = profile.allergens if profile else None
    try:
        eff_diet = stricter_diet(profile_diet, requested_diet)
    except GuardrailError as exc:
        raise CommerceError(exc.status_code, exc.message, code=exc.code) from exc
    resolved = resolve_effective_allergens(
        profile_allergens,
        exclude_allergens=requested_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    return eff_diet, resolved


def search_restaurants(
    db: Session,
    user: User | None = None,
    *,
    city: str | None = None,
    cuisine: str | None = None,
    q: str | None = None,
    price_band: int | None = None,
    max_price_band: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    is_open: bool | None = None,
    veg_only: bool = False,
    diet: str | None = None,
    allergens: list[str] | None = None,
    exclude_allergens: list[str] | None = None,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
    spice_level_max: int | None = None,
    user_lat: float | None = None,
    user_lng: float | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[dict[str, Any]]:
    profile = _get_profile(db, user)
    eff_city = city if city is not None else (profile.city if profile else None)
    requested_diet = "veg" if veg_only and diet is None else diet
    combined_allergens = list(allergens or []) + list(exclude_allergens or [])
    eff_diet, allergen_ctx = _effective_diet_and_allergens(
        profile,
        requested_diet,
        combined_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    eff_allergens = allergen_ctx["effective_allergens"]
    if veg_only:
        eff_diet = stricter_diet(eff_diet, "veg")
    eff_lat, eff_lng = _resolve_location(profile, user_lat, user_lng)

    if price_band is not None and not (1 <= price_band <= 4):
        raise CommerceError(400, "price_band must be between 1 and 4.", code="invalid_price_band")
    if max_price_band is not None and not (1 <= max_price_band <= 4):
        raise CommerceError(
            400, "max_price_band must be between 1 and 4.", code="invalid_price_band"
        )
    if spice_level_max is not None and not (0 <= spice_level_max <= 5):
        raise CommerceError(
            400, "spice_level_max must be between 0 and 5.", code="invalid_spice_level"
        )

    stmt = select(Restaurant)
    if eff_city:
        stmt = stmt.where(Restaurant.city.ilike(eff_city.strip()))
    if cuisine:
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if q:
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(Restaurant.name.ilike(pattern) | Restaurant.cuisine.ilike(pattern))
    if price_band is not None:
        stmt = stmt.where(Restaurant.price_band == price_band)
    if max_price_band is not None:
        stmt = stmt.where(Restaurant.price_band <= max_price_band)
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)
    if is_open is not None:
        stmt = stmt.where(Restaurant.is_open.is_(is_open))

    stmt = stmt.order_by(Restaurant.rating.desc(), Restaurant.id.asc())
    restaurants = db.execute(stmt).scalars().all()

    needs_dish_filter = (
        eff_diet is not None
        or bool(eff_allergens)
        or spice_level_max is not None
        or max_eta_minutes is not None
    )

    dishes_by_rest: dict[str, list[Dish]] = {}
    if needs_dish_filter and restaurants:
        rest_ids = [r.id for r in restaurants]
        all_dishes = (
            db.execute(select(Dish).where(Dish.restaurant_id.in_(rest_ids))).scalars().all()
        )
        for d in all_dishes:
            dishes_by_rest.setdefault(d.restaurant_id, []).append(d)

    results: list[dict[str, Any]] = []
    for r in restaurants:
        dist_km, travel_min = compute_travel_time_minutes(r, eff_lat, eff_lng)
        matching_count: int | None = None
        best_eta: int | None = None

        if needs_dish_filter:
            r_dishes = dishes_by_rest.get(r.id, [])
            safe_dishes: list[tuple[Dish, int]] = []
            for d in r_dishes:
                is_safe, _ = check_dish_safety(d, diet=eff_diet, allergens=eff_allergens)
                if not is_safe:
                    continue
                if spice_level_max is not None and d.spice_level > spice_level_max:
                    continue
                _, _, eta_min = compute_eta_minutes(d.prep_minutes, r, eff_lat, eff_lng)
                if max_eta_minutes is not None and eta_min > max_eta_minutes:
                    continue
                safe_dishes.append((d, eta_min))

            if not safe_dishes:
                continue
            matching_count = len(safe_dishes)
            best_eta = min(eta for _, eta in safe_dishes)
        elif travel_min is not None:
            best_eta = travel_min

        results.append(
            _serialize_restaurant(
                r,
                distance_km=dist_km,
                travel_time_minutes=travel_min,
                estimated_eta_minutes=best_eta,
                matching_dishes=matching_count,
            )
        )

    return results[offset : offset + limit]


def get_menu(
    db: Session,
    user: User | None = None,
    *,
    restaurant_id: str,
    diet: str | None = None,
    veg_type: str | None = None,
    allergens: list[str] | None = None,
    exclude_allergens: list[str] | None = None,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
    jain_friendly: bool | None = None,
    max_price: float | None = None,
    spice_level_max: int | None = None,
    max_eta_minutes: int | None = None,
    user_lat: float | None = None,
    user_lng: float | None = None,
    include_blocked: bool = False,
) -> dict[str, Any]:
    restaurant = db.get(Restaurant, restaurant_id)
    if restaurant is None:
        raise CommerceError(404, f"Restaurant '{restaurant_id}' not found.", code="not_found")

    profile = _get_profile(db, user)
    combined_allergens = list(allergens or []) + list(exclude_allergens or [])
    eff_diet, allergen_ctx = _effective_diet_and_allergens(
        profile,
        diet,
        combined_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    eff_allergens = allergen_ctx["effective_allergens"]
    if jain_friendly is True:
        eff_diet = stricter_diet(eff_diet, "jain")

    norm_veg_type: str | None = None
    if veg_type is not None and veg_type.strip():
        norm_veg_type = veg_type.strip().lower()
        if norm_veg_type not in VALID_VEG_TYPES:
            raise CommerceError(
                400,
                f"Unsupported veg_type '{veg_type}'. Expected one of: {', '.join(sorted(VALID_VEG_TYPES))}.",
                code="invalid_veg_type",
            )

    eff_lat, eff_lng = _resolve_location(profile, user_lat, user_lng)

    if spice_level_max is not None and not (0 <= spice_level_max <= 5):
        raise CommerceError(
            400, "spice_level_max must be between 0 and 5.", code="invalid_spice_level"
        )

    dishes = db.execute(
        select(Dish)
        .where(Dish.restaurant_id == restaurant_id)
        .order_by(Dish.rating.desc(), Dish.id.asc())
    ).scalars().all()

    dist_km, travel_min = compute_travel_time_minutes(restaurant, eff_lat, eff_lng)
    output_dishes: list[dict[str, Any]] = []
    for d in dishes:
        if norm_veg_type is not None and d.veg_type.lower() != norm_veg_type:
            continue
        if jain_friendly is not None and bool(d.jain_friendly) != jain_friendly:
            continue
        if max_price is not None and _money(d.price) > _money(max_price):
            continue
        if spice_level_max is not None and d.spice_level > spice_level_max:
            continue
        _, _, eta_min = compute_eta_minutes(d.prep_minutes, restaurant, eff_lat, eff_lng)
        if max_eta_minutes is not None and eta_min > max_eta_minutes:
            continue
        is_safe, reasons = check_dish_safety(d, diet=eff_diet, allergens=eff_allergens)
        if not is_safe and not include_blocked:
            continue
        output_dishes.append(
            _serialize_dish(
                d,
                restaurant=restaurant,
                user_lat=eff_lat,
                user_lng=eff_lng,
                is_safe=is_safe,
                blocked_reasons=reasons,
            )
        )

    return {
        "restaurant": _serialize_restaurant(
            restaurant,
            distance_km=dist_km,
            travel_time_minutes=travel_min,
        ),
        "dishes": output_dishes,
        "allergen_status": allergen_ctx["status_line"],
        "effective_allergens": eff_allergens,
        "ordering_for": allergen_ctx["ordering_for"],
        "use_profile_allergies": allergen_ctx["use_profile_allergies"],
        "profile_unchanged": True,
    }


def add_or_update_cart_item(
    db: Session,
    user: User,
    *,
    dish_id: str,
    quantity: int,
    clear_cart_if_different_restaurant: bool = False,
    exclude_allergens: list[str] | None = None,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
) -> dict[str, Any]:
    if quantity < 0:
        raise CommerceError(400, "Quantity must be 0 or greater.", code="invalid_quantity")

    dish = db.get(Dish, dish_id)
    if dish is None:
        raise CommerceError(404, f"Dish '{dish_id}' not found.", code="not_found")

    restaurant = db.get(Restaurant, dish.restaurant_id)
    if restaurant is None:
        raise CommerceError(404, f"Restaurant '{dish.restaurant_id}' not found.", code="not_found")

    cart = _get_or_create_cart(db, user)
    existing_item = db.execute(
        select(CartItem).where(CartItem.cart_id == cart.id, CartItem.dish_id == dish.id)
    ).scalar_one_or_none()

    if quantity == 0:
        if existing_item is not None:
            db.delete(existing_item)
            db.flush()
        remaining = db.execute(
            select(CartItem).where(CartItem.cart_id == cart.id)
        ).scalars().first()
        if remaining is None:
            cart.restaurant_id = None
        db.commit()
        return view_cart(
            db,
            user,
            exclude_allergens=exclude_allergens,
            use_profile_allergies=use_profile_allergies,
            ignore_allergens=ignore_allergens,
            ordering_for=ordering_for,
        )

    if not restaurant.is_open:
        raise CommerceError(
            409,
            f"Restaurant '{restaurant.name}' ({restaurant.id}) is currently closed.",
            code="restaurant_closed",
        )

    profile = _get_profile(db, user)
    eff_diet, allergen_ctx = _effective_diet_and_allergens(
        profile,
        None,
        exclude_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    eff_allergens = allergen_ctx["effective_allergens"]
    is_safe, reasons = check_dish_safety(
        dish,
        diet=eff_diet,
        allergens=eff_allergens,
    )
    if not is_safe:
        if has_missing_allergen_metadata(dish):
            raise CommerceError(
                400,
                f"ALLERGEN_INFO_UNAVAILABLE: {'; '.join(reasons)}",
                code="allergen_info_unavailable",
            )
        raise CommerceError(400, "; ".join(reasons), code="diet_or_allergen_blocked")

    if cart.restaurant_id is not None and cart.restaurant_id != restaurant.id:
        existing_items = _load_cart_items(db, cart)
        if existing_items:
            if not clear_cart_if_different_restaurant:
                raise CommerceError(
                    409,
                    "Cart can only contain items from one restaurant at a time. "
                    "Pass clear_cart_if_different_restaurant=true or remove existing items first.",
                    code="multiple_restaurants",
                )
            db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
            db.flush()
            existing_item = None

    cart.restaurant_id = restaurant.id
    if existing_item is None:
        db.add(CartItem(cart_id=cart.id, dish_id=dish.id, quantity=quantity))
    else:
        existing_item.quantity = quantity
    db.commit()
    return view_cart(
        db,
        user,
        exclude_allergens=exclude_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )


def view_cart(
    db: Session,
    user: User,
    *,
    exclude_allergens: list[str] | None = None,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
) -> dict[str, Any]:
    cart = _get_or_create_cart(db, user)
    items = _load_cart_items(db, cart)
    profile = _get_profile(db, user)
    eff_diet, allergen_ctx = _effective_diet_and_allergens(
        profile,
        None,
        exclude_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    eff_allergens = allergen_ctx["effective_allergens"]

    restaurant = db.get(Restaurant, cart.restaurant_id) if cart.restaurant_id else None
    subtotal = Decimal("0.00")
    serialized_items: list[dict[str, Any]] = []
    allergen_warnings: list[str] = []
    max_prep = 0

    for item, dish in items:
        unit_price = _money(dish.price)
        line_total = _money(unit_price * item.quantity)
        subtotal += line_total
        max_prep = max(max_prep, dish.prep_minutes)
        missing_allergens = has_missing_allergen_metadata(dish)
        is_safe, reasons = check_dish_safety(dish, diet=eff_diet, allergens=eff_allergens)
        item_warning: str | None = None
        if not is_safe:
            item_warning = "; ".join(reasons)
            allergen_warnings.append(item_warning)
        serialized_items.append(
            {
                "dish_id": dish.id,
                "name": dish.name,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "allergens": dish.allergens,
                "allergen_info_unavailable": missing_allergens,
                "allergen_warning": item_warning,
                "unit_price": float(unit_price),
                "quantity": item.quantity,
                "line_total": float(line_total),
                "prep_minutes": dish.prep_minutes,
            }
        )

    delivery_fee = DEFAULT_DELIVERY_FEE if serialized_items else Decimal("0.00")
    total = _money(subtotal + delivery_fee)
    estimated_eta: int | None = None
    if restaurant is not None and serialized_items:
        eff_lat, eff_lng = _resolve_location(profile, None, None)
        _, _, estimated_eta = compute_eta_minutes(max_prep, restaurant, eff_lat, eff_lng)

    return {
        "cart_id": cart.id,
        "user_id": user.id,
        "restaurant_id": cart.restaurant_id,
        "restaurant_name": restaurant.name if restaurant else None,
        "restaurant_is_open": restaurant.is_open if restaurant else None,
        "items": serialized_items,
        "subtotal": float(_money(subtotal)),
        "delivery_fee": float(_money(delivery_fee)),
        "total": float(total),
        "estimated_eta_minutes": estimated_eta,
        "cart_hash": compute_cart_hash(user.id, cart.restaurant_id, items) if items else None,
        "allergen_status": allergen_ctx["status_line"],
        "effective_allergens": eff_allergens,
        "allergen_warnings": allergen_warnings,
        "ordering_for": allergen_ctx["ordering_for"],
        "use_profile_allergies": allergen_ctx["use_profile_allergies"],
        "profile_unchanged": True,
    }


def _validate_cart_for_order(
    db: Session,
    user: User,
    *,
    exclude_allergens: list[str] | None = None,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
) -> tuple[
    Cart,
    Restaurant,
    list[tuple[CartItem, Dish]],
    Profile | None,
    str | None,
    dict[str, Any],
    Decimal,
    Decimal,
    Decimal,
    int,
]:
    cart = _get_or_create_cart(db, user)
    items = _load_cart_items(db, cart)
    if not items or cart.restaurant_id is None:
        raise CommerceError(400, "Cart is empty.", code="empty_cart")

    restaurant = db.get(Restaurant, cart.restaurant_id)
    if restaurant is None:
        raise CommerceError(404, "Restaurant not found.", code="not_found")
    if not restaurant.is_open:
        raise CommerceError(
            409,
            f"Restaurant '{restaurant.name}' ({restaurant.id}) is currently closed.",
            code="restaurant_closed",
        )

    profile = _get_profile(db, user)
    eff_diet, allergen_ctx = _effective_diet_and_allergens(
        profile,
        None,
        exclude_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    eff_allergens = allergen_ctx["effective_allergens"]
    subtotal = Decimal("0.00")
    max_prep = 0

    for item, dish in items:
        if dish.restaurant_id != restaurant.id:
            raise CommerceError(
                409,
                "Cart contains dishes from multiple restaurants.",
                code="multiple_restaurants",
            )
        is_safe, reasons = check_dish_safety(dish, diet=eff_diet, allergens=eff_allergens)
        if not is_safe:
            if has_missing_allergen_metadata(dish):
                raise CommerceError(
                    400,
                    f"ALLERGEN_INFO_UNAVAILABLE: {'; '.join(reasons)}",
                    code="allergen_info_unavailable",
                )
            raise CommerceError(400, "; ".join(reasons), code="diet_or_allergen_blocked")
        subtotal += _money(dish.price) * item.quantity
        max_prep = max(max_prep, dish.prep_minutes)

    subtotal = _money(subtotal)
    delivery_fee = _money(DEFAULT_DELIVERY_FEE)
    total = _money(subtotal + delivery_fee)
    eff_lat, eff_lng = _resolve_location(profile, None, None)
    _, _, eta_min = compute_eta_minutes(max_prep, restaurant, eff_lat, eff_lng)
    return (
        cart,
        restaurant,
        items,
        profile,
        eff_diet,
        allergen_ctx,
        subtotal,
        delivery_fee,
        total,
        eta_min,
    )


def create_order_preview(
    db: Session,
    user: User,
    *,
    exclude_allergens: list[str] | None = None,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
) -> dict[str, Any]:
    (
        cart,
        restaurant,
        items,
        profile,
        eff_diet,
        allergen_ctx,
        subtotal,
        delivery_fee,
        total,
        eta_min,
    ) = _validate_cart_for_order(
        db,
        user,
        exclude_allergens=exclude_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    eff_allergens = allergen_ctx["effective_allergens"]
    cart_hash = compute_cart_hash(user.id, restaurant.id, items)
    profile_hash = compute_profile_hash(eff_diet, eff_allergens)

    budget_exceeded = False
    budget_warning: str | None = None
    if profile is not None and profile.budget_default is not None:
        budget_limit = _money(profile.budget_default)
        if total > budget_limit:
            budget_exceeded = True
            budget_warning = (
                f"Order total ₹{total:.2f} exceeds your budget of ₹{budget_limit:.2f}."
            )

    extra_confirm_required = total > HIGH_VALUE_THRESHOLD
    expires_at = utc_now() + timedelta(minutes=CONFIRMATION_TTL_MINUTES)

    confirmation = Confirmation(
        user_id=user.id,
        cart_hash=cart_hash,
        profile_hash=profile_hash,
        total=total,
        extra_confirm_required=extra_confirm_required,
        budget_exceeded=budget_exceeded,
        expires_at=expires_at,
    )
    db.add(confirmation)
    db.commit()
    db.refresh(confirmation)

    return {
        "confirmation_id": confirmation.id,
        "cart_hash": cart_hash,
        "profile_hash": profile_hash,
        "restaurant_id": restaurant.id,
        "restaurant_name": restaurant.name,
        "items": [
            {
                "dish_id": dish.id,
                "name": dish.name,
                "unit_price": float(_money(dish.price)),
                "quantity": item.quantity,
                "line_total": float(_money(_money(dish.price) * item.quantity)),
            }
            for item, dish in items
        ],
        "subtotal": float(subtotal),
        "delivery_fee": float(delivery_fee),
        "total": float(total),
        "estimated_eta_minutes": eta_min,
        "budget_exceeded": budget_exceeded,
        "budget_warning": budget_warning,
        "extra_confirm_required": extra_confirm_required,
        "allergen_status": allergen_ctx["status_line"],
        "effective_allergens": eff_allergens,
        "allergen_info_unavailable": any(has_missing_allergen_metadata(dish) for _, dish in items),
        "ordering_for": allergen_ctx["ordering_for"],
        "use_profile_allergies": allergen_ctx["use_profile_allergies"],
        "profile_unchanged": True,
        "expires_at": _as_utc(confirmation.expires_at).isoformat(),
    }


def _serialize_order(order: Order, *, duplicate: bool = False) -> dict[str, Any]:
    return {
        "order_id": order.id,
        "user_id": order.user_id,
        "restaurant_id": order.restaurant_id,
        "confirmation_id": order.confirmation_id,
        "idempotency_key": order.idempotency_key,
        "status": order.status,
        "subtotal": float(_money(order.subtotal)),
        "delivery_fee": float(_money(order.delivery_fee)),
        "total": float(_money(order.total)),
        "estimated_eta_minutes": order.estimated_eta_minutes,
        "delivery_address": order.delivery_address,
        "duplicate": duplicate,
        "items": [
            {
                "dish_id": oi.dish_id,
                "dish_name": oi.dish_name,
                "unit_price": float(_money(oi.unit_price)),
                "quantity": oi.quantity,
                "line_total": float(_money(oi.line_total)),
            }
            for oi in order.items
        ],
        "events": [
            {
                "status": ev.status,
                "note": ev.note,
                "created_at": _as_utc(ev.created_at).isoformat(),
            }
            for ev in order.events
        ],
        "created_at": _as_utc(order.created_at).isoformat(),
        "updated_at": _as_utc(order.updated_at).isoformat(),
    }


def _get_order_by_idempotency(db: Session, user_id: str, idempotency_key: str) -> Order | None:
    return db.execute(
        select(Order)
        .options(joinedload(Order.items), joinedload(Order.events))
        .where(Order.user_id == user_id, Order.idempotency_key == idempotency_key)
    ).unique().scalar_one_or_none()


def place_order(
    db: Session,
    user: User,
    *,
    confirmation_id: str,
    idempotency_key: str | None = None,
    extra_confirmed: bool = False,
    budget_acknowledged: bool = False,
    exclude_allergens: list[str] | None = None,
    use_profile_allergies: bool = True,
    ignore_allergens: list[str] | None = None,
    ordering_for: str = "self",
) -> dict[str, Any]:
    clean_conf_id = (confirmation_id or "").strip()
    if not clean_conf_id:
        raise CommerceError(
            400,
            "confirmation_id is required. Call preview_order first.",
            code="confirmation_missing",
        )

    clean_idem_key = idempotency_key.strip() if idempotency_key and idempotency_key.strip() else None
    if clean_idem_key is not None:
        existing = _get_order_by_idempotency(db, user.id, clean_idem_key)
        if existing is not None:
            return _serialize_order(existing, duplicate=True)

    confirmation = db.execute(
        select(Confirmation).where(
            Confirmation.id == clean_conf_id,
            Confirmation.user_id == user.id,
        )
    ).scalar_one_or_none()
    if confirmation is None:
        raise CommerceError(404, "Confirmation not found.", code="confirmation_not_found")

    now = utc_now()
    if confirmation.used_at is not None:
        raise CommerceError(
            409,
            "Confirmation has already been used.",
            code="confirmation_used",
        )
    if _as_utc(confirmation.expires_at) <= now:
        raise CommerceError(
            409,
            "Confirmation has expired. Please preview the order again.",
            code="confirmation_expired",
        )

    (
        cart,
        restaurant,
        items,
        profile,
        eff_diet,
        allergen_ctx,
        subtotal,
        delivery_fee,
        total,
        eta_min,
    ) = _validate_cart_for_order(
        db,
        user,
        exclude_allergens=exclude_allergens,
        use_profile_allergies=use_profile_allergies,
        ignore_allergens=ignore_allergens,
        ordering_for=ordering_for,
    )
    current_hash = compute_cart_hash(user.id, restaurant.id, items)
    if current_hash != confirmation.cart_hash or total != _money(confirmation.total):
        raise CommerceError(
            409,
            "Cart changed since preview. Please request a new order preview.",
            code="confirmation_invalidated",
        )

    current_profile_hash = compute_profile_hash(eff_diet, allergen_ctx["effective_allergens"])
    if confirmation.profile_hash is not None and current_profile_hash != confirmation.profile_hash:
        raise CommerceError(
            409,
            "Profile diet or allergen settings changed since preview. Please request a new order preview.",
            code="profile_changed_since_preview",
        )

    if confirmation.extra_confirm_required and not extra_confirmed:
        raise CommerceError(
            400,
            f"Orders above ₹{HIGH_VALUE_THRESHOLD:.2f} require additional confirmation (high_value_confirmed=true).",
            code="extra_confirm_required",
        )
    if confirmation.budget_exceeded and not budget_acknowledged:
        raise CommerceError(
            400,
            "Order exceeds your budget and requires explicit acknowledgement (budget_acknowledged=true).",
            code="budget_ack_required",
        )

    claim = db.execute(
        update(Confirmation)
        .where(
            Confirmation.id == confirmation.id,
            Confirmation.user_id == user.id,
            Confirmation.used_at.is_(None),
        )
        .values(used_at=now)
    )
    if claim.rowcount != 1:
        db.rollback()
        if clean_idem_key is not None:
            existing = _get_order_by_idempotency(db, user.id, clean_idem_key)
            if existing is not None:
                return _serialize_order(existing, duplicate=True)
        raise CommerceError(409, "Confirmation has already been used.", code="confirmation_used")

    order = Order(
        user_id=user.id,
        restaurant_id=restaurant.id,
        confirmation_id=confirmation.id,
        idempotency_key=clean_idem_key,
        status="PLACED",
        subtotal=subtotal,
        delivery_fee=delivery_fee,
        total=total,
        estimated_eta_minutes=eta_min,
        delivery_address=profile.address if profile else None,
    )
    db.add(order)
    db.flush()

    for item, dish in items:
        unit_price = _money(dish.price)
        db.add(
            OrderItem(
                order_id=order.id,
                dish_id=dish.id,
                dish_name=dish.name,
                unit_price=unit_price,
                quantity=item.quantity,
                line_total=_money(unit_price * item.quantity),
            )
        )

    db.add(OrderEvent(order_id=order.id, status="PLACED", note="Order placed."))
    db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
    cart.restaurant_id = None

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if clean_idem_key is not None:
            existing = _get_order_by_idempotency(db, user.id, clean_idem_key)
            if existing is not None:
                return _serialize_order(existing, duplicate=True)
        raise CommerceError(
            409, "Duplicate order prevented.", code="duplicate_order"
        ) from None

    saved = db.execute(
        select(Order)
        .options(joinedload(Order.items), joinedload(Order.events))
        .where(Order.id == order.id)
    ).unique().scalar_one()
    return _serialize_order(saved, duplicate=False)


def list_orders(db: Session, user: User) -> list[dict[str, Any]]:
    orders = (
        db.execute(
            select(Order)
            .options(joinedload(Order.items), joinedload(Order.events))
            .where(Order.user_id == user.id)
            .order_by(Order.created_at.desc())
        )
        .unique()
        .scalars()
        .all()
    )
    return [_serialize_order(o) for o in orders]


def track_order(db: Session, user: User, *, order_id: str) -> dict[str, Any]:
    order = (
        db.execute(
            select(Order)
            .options(joinedload(Order.items), joinedload(Order.events))
            .where(Order.id == order_id, Order.user_id == user.id)
        )
        .unique()
        .scalar_one_or_none()
    )
    if order is None:
        raise CommerceError(404, "Order not found.", code="order_not_found")
    return _serialize_order(order)


def cancel_order(
    db: Session,
    user: User,
    *,
    order_id: str,
    reason: str | None = None,
) -> dict[str, Any]:
    order = db.execute(
        select(Order).where(Order.id == order_id, Order.user_id == user.id)
    ).scalar_one_or_none()
    if order is None:
        raise CommerceError(404, "Order not found.", code="order_not_found")

    if order.status not in CANCELLABLE_STATUSES:
        raise CommerceError(
            409,
            f"Order cannot be cancelled in status '{order.status}'. "
            "Cancellation is only allowed before PREPARING (PLACED, ACCEPTED, CONFIRMED).",
            code="cancel_not_allowed",
        )

    order.status = "CANCELLED"
    db.add(
        OrderEvent(
            order_id=order.id,
            status="CANCELLED",
            note=reason or "Order cancelled by user.",
        )
    )
    db.commit()
    return track_order(db, user, order_id=order.id)
