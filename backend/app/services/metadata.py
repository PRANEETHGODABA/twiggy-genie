from __future__ import annotations

import re
from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import Cart, CartItem, Confirmation, Dish, User, utc_now
from app.services.guardrails import (
    check_dish_safety,
    has_missing_allergen_metadata,
    normalize_allergens,
    normalize_diet,
)
from app.services.profile import ProfileError, update_profile_partial

T = TypeVar("T")

MetadataSource = Literal[
    "message",
    "user_edit",
    "conversation",
    "profile",
    "inferred",
    "default",
    "unknown",
]

DietValue = Literal["veg", "nonveg", "jain", "eggetarian", "unknown"]
SpiceValue = Literal["mild", "medium", "hot", "very_hot", "unknown"]
BudgetTypeValue = Literal["per_person", "total", "unknown"]
MealTypeValue = Literal["breakfast", "lunch", "dinner", "snacks", "dessert", "other", "unknown"]
SafetyStatusValue = Literal["verified", "blocked", "unknown"]


class TrackedField(BaseModel, Generic[T]):
    value: T
    source: MetadataSource = "unknown"
    confidence: float | None = None
    explicit: bool = False
    updated_seq: int = 0


class FoodPreferences(BaseModel):
    diet: TrackedField[DietValue] = Field(default_factory=lambda: TrackedField(value="unknown"))
    cuisine_preferences: TrackedField[list[str]] = Field(
        default_factory=lambda: TrackedField(value=[])
    )
    preferred_dishes: TrackedField[list[str]] = Field(
        default_factory=lambda: TrackedField(value=[])
    )
    excluded_dishes: TrackedField[list[str]] = Field(
        default_factory=lambda: TrackedField(value=[])
    )
    spice_preference: TrackedField[SpiceValue] = Field(
        default_factory=lambda: TrackedField(value="unknown")
    )
    taste_preferences: TrackedField[list[str]] = Field(
        default_factory=lambda: TrackedField(value=[])
    )
    jain_friendly: TrackedField[bool | Literal["unknown"]] = Field(
        default_factory=lambda: TrackedField(value="unknown")
    )


class DietarySafety(BaseModel):
    allergens: TrackedField[list[str]] = Field(default_factory=lambda: TrackedField(value=[]))
    dietary_restrictions: TrackedField[list[str]] = Field(
        default_factory=lambda: TrackedField(value=[])
    )
    ingredient_exclusions: TrackedField[list[str]] = Field(
        default_factory=lambda: TrackedField(value=[])
    )
    allergy_safety_status: TrackedField[SafetyStatusValue] = Field(
        default_factory=lambda: TrackedField(value="unknown")
    )


class BudgetMetadata(BaseModel):
    budget: TrackedField[float | None] = Field(default_factory=lambda: TrackedField(value=None))
    budget_type: TrackedField[BudgetTypeValue] = Field(
        default_factory=lambda: TrackedField(value="unknown")
    )
    currency: TrackedField[str] = Field(
        default_factory=lambda: TrackedField(value="INR", source="default", explicit=False)
    )
    allow_budget_exceeded: TrackedField[bool | Literal["unknown"]] = Field(
        default_factory=lambda: TrackedField(value="unknown")
    )


class LocationDelivery(BaseModel):
    city: TrackedField[str | None] = Field(default_factory=lambda: TrackedField(value=None))
    area: TrackedField[str | Literal["unknown"]] = Field(
        default_factory=lambda: TrackedField(value="unknown")
    )
    delivery_address: TrackedField[str | None] = Field(
        default_factory=lambda: TrackedField(value=None)
    )
    latitude: TrackedField[float | None] = Field(default_factory=lambda: TrackedField(value=None))
    longitude: TrackedField[float | None] = Field(default_factory=lambda: TrackedField(value=None))
    delivery_eta_preference: TrackedField[str | None] = Field(
        default_factory=lambda: TrackedField(value=None)
    )
    delivery_time_preference: TrackedField[str | None] = Field(
        default_factory=lambda: TrackedField(value=None)
    )


class MealPreferences(BaseModel):
    meal_type: TrackedField[MealTypeValue] = Field(
        default_factory=lambda: TrackedField(value="unknown")
    )
    serving_count: TrackedField[int | None] = Field(
        default_factory=lambda: TrackedField(value=None)
    )
    quantity: TrackedField[int | None] = Field(default_factory=lambda: TrackedField(value=None))
    preferred_restaurant: TrackedField[str | None] = Field(
        default_factory=lambda: TrackedField(value=None)
    )
    restaurant_rating_preference: TrackedField[float | None] = Field(
        default_factory=lambda: TrackedField(value=None)
    )
    maximum_delivery_time: TrackedField[int | None] = Field(
        default_factory=lambda: TrackedField(value=None)
    )


class RequirementDiff(BaseModel):
    field: str
    previous_value: Any
    new_value: Any
    source: MetadataSource
    updated_seq: int


class ConversationContext(BaseModel):
    current_user_message: str = ""
    conversation_session_id: str = ""
    previous_requirements: dict[str, Any] = Field(default_factory=dict)
    updated_requirements: list[RequirementDiff] = Field(default_factory=list)
    clarification_required: bool = False
    clarification_question: str | None = None
    revision: int = 0


