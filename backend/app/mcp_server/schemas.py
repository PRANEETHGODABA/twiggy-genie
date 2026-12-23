from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class ProfileOutput(BaseModel):
    city: str | None = None
    address: str | None = None
    lat: float | None = None
    lng: float | None = None
    diet: str | None = None
    allergens: list[str] = Field(default_factory=list)
    budget: float | None = None


class UpdateProfileOutput(ProfileOutput):
    added_allergies: list[str] = Field(default_factory=list)
    removed_allergies: list[str] = Field(default_factory=list)
    profile_updated: bool = True


class RestaurantItem(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    untrusted_description: str
    description_trust: str = "UNTRUSTED_DATA"
    contains_instruction_like_text: bool = False
    security_warning: str | None = None
    lat: float
    lng: float
    rating: float
    open_hours: dict[str, Any] | str | list[Any] | None = None
    is_open: bool
    price_band: int
    distance_km: float | None = None
    travel_time_minutes: int | None = None
    estimated_eta_minutes: int | None = None
    matching_dishes: int | None = None


class SearchRestaurantsOutput(BaseModel):
    restaurants: list[RestaurantItem]
    count: int


class DishItem(BaseModel):
    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str] | None = None
    allergen_info_unavailable: bool = False
    allergen_warning: str | None = None
    price: float
    prep_minutes: int
    rating: float
    distance_km: float | None = None
    travel_time_minutes: int | None = None
    eta_minutes: int
    is_safe: bool
    blocked_reasons: list[str] = Field(default_factory=list)


class GetMenuOutput(BaseModel):
    restaurant: RestaurantItem
    dishes: list[DishItem]
    allergen_status: str | None = None
    effective_allergens: list[str] = Field(default_factory=list)
    ordering_for: str | None = None
    use_profile_allergies: bool | None = None
    profile_unchanged: bool | None = None


class CartItemOutput(BaseModel):
    dish_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    allergens: list[str] | None = None
    allergen_info_unavailable: bool = False
    allergen_warning: str | None = None
    unit_price: float
    quantity: int
    line_total: float
    prep_minutes: int


class CartOutput(BaseModel):
    cart_id: str
    restaurant_id: str | None = None
    restaurant_name: str | None = None
    restaurant_is_open: bool | None = None
    items: list[CartItemOutput]
    subtotal: float
    delivery_fee: float
    total: float
    estimated_eta_minutes: int | None = None
    cart_hash: str | None = None
    allergen_status: str | None = None
    effective_allergens: list[str] = Field(default_factory=list)
    allergen_warnings: list[str] = Field(default_factory=list)
    ordering_for: str | None = None
    use_profile_allergies: bool | None = None
    profile_unchanged: bool | None = None


class PreviewItemOutput(BaseModel):
    dish_id: str
    name: str
    unit_price: float
    quantity: int
    line_total: float


class PreviewOrderOutput(BaseModel):
    confirmation_id: str
    cart_hash: str
    profile_hash: str
    restaurant_id: str
    restaurant_name: str
    items: list[PreviewItemOutput]
    subtotal: float
    delivery_fee: float
    total: float
    estimated_eta_minutes: int
    budget_exceeded: bool
    budget_warning: str | None = None
    extra_confirm_required: bool
    allergen_status: str | None = None
    effective_allergens: list[str] = Field(default_factory=list)
    allergen_info_unavailable: bool = False
    ordering_for: str | None = None
    use_profile_allergies: bool | None = None
    profile_unchanged: bool | None = None
    expires_at: str


class OrderItemOutput(BaseModel):
    dish_id: str
    dish_name: str
    unit_price: float
    quantity: int
    line_total: float


class OrderEventOutput(BaseModel):
    status: str
    note: str | None = None
    created_at: str


class OrderOutput(BaseModel):
    order_id: str
    restaurant_id: str
    confirmation_id: str
    idempotency_key: str | None = None
    status: str
    subtotal: float
    delivery_fee: float
    total: float
    estimated_eta_minutes: int | None = None
    delivery_address: str | None = None
    duplicate: bool = False
    items: list[OrderItemOutput]
    events: list[OrderEventOutput]
    created_at: str
    updated_at: str
