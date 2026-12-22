import type {
  AuthResponse,
  Cart,
  ChatConfirmResponse,
  ChatDonePayload,
  Order,
  Profile,
  StreamErrorPayload,
  ToolTrace,
} from "./types";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://127.0.0.1:8000";

const TOKEN_KEY = "twiggy_genie_token";
const EMAIL_KEY = "twiggy_genie_email";
const NAME_KEY = "twiggy_genie_name";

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

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setStoredAuth(token: string, email: string, fullName?: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TOKEN_KEY, token);
  window.localStorage.setItem(EMAIL_KEY, email);
  if (fullName) {
    window.localStorage.setItem(NAME_KEY, fullName);
  }
}

export function getStoredEmail(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(EMAIL_KEY);
}

export function getStoredName(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(NAME_KEY);
}

export function clearStoredAuth(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(EMAIL_KEY);
  window.localStorage.removeItem(NAME_KEY);
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const retryHeader = res.headers.get("retry-after");
  let retryAfter: number | null = retryHeader ? Number(retryHeader) : null;
  if (retryAfter !== null && Number.isNaN(retryAfter)) {
    retryAfter = null;
  }

  let message = `Request failed (${res.status})`;
  let code = res.status === 429 ? "rate_limited" : "api_error";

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
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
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

export async function getProfile(token?: string): Promise<Profile> {
  return apiFetch<Profile>("/api/profile", { method: "GET" }, token);
}

export async function updateProfile(profile: Partial<Profile>, token?: string): Promise<Profile> {
  return apiFetch<Profile>(
    "/api/profile",
    {
      method: "PUT",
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

export async function getCart(token?: string): Promise<Cart> {
  return apiFetch<Cart>("/api/cart", { method: "GET" }, token);
}

export async function getOrder(orderId: string, token?: string): Promise<Order> {
  return apiFetch<Order>(`/api/orders/${encodeURIComponent(orderId)}`, { method: "GET" }, token);
}

export async function cancelOrder(orderId: string, reason?: string, token?: string): Promise<Order> {
  return apiFetch<Order>(
    `/api/orders/${encodeURIComponent(orderId)}/cancel`,
    {
      method: "POST",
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
  token?: string
): Promise<ChatConfirmResponse> {
  return apiFetch<ChatConfirmResponse>(
    "/api/chat/confirm",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    token
  );
}

export interface StreamHandlers {
  onToolCall?: (data: { tool_name: string; arguments: Record<string, unknown> }) => void;
  onToolResult?: (data: ToolTrace) => void;
  onCartUpdate?: (data: Cart) => void;
  onToken?: (text: string) => void;
  onDone?: (data: ChatDonePayload) => void;
  onError?: (data: StreamErrorPayload) => void;
}

export async function streamChat(
  params: { message: string; session_id?: string | null },
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}/api/chat/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      session_id: params.session_id ?? undefined,
      message: params.message,
    }),
    signal,
  });

  if (!res.ok) {
    const err = await parseErrorResponse(res);
    handlers.onError?.({
      code: err.code,
      message: err.message,
      retry_after: err.retryAfter,
    });
    return;
  }

  if (!res.body) {
    handlers.onError?.({
      code: "stream_unavailable",
      message: "Streaming response body was empty.",
    });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block: string) => {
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
      case "tool_call":
        handlers.onToolCall?.(parsed as { tool_name: string; arguments: Record<string, unknown> });
        break;
      case "tool_result":
        handlers.onToolResult?.(parsed as ToolTrace);
        break;
      case "cart_update":
        handlers.onCartUpdate?.(parsed as Cart);
        break;
      case "token":
        handlers.onToken?.((parsed as { text?: string }).text ?? "");
        break;
      case "done":
        handlers.onDone?.(parsed as ChatDonePayload);
        break;
      case "error":
        handlers.onError?.(parsed as StreamErrorPayload);
        break;
      default:
        break;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      if (part.trim()) processBlock(part);
    }
  }
  if (buffer.trim()) {
    processBlock(buffer);
  }
}
