export type DietOption = "veg" | "eggetarian" | "jain" | "nonveg";

export interface Profile {
  user_id?: string;
  city: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  diet: DietOption | string | null;
  allergens: string[];
  budget: number | null;
}

export interface AuthResponse {
  user_id: string;
  email: string;
  token: string;
  profile?: Profile;
}

export interface OrderingContext {
  ordering_for: "self" | "family_or_friend" | string;
  profile_allergens: string[];
  active_profile_allergens?: string[];
  session_exclude_allergens: string[];
  ignored_profile_allergens: string[];
  use_profile_allergies: boolean;
  effective_allergens: string[];
  is_override: boolean;
  profile_unchanged: boolean;
  status_line: string;
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[] | null;
  allergen_info_unavailable?: boolean;
  allergen_warning?: string | null;
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface Cart {
  cart_id?: string;
  user_id?: string;
  restaurant_id: string | null;
  restaurant_name?: string | null;
  restaurant_is_open?: boolean | null;
  items: CartItem[];
  subtotal?: number;
  delivery_fee?: number;
  total: number;
  estimated_eta_minutes?: number | null;
  cart_hash?: string | null;
  allergen_status?: string | null;
  effective_allergens?: string[];
  allergen_warnings?: string[];
  ordering_for?: string | null;
  use_profile_allergies?: boolean | null;
  profile_unchanged?: boolean | null;
}

export interface PreviewItem {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface PendingConfirmation {
  confirmation_id: string;
  cart_hash: string;
  profile_hash?: string;
  restaurant_id: string;
  restaurant_name: string;
  items: PreviewItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  estimated_eta_minutes: number;
  budget_exceeded: boolean;
  budget_warning: string | null;
  extra_confirm_required: boolean;
  allergen_status?: string | null;
  effective_allergens?: string[];
  allergen_info_unavailable?: boolean;
  ordering_for?: string | null;
  use_profile_allergies?: boolean | null;
  profile_unchanged?: boolean | null;
  expires_at: string;
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderEvent {
  status: string;
  note: string | null;
  created_at: string;
}

export interface Order {
  order_id: string;
  user_id?: string;
  restaurant_id: string;
  confirmation_id: string;
  idempotency_key: string | null;
  status: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  estimated_eta_minutes: number | null;
  delivery_address: string | null;
  duplicate?: boolean;
  items: OrderItem[];
  events: OrderEvent[];
  created_at: string;
  updated_at: string;
}

export interface OrdersListResponse {
  orders: Order[];
  count: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: ToolTrace[];
  pending?: boolean;
}

export interface CachedChatState {
  sessionId: string | null;
  messages: ChatMessage[];
  pendingConfirmation: PendingConfirmation | null;
  activeOrderId: string | null;
  orderingContext?: OrderingContext | null;
}

export interface ToolTrace {
  tool_name: string;
  arguments: Record<string, unknown>;
  result_summary: string;
  duration_ms: number;
  is_error: boolean;
  error: string | null;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  latency_ms: number;
  provider: string;
  model: string;
}

export interface ChatDonePayload {
  session_id: string;
  reply: string;
  tool_calls: ToolTrace[];
  cart: Cart | null;
  pending_confirmation: PendingConfirmation | null;
  profile_updated?: boolean;
  updated_profile?: Profile | null;
  ordering_context?: OrderingContext | null;
  metadata?: SmartMetadata | null;
  trace_id?: string;
  request_id?: string;
  trace?: ChatTrace | null;
  usage: ChatUsage;
}

export interface SafetyScenarioDef {
  scenario_id: string;
  scenario_name: string;
  description: string;
}

export interface SafetyDemoResult {
  scenario_id: string;
  scenario_name: string;
  description: string;
  input_summary: string;
  detected_restrictions: string[];
  checks_performed: string[];
  triggered_rules: string[];
  result: "passed" | "blocked" | "warning" | "unknown";
  explanation: string;
  execution_type: "actual_validation" | "explanatory_simulation";
  used_real_record: boolean;
  order_created: false;
  timestamp: string;
}

export interface DecisionTrace {
  seq: number;
  trace_id: string;
  request_id: string;
  summary: string;
  intent: string;
  active_filters: Record<string, unknown>;
  clarification_required: boolean;
  timestamp: string;
}

export interface MCPToolTrace {
  seq: number;
  sequence: number;
  trace_id: string;
  request_id: string;
  tool_name: string;
  started_at: string;
  completed_at: string | null;
  duration_ms: number;
  status: "running" | "ok" | "error" | "blocked";
  input_summary: Record<string, unknown>;
  output_summary: string;
  error_category: string | null;
}

export interface SafetyTrace {
  seq: number;
  trace_id: string;
  request_id: string;
  check_name: string;
  status: "passed" | "blocked" | "warning" | "unknown" | "skipped";
  explanation: string;
  timestamp: string;
}

export interface RecommendationTrace {
  seq: number;
  trace_id: string;
  request_id: string;
  restaurant_name: string;
  dish_name: string;
  price: number | null;
  diet_compatibility: string;
  jain_friendly: boolean | null;
  allergen_status: string;
  matching_preferences: string[];
  eta: string;
  reason: string;
  exclusion_reasons: string[];
}

export interface ChatTrace {
  trace_id: string;
  request_id: string;
  session_id: string;
  user_message_summary: string;
  started_at: string;
  completed_at: string | null;
  total_duration_ms: number;
  metadata_summary: Record<string, unknown> | null;
  decisions: DecisionTrace[];
  tool_calls: MCPToolTrace[];
  safety_checks: SafetyTrace[];
  recommendations: RecommendationTrace[];
  next_seq: number;
  tool_sequence: number;
}

export type MetadataSource =
  | "message"
  | "user_edit"
  | "conversation"
  | "profile"
  | "inferred"
  | "default"
  | "unknown";

export interface TrackedField<T> {
  value: T;
  source: MetadataSource;
  confidence: number | null;
  explicit: boolean;
  updated_seq: number;
}

export interface RequirementDiff {
  field: string;
  previous_value: unknown;
  new_value: unknown;
  source: MetadataSource;
  updated_seq: number;
}

export interface SmartMetadata {
  food_preferences: {
    diet: TrackedField<"veg" | "nonveg" | "jain" | "eggetarian" | "unknown">;
    cuisine_preferences: TrackedField<string[]>;
    preferred_dishes: TrackedField<string[]>;
    excluded_dishes: TrackedField<string[]>;
    spice_preference: TrackedField<"mild" | "medium" | "hot" | "very_hot" | "unknown">;
    taste_preferences: TrackedField<string[]>;
    jain_friendly: TrackedField<boolean | "unknown">;
  };
  dietary_safety: {
    allergens: TrackedField<string[]>;
    dietary_restrictions: TrackedField<string[]>;
    ingredient_exclusions: TrackedField<string[]>;
    allergy_safety_status: TrackedField<"verified" | "blocked" | "unknown">;
  };
  budget: {
    budget: TrackedField<number | null>;
    budget_type: TrackedField<"per_person" | "total" | "unknown">;
    currency: TrackedField<string>;
    allow_budget_exceeded: TrackedField<boolean | "unknown">;
  };
  location_delivery: {
    city: TrackedField<string | null>;
    area: TrackedField<string | "unknown">;
    delivery_address: TrackedField<string | null>;
    latitude: TrackedField<number | null>;
    longitude: TrackedField<number | null>;
    delivery_eta_preference: TrackedField<string | null>;
    delivery_time_preference: TrackedField<string | null>;
  };
  meal_preferences: {
    meal_type: TrackedField<
      "breakfast" | "lunch" | "dinner" | "snacks" | "dessert" | "other" | "unknown"
    >;
    serving_count: TrackedField<number | null>;
    quantity: TrackedField<number | null>;
    preferred_restaurant: TrackedField<string | null>;
    restaurant_rating_preference: TrackedField<number | null>;
    maximum_delivery_time: TrackedField<number | null>;
  };
  conversation_context: {
    current_user_message: string;
    conversation_session_id: string;
    previous_requirements: Record<string, unknown>;
    updated_requirements: RequirementDiff[];
    clarification_required: boolean;
    clarification_question: string | null;
    revision: number;
  };
  search_optimization: Record<string, unknown>;
  session_synced_from_profile?: boolean;
}

export interface MetadataPatchPayload {
  session_id: string;
  diet?: "veg" | "nonveg" | "jain" | "eggetarian";
  cuisine_preferences?: string[];
  budget?: number | null;
  budget_type?: "per_person" | "total" | "unknown";
  spice_preference?: "mild" | "medium" | "hot" | "very_hot" | "unknown";
  serving_count?: number | null;
  save_to_profile?: boolean;
}

export interface MetadataPatchResponse {
  ok: boolean;
  session_id: string;
  metadata: SmartMetadata;
  saved_to_profile_fields: string[];
  session_only_fields: string[];
  cart_revalidated: boolean;
  confirmations_invalidated: boolean;
  profile_updated: boolean;
  updated_profile: Profile | null;
}

export interface ChatConfirmResponse {
  ok: boolean;
  order: Order;
  tool_calls: ToolTrace[];
  cart: Cart;
  pending_confirmation: PendingConfirmation | null;
}

export interface StreamErrorPayload {
  code: string;
  message: string;
  retry_after?: number | null;
}
