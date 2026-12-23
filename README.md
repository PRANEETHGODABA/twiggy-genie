# Twiggy Genie

AI-powered food ordering assistant built on **FastAPI**, **PostgreSQL (Neon)**, **FastMCP**, **Gemini / Groq**, and **Next.js**.

Every commerce action runs through a Bearer-authenticated `/mcp` server backed by shared service-layer guardrails (strict diet & allergen enforcement, closed-restaurant blocking, single-use confirmation binding, high-value/budget acknowledgements, idempotent order placement, and prompt-injection defenses).

---

## Live URLs

| Surface | URL |
| --- | --- |
| GitHub Repository | [https://github.com/PRANEETHGODABA/twiggy-genie](https://github.com/PRANEETHGODABA/twiggy-genie) |
| Frontend (Vercel) | [https://twiggy-genie-ten-beta.vercel.app](https://twiggy-genie-ten-beta.vercel.app) |
| Backend API (Render) | [https://twiggy-genie-api-axna.onrender.com](https://twiggy-genie-api-axna.onrender.com) |
| Health Check | [https://twiggy-genie-api-axna.onrender.com/health](https://twiggy-genie-api-axna.onrender.com/health) |
| Swagger Docs | [https://twiggy-genie-api-axna.onrender.com/docs](https://twiggy-genie-api-axna.onrender.com/docs) |
| Remote MCP Endpoint | [https://twiggy-genie-api-axna.onrender.com/mcp](https://twiggy-genie-api-axna.onrender.com/mcp) |

---

## Demo Account

Seeded idempotently by `backend/scripts/seed_demo.py` so evaluators can sign in immediately without registering:

- **Email:** `demo@twiggygenie.app`
- **Password:** `Demo@1234`
- **Profile:** City `Bengaluru`, Diet `veg`, Allergens `["peanut"]` (normalized from `"peanuts"`), Default Budget `₹500`

---

## Repository Layout

```text
twiggy-genie/
├── backend/
│   ├── alembic/                  # Alembic migrations (unpooled Neon URL)
│   ├── app/
│   │   ├── agent/                # Genie AI agent, MCP client bridge, Gemini/Groq adapters
│   │   ├── mcp_server/           # FastMCP server: local stdio and authenticated HTTP (/mcp)
│   │   ├── routes/               # REST routes: auth, commerce, chat (SSE + confirm)
│   │   ├── services/             # Shared commerce logic & guardrails
│   │   ├── auth.py               # bcrypt passwords & SHA-256 opaque Bearer tokens
│   │   ├── config.py             # .env/.env.local loading + psycopg URL normalization
│   │   ├── database.py           # SQLAlchemy 2.0 engine & session factory
│   │   ├── middleware.py         # Structured logging & sliding-window rate limiting
│   │   ├── models.py             # 11-table relational schema
│   │   └── main.py               # FastAPI entrypoint
│   ├── scripts/
│   │   ├── seed_db.py            # Idempotent dataset loader (R001–R120, D0001–D3000)
│   │   └── seed_demo.py          # Idempotent demo user seeder
│   ├── tests/                    # Phase 1–6 pytest suite
│   ├── Dockerfile
│   ├── Procfile
│   └── pyproject.toml
├── data/                         # Dataset files (restaurants.json, dishes.json, intents.json)
├── evals/
│   └── run_evals.py              # State-based 40-intent evaluation runner & reporter
├── web/                          # Next.js 15 + TypeScript + Tailwind CSS frontend
├── render.yaml                   # Render deployment blueprint
├── ARCHITECTURE.md
└── .env.example
```

---

## Local Setup

### 1. Environment variables
Copy `.env.example` to `.env` (or pull Neon variables into `.env.local` via `neon init` / `neon env pull`).
`backend/app/config.py` loads both `.env` and `.env.local` (with `.env.local` taking precedence) and automatically normalizes `postgres://` and `postgresql://` URLs to `postgresql+psycopg://`.
Alembic migrations always use `DATABASE_URL_UNPOOLED` to avoid Neon pooler issues.

### 2. Backend setup
```powershell
cd backend
pip install -e .
python -m alembic upgrade head
cd ..
python backend/scripts/seed_db.py
python backend/scripts/seed_demo.py
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Verify health:
```powershell
curl http://127.0.0.1:8000/health
```
Returns `{ "status": "ok", "db": "ok", "phase": "6", "version": "0.6.0", "llm_provider": "gemini" }`.

### 3. Frontend setup
```powershell
cd web
npm install
npm run dev
```
Open `http://localhost:3000` (defaults to `NEXT_PUBLIC_API_URL=http://127.0.0.1:8000`).

---

## Connecting External MCP Clients (`/mcp`)

All 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) are exposed via **Streamable HTTP** at `/mcp` and require `Authorization: Bearer <token>`.

First obtain a Bearer token from `POST /api/auth/login` or `POST /api/eval/token`.

### MCP Inspector
```powershell
npx @modelcontextprotocol/inspector
```
- **Transport:** Streamable HTTP
- **URL:** `http://127.0.0.1:8000/mcp` (or your deployed `/mcp` URL)
- **Header:** `Authorization: Bearer <YOUR_TOKEN>`

### Claude Desktop / Cursor (`mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:8000/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### Local stdio server
For a local MCP client using stdio, set `MCP_BEARER_TOKEN` to a valid API Bearer token in your environment or `.env`, then run:
```powershell
cd backend
py -m uv run twiggy-genie
```
The stdio process uses that token for tool calls. Keep the token private and do not commit it. The deployed service remains Streamable HTTP through the FastAPI app, as configured in `render.yaml`.

---

## Running Tests

```powershell
python -m pytest -c backend/pyproject.toml backend/tests
```

Covers config normalization, live DB health check, Phase 1 commerce/auth rules, Phase 2 `/mcp` server & adversarial guardrails, Phase 3 Genie agent/SSE/safety gate, Phase 5 evaluator grading engine, and Phase 6 rate limiting & structured logging.

Production frontend build check:
```powershell
cd web
npm run build
```

---

## Evaluation Suite (`evals/run_evals.py`)

Runs up to 40 isolated intents from `data/intents.json` (each with a fresh user via `POST /api/eval/token`), grades strictly from backend state (`GET /api/cart`, `GET /api/orders`, and tool call traces), and enforces **0 constraint violations**:

```powershell
# With FastAPI running and GEMINI_API_KEY or GROQ_API_KEY configured:
python evals/run_evals.py --intents-path data/intents.json --base-url http://127.0.0.1:8000 --limit 40 --delay 2.0
```

Outputs:
- `evals/results.json`
- `evals/REPORT.md`

### Current Evaluation Status
- Live LLM evaluation against `evals/REPORT.md` has **not yet been executed** in this workspace (requires a live `GEMINI_API_KEY` or `GROQ_API_KEY` and running backend).
- Offline evaluator unit tests (`backend/tests/test_phase5_evals.py`) pass and verify diet, allergen, null-allergen, closed-restaurant, confirmation-safety, and prompt-injection grading plus p50/p95 latency and cost calculations.

---

## Deployment

- **Backend (Render / Railway / Fly.io):** Use [render.yaml](render.yaml), [backend/Dockerfile](backend/Dockerfile), or [backend/Procfile](backend/Procfile). Startup runs `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Set `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `ALLOWED_ORIGINS` (your Vercel URL), `LLM_PROVIDER`, `GEMINI_API_KEY` / `GROQ_API_KEY`, and `JWT_SECRET`.
- **Frontend (Vercel):** Set Root Directory to `web/` and configure `NEXT_PUBLIC_API_URL` to your deployed backend URL.


---

## Additional Features & Updates (Dec 2026)

> Note: Earlier sections above describe the initial 8-tool / `gemini-2.5-flash` scaffold; this appended section reflects the latest implemented features without modifying prior documentation lines.

### Updated AI Model & Agent Reliability
- **Gemini 3.5 Flash-Lite migration:** Default model updated to `gemini-3.5-flash-lite` on `google-genai==3.12.0` (`ThinkingLevel.MEDIUM`), with deprecated sampling parameters (`temperature`, `top_p`, `top_k`, penalties) removed, trailing `role="model"` turns stripped, `thought_signature` preserved untouched, and parallel `FunctionCall`/`FunctionResponse` IDs grouped and matched in order.
- **Model configuration:** Supports both `GEMINI_MODEL` and `LLM_MODEL` environment variables (defaulting to `gemini-3.5-flash-lite`).
- **Tool-loop & safety guards:** `MAX_TOOL_ROUNDS = 10`, structured per-step logging (redacted args, zero tokens/secrets), immediate short-circuit on `SAFETY_BLOCK` confirmation gates (balancing any remaining parallel tool responses), and duplicate `(tool_name, normalized_args)` / repeated-error cutoff with forced `ToolConfig(mode=NONE)` wrap-up.

### Added MCP Tools (Total: 10 `@mcp_server.tool` functions)
All 10 tools remain strictly scoped to `_current_user_id` / Bearer authentication (no `user_id` tool argument):
- `get_profile` *(new)*
- `update_profile` *(new — partial updates with allergy normalization)*
- `search_restaurants` *(updated with per-order allergen override args)*
- `get_menu` *(updated with per-order allergen override args + missing-metadata caution)*
- `add_to_cart` *(updated with per-order allergen override args)*
- `view_cart` *(updated with per-order allergen override args + allergen warnings)*
- `preview_order` *(updated with per-order allergen override args + `allergen_status`)*
- `place_order` *(updated with per-order allergen override args + `profile_hash` binding)*
- `track_order`
- `cancel_order`

### Additional API Endpoints
- `PATCH /api/chat/metadata` — Authenticated (`Depends(get_current_user)`), strict `extra="forbid"` Pydantic validation for non-sensitive session preferences (`diet`, `cuisine_preferences`, `budget`, `budget_type`, `spice_preference`, `serving_count`, `save_to_profile`). Rejects allergen/override tampering with HTTP `422`.
- `GET /api/chat/trace?session_id=...` — Authenticated, read-only trace lookup returning HTTP `200` with `{ "trace": null, "traces": [], "in_memory": true }` for both missing (cold-start) and cross-user sessions.
- `GET /api/safety-demo/scenarios` — Authenticated metadata listing for Scenarios A–G (no side effects, not on the chat rate-limit bucket).
- `POST /api/safety-demo/run` — Authenticated deterministic scenario runner on its own `"safety_demo"` rate-limit bucket (`120`/min via `settings.rate_limit_mcp_per_min`), never throttles `/api/chat` (`30`/min).

### New Features Added
- **True token-by-token SSE streaming:** `GeminiAdapter.generate_stream()` uses `client.aio.models.generate_content_stream` with live `status` events, anti-buffering headers (`Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`), typing cursor, scroll-position-aware auto-scroll, and a **Stop** button (`AbortController.abort()`).
- **Chat-driven profile updates & family/friends allergy overrides:** Shared single-source-of-truth `backend/app/services/profile.py`, per-order session overrides (leaving saved profile untouched), `SAFETY_BLOCK` confirmation gates for removing or skipping saved allergies, and `profile_updated` SSE sync.
- **Multi-member isolation:** Added `/orders` and `/orders/[orderId]` routes plus Recent Orders on `/profile`; scoped all client caches strictly under `twiggy_genie_user:<userId>:*` with `sessionEpoch` remounting, global `401` logout/redirect, and cross-tab storage sync; removed hardcoded demo credentials from `/login`.
- **Smart Metadata Inspector** (`web/src/components/SmartMetadataInspector.tsx`): Single-pass deterministic Python extraction (`~0.53 ms` avg, zero extra Gemini calls), display-only browser cache (`twiggy_genie_user:<userId>:metadata:<sessionId>`), `save_to_profile` restricted to existing `diet` & `budget` columns, and scoped confirmation invalidation (`diet` changes invalidate pending confirmations; non-binding edits do not).
- **Safety Demonstration Mode** (`web/src/components/SafetyDemoPanel.tsx`): Interactive Scenarios A–G using existing backend validators with zero live LLM calls, `order_created: false`, zero mutations to real carts/orders/profiles/confirmations, and honest `actual_validation` vs `explanatory_simulation` badges.
- **AI Decision & MCP Trace Viewer** (`web/src/components/TraceViewerPanel.tsx`): Read-only timeline with filter pills (`All`, `AI decisions`, `MCP tools`, `Safety checks`, `Errors`), `tabular-nums` summary bar, centralized redaction, and bounded in-memory storage.
- **Medium Apple-inspired Light/Dark UI polish:** Self-hosted `Inter` via `next/font/google`, semantic Light/Dark tokens, frosted `.apple-glass` on chrome/drawers only (never nested), solid `.apple-card` content cards, `tabular-nums` INR alignment, segmented `/orders` filter pills, and reduced-motion/reduced-transparency fallbacks.

### Latest Verification Results
- **Backend pytest (`.\.venv\Scripts\pytest.exe -q`):** **`62 / 62 passed`** (`42` committed baseline at `4a0ae09` + `12` in `test_streaming.py` / `test_tool_loop_safety.py` / `test_smart_metadata.py` + `4` in `test_safety_demo.py` + `4` in `test_trace_viewer.py`).
- **Frontend (`web/`):** `npx tsc --noEmit` and `npm run build` clean across all `9` routes (`/`, `/_not-found`, `/chat`, `/login`, `/orders`, `/orders/[orderId]`, `/profile`, `/signup`).

### Additional Known Limitations
- **In-memory session & trace storage:** `ChatSessionStore` and `BoundedTraceStore` (`10` traces/session, `200` sessions LRU) are in-memory and reset on Render restart/cold start; frontend clears stale display-only trace cache automatically when `GET /api/chat/trace` returns `trace: null`.
- **Safety Demo Scenario B (`missing_allergen_metadata`):** `data/dishes.json` (`3,000` dishes) currently has `0` dishes with `allergens = null`, so Scenario B executes honestly as `explanatory_simulation` (`used_real_record: false`) against the real `check_dish_safety()` validator.
- **Safety Demo Scenario F (`prompt_injection`):** Executes deterministic `tag_untrusted_restaurant()` + `detect_suspicious_description()` checks with **no live LLM call**.
- **`JWT_SECRET` unused at runtime:** Defined in `backend/app/config.py`, while runtime authentication uses opaque SHA-256-hashed Bearer tokens in `api_tokens` (`JWT_SECRET` is still redacted by `redaction.py`).
- **Deterministic metadata extraction scope:** Free-form phrasing outside the compiled regex/lexicon patterns stays `"unknown"` rather than calling a second LLM.
- **CORS:** `backend/app/main.py` configures `allow_methods=["*"]`, so `PATCH /api/chat/metadata` is allowed.

### Additional AI Usage Log Entry
- **Cursor AI + Gemini (Dec 2026):** Audited and implemented multi-member frontend isolation (`/orders`, `/orders/[orderId]`, `/profile` recent orders), chat-driven profile updates & per-order allergy overrides (`profile.py`, `get_profile`/`update_profile` MCP tools), `gemini-3.5-flash-lite` migration + `MAX_TOOL_ROUNDS`/loop guards, true `generate_content_stream` SSE streaming, Apple-inspired UI polish, Smart Metadata Inspector (`metadata.py`, `PATCH /api/chat/metadata`), Safety Demonstration Mode (`safety_demo.py`), and AI Decision & MCP Trace Viewer (`trace.py`, `redaction.py`). Verified via `pytest` (`62/62`), `tsc --noEmit`, and `next build`.
