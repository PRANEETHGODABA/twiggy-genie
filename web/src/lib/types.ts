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
  usage: ChatUsage;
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
