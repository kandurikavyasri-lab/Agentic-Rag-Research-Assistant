from __future__ import annotations

import secrets
import time
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

from ..config import get_settings
from ..services import auth as auth_service
from ..services.auth import AuthError

router = APIRouter(tags=["auth"])


def _client_info(request: Request) -> tuple[str, str]:
    ip = request.client.host if request.client else ""
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        ip = forwarded.split(",")[0].strip()
    return ip[:64], request.headers.get("user-agent", "")[:512]


def _cookie_args() -> dict[str, Any]:
    settings = get_settings()
    return {
        "path": "/",
        "secure": settings.cookie_secure,
        # Cross-site frontend/backend deployments (Cloudflare Pages + Render) need
        # SameSite=None; Secure. Local HTTP dev uses Lax.
        "samesite": "none" if settings.cookie_secure else "lax",
        **({"domain": settings.cookie_domain} if settings.cookie_domain else {}),
    }


def _set_session(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        auth_service.SESSION_COOKIE,
        token,
        max_age=max(3600, settings.session_ttl_hours * 3600),
        httponly=True,
        **_cookie_args(),
    )


def _clear_session(response: Response) -> None:
    response.delete_cookie(auth_service.SESSION_COOKIE, **_cookie_args())
    response.delete_cookie(auth_service.OAUTH_STATE_COOKIE, **_cookie_args())


def _error(exc: AuthError) -> JSONResponse:
    body: dict[str, Any] = {"error": exc.message}
    if exc.code:
        body["code"] = exc.code
    return JSONResponse(body, status_code=exc.status_code)


async def _json_body(request: Request) -> dict:
    try:
        payload = await request.json()
    except Exception as exc:
        raise AuthError("Invalid JSON body.") from exc
    return payload if isinstance(payload, dict) else {}


def _auth_rate_limit(request: Request, key: str) -> None:
    settings = get_settings()
    ip, _ = _client_info(request)
    auth_service.memory_rate_limit(f"auth:ip:{ip}", settings.auth_rate_limit, settings.auth_rate_window_seconds)
    auth_service.memory_rate_limit(
        f"auth:{key}:{key}", settings.auth_rate_limit, settings.auth_rate_window_seconds
    )


@router.get("/api/auth/csrf")
def csrf(request: Request) -> dict:
    # The middleware creates and signs the cookie; this endpoint lets the SPA
    # read the raw token so it can send the double-submit header.
    return {"csrfToken": getattr(request.state, "csrf_token", "")}


@router.get("/api/auth/config")
def config() -> dict:
    settings = get_settings()
    return {
        "googleEnabled": settings.google_enabled,
        "passwordEnabled": True,
        "requireEmailVerification": settings.require_email_verification,
    }


@router.get("/api/auth/me")
def me(request: Request) -> JSONResponse:
    user = auth_service.get_session(request.cookies.get(auth_service.SESSION_COOKIE))
    if user is None:
        return JSONResponse({"authenticated": False, "user": None})
    return JSONResponse({"authenticated": True, "user": user})


@router.get("/api/auth/profile")
def profile(request: Request) -> JSONResponse:
    user = auth_service.get_session(request.cookies.get(auth_service.SESSION_COOKIE))
    if user is None:
        return _error(AuthError("Not authenticated.", status_code=401))
    return JSONResponse({"user": user})


@router.patch("/api/auth/profile")
async def update_profile(request: Request) -> JSONResponse:
    user = auth_service.get_session(request.cookies.get(auth_service.SESSION_COOKIE))
    if user is None:
        return _error(AuthError("Not authenticated.", status_code=401))
    payload = await _json_body(request)
    name = str(payload.get("name") or "")
    try:
        updated = auth_service.update_user_name(str(user["id"]), name)
        auth_service.audit(str(user["id"]), "profile_updated", {"name": updated.get("name")}, *_client_info(request))
        return JSONResponse({"ok": True, "user": updated})
    except AuthError as exc:
        return _error(exc)