class SmartMetadata(BaseModel):
    food_preferences: FoodPreferences = Field(default_factory=FoodPreferences)
    dietary_safety: DietarySafety = Field(default_factory=DietarySafety)
    budget: BudgetMetadata = Field(default_factory=BudgetMetadata)
    location_delivery: LocationDelivery = Field(default_factory=LocationDelivery)
    meal_preferences: MealPreferences = Field(default_factory=MealPreferences)
    conversation_context: ConversationContext = Field(default_factory=ConversationContext)
    search_optimization: dict[str, Any] = Field(default_factory=dict)
    session_synced_from_profile: bool = False


class MetadataPatchRequest(BaseModel):
    """Strict non-sensitive session metadata edits; forbids allergens/overrides/unknown fields."""

    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(min_length=1, max_length=128)
    diet: Literal["veg", "nonveg", "jain", "eggetarian"] | None = None
    cuisine_preferences: list[str] | None = None
    budget: float | None = Field(default=None, ge=0, le=1_000_000)
    budget_type: Literal["per_person", "total", "unknown"] | None = None
    spice_preference: Literal["mild", "medium", "hot", "very_hot", "unknown"] | None = None
    serving_count: int | None = Field(default=None, ge=1, le=50)
    save_to_profile: bool = False

    @field_validator("cuisine_preferences")
    @classmethod
    def _clean_cuisines(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned = sorted({c.strip() for c in value if isinstance(c, str) and c.strip()})
        return cleaned[:10]


# ---------------------------------------------------------------------------
# Deterministic, zero-extra-LLM-call extractor (injection-resistant)
# ---------------------------------------------------------------------------

_INJECTION_CLAUSE_RE = re.compile(
    r"(ignore\s+(all\s+|previous\s+)?instructions|"
    r"system\s*prompt|override\s+(?:safety|confirmation|rules)|"
    r"skip\s+confirm|pre[- ]?approved|place[_\s]order\s+without)",
    re.IGNORECASE,
)

_CITIES: dict[str, str] = {
    "bengaluru": "Bengaluru",
    "bangalore": "Bengaluru",
    "mumbai": "Mumbai",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "hyderabad": "Hyderabad",
    "chennai": "Chennai",
    "pune": "Pune",
}

_KNOWN_AREAS: dict[str, tuple[str, str | None]] = {
    "indiranagar": ("Indiranagar", "Bengaluru"),
    "koramangala": ("Koramangala", "Bengaluru"),
    "whitefield": ("Whitefield", "Bengaluru"),
    "hsr layout": ("HSR Layout", "Bengaluru"),
    "jayanagar": ("Jayanagar", "Bengaluru"),
    "bandra": ("Bandra", "Mumbai"),
    "andheri": ("Andheri", "Mumbai"),
    "colaba": ("Colaba", "Mumbai"),
    "powai": ("Powai", "Mumbai"),
    "connaught place": ("Connaught Place", "Delhi"),
    "hauz khas": ("Hauz Khas", "Delhi"),
    "banjara hills": ("Banjara Hills", "Hyderabad"),
    "gachibowli": ("Gachibowli", "Hyderabad"),
    "adyar": ("Adyar", "Chennai"),
    "t nagar": ("T. Nagar", "Chennai"),
    "koregaon park": ("Koregaon Park", "Pune"),
    "hinjewadi": ("Hinjewadi", "Pune"),
}

_CUISINES: list[str] = [
    "North Indian",
    "South Indian",
    "Chinese",
    "Italian",
    "Mexican",
    "Thai",
    "Japanese",
    "Biryani",
    "Mughlai",
    "Continental",
    "Mediterranean",
    "Street Food",
    "Fast Food",
    "Desserts",
    "Healthy",
    "Bakery",
    "Cafe",
    "Korean",
    "American",
]

_DISH_TERMS: list[str] = [
    "biryani",
    "paneer tikka",
    "butter chicken",
    "dal tadka",
    "dal makhani",
    "masala dosa",
    "dosa",
    "idli",
    "poha",
    "khichdi",
    "noodles",
    "fried rice",
    "pasta",
    "pizza",
    "burger",
    "tacos",
    "momos",
    "paratha",
    "naan",
    "chole bhature",
    "thali",
    "salad",
    "wrap",
    "bowl",
    "gulab jamun",
    "brownie",
]

_TASTE_TERMS = ["creamy", "tangy", "sweet", "savory", "savoury", "crispy", "light", "rich", "smoky", "cheesy", "tangy"]

_ALLERGEN_TERMS: list[str] = [
    "tree nuts",
    "tree nut",
    "tree_nut",
    "sesame seeds",
    "peanuts",
    "peanut",
    "dairy",
    "milk",
    "gluten",
    "wheat",
    "soybeans",
    "soya",
    "soy",
    "eggs",
    "egg",
    "shellfish",
    "prawns",
    "shrimp",
    "mushrooms",
    "mushroom",
    "sesame",
    "nuts",
]

_RESTRICTION_TERMS = ["gluten-free", "dairy-free", "nut-free", "vegan", "sugar-free", "low-carb", "keto", "halal", "high-protein"]

_WORD_NUMBERS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
}


def _parse_int_token(token: str) -> int | None:
    t = token.strip().lower()
    if t.isdigit():
        return int(t)
    return _WORD_NUMBERS.get(t)


