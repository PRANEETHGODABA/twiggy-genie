import type {
  AuthResponse,
  Cart,
  ChatConfirmResponse,
  ChatDonePayload,
  ChatTrace,
  DecisionTrace,
  MCPToolTrace,
  MetadataPatchPayload,
  MetadataPatchResponse,
  Order,
  OrdersListResponse,
  Profile,
  RecommendationTrace,
  SafetyDemoResult,
  SafetyScenarioDef,
  SafetyTrace,
  SmartMetadata,
  StreamErrorPayload,
  ToolTrace,
} from "./types";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://127.0.0.1:8000";

export const TOKEN_KEY = "twiggy_genie_token";
export const USER_ID_KEY = "twiggy_genie_user_id";
export const EMAIL_KEY = "twiggy_genie_email";
export const NAME_KEY = "twiggy_genie_name";
export const USER_CACHE_PREFIX = "twiggy_genie_user:";

const LEGACY_SHARED_KEYS = [
  "orders",
  "chat_history",
  "cart",
  "twiggy_genie_orders",
  "twiggy_genie_chat",
  "twiggy_genie_cart",
];

type UnauthorizedHandler = (expiredToken: string | null) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  code: string;
  retryAfter: number | null;

  constructor(
    message: string,
    status: number,
    code = "api_error",
    retryAfter: number | null = null
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.name === "TimeoutError")
  );
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function getStoredUserId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(USER_ID_KEY);
}

export function getStoredEmail(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(EMAIL_KEY);
}

export function getStoredName(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(NAME_KEY);
}

function purgeStorageBucket(storage: Storage): void {
  const keysToRemove: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key) continue;
    if (key.startsWith(USER_CACHE_PREFIX) || LEGACY_SHARED_KEYS.includes(key)) {
      keysToRemove.push(key);
    }
  }
  for (const key of keysToRemove) {
    storage.removeItem(key);
  }
}

export function clearAllUserScopedStorage(): void {
  if (typeof window === "undefined") return;
  try {
    purgeStorageBucket(window.localStorage);
  } catch {
    // Ignore storage access errors
  }
  try {
    purgeStorageBucket(window.sessionStorage);
  } catch {
    // Ignore storage access errors
  }
}

export function setStoredAuth(
  token: string,
  userId: string | null,
  email: string,
  fullName?: string | null
): void {
  if (typeof window === "undefined") return;
  const prevUserId = window.localStorage.getItem(USER_ID_KEY);
  const prevEmail = window.localStorage.getItem(EMAIL_KEY);
  const normalizedEmail = email.trim().toLowerCase();

  // Always wipe previous member's cached state when switching accounts.
  if (
    (prevUserId && userId && prevUserId !== userId) ||
    (prevEmail && prevEmail.toLowerCase() !== normalizedEmail)
  ) {
    clearAllUserScopedStorage();
  }

  window.localStorage.setItem(TOKEN_KEY, token);
  if (userId) {
    window.localStorage.setItem(USER_ID_KEY, userId);
  } else {
    window.localStorage.removeItem(USER_ID_KEY);
  }
  window.localStorage.setItem(EMAIL_KEY, normalizedEmail);

  // Never carry over a previous member's display name when fullName is omitted.
  const cleanedName = fullName?.trim();
  if (cleanedName) {
    window.localStorage.setItem(NAME_KEY, cleanedName);
  } else {
    window.localStorage.removeItem(NAME_KEY);
  }
}

export function clearStoredAuth(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(USER_ID_KEY);
  window.localStorage.removeItem(EMAIL_KEY);
  window.localStorage.removeItem(NAME_KEY);
  clearAllUserScopedStorage();
}

export function getUserCacheKey(scopeId: string, cacheName: string): string {
  return `${USER_CACHE_PREFIX}${encodeURIComponent(scopeId)}:${cacheName}`;
}

