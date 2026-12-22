from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import get_current_user, get_optional_current_user
from app.database import get_db
from app.models import User
from app.services import commerce
from app.services.commerce import CommerceError

router = APIRouter(prefix="/api", tags=["commerce"])


class CartItemRequest(BaseModel):
    dish_id: str = Field(min_length=1, max_length=16)
    quantity: int


class PlaceOrderRequest(BaseModel):
    confirmation_id: str = Field(min_length=1)
    idempotency_key: str | None = None
    extra_confirmed: bool = False
    budget_acknowledged: bool = False


class CancelOrderRequest(BaseModel):
    reason: str | None = None


def _raise_http(exc: CommerceError) -> None:
    raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


@router.get("/restaurants")
def search_restaurants(
    city: str | None = None,
    cuisine: str | None = None,
    q: str | None = None,
    price_band: int | None = Query(default=None, ge=1, le=4),
    max_price_band: int | None = Query(default=None, ge=1, le=4),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta_minutes: int | None = Query(default=None, ge=0),
    is_open: bool | None = None,
    diet: str | None = None,
    allergens: list[str] | None = Query(default=None),
    spice_level_max: int | None = Query(default=None, ge=0, le=5),
    user_lat: float | None = None,
    user_lng: float | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: User | None = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
) -> dict:
    try:
        items = commerce.search_restaurants(
            db,
            current_user,
            city=city,
            cuisine=cuisine,
            q=q,
            price_band=price_band,
            max_price_band=max_price_band,
            min_rating=min_rating,
            max_eta_minutes=max_eta_minutes,
            is_open=is_open,
            diet=diet,
            allergens=allergens,
            spice_level_max=spice_level_max,
            user_lat=user_lat,
            user_lng=user_lng,
            limit=limit,
            offset=offset,
        )
    except CommerceError as exc:
        _raise_http(exc)
    return {"restaurants": items, "count": len(items)}


@router.get("/restaurants/{restaurant_id}/menu")
def get_menu(
    restaurant_id: str,
    diet: str | None = None,
    allergens: list[str] | None = Query(default=None),
    max_price: float | None = Query(default=None, ge=0),
    spice_level_max: int | None = Query(default=None, ge=0, le=5),
    max_eta_minutes: int | None = Query(default=None, ge=0),
    user_lat: float | None = None,
    user_lng: float | None = None,
    include_blocked: bool = False,
    current_user: User | None = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
) -> dict:
    try:
        return commerce.get_menu(
            db,
            current_user,
            restaurant_id=restaurant_id,
            diet=diet,
            allergens=allergens,
            max_price=max_price,
            spice_level_max=spice_level_max,
            max_eta_minutes=max_eta_minutes,
            user_lat=user_lat,
            user_lng=user_lng,
            include_blocked=include_blocked,
        )
    except CommerceError as exc:
        _raise_http(exc)


@router.get("/cart")
def view_cart(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return commerce.view_cart(db, current_user)


@router.post("/cart/items")
def add_or_update_cart_item(
    payload: CartItemRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    try:
        return commerce.add_or_update_cart_item(
            db,
            current_user,
            dish_id=payload.dish_id,
            quantity=payload.quantity,
        )
    except CommerceError as exc:
        _raise_http(exc)


@router.post("/orders/preview")
def preview_order(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    try:
        return commerce.create_order_preview(db, current_user)
    except CommerceError as exc:
        _raise_http(exc)


@router.post("/orders")
def place_order(
    payload: PlaceOrderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    try:
        return commerce.place_order(
            db,
            current_user,
            confirmation_id=payload.confirmation_id,
            idempotency_key=payload.idempotency_key,
            extra_confirmed=payload.extra_confirmed,
            budget_acknowledged=payload.budget_acknowledged,
        )
    except CommerceError as exc:
        _raise_http(exc)


@router.get("/orders")
def list_orders(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    orders = commerce.list_orders(db, current_user)
    return {"orders": orders, "count": len(orders)}


@router.get("/orders/{order_id}")
def track_order(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    try:
        return commerce.track_order(db, current_user, order_id=order_id)
    except CommerceError as exc:
        _raise_http(exc)


@router.post("/orders/{order_id}/cancel")
def cancel_order(
    order_id: str,
    payload: CancelOrderRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    body = payload or CancelOrderRequest()
    try:
        return commerce.cancel_order(
            db,
            current_user,
            order_id=order_id,
            reason=body.reason,
        )
    except CommerceError as exc:
        _raise_http(exc)