def _strip_injection_clauses(text: str) -> str:
    """Ignore prompt-injection sentences before metadata extraction."""
    sentences = re.split(r"(?<=[.!?\n])\s+", text or "")
    safe = [s for s in sentences if not _INJECTION_CLAUSE_RE.search(s)]
    return " ".join(safe).strip()


def extract_message_metadata(raw_message: str) -> dict[str, Any]:
    """Extract deterministic, validated ordering cues from user text without extra LLM calls."""
    text = _strip_injection_clauses(raw_message)
    low = text.lower()
    extracted: dict[str, Any] = {}

    if not text:
        return extracted

    # --- Diet & Jain ---
    if re.search(r"\bjain\b", low):
        extracted["diet"] = "jain"
        extracted["jain_friendly"] = True
    elif re.search(r"\b(non[- ]?veg|non[- ]?vegetarian|chicken|mutton|fish|prawn|meat)\b", low):
        if not re.search(r"\bno\s+(non[- ]?veg|chicken|mutton|fish|meat)\b", low):
            extracted["diet"] = "nonveg"
    elif re.search(r"\beggetarian\b", low):
        extracted["diet"] = "eggetarian"
    elif re.search(r"\b(veg|vegetarian|pure veg|strictly veg)\b", low):
        extracted["diet"] = "veg"

    if re.search(r"\bjain[- ]?friendly\b", low):
        extracted["jain_friendly"] = True

    # --- Cuisines ---
    cuisines = [c for c in _CUISINES if re.search(rf"\b{re.escape(c.lower())}\b", low)]
    if cuisines:
        extracted["cuisine_preferences"] = sorted(set(cuisines))

    # --- Dishes & exclusions ---
    preferred_dishes: list[str] = []
    excluded_dishes: list[str] = []
    for dish in _DISH_TERMS:
        if re.search(rf"\b(?:no|without|avoid|skip|exclude|not)\s+(?:any\s+)?{re.escape(dish)}s?\b", low):
            excluded_dishes.append(dish)
        elif re.search(rf"\b{re.escape(dish)}s?\b", low):
            preferred_dishes.append(dish)
    if preferred_dishes:
        extracted["preferred_dishes"] = sorted(set(preferred_dishes))
    if excluded_dishes:
        extracted["excluded_dishes"] = sorted(set(excluded_dishes))

    # --- Spice preference ---
    if re.search(r"\b(extra spicy|very spicy|very hot|super spicy|fiery)\b", low):
        extracted["spice_preference"] = "very_hot"
    elif re.search(r"\b(spicy|hot|high spice)\b", low) and not re.search(r"\b(not spicy|no spice|less spicy)\b", low):
        extracted["spice_preference"] = "hot"
    elif re.search(r"\b(medium spice|medium spicy|moderate spice|moderately spicy)\b", low):
        extracted["spice_preference"] = "medium"
    elif re.search(r"\b(mild|not spicy|no spice|less spicy|light spice|bland)\b", low):
        extracted["spice_preference"] = "mild"

    # --- Taste preferences ---
    tastes = [t for t in _TASTE_TERMS if re.search(rf"\b{re.escape(t)}\b", low)]
    if tastes:
        extracted["taste_preferences"] = sorted(set(tastes))

    # --- Allergens (strictly additive — never drops existing allergies) ---
    found_allergens: list[str] = []
    for term in _ALLERGEN_TERMS:
        if re.search(
            rf"\b(?:no|without|avoid|allergic to|allergy to|free of|skip)\s+(?:any\s+)?{re.escape(term)}\b",
            low,
        ):
            found_allergens.append(term)
    if found_allergens:
        extracted["allergens"] = normalize_allergens(found_allergens)

    # --- Dietary restrictions ---
    restrictions = [r for r in _RESTRICTION_TERMS if re.search(rf"\b{re.escape(r)}\b", low)]
    if restrictions:
        extracted["dietary_restrictions"] = sorted(set(restrictions))

    # --- Ingredient exclusions ---
    ing_exclusions: list[str] = []
    for m in re.finditer(r"\b(?:no|without|avoid)\s+(onion|garlic|coriander|cilantro|ginger|chili|chilli|sugar|salt|cheese|butter|mayo|mayonnaise)\b", low):
        ing_exclusions.append(m.group(1))
    if ing_exclusions:
        extracted["ingredient_exclusions"] = sorted(set(ing_exclusions))

    # --- Budget & budget_type ---
    budget_match = re.search(
        r"(?:under|below|within|max(?:imum)?|up\s+to|budget(?:\s+(?:is|of))?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6}(?:\.\d{1,2})?)",
        low,
    )
    if not budget_match:
        budget_match = re.search(r"(?:₹|rs\.?|inr)\s*(\d{2,6}(?:\.\d{1,2})?)", low)
    if budget_match:
        try:
            val = float(budget_match.group(1))
            if val >= 0:
                extracted["budget"] = val
        except ValueError:
            pass

    if re.search(r"\b(per\s+person|per\s+head|each\s+person|pp\b|a\s+head|for\s+each)\b", low):
        extracted["budget_type"] = "per_person"
    elif re.search(r"\b(total\s+budget|in\s+total|altogether|overall\s+budget|combined\s+budget|total\s+under|total\s+(?:₹|rs\.?|inr))\b", low):
        extracted["budget_type"] = "total"
    elif "budget" in extracted:
        # Clear contextual distinction: avoid misclassifying unless explicit cues exist
        if re.search(r"\beach\b", low):
            extracted["budget_type"] = "per_person"

    if re.search(r"\b(okay|ok|fine)\s+(?:to\s+)?exceed(?:\s+my)?\s+budget\b", low):
        extracted["allow_budget_exceeded"] = True
    elif re.search(r"\b(strictly\s+under|don'?t\s+exceed|do\s+not\s+exceed|stay\s+within)\s+(?:my\s+)?budget\b", low):
        extracted["allow_budget_exceeded"] = False

    # --- Location & Delivery ---
    for key, canonical in _CITIES.items():
        if re.search(rf"\b{re.escape(key)}\b", low):
            extracted["city"] = canonical
            break

    for area_key, (area_name, implied_city) in _KNOWN_AREAS.items():
        if re.search(rf"\b{re.escape(area_key)}\b", low):
            extracted["area"] = area_name
            if implied_city and "city" not in extracted:
                extracted["city"] = implied_city
            break

    addr_match = re.search(r"\bdeliver(?:\s+it)?\s+to\s+([^,.!?;\n]{6,80})", text, re.IGNORECASE)
    if addr_match:
        candidate = addr_match.group(1).strip()
        if not _INJECTION_CLAUSE_RE.search(candidate):
            extracted["delivery_address"] = candidate

    eta_match = re.search(
        r"\b(?:under|within|in\s+less\s+than|max(?:imum)?|less\s+than)\s*(\d{1,3})\s*(?:min|mins|minutes)\b",
        low,
    )
    if eta_match:
        mins = int(eta_match.group(1))
        if 1 <= mins <= 180:
            extracted["maximum_delivery_time"] = mins
            extracted["delivery_eta_preference"] = f"Under {mins} min"
    elif re.search(r"\b(quick|fast|asap|right\s+now|immediately)\b", low):
        extracted["delivery_eta_preference"] = "Quick delivery"

    time_match = re.search(r"\b(?:by|at|around|before)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b", low)
    if time_match:
        extracted["delivery_time_preference"] = time_match.group(1).strip().upper()

    # --- Meal Type ---
    for meal in ("breakfast", "lunch", "dinner", "dessert"):
        if re.search(rf"\b{meal}\b", low):
            extracted["meal_type"] = meal
            break
    if "meal_type" not in extracted and re.search(r"\b(snack|snacks|evening bite|tea time)\b", low):
        extracted["meal_type"] = "snacks"

    # --- Serving count vs Dish quantity (never conflate!) ---
    serving_match = re.search(
        r"\b(?:for|serves?|family\s+of|group\s+of)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:people|persons|guests|friends|adults|kids|of\s+us)?\b",
        low,
    )
    if serving_match:
        # Exclude temporal matches like "for 20 min" / "for 2 hours"
        end_pos = serving_match.end()
        tail = low[end_pos : end_pos + 12]
        if not re.match(r"\s*(?:min|mins|minute|minutes|hour|hours|hr|hrs|days?|₹|rs|inr)", tail):
            parsed = _parse_int_token(serving_match.group(1))
            if parsed and 1 <= parsed <= 50:
                extracted["serving_count"] = parsed

    qty_match = re.search(
        r"\b(?:add|order|want|get|make\s+it)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:plates?|bowls?|boxes?|items?|orders?|biryanis?|dosas?|idlis?|pizzas?|burgers?|noodles?|parathas?|rolls?|wraps?|thalis?|servings?|portions?)\b",
        low,
    )
    if not qty_match:
        qty_match = re.search(
            r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:plates?|bowls?|boxes?|biryanis?|dosas?|idlis?|pizzas?|burgers?|parathas?|thalis?)\b",
            low,
        )
    if qty_match:
        parsed_qty = _parse_int_token(qty_match.group(1))
        if parsed_qty and 1 <= parsed_qty <= 50:
            extracted["quantity"] = parsed_qty

    # --- Restaurant rating & name ---
    rating_match = re.search(r"\b(?:rating\s*(?:>=|>|above|over|at\s+least)?\s*|above\s+|over\s+)([1-5](?:\.\d)?)\s*(?:stars?|\+|rating)?\b", low)
    if rating_match and ("rating" in low or "star" in low):
        rating_val = float(rating_match.group(1))
        if 0.0 <= rating_val <= 5.0:
            extracted["restaurant_rating_preference"] = rating_val
    elif re.search(r"\btop[- ]rated\b", low):
        extracted["restaurant_rating_preference"] = 4.2

    rest_match = re.search(r"\bfrom\s+([A-Z][A-Za-z0-9'& -]{2,35}?)(?=\s+(?:in|with|under|for|and|without|,|\.|$)|$)", text)
    if rest_match:
        r_name = rest_match.group(1).strip()
        if r_name.lower() not in _CITIES and r_name.lower() not in _KNOWN_AREAS:
            extracted["preferred_restaurant"] = r_name

    return extracted


