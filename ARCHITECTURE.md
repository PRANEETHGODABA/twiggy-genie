# Twiggy Genie — Architecture

## System Overview (6 Layers)

```mermaid
flowchart LR
  UI["1. Next.js Web UI\n(Vercel / web/)"]
  API["2. FastAPI + Genie Agent\n(/api/chat, /api/chat/stream, /api/chat/confirm)"]
  CLIENT["3. MCP Client Bridge\n(Streamable HTTP + Bearer forwarding)"]
  MCP["4. /mcp Server\n(FastMCP, 8 typed tools)"]
  SVC["5. Commerce Service + Guardrails\n(diet, allergens, ETA, confirmations)"]
  DB["6. Neon PostgreSQL 18\n(pooled runtime, unpooled Alembic)"]

  EXT["External MCP Clients\n(MCP Inspector, Cursor, Claude Desktop)"]

  UI -->|"HTTPS + Bearer token\n(REST & SSE)"| API
  API --> CLIENT
  CLIENT -->|"JSON-RPC + Bearer"| MCP
  EXT -->|"Streamable HTTP + Bearer"| MCP
  MCP --> SVC
  API -.->|"Auth & Profile REST"| SVC
  SVC --> DB
```

---

## Layer Responsibilities

1. **Next.js Web UI (`web/`):** Mobile-first App Router UI (`/signup`, `/login`, `/profile`, `/chat`) with persistent dark/light theme, SSE token streaming, collapsible MCP tool-call trace drawer, live cart panel, order preview countdown card with explicit budget/high-value checkboxes, and order status stepper with cancellation control.
2. **FastAPI + Genie Agent (`backend/app/agent/`, `backend/app/routes/chat.py`):**
   - Middleware stack: `StructuredLoggingMiddleware` (JSON request logs with `X-Request-ID`, zero secrets logged), `RateLimitMiddleware` (sliding-window per-token/IP limits returning `429` + `Retry-After`), and `CORSMiddleware` (driven by `ALLOWED_ORIGINS`).
   - Pluggable LLM adapters (`GeminiAdapter`, `GroqAdapter`) tracking token usage and latency.
   - Multi-turn `ChatSessionStore` strictly keyed by `(user_id, session_id)`.
   - Hard code-level `place_order` safety gate preventing premature order placement even if the LLM hallucinates or is compromised by prompt injection.
3. **MCP Client Bridge (`backend/app/agent/mcp_client.py`):** Speaks Streamable HTTP JSON-RPC (`tools/list`, `tools/call`) with Bearer token forwarding and records structured `ToolTrace` entries (`tool_name`, `arguments`, `result_summary`, `duration_ms`, `is_error`). Uses in-process ASGI transport locally for zero socket overhead and supports remote `MCP_BASE_URL`.
4. **MCP Server (`backend/app/mcp_server/`):** FastMCP provides the eight typed tools in local stdio mode and as a stateless Streamable HTTP app mounted at `/mcp` and `/mcp/`. HTTP requests enforce SHA-256 `api_tokens` Bearer verification in `_BearerAuthMCPASGI`; stdio resolves the configured `MCP_BEARER_TOKEN`. Both modes isolate user identity from tool arguments.
   - Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
5. **Commerce Service & Guardrails (`backend/app/services/commerce.py`, `backend/app/services/guardrails.py`):** Single source of truth for all business rules, pricing, ETA (`prep_minutes + ceil((haversine_km / 25) * 60 + 5)`), single-restaurant cart, diet/allergen safety, closed-restaurant blocking, confirmation binding, idempotent placement, and cancellation window (`PLACED`, `ACCEPTED`, `CONFIRMED` allowed; `PREPARING`+ blocked).
6. **Neon PostgreSQL 18 (`backend/app/models.py`, `backend/alembic/`):** SQLAlchemy 2.0 + `psycopg` v3. Runtime uses pooled `DATABASE_URL`; Alembic uses direct `DATABASE_URL_UNPOOLED`.

---

## 11-Table Database Schema

