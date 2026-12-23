from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.agent.genie import GenieAgent
from app.agent.mcp_client import MCPClientBridge
from app.config import settings
from app.database import get_db
from app.mcp_server.server import mcp_lifespan, mount_mcp
from app.middleware import RateLimitMiddleware, StructuredLoggingMiddleware
from app.routes.auth import router as auth_router
from app.routes.chat import router as chat_router
from app.routes.chat import set_genie_agent
from app.routes.commerce import router as commerce_router
from app.routes.safety_demo import router as safety_demo_router

APP_VERSION = "0.6.0"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    async with mcp_lifespan():
        yield


app = FastAPI(title="Twiggy Genie API", version=APP_VERSION, lifespan=lifespan)

# Starlette executes middleware in LIFO order (last added = outermost).
# Keep CORSMiddleware outside RateLimitMiddleware so 429/503 responses include CORS headers.
app.add_middleware(RateLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.resolved_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(StructuredLoggingMiddleware)


@app.exception_handler(OperationalError)
async def db_operational_error_handler(_request: Request, _exc: OperationalError):
    return JSONResponse(
        status_code=503,
        content={
            "error": "database_unavailable",
            "detail": (
                "Database is temporarily unreachable (connection or DNS failure). "
                "Check network/DNS connectivity to Neon and retry."
            ),
        },
    )

app.include_router(auth_router)
app.include_router(commerce_router)
app.include_router(chat_router)
app.include_router(safety_demo_router)
mount_mcp(app)
set_genie_agent(GenieAgent(mcp_client=MCPClientBridge(asgi_app=app, base_url=settings.mcp_base_url)))


@app.get("/health")
def health(db: Session = Depends(get_db)):
    base = {
        "phase": "6",
        "version": APP_VERSION,
        "llm_provider": settings.llm_provider,
    }
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        return JSONResponse(
            status_code=503,
            content={"status": "error", "db": "unavailable", **base},
        )
    return {"status": "ok", "db": "ok", **base}