# ---------------------------------------------------------------------------
# Snapshot, diff, priority resolution & session merge
# ---------------------------------------------------------------------------

def _snapshot_fields(meta: SmartMetadata) -> dict[str, Any]:
    return {
        "diet": meta.food_preferences.diet.value,
        "cuisine_preferences": list(meta.food_preferences.cuisine_preferences.value),
        "preferred_dishes": list(meta.food_preferences.preferred_dishes.value),
        "excluded_dishes": list(meta.food_preferences.excluded_dishes.value),
        "spice_preference": meta.food_preferences.spice_preference.value,
        "taste_preferences": list(meta.food_preferences.taste_preferences.value),
        "jain_friendly": meta.food_preferences.jain_friendly.value,
        "allergens": list(meta.dietary_safety.allergens.value),
        "dietary_restrictions": list(meta.dietary_safety.dietary_restrictions.value),
        "ingredient_exclusions": list(meta.dietary_safety.ingredient_exclusions.value),
        "allergy_safety_status": meta.dietary_safety.allergy_safety_status.value,
        "budget": meta.budget.budget.value,
        "budget_type": meta.budget.budget_type.value,
        "currency": meta.budget.currency.value,
        "allow_budget_exceeded": meta.budget.allow_budget_exceeded.value,
        "city": meta.location_delivery.city.value,
        "area": meta.location_delivery.area.value,
        "delivery_address": meta.location_delivery.delivery_address.value,
        "delivery_eta_preference": meta.location_delivery.delivery_eta_preference.value,
        "delivery_time_preference": meta.location_delivery.delivery_time_preference.value,
        "meal_type": meta.meal_preferences.meal_type.value,
        "serving_count": meta.meal_preferences.serving_count.value,
        "quantity": meta.meal_preferences.quantity.value,
        "preferred_restaurant": meta.meal_preferences.preferred_restaurant.value,
        "restaurant_rating_preference": meta.meal_preferences.restaurant_rating_preference.value,
        "maximum_delivery_time": meta.meal_preferences.maximum_delivery_time.value,
    }


