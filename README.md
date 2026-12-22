# Twiggy Genie

AI-powered food ordering assistant built on **FastAPI**, **PostgreSQL (Neon)**, **FastMCP**, **Gemini / Groq**, and **Next.js**.

Every commerce action runs through a Bearer-authenticated `/mcp` server backed by shared service-layer guardrails (strict diet & allergen enforcement, closed-restaurant blocking, single-use confirmation binding, high-value/budget acknowledgements, idempotent order placement, and prompt-injection defenses).

---

## Live URLs (Deploy Placeholders)

| Surface | URL |
| --- | --- |
| Frontend (Vercel) | `https://<your-vercel-app>.vercel.app` |
| Backend API (Render / Railway / Fly.io) | `https://<your-backend-service>.onrender.com` |
| Health Check | `https://<your-backend-service>.onrender.com/health` |
| Remote MCP Endpoint | `https://<your-backend-service>.onrender.com/mcp` |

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