export function readUserCache<T>(scopeId: string | null, cacheName: string): T | null {
  if (typeof window === "undefined" || !scopeId) return null;
  try {
    const raw = window.localStorage.getItem(getUserCacheKey(scopeId, cacheName));
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeUserCache<T>(
  scopeId: string | null,
  cacheName: string,
  value: T
): void {
  if (typeof window === "undefined" || !scopeId) return;
  try {
    window.localStorage.setItem(
      getUserCacheKey(scopeId, cacheName),
      JSON.stringify(value)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function removeUserCache(scopeId: string | null, cacheName: string): void {
  if (typeof window === "undefined" || !scopeId) return;
  try {
    window.localStorage.removeItem(getUserCacheKey(scopeId, cacheName));
  } catch {
    // Ignore storage errors
  }
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const retryHeader = res.headers.get("retry-after");
  let retryAfter: number | null = retryHeader ? Number(retryHeader) : null;
  if (retryAfter !== null && Number.isNaN(retryAfter)) {
    retryAfter = null;
  }

  let message = `Request failed (${res.status})`;
  let code =
    res.status === 429
      ? "rate_limited"
      : res.status === 401
        ? "unauthorized"
        : "api_error";

  try {
    const data = (await res.json()) as {
      detail?: string;
      message?: string;
      error?: string;
      retry_after?: number | null;
    };
    if (data.detail) message = data.detail;
    else if (data.message) message = data.message;
    if (data.error) code = data.error;
    if (typeof data.retry_after === "number") retryAfter = data.retry_after;
  } catch {
    // Keep default message if response body is not JSON
  }

  return new ApiError(message, res.status, code, retryAfter);
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  const authToken = token !== undefined ? token : getStoredToken();
  if (authToken) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await parseErrorResponse(res);
    if (err.status === 401 && authToken) {
      unauthorizedHandler?.(authToken);
    }
    throw err;
  }
  return (await res.json()) as T;
}

export interface SignupPayload {
  full_name?: string;
  email: string;
  password: string;
  city: string;
  diet: string;
  allergens: string[];
  budget: number | null;
}

export async function signup(payload: SignupPayload): Promise<AuthResponse> {
  return apiFetch<AuthResponse>(
    "/api/auth/signup",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    null
  );
}

export async function login(email: string, password: string): Promise<AuthResponse> {
  return apiFetch<AuthResponse>(
    "/api/auth/login",
    {
      method: "POST",
      body: JSON.stringify({ email, password }),
    },
    null
  );
}

export async function getProfile(token?: string, signal?: AbortSignal): Promise<Profile> {
  return apiFetch<Profile>("/api/profile", { method: "GET", signal }, token);
}

export async function updateProfile(
  profile: Partial<Profile>,
  token?: string,
  signal?: AbortSignal
): Promise<Profile> {
  return apiFetch<Profile>(
    "/api/profile",
    {
      method: "PUT",
      signal,
      body: JSON.stringify({
        city: profile.city ?? null,
        address: profile.address ?? null,
        lat: profile.lat ?? null,
        lng: profile.lng ?? null,
        diet: profile.diet ?? null,
        allergens: profile.allergens ?? [],
        budget: profile.budget ?? null,
      }),
    },
    token
  );
}

export async function getCart(token?: string, signal?: AbortSignal): Promise<Cart> {
  return apiFetch<Cart>("/api/cart", { method: "GET", signal }, token);
}

export async function listOrders(
  token?: string,
  signal?: AbortSignal
): Promise<OrdersListResponse> {
  return apiFetch<OrdersListResponse>("/api/orders", { method: "GET", signal }, token);
}

export async function getOrder(
  orderId: string,
  token?: string,
  signal?: AbortSignal
): Promise<Order> {
  return apiFetch<Order>(
    `/api/orders/${encodeURIComponent(orderId)}`,
    { method: "GET", signal },
    token
  );
}

export async function cancelOrder(
  orderId: string,
  reason?: string,
  token?: string,
  signal?: AbortSignal
): Promise<Order> {
  return apiFetch<Order>(
    `/api/orders/${encodeURIComponent(orderId)}/cancel`,
    {
      method: "POST",
      signal,
      body: JSON.stringify({ reason: reason ?? "Cancelled by user from web UI" }),
    },
    token
  );
}

export async function confirmOrder(
  payload: {
    session_id: string;
    confirmation_id: string;
    budget_acknowledged: boolean;
    high_value_confirmed: boolean;
    idempotency_key?: string;
  },
  token?: string,
  signal?: AbortSignal
): Promise<ChatConfirmResponse> {
  return apiFetch<ChatConfirmResponse>(
    "/api/chat/confirm",
    {
      method: "POST",
      signal,
      body: JSON.stringify(payload),
    },
    token
  );
}

export async function patchChatMetadata(
  payload: MetadataPatchPayload,
  token?: string,
  signal?: AbortSignal
): Promise<MetadataPatchResponse> {
  return apiFetch<MetadataPatchResponse>(
    "/api/chat/metadata",
    {
      method: "PATCH",
      signal,
      body: JSON.stringify(payload),
    },
    token
  );
}

export async function getSafetyDemoScenarios(
  token?: string,
  signal?: AbortSignal
): Promise<{ scenarios: SafetyScenarioDef[]; count: number; order_created: false }> {
  return apiFetch("/api/safety-demo/scenarios", { method: "GET", signal }, token);
}

export async function runSafetyDemoScenario(
  scenarioId: string,
  token?: string,
  signal?: AbortSignal
): Promise<SafetyDemoResult> {
  return apiFetch<SafetyDemoResult>(
    "/api/safety-demo/run",
    {
      method: "POST",
      signal,
      body: JSON.stringify({ scenario_id: scenarioId }),
    },
    token
  );
}

export async function getChatTrace(
  sessionId: string,
  token?: string,
  signal?: AbortSignal
): Promise<{ trace: ChatTrace | null; traces: ChatTrace[]; in_memory: boolean }> {
  return apiFetch(
    `/api/chat/trace?session_id=${encodeURIComponent(sessionId)}`,
    { method: "GET", signal },
    token
  );
}

export interface StreamHandlers {
  onStatus?: (data: { message: string }) => void;
  onMetadata?: (data: SmartMetadata) => void;
  onTraceStart?: (data: {
    seq: number;
    trace_id: string;
    request_id: string;
    session_id: string;
    user_message_summary: string;
    metadata_summary: Record<string, unknown> | null;
    timestamp: string;
  }) => void;
  onDecision?: (data: DecisionTrace) => void;
  onToolStart?: (data: MCPToolTrace) => void;
  onSafetyCheck?: (data: SafetyTrace) => void;
  onRecommendation?: (data: RecommendationTrace) => void;
  onTraceComplete?: (data: { trace: ChatTrace }) => void;
  onToolCall?: (data: { tool_name: string; arguments: Record<string, unknown> }) => void;
  onToolResult?: (data: ToolTrace) => void;
  onCartUpdate?: (data: Cart) => void;
  onProfileUpdate?: (data: Profile) => void;
  onToken?: (text: string) => void;
  onDone?: (data: ChatDonePayload) => void;
  onError?: (data: StreamErrorPayload) => void;
}

export async function streamChat(
  params: { message: string; session_id?: string | null },
  handlers: StreamHandlers,
  signal?: AbortSignal,
  token?: string | null
): Promise<void> {
  const authToken = token !== undefined ? token : getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch(`${API_BASE_URL}/api/chat/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      session_id: params.session_id ?? undefined,
      message: params.message,
    }),
    signal,
    cache: "no-store",
  });

  if (!res.ok) {
    const err = await parseErrorResponse(res);
    if (err.status === 401 && authToken) {
      unauthorizedHandler?.(authToken);
    }
    if (!signal?.aborted) {
      handlers.onError?.({
        code: err.code,
        message: err.message,
        retry_after: err.retryAfter,
      });
    }
    return;
  }

  if (!res.body) {
    if (!signal?.aborted) {
      handlers.onError?.({
        code: "stream_unavailable",
        message: "Streaming response body was empty.",
      });
    }
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block: string) => {
    if (signal?.aborted) return;
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }

    switch (eventName) {
      case "status":
        handlers.onStatus?.(parsed as { message: string });
        break;
      case "metadata":
        handlers.onMetadata?.(parsed as SmartMetadata);
        break;
      case "trace_start":
        handlers.onTraceStart?.(
          parsed as {
            seq: number;
            trace_id: string;
            request_id: string;
            session_id: string;
            user_message_summary: string;
            metadata_summary: Record<string, unknown> | null;
            timestamp: string;
          }
        );
        break;
      case "decision":
        handlers.onDecision?.(parsed as DecisionTrace);
        break;
      case "tool_start":
        handlers.onToolStart?.(parsed as MCPToolTrace);
        break;
      case "safety_check":
        handlers.onSafetyCheck?.(parsed as SafetyTrace);
        break;
      case "recommendation":
        handlers.onRecommendation?.(parsed as RecommendationTrace);
        break;
      case "trace_complete":
        handlers.onTraceComplete?.(parsed as { trace: ChatTrace });
        break;
      case "tool_call":
        handlers.onToolCall?.(parsed as { tool_name: string; arguments: Record<string, unknown> });
        break;
      case "tool_result":
        handlers.onToolResult?.(parsed as ToolTrace);
        break;
      case "cart_update":
        handlers.onCartUpdate?.(parsed as Cart);
        break;
      case "profile_updated":
        handlers.onProfileUpdate?.(parsed as Profile);
        break;
      case "delta":
      case "token": {
        const chunk = parsed as { delta?: string; text?: string };
        handlers.onToken?.(chunk.delta ?? chunk.text ?? "");
        break;
      }
      case "done":
        handlers.onDone?.(parsed as ChatDonePayload);
        break;
      case "error": {
        const errPayload = parsed as StreamErrorPayload;
        if (errPayload.code === "unauthorized" && authToken) {
          unauthorizedHandler?.(authToken);
        }
        handlers.onError?.(errPayload);
        break;
      }
      default:
        break;
    }
  };

  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        if (part.trim()) processBlock(part);
      }
    }
    if (!signal?.aborted && buffer.trim()) {
      processBlock(buffer);
    }
  } finally {
    if (signal?.aborted) {
      void reader.cancel().catch(() => {
        // Ignore stream cancel errors
      });
    }
  }
}