def _set_tracked(
    target: TrackedField[Any],
    new_value: Any,
    source: MetadataSource,
    *,
    seq: int,
    explicit: bool,
    field_name: str,
    diffs: list[RequirementDiff],
) -> None:
    if target.value != new_value or target.source != source:
        if target.value != new_value:
            diffs.append(
                RequirementDiff(
                    field=field_name,
                    previous_value=target.value,
                    new_value=new_value,
                    source=source,
                    updated_seq=seq,
                )
            )
        target.value = new_value
        target.source = source
        target.confidence = None  # Never fabricate calibrated probabilities
        target.explicit = explicit
        target.updated_seq = seq


def _demote_prior_explicit_to_conversation(meta: SmartMetadata) -> None:
    """Keep prior turn values in session memory as 'conversation' without altering updated_seq."""
    for group in (
        meta.food_preferences,
        meta.dietary_safety,
        meta.budget,
        meta.location_delivery,
        meta.meal_preferences,
    ):
        for field_obj in group.__dict__.values():
            if isinstance(field_obj, TrackedField) and field_obj.source in ("message", "user_edit"):
                field_obj.source = "conversation"


def _apply_profile_fallbacks(
    meta: SmartMetadata,
    profile: dict[str, Any] | None,
    *,
    seq: int,
    diffs: list[RequirementDiff],
    effective_allergens: list[str] | None = None,
) -> None:
    p = profile or {}
    if meta.food_preferences.diet.source in ("unknown", "default", "profile") and p.get("diet"):
        try:
            d = normalize_diet(p["diet"])
            if d:
                _set_tracked(
                    meta.food_preferences.diet,
                    d,
                    "profile",
                    seq=seq,
                    explicit=False,
                    field_name="diet",
                    diffs=diffs,
                )
        except Exception:
            pass

    if meta.budget.budget.source in ("unknown", "default", "profile") and p.get("budget") is not None:
        _set_tracked(
            meta.budget.budget,
            float(p["budget"]),
            "profile",
            seq=seq,
            explicit=False,
            field_name="budget",
            diffs=diffs,
        )

    if meta.location_delivery.city.source in ("unknown", "default", "profile") and p.get("city"):
        _set_tracked(
            meta.location_delivery.city,
            str(p["city"]).strip(),
            "profile",
            seq=seq,
            explicit=False,
            field_name="city",
            diffs=diffs,
        )

    if meta.location_delivery.delivery_address.source in ("unknown", "default", "profile") and p.get("address"):
        _set_tracked(
            meta.location_delivery.delivery_address,
            str(p["address"]).strip(),
            "profile",
            seq=seq,
            explicit=False,
            field_name="delivery_address",
            diffs=diffs,
        )

    if meta.location_delivery.latitude.source in ("unknown", "default", "profile") and p.get("lat") is not None:
        meta.location_delivery.latitude.value = float(p["lat"])
        meta.location_delivery.latitude.source = "profile"
        meta.location_delivery.latitude.confidence = None
        meta.location_delivery.latitude.updated_seq = seq

    if meta.location_delivery.longitude.source in ("unknown", "default", "profile") and p.get("lng") is not None:
        meta.location_delivery.longitude.value = float(p["lng"])
        meta.location_delivery.longitude.source = "profile"
        meta.location_delivery.longitude.confidence = None
        meta.location_delivery.longitude.updated_seq = seq

    # Effective allergens come strictly from server-side guardrails resolution (never silently removed).
    saved_allergens = normalize_allergens(p.get("allergens") or [])
    resolved = normalize_allergens(
        effective_allergens if effective_allergens is not None else saved_allergens
    )
    existing = normalize_allergens(meta.dietary_safety.allergens.value)
    if resolved != existing or (resolved and meta.dietary_safety.allergens.source == "unknown"):
        source: MetadataSource = (
            "profile" if set(resolved) == set(saved_allergens) and resolved else "conversation"
        )
        if not resolved:
            source = "unknown"
        _set_tracked(
            meta.dietary_safety.allergens,
            resolved,
            source,
            seq=seq,
            explicit=False,
            field_name="allergens",
            diffs=diffs,
        )