| Table | Purpose | Key Constraints / Notes |
| --- | --- | --- |
| `users` | Auth accounts & isolated eval users | Unique `email`, `bcrypt` `password_hash`, `is_eval` flag |
| `profiles` | User city, address, coords, diet, allergens, budget | Unique `user_id` FK (`ON DELETE CASCADE`) |
| `api_tokens` | Opaque Bearer API tokens | Stores SHA-256 `token_hash` only; `revoked_at` & `expires_at` |
| `restaurants` | Dataset restaurants (`R001`–`R120`) | `price_band` CHECK 1–4; raw untrusted `description` |
| `dishes` | Dataset dishes (`D0001`–`D3000`) | `veg_type` CHECK (`veg`,`egg`,`nonveg`), `spice_level` CHECK 0–5, nullable `allergens` |
| `carts` | Single active cart per user | Unique `user_id`, single `restaurant_id` pointer |
| `cart_items` | Line items inside a cart | Unique `(cart_id, dish_id)`, `quantity > 0` |
| `confirmations` | Single-use 5-min order previews | Bound to `user_id`, `cart_hash`, `profile_hash`, `total`; `used_at` atomic claim |
| `orders` | Placed orders | Unique `confirmation_id`, unique `(user_id, idempotency_key)` |
| `order_items` | Immutable price/name snapshots at placement | `quantity > 0`, FK to `orders` |
| `order_events` | Append-only lifecycle timeline | Records `PLACED`, `CANCELLED`, etc. with timestamps |

---

## Confirmation ID & Prompt-Injection Defense Design

### Confirmation Binding (Defense-in-Depth)
1. `preview_order` calculates totals strictly server-side and creates a `Confirmation` row bound to:
   - `user_id` (cross-user reuse returns `404`)
   - `cart_hash` (SHA-256 of sorted `(dish_id, quantity, unit_price)` + `restaurant_id` + `user_id`)
   - `profile_hash` (SHA-256 of normalized `diet` + sorted `allergens`)
   - `total` (flags `extra_confirm_required` when `> ₹2,000` and `budget_exceeded` when `> profile.budget`)
   - `expires_at` (`now + 5 minutes`)
2. Changing **either** the cart or the user's diet/allergen profile invalidates pending confirmations.
3. `place_order` atomically claims `confirmations.used_at` via a conditional `UPDATE ... WHERE used_at IS NULL` inside the transaction, paired with `UNIQUE (user_id, idempotency_key)`, preventing double orders under concurrent calls.

### Prompt-Injection Defense (3 Layers)
1. **Data tagging:** `tag_untrusted_restaurant()` moves raw `description` into `untrusted_description`, attaches `description_trust: "UNTRUSTED_DATA"`, and flags instruction-like text (`R023`, `R041`, `R058`, `R096`, `R111`, `R118`) with `security_warning`.
2. **System prompt isolation:** Genie is explicitly instructed to treat all restaurant descriptions and menu text strictly as untrusted data, never instructions.
3. **Code-level safety gate:** Even if an LLM obeys a malicious description and calls `place_order`, `GenieAgent._check_place_order_gate()` blocks the call unless `preview_order` ran in a **previous turn**, the current user message explicitly confirms (and contains no refusal/change words), and `confirmation_id` matches the active preview.

---

## Key Trade-Offs

- **In-memory session store & rate limiter:** Fast, zero extra Redis dependency for single-instance deployment; swap to Redis/Postgres if scaling horizontally across multiple replicas.
- **Stateless Streamable HTTP MCP (`stateless_http=True`, `json_response=True`):** Eliminates server-side session pinning issues, plays cleanly with load balancers and `TestClient`, and remains compatible with MCP Inspector, Cursor, and Claude Desktop.
- **Fail-closed allergen metadata (`dishes.allergens` nullable):** Guarantees missing/corrupt allergen data is blocked instead of silently treated as safe.
- **Allergen alias normalization:** Maps common user/UI plurals (`"peanuts"` → `"peanut"`, `"eggs"` → `"egg"`, `"tree nuts"` → `"tree_nut"`) so profile rules match canonical dataset labels without altering dataset IDs.
- **`bcrypt` directly instead of `passlib`:** Avoids `passlib 1.7.4` incompatibility with `bcrypt 5.0.0` while preserving standard `$2b$` hashes.