@router.post("/api/auth/change-password")
async def change_password(request: Request) -> JSONResponse:
    settings = get_settings()
    user = auth_service.get_session(request.cookies.get(auth_service.SESSION_COOKIE))
    if user is None:
        return _error(AuthError("Not authenticated.", status_code=401))

    payload = await _json_body(request)
    current_password = str(payload.get("currentPassword") or "")
    new_password = str(payload.get("newPassword") or "")
    if not current_password or not new_password:
        return _error(AuthError("Current password and new password are required.", status_code=400))

    try:
        auth_service.memory_rate_limit(
            f"auth:pw:{user['id']}",
            settings.auth_rate_limit,
            settings.auth_rate_window_seconds,
        )
        auth_service.change_password(str(user["id"]), current_password, new_password)
        # Keep the current session, but revoke other sessions for safety.
        current_token = request.cookies.get(auth_service.SESSION_COOKIE)
        auth_service.revoke_all_sessions(str(user["id"]))
        session_token = auth_service.create_session(str(user["id"]), *_client_info(request), settings=settings)
        auth_service.audit(str(user["id"]), "password_changed", ip=_client_info(request)[0])
        response = JSONResponse({"ok": True})
        _set_session(response, session_token)
        # Best effort: if old token hash somehow differs, it's already revoked by revoke_all_sessions.
        _ = current_token
        return response
    except AuthError as exc:
        return _error(exc)


@router.post("/api/auth/register")
async def register(request: Request) -> JSONResponse:
    settings = get_settings()
    payload = await _json_body(request)
    email = str(payload.get("email") or "").strip()
    password = payload.get("password")
    name = str(payload.get("name") or "")
    try:
        auth_service.memory_rate_limit(
            f"auth:ip:{_client_info(request)[0]}",
            settings.auth_rate_limit,
            settings.auth_rate_window_seconds,
        )
        auth_service.memory_rate_limit(
            f"auth:reg:{auth_service.normalize_email(email)[:120]}",
            settings.auth_rate_limit,
            settings.auth_rate_window_seconds,
        )
        if not isinstance(password, str):
            raise AuthError("A password is required.")
        user = auth_service.create_user(email, password, name)
        verification_required = settings.require_email_verification and not user["emailVerified"]
        token = ""
        if verification_required:
            token = auth_service.create_auth_token(user["id"], "verify", settings)
            try:
                auth_service.send_verification_email(user["email"], token, settings)
            except Exception:
                pass
        session_token = auth_service.create_session(
            user["id"], *_client_info(request), settings=settings
        )
        auth_service.audit(
            user["id"], "register", {"provider": "password"}, *_client_info(request)
        )
    except AuthError as exc:
        return _error(exc)

    body: dict[str, Any] = {
        "user": user,
        "verificationRequired": verification_required,
    }
    if verification_required and settings.dev_echo_auth_tokens:
        body["devToken"] = token
    response = JSONResponse(body, status_code=201)
    _set_session(response, session_token)
    return response


@router.post("/api/auth/login")
async def login(request: Request) -> JSONResponse:
    settings = get_settings()
    payload = await _json_body(request)
    email = str(payload.get("email") or "").strip()
    password = payload.get("password")
    ip, user_agent = _client_info(request)
    try:
        auth_service.memory_rate_limit(
            f"auth:ip:{ip}", settings.auth_rate_limit, settings.auth_rate_window_seconds
        )
        auth_service.memory_rate_limit(
            f"auth:login:{auth_service.normalize_email(email)[:120]}",
            settings.auth_rate_limit,
            settings.auth_rate_window_seconds,
        )
        if not isinstance(password, str):
            raise AuthError("Invalid email or password.", status_code=401)
        # One query returns both the public user and the stored hash. Unknown
        # users still pay the Argon2 cost so timing does not reveal them.
        user, stored_hash = auth_service.get_auth_user_by_email(email)
        if user is None or not auth_service.verify_password(password, stored_hash):
            auth_service.audit(
                None,
                "login_failed",
                {"email": auth_service.normalize_email(email)[:120]},
                ip,
                user_agent,
            )
            raise AuthError("Invalid email or password.", status_code=401)
        if user["status"] != "active" or user["isLegacy"]:
            raise AuthError("This account is not available.", status_code=403)
        if settings.require_email_verification and not user["emailVerified"]:
            raise AuthError("Verify your email before signing in.", status_code=403, code="verify_email")
        session_token = auth_service.create_session(user["id"], ip, user_agent, settings)
        auth_service.audit(user["id"], "login", {"provider": "password"}, ip, user_agent)
    except AuthError as exc:
        return _error(exc)

    response = JSONResponse({"user": user})
    _set_session(response, session_token)
    return response


@router.post("/api/auth/logout")
def logout(request: Request) -> JSONResponse:
    token = request.cookies.get(auth_service.SESSION_COOKIE)
    user = auth_service.get_session(token)
    auth_service.revoke_session(token)
    auth_service.audit(user["id"] if user else None, "logout", ip=_client_info(request)[0])
    response = JSONResponse({"ok": True})
    _clear_session(response)
    return response