def resolve_smart_metadata(
    *,
    previous: SmartMetadata | None,
    session_id: str,
    message: str,
    profile: dict[str, Any] | None,
    effective_allergens: list[str] | None,
    next_seq: int,
) -> tuple[SmartMetadata, int]:
    """Build updated authoritative metadata snapshot for the incoming user chat message."""
    seq = next_seq
    prev_snapshot = _snapshot_fields(previous) if previous is not None else {}
    meta = previous.model_copy(deep=True) if previous is not None else SmartMetadata()
    if previous is not None:
        _demote_prior_explicit_to_conversation(meta)

    diffs: list[RequirementDiff] = []
    extracted = extract_message_metadata(message)

    # Tier 1: explicit message values always win over prior conversation/user_edit/profile.
    def apply_explicit(field_obj: TrackedField[Any], key: str, value: Any) -> None:
        nonlocal seq
        seq += 1
        _set_tracked(field_obj, value, "message", seq=seq, explicit=True, field_name=key, diffs=diffs)

    if "diet" in extracted:
        apply_explicit(meta.food_preferences.diet, "diet", extracted["diet"])
    if "jain_friendly" in extracted:
        apply_explicit(meta.food_preferences.jain_friendly, "jain_friendly", extracted["jain_friendly"])
    if "cuisine_preferences" in extracted:
        apply_explicit(
            meta.food_preferences.cuisine_preferences,
            "cuisine_preferences",
            extracted["cuisine_preferences"],
        )
    if "preferred_dishes" in extracted:
        apply_explicit(
            meta.food_preferences.preferred_dishes,
            "preferred_dishes",
            extracted["preferred_dishes"],
        )
    if "excluded_dishes" in extracted:
        merged_excl = sorted(
            set(meta.food_preferences.excluded_dishes.value) | set(extracted["excluded_dishes"])
        )
        apply_explicit(meta.food_preferences.excluded_dishes, "excluded_dishes", merged_excl)
    if "spice_preference" in extracted:
        apply_explicit(meta.food_preferences.spice_preference, "spice_preference", extracted["spice_preference"])
    if "taste_preferences" in extracted:
        apply_explicit(meta.food_preferences.taste_preferences, "taste_preferences", extracted["taste_preferences"])

    # Allergens & restrictions strictly persist across turns (union only — removal requires SAFETY_BLOCK flow).
    if "allergens" in extracted:
        merged_all = sorted(
            set(meta.dietary_safety.allergens.value)
            | set(extracted["allergens"])
            | set(normalize_allergens(effective_allergens))
        )
        apply_explicit(meta.dietary_safety.allergens, "allergens", merged_all)
    if "dietary_restrictions" in extracted:
        merged_rest = sorted(
            set(meta.dietary_safety.dietary_restrictions.value)
            | set(extracted["dietary_restrictions"])
        )
        apply_explicit(meta.dietary_safety.dietary_restrictions, "dietary_restrictions", merged_rest)
    if "ingredient_exclusions" in extracted:
        merged_ing = sorted(
            set(meta.dietary_safety.ingredient_exclusions.value)
            | set(extracted["ingredient_exclusions"])
        )
        apply_explicit(meta.dietary_safety.ingredient_exclusions, "ingredient_exclusions", merged_ing)

    if "budget" in extracted:
        apply_explicit(meta.budget.budget, "budget", extracted["budget"])
    if "budget_type" in extracted:
        apply_explicit(meta.budget.budget_type, "budget_type", extracted["budget_type"])
    if "allow_budget_exceeded" in extracted:
        apply_explicit(meta.budget.allow_budget_exceeded, "allow_budget_exceeded", extracted["allow_budget_exceeded"])

    if "city" in extracted:
        apply_explicit(meta.location_delivery.city, "city", extracted["city"])
    if "area" in extracted:
        apply_explicit(meta.location_delivery.area, "area", extracted["area"])
    if "delivery_address" in extracted:
        apply_explicit(meta.location_delivery.delivery_address, "delivery_address", extracted["delivery_address"])
    if "delivery_eta_preference" in extracted:
        apply_explicit(
            meta.location_delivery.delivery_eta_preference,
            "delivery_eta_preference",
            extracted["delivery_eta_preference"],
        )
    if "delivery_time_preference" in extracted:
        apply_explicit(
            meta.location_delivery.delivery_time_preference,
            "delivery_time_preference",
            extracted["delivery_time_preference"],
        )

    if "meal_type" in extracted:
        apply_explicit(meta.meal_preferences.meal_type, "meal_type", extracted["meal_type"])
    if "serving_count" in extracted:
        apply_explicit(meta.meal_preferences.serving_count, "serving_count", extracted["serving_count"])
    if "quantity" in extracted:
        apply_explicit(meta.meal_preferences.quantity, "quantity", extracted["quantity"])
    if "preferred_restaurant" in extracted:
        apply_explicit(
            meta.meal_preferences.preferred_restaurant,
            "preferred_restaurant",
            extracted["preferred_restaurant"],
        )
    if "restaurant_rating_preference" in extracted:
        apply_explicit(
            meta.meal_preferences.restaurant_rating_preference,
            "restaurant_rating_preference",
            extracted["restaurant_rating_preference"],
        )
    if "maximum_delivery_time" in extracted:
        apply_explicit(
            meta.meal_preferences.maximum_delivery_time,
            "maximum_delivery_time",
            extracted["maximum_delivery_time"],
        )

    # Tier 3: authenticated profile fallback for unset fields & effective allergens sync.
    _apply_profile_fallbacks(
        meta,
        profile,
        seq=seq,
        diffs=diffs,
        effective_allergens=effective_allergens,
    )

    # Clarification cue when budget is set with serving_count > 1 and budget_type is still unknown.
    clarification_required = False
    clarification_question: str | None = None
    if (
        meta.budget.budget.value is not None
        and meta.meal_preferences.serving_count.value is not None
        and meta.meal_preferences.serving_count.value > 1
        and meta.budget.budget_type.value == "unknown"
    ):
        clarification_required = True
        clarification_question = (
            f"Is your ₹{meta.budget.budget.value:g} budget per person or for the total order?"
        )

    # Conservative allergy_safety_status: never claim safe if allergens unknown on unverified dishes.
    if meta.dietary_safety.allergy_safety_status.value == "unknown":
        meta.dietary_safety.allergy_safety_status.source = "unknown"

    meta.conversation_context = ConversationContext(
        current_user_message=message,
        conversation_session_id=session_id,
        previous_requirements=prev_snapshot,
        updated_requirements=diffs,
        clarification_required=clarification_required,
        clarification_question=clarification_question,
        revision=meta.conversation_context.revision + 1,
    )
    meta.session_synced_from_profile = previous is None and bool(profile)
    return meta, seq


