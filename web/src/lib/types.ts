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

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[] | null;
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface Cart {
  cart_id?: string;
  restaurant_id: string | null;
  restaurant_name?: string | null;
  restaurant_is_open?: boolean | null;
  items: CartItem[];
  subtotal?: number;
  delivery_fee?: number;
  total: number;
  estimated_eta_minutes?: number | null;
  cart_hash?: string | null;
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
