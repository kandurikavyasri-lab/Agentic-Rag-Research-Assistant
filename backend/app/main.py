from __future__ import annotations

import hmac
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import auth, chat, chats, documents, models, status
from .config import get_settings
from .services import auth as auth_service
from .services import db as sql_db
from .services.documents import DocumentStore
from .services.vectorstore import get_vector_store

PUBLIC_PATHS = {
    "/api/health",
    "/api/models",
    "/api/auth/csrf",
    "/api/auth/config",
    "/api/auth/me",
    "/api/auth/register",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/verify-email",
    "/api/auth/reset/request",
    "/api/auth/reset/confirm",
    "/api/auth/google/start",
    "/api/auth/google/callback",
}
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
}


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "")[:64]


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Runs before the first request so rate limiting and auth tables exist even
    # when the very first call is an unauthenticated health check.
    sql_db.initialize()
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Agent RAG API",
        version="1.1.0",
        description="Multi-user research assistant with page-level citations and per-user isolation.",
        lifespan=lifespan,
    )

    if settings.allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.allowed_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=["X-CSRF-Token"],
        )

    @app.middleware("http")
    async def security_middleware(request: Request, call_next):
        path = request.url.path
        method = request.method.upper()

        if not path.startswith("/api/") or method == "OPTIONS":
            response = await call_next(request)
            for key, value in SECURITY_HEADERS.items():
                response.headers.setdefault(key, value)
            return response

        cookie_value = request.cookies.get(auth_service.CSRF_COOKIE)
        csrf_token = auth_service.verify_csrf_token(cookie_value)
        new_csrf_cookie: str | None = None
        if csrf_token is None:
            if method in UNSAFE_METHODS:
                return JSONResponse(
                    {"error": "CSRF token missing or invalid. Refresh the page and try again."},
                    status_code=403,
                    headers=SECURITY_HEADERS,
                )
            csrf_token = auth_service.new_token()
            new_csrf_cookie = auth_service.sign_csrf_token(csrf_token)

        if method in UNSAFE_METHODS:
            supplied = request.headers.get("X-CSRF-Token", "")
            if not supplied or not hmac.compare_digest(supplied, csrf_token):
                return JSONResponse(
                    {"error": "CSRF token check failed. Refresh the page and try again."},
                    status_code=403,
                    headers=SECURITY_HEADERS,
                )

        session_token = request.cookies.get(auth_service.SESSION_COOKIE)
        user = auth_service.get_session(session_token)
        request.state.user = user
        request.state.session_token = session_token
        request.state.csrf_token = csrf_token

        if path not in PUBLIC_PATHS and user is None:
            return JSONResponse(
                {"error": "Please sign in to continue."},
                status_code=401,
                headers=SECURITY_HEADERS,
            )
        if (
            user is not None
            and settings.require_email_verification
            and not user["emailVerified"]
            and not path.startswith("/api/auth/")
            and path not in {"/api/health", "/api/models"}
        ):
            return JSONResponse(
                {
                    "error": "Verify your email address before using the workspace.",
                    "code": "verify_email",
                },
                status_code=403,
                headers=SECURITY_HEADERS,
            )

        try:
            identity = user["id"] if user else f"ip:{_client_ip(request)}"
            auth_service.rate_limit(
                f"api:{identity}", settings.api_rate_limit, settings.api_rate_window_seconds
            )
        except auth_service.AuthError as exc:
            return JSONResponse(
                {"error": exc.message}, status_code=exc.status_code, headers=SECURITY_HEADERS
            )

        response = await call_next(request)
        for key, value in SECURITY_HEADERS.items():
            response.headers.setdefault(key, value)
        if path.startswith("/api/auth/") or path == "/api/auth/csrf":
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
            response.headers["Pragma"] = "no-cache"
        if new_csrf_cookie is not None:
            response.set_cookie(
                auth_service.CSRF_COOKIE,
                new_csrf_cookie,
                max_age=max(3600, settings.session_ttl_hours * 3600),
                httponly=False,
                path="/",
                secure=settings.cookie_secure,
                # Cross-site frontend/backend deployments need SameSite=None; Secure.
                samesite="none" if settings.cookie_secure else "lax",
                **({"domain": settings.cookie_domain} if settings.cookie_domain else {}),
            )
        return response

    app.include_router(auth.router)
    app.include_router(status.router)
    app.include_router(models.router)
    app.include_router(documents.router)
    app.include_router(chats.router)
    app.include_router(chat.router)

    @app.get("/api/health")
    def health() -> dict:
        return {
            "status": "ok",
            "time": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "mode": "llm" if settings.llm_enabled else "demo",
            "embeddingModel": get_vector_store(settings).embeddings.model_id,
        }

    return app


app = create_app()