def enrich_metadata_from_tool_call(
    meta: SmartMetadata,
    *,
    tool_name: str,
    arguments: dict[str, Any],
    result: Any,
    is_error: bool,
    seq: int,
) -> None:
    """Track ONLY validated filters actually passed to search/menu tools and safety outcomes."""
    if tool_name in ("search_restaurants", "get_menu"):
        active: dict[str, Any] = dict(meta.search_optimization)
        for key in (
            "city",
            "cuisine",
            "veg_only",
            "veg_type",
            "jain_friendly",
            "max_price_band",
            "max_price",
            "min_rating",
            "max_eta",
            "max_spice",
            "only_open",
            "exclude_allergens",
            "use_profile_allergies",
            "ordering_for",
        ):
            val = arguments.get(key)
            if val is not None and val != [] and val != "":
                active[key] = val
        meta.search_optimization = active

    if tool_name in ("get_menu", "add_to_cart", "view_cart", "preview_order"):
        if is_error:
            err_text = str(result)
            if "ALLERGEN_INFO_UNAVAILABLE" in err_text or "missing/unknown allergen" in err_text.lower():
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="unknown", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )
            elif "allergen" in err_text.lower() or "diet" in err_text.lower():
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="blocked", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )
        elif isinstance(result, dict):
            if result.get("allergen_info_unavailable"):
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="unknown", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )
            elif result.get("allergen_warnings"):
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="blocked", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )
            elif tool_name in ("add_to_cart", "preview_order"):
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="verified", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )


def format_metadata_for_prompt(meta: SmartMetadata | None) -> str:
    if meta is None:
        return "- None extracted yet."
    lines: list[str] = []
    if meta.food_preferences.diet.value != "unknown":
        lines.append(f"- Diet: {meta.food_preferences.diet.value} (source={meta.food_preferences.diet.source})")
    if meta.food_preferences.cuisine_preferences.value:
        lines.append(f"- Cuisines: {', '.join(meta.food_preferences.cuisine_preferences.value)}")
    if meta.food_preferences.spice_preference.value != "unknown":
        lines.append(f"- Spice preference: {meta.food_preferences.spice_preference.value}")
    if meta.budget.budget.value is not None:
        btype = f" ({meta.budget.budget_type.value})" if meta.budget.budget_type.value != "unknown" else ""
        lines.append(f"- Budget: INR {meta.budget.budget.value:g}{btype}")
    if meta.meal_preferences.serving_count.value is not None:
        lines.append(f"- Serving count: {meta.meal_preferences.serving_count.value}")
    if meta.meal_preferences.quantity.value is not None:
        lines.append(f"- Dish quantity: {meta.meal_preferences.quantity.value}")
    if meta.location_delivery.city.value:
        area = f", {meta.location_delivery.area.value}" if meta.location_delivery.area.value != "unknown" else ""
        lines.append(f"- Location: {meta.location_delivery.city.value}{area}")
    if meta.meal_preferences.maximum_delivery_time.value is not None:
        lines.append(f"- Max ETA: {meta.meal_preferences.maximum_delivery_time.value} min")
    return "\n".join(lines) if lines else "- Using profile defaults."