@router.post("/api/auth/verify-email")
async def verify_email(request: Request) -> JSONResponse:
    payload = await _json_body(request)
    token = str(payload.get("token") or "")
    user_id = auth_service.consume_auth_token(token, "verify")
    if user_id is None:
        return _error(AuthError("That verification link is invalid or has expired.", status_code=400))
    auth_service.mark_email_verified(user_id)
    auth_service.delete_auth_tokens(user_id, "verify")
    auth_service.audit(user_id, "email_verified", ip=_client_info(request)[0])
    return JSONResponse({"ok": True})


@router.post("/api/auth/reset/request")
async def reset_request(request: Request) -> JSONResponse:
    settings = get_settings()
    payload = await _json_body(request)
    email = str(payload.get("email") or "").strip()
    ip, user_agent = _client_info(request)
    try:
        auth_service.memory_rate_limit(
            f"auth:resetip:{ip}", settings.auth_rate_limit, settings.auth_rate_window_seconds
        )
        auth_service.memory_rate_limit(
            f"auth:reset:{auth_service.normalize_email(email)[:120]}",
            settings.auth_rate_limit,
            settings.auth_rate_window_seconds,
        )
        user = auth_service.get_user_by_email(email)
        if user is not None and not user["isLegacy"]:
            token = auth_service.create_auth_token(user["id"], "reset", settings)
            try:
                auth_service.send_reset_email(user["email"], token, settings)
            except Exception:
                token = ""
            auth_service.audit(user["id"], "reset_requested", ip=ip, user_agent=user_agent)
            if token and settings.dev_echo_auth_tokens:
                return JSONResponse({"ok": True, "devToken": token})
    except AuthError as exc:
        return _error(exc)
    return JSONResponse({"ok": True})


@router.post("/api/auth/reset/confirm")
async def reset_confirm(request: Request) -> JSONResponse:
    payload = await _json_body(request)
    token = str(payload.get("token") or "")
    password = payload.get("password")
    try:
        if not isinstance(password, str):
            raise AuthError("A new password is required.")
        user_id = auth_service.consume_auth_token(token, "reset")
        if user_id is None:
            raise AuthError("That reset link is invalid or has expired.", status_code=400)
        auth_service.set_password(user_id, password)
        auth_service.delete_auth_tokens(user_id, "reset")
        auth_service.revoke_all_sessions(user_id)
        auth_service.audit(user_id, "password_reset", ip=_client_info(request)[0])
    except AuthError as exc:
        return _error(exc)
    return JSONResponse({"ok": True})


@router.get("/api/auth/google/start")
def google_start(request: Request) -> Response:
    settings = get_settings()
    if not settings.google_enabled:
        return JSONResponse({"error": "Google sign-in is not configured."}, status_code=503)
    nonce = secrets.token_urlsafe(24)
    state = auth_service.sign_state({"nonce": nonce, "iat": int(time.time())})
    response = RedirectResponse(auth_service.google_auth_url(state, settings), status_code=302)
    response.set_cookie(
        auth_service.OAUTH_STATE_COOKIE,
        state,
        max_age=600,
        httponly=True,
        **_cookie_args(),
    )
    return response


@router.get("/api/auth/google/callback")
def google_callback(request: Request) -> Response:
    settings = get_settings()
    base = settings.public_base_url.rstrip("/")
    state = request.query_params.get("state") or ""
    cookie_state = request.cookies.get(auth_service.OAUTH_STATE_COOKIE) or ""
    payload = auth_service.verify_state(state)
    try:
        if not payload or not state or state != cookie_state:
            raise AuthError("The sign-in request expired. Please try again.", status_code=400)
        if int(payload.get("iat") or 0) < int(time.time()) - 600:
            raise AuthError("The sign-in request expired. Please try again.", status_code=400)
        code = request.query_params.get("code") or ""
        if not code:
            raise AuthError("Google sign-in was cancelled.", status_code=400)
        info = auth_service.verify_google_code(code, settings)
        user, created = auth_service.google_user(
            info["email"], info["sub"], info["name"]
        )
        ip, user_agent = _client_info(request)
        session_token = auth_service.create_session(user["id"], ip, user_agent, settings)
        auth_service.audit(
            user["id"], "register" if created else "login",
            {"provider": "google"}, ip, user_agent,
        )
    except AuthError as exc:
        response = RedirectResponse(f"{base}/login?error={exc.code or 'google'}", status_code=302)
        response.delete_cookie(auth_service.OAUTH_STATE_COOKIE, **_cookie_args())
        return response

    response = RedirectResponse(f"{base}/?auth=success", status_code=302)
    _set_session(response, session_token)
    response.delete_cookie(auth_service.OAUTH_STATE_COOKIE, **_cookie_args())
    return response