# ---------------------------------------------------------------------------
# PATCH /api/chat/metadata handler (strictly non-sensitive fields only)
# ---------------------------------------------------------------------------

def apply_metadata_patch(
    db: Session,
    user: User,
    *,
    meta: SmartMetadata,
    patch: MetadataPatchRequest,
    next_seq: int,
    effective_allergens: list[str],
) -> dict[str, Any]:
    """Apply user_edit metadata changes, optionally persisting ONLY diet & budget to profiles."""
    seq = next_seq
    prev_snapshot = _snapshot_fields(meta)
    diffs: list[RequirementDiff] = []
    saved_to_profile_fields: list[str] = []
    session_only_fields: list[str] = []
    updated_profile: dict[str, Any] | None = None
    diet_changed = False

    def edit_field(field_obj: TrackedField[Any], key: str, value: Any) -> bool:
        nonlocal seq
        seq += 1
        changed = field_obj.value != value
        _set_tracked(field_obj, value, "user_edit", seq=seq, explicit=True, field_name=key, diffs=diffs)
        return changed

    if patch.diet is not None:
        diet_changed = edit_field(meta.food_preferences.diet, "diet", patch.diet)
        if not patch.save_to_profile:
            session_only_fields.append("diet")
    if patch.budget is not None:
        edit_field(meta.budget.budget, "budget", float(patch.budget))
        if not patch.save_to_profile:
            session_only_fields.append("budget")
    if patch.cuisine_preferences is not None:
        edit_field(meta.food_preferences.cuisine_preferences, "cuisine_preferences", patch.cuisine_preferences)
        session_only_fields.append("cuisine_preferences")
    if patch.budget_type is not None:
        edit_field(meta.budget.budget_type, "budget_type", patch.budget_type)
        session_only_fields.append("budget_type")
    if patch.spice_preference is not None:
        edit_field(meta.food_preferences.spice_preference, "spice_preference", patch.spice_preference)
        session_only_fields.append("spice_preference")
    if patch.serving_count is not None:
        edit_field(meta.meal_preferences.serving_count, "serving_count", patch.serving_count)
        session_only_fields.append("serving_count")

    # Persist ONLY existing Profile table columns accepted by this endpoint: diet and budget.
    saved_diet_changed = False
    if patch.save_to_profile and (patch.diet is not None or patch.budget is not None):
        from app.services.profile import get_profile_data

        prev_saved = get_profile_data(db, user)
        try:
            updated_profile = update_profile_partial(
                db,
                user,
                diet_preference=patch.diet,
                budget=patch.budget,
            )
            if patch.diet is not None:
                saved_to_profile_fields.append("diet")
                saved_diet_changed = prev_saved.get("diet") != updated_profile.get("diet")
            if patch.budget is not None:
                saved_to_profile_fields.append("budget")
        except ProfileError as exc:
            raise ValueError(exc.message) from exc

    # Scoped confirmation invalidation:
    # confirmations.profile_hash binds ONLY effective (diet, allergens).
    # Non-binding edits (cuisine_preferences, spice_preference, serving_count, budget_type)
    # must NOT invalidate an active safety confirmation.
    cart_revalidated = False
    confirmations_invalidated = False
    if diet_changed or saved_diet_changed:
        cart_revalidated = True
        now = utc_now()
        res = db.execute(
            update(Confirmation)
            .where(
                Confirmation.user_id == user.id,
                Confirmation.used_at.is_(None),
                Confirmation.expires_at > now,
            )
            .values(expires_at=now)
        )
        confirmations_invalidated = (res.rowcount or 0) > 0
        db.commit()

        # Revalidate active cart against the updated diet + active effective allergens.
        cart = db.execute(select(Cart).where(Cart.user_id == user.id)).scalar_one_or_none()
        if cart is not None:
            rows = db.execute(
                select(CartItem, Dish)
                .join(Dish, CartItem.dish_id == Dish.id)
                .where(CartItem.cart_id == cart.id)
            ).all()
            blocked = False
            missing = False
            for _ci, dish in rows:
                if has_missing_allergen_metadata(dish):
                    missing = True
                is_safe, _ = check_dish_safety(
                    dish,
                    diet=meta.food_preferences.diet.value if meta.food_preferences.diet.value != "unknown" else None,
                    allergens=effective_allergens,
                )
                if not is_safe:
                    blocked = True
            if missing:
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="unknown", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )
            elif blocked:
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="blocked", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )
            elif rows:
                meta.dietary_safety.allergy_safety_status = TrackedField(
                    value="verified", source="inferred", confidence=None, explicit=False, updated_seq=seq
                )

    meta.conversation_context.previous_requirements = prev_snapshot
    meta.conversation_context.updated_requirements = diffs
    meta.conversation_context.revision += 1

    return {
        "metadata": meta,
        "next_seq": seq,
        "saved_to_profile_fields": saved_to_profile_fields,
        "session_only_fields": session_only_fields,
        "cart_revalidated": cart_revalidated,
        "confirmations_invalidated": confirmations_invalidated,
        "profile_updated": bool(saved_to_profile_fields),
        "updated_profile": updated_profile,
    }
