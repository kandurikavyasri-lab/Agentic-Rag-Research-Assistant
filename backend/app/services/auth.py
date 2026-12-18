from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import smtplib
import threading
import time
import uuid
from datetime import datetime, timezone
from email.message import EmailMessage
from typing import Any
from urllib.parse import urlencode

import httpx
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

from ..config import Settings, get_settings
from . import db as sql_db

SESSION_COOKIE = "agent_rag_session"
CSRF_COOKIE = "agent_rag_csrf"
OAUTH_STATE_COOKIE = "agent_rag_oauth_state"

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
_hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
# Used so unknown-user logins take a comparable amount of time.
_DUMMY_HASH = _hasher.hash("not-a-real-password-9f3a7c2b")

# In-process caches. A Render free service runs a single worker, so these remove
# most TiDB round trips from ordinary requests without any extra infrastructure.
_RATE_LOCK = threading.Lock()
_RATE_BUCKETS: dict[str, tuple[int, int]] = {}
_SESSION_CACHE: dict[str, tuple[float, str, dict | None]] = {}
_USER_CACHE: dict[str, tuple[float, dict]] = {}
_SESSION_CACHE_TTL = 60.0
_USER_CACHE_TTL = 300.0


class AuthError(Exception):
    def __init__(self, message: str, status_code: int = 400, code: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


def utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def normalize_email(value: str) -> str:
    return value.strip().lower()


def valid_email(value: str) -> bool:
    return bool(value) and len(value) <= 320 and _EMAIL_RE.fullmatch(value) is not None


def validate_password(password: str) -> None:
    if not isinstance(password, str) or len(password) < 12:
        raise AuthError("Use at least 12 characters for your password.")
    if len(password) > 200:
        raise AuthError("That password is too long.")
    classes = sum(
        bool(re.search(pattern, password))
        for pattern in (r"[a-z]", r"[A-Z]", r"[0-9]", r"[^A-Za-z0-9]")
    )
    if classes < 3:
        raise AuthError("Include upper case, lower case, a number or a symbol in your password.")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, stored: str | None) -> bool:
    try:
        return _hasher.verify(stored or _DUMMY_HASH, password)
    except (VerifyMismatchError, InvalidHashError, ValueError):
        return False


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _one(query: str, params: tuple = ()) -> dict | None:
    connection = sql_db.connection()
    try:
        cursor = connection.cursor(dictionary=True)
        try:
            cursor.execute(query, params)
            return cursor.fetchone()
        finally:
            cursor.close()
    finally:
        connection.close()


def _all(query: str, params: tuple = ()) -> list[dict]:
    connection = sql_db.connection()
    try:
        cursor = connection.cursor(dictionary=True)
        try:
            cursor.execute(query, params)
            return cursor.fetchall()
        finally:
            cursor.close()
    finally:
        connection.close()


def _exec(query: str, params: tuple = ()) -> int:
    connection = sql_db.connection()
    try:
        cursor = connection.cursor()
        try:
            cursor.execute(query, params)
            connection.commit()
            return cursor.rowcount
        finally:
            cursor.close()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def _user(row: dict | None) -> dict | None:
    if row is None:
        return None
    return {
        "id": str(row["id"]),
        "email": str(row["email"]),
        "name": str(row.get("name") or ""),
        "emailVerified": bool(row.get("email_verified")),
        "status": str(row.get("status") or "active"),
        "isLegacy": bool(row.get("is_legacy")),
        "hasPassword": bool(row.get("password_hash")),
        "createdAt": str(row.get("created_at") or ""),
    }


def get_user(user_id: str | None) -> dict | None:
    if not user_id:
        return None
    return _user(_one("SELECT * FROM users WHERE id = %s", (user_id,)))


def memory_rate_limit(bucket: str, limit: int, window_seconds: int) -> None:
    """Fast in-process fixed-window limiter (no database round trip)."""
    limit = max(1, int(limit))
    window = max(1, int(window_seconds))
    now = int(time.time())
    start = (now // window) * window
    key = bucket[:255]
    with _RATE_LOCK:
        if len(_RATE_BUCKETS) > 10000:
            for name, (window_start, _) in list(_RATE_BUCKETS.items()):
                if window_start + window <= now:
                    _RATE_BUCKETS.pop(name, None)
        previous_start, hits = _RATE_BUCKETS.get(key, (start, 0))
        hits = hits + 1 if previous_start == start else 1
        _RATE_BUCKETS[key] = (start, hits)
    if hits > limit:
        raise AuthError("Too many attempts. Please wait a moment and try again.", status_code=429)


def clear_auth_caches() -> None:
    """Tests use this between cases; a server restart also starts empty."""
    with _RATE_LOCK:
        _RATE_BUCKETS.clear()
    _SESSION_CACHE.clear()
    _USER_CACHE.clear()


def _invalidate_user(user_id: str) -> None:
    _USER_CACHE.pop(user_id, None)
    for key, (_, cached_user_id, _) in list(_SESSION_CACHE.items()):
        if cached_user_id == user_id:
            _SESSION_CACHE.pop(key, None)


def _cached_user(user_id: str) -> dict | None:
    now = time.monotonic()
    cached = _USER_CACHE.get(user_id)
    if cached is not None and now - cached[0] < _USER_CACHE_TTL:
        return cached[1]
    user = get_user(user_id)
    if user is not None:
        _USER_CACHE[user_id] = (now, user)
    return user


def get_auth_user_by_email(email: str) -> tuple[dict | None, str | None]:
    """Fetch public user fields and password hash in one database query."""
    row = _one("SELECT * FROM users WHERE email_normalized = %s", (normalize_email(email),))
    return _user(row), str(row["password_hash"]) if row and row.get("password_hash") else None


def current_user(request) -> dict | None:
    return getattr(request.state, "user", None)


def current_user_id(request) -> str:
    user = current_user(request)
    return str(user["id"]) if user else ""


def get_user_by_email(email: str) -> dict | None:
    return _user(_one("SELECT * FROM users WHERE email_normalized = %s", (normalize_email(email),)))


def get_user_by_google_sub(sub: str) -> dict | None:
    return _user(_one("SELECT * FROM users WHERE google_sub = %s", (sub,)))


def create_user(
    email: str,
    password: str | None,
    name: str,
    *,
    email_verified: bool = False,
    google_sub: str | None = None,
) -> dict:
    normalized = normalize_email(email)
    if not valid_email(normalized):
        raise AuthError("Enter a valid email address.")
    if password is not None:
        validate_password(password)
    if get_user_by_email(normalized) is not None:
        raise AuthError("An account with that email already exists.", status_code=409)

    user_id = str(uuid.uuid4())
    clean_name = re.sub(r"\s+", " ", name or "").strip()[:160] or normalized.split("@")[0]
    try:
        _exec(
            """INSERT INTO users
                 (id, email, email_normalized, password_hash, name, email_verified,
                  status, is_legacy, google_sub, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, 'active', 0, %s, %s)""",
            (
                user_id,
                normalized,
                normalized,
                hash_password(password) if password else None,
                clean_name,
                1 if email_verified else 0,
                google_sub,
                utc_iso(),
            ),
        )
    except Exception as exc:
        if "uq_users_email" in str(exc).lower() or "duplicate" in str(exc).lower():
            raise AuthError("An account with that email already exists.", status_code=409) from exc
        raise
    return {
        "id": user_id,
        "email": normalized,
        "name": clean_name,
        "emailVerified": bool(email_verified),
        "status": "active",
        "isLegacy": False,
        "hasPassword": password is not None,
        "createdAt": utc_iso(),
    }


def link_google_sub(user_id: str, sub: str) -> None:
    _exec("UPDATE users SET google_sub = %s WHERE id = %s AND google_sub IS NULL", (sub, user_id))


def google_user(email: str, sub: str, name: str) -> tuple[dict, bool]:
    """Find or create a user after a verified Google ID token."""
    normalized = normalize_email(email)
    if not valid_email(normalized):
        raise AuthError("Google did not return a valid email address.", status_code=400)

    existing = get_user_by_google_sub(sub) or get_user_by_email(normalized)
    if existing is not None:
        if existing["isLegacy"] or existing["status"] != "active":
            raise AuthError("This account is not available.", status_code=403)
        # Safe no-op when this Google identity is already linked.
        link_google_sub(existing["id"], sub)
        return get_user(existing["id"]) or existing, False  # type: ignore[return-value]
    return create_user(normalized, None, name, email_verified=True, google_sub=sub), True


def set_user_status(user_id: str, status: str) -> None:
    _exec("UPDATE users SET status = %s WHERE id = %s", (status, user_id))
    _invalidate_user(user_id)


def mark_email_verified(user_id: str) -> None:
    _exec("UPDATE users SET email_verified = 1 WHERE id = %s", (user_id,))
    _invalidate_user(user_id)


def set_password(user_id: str, password: str) -> None:
    validate_password(password)
    _exec("UPDATE users SET password_hash = %s WHERE id = %s", (hash_password(password), user_id))
    _invalidate_user(user_id)


def update_user_name(user_id: str, name: str) -> dict:
    clean = str(name or "").strip()
    if len(clean) < 2:
        raise AuthError("Name must be at least 2 characters.", status_code=400)
    if len(clean) > 120:
        raise AuthError("Name is too long.", status_code=400)
    _exec("UPDATE users SET name = %s WHERE id = %s", (clean, user_id))
    _invalidate_user(user_id)
    user = get_user(user_id)
    if not user:
        raise AuthError("Account not found.", status_code=404)
    return user


def change_password(user_id: str, current_password: str, new_password: str) -> None:
    row = _one(
        "SELECT id, password_hash, auth_provider FROM users WHERE id = %s LIMIT 1",
        (user_id,),
    )
    if not row:
        raise AuthError("Account not found.", status_code=404)

    stored = row.get("password_hash")
    provider = str(row.get("auth_provider") or "local")
    if not stored:
        if provider == "google":
            raise AuthError(
                "This account uses Google sign-in and does not have a local password yet. Use password reset to set one.",
                status_code=400,
            )
        raise AuthError("Current password is incorrect.", status_code=400)

    if not verify_password(str(current_password or ""), str(stored)):
        raise AuthError("Current password is incorrect.", status_code=400)
    if str(current_password or "") == str(new_password or ""):
        raise AuthError("New password must be different from the current password.", status_code=400)

    set_password(user_id, str(new_password or ""))


def touch_login(user_id: str) -> None:
    _exec("UPDATE users SET last_login_at = %s WHERE id = %s", (utc_iso(), user_id))


def create_session(user_id: str, ip: str = "", user_agent: str = "", settings: Settings | None = None) -> str:
    settings = settings or get_settings()
    token = new_token()
    now = int(time.time())
    ttl = max(3600, settings.session_ttl_hours * 3600)
    _exec(
        """INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, ip, user_agent, revoked)
           VALUES (%s, %s, %s, %s, %s, %s, %s, 0)""",
        (token_hash(token), user_id, now, now + ttl, now, ip[:64], user_agent[:512]),
    )
    return token


def get_session(token: str | None, settings: Settings | None = None) -> dict | None:
    if not token or len(token) > 256:
        return None
    settings = settings or get_settings()
    key = token_hash(token)
    now_mono = time.monotonic()
    cached = _SESSION_CACHE.get(key)
    if cached is not None and now_mono - cached[0] < _SESSION_CACHE_TTL:
        return cached[2]

    row = _one(
        "SELECT * FROM sessions WHERE token_hash = %s AND revoked = 0 AND expires_at > %s",
        (key, int(time.time())),
    )
    if row is None:
        _SESSION_CACHE[key] = (now_mono, "", None)
        return None
    now = int(time.time())
    idle = max(60, settings.session_idle_timeout_minutes * 60)
    if now - int(row["last_seen_at"] or 0) > idle:
        revoke_session(token)
        return None
    # Only write when the timestamp is actually stale; a page load fires many
    # API calls and every one used to update this row in TiDB.
    if now - int(row["last_seen_at"] or 0) >= 60:
        _exec("UPDATE sessions SET last_seen_at = %s WHERE token_hash = %s", (now, key))
    user_id = str(row["user_id"])
    user = _cached_user(user_id)
    _SESSION_CACHE[key] = (now_mono, user_id, user)
    return user


def revoke_session(token: str | None) -> None:
    if token:
        key = token_hash(token)
        _exec("UPDATE sessions SET revoked = 1 WHERE token_hash = %s", (key,))
        _SESSION_CACHE.pop(key, None)


def revoke_all_sessions(user_id: str) -> None:
    _exec("UPDATE sessions SET revoked = 1 WHERE user_id = %s", (user_id,))
    for key, (_, cached_user_id, _) in list(_SESSION_CACHE.items()):
        if cached_user_id == user_id:
            _SESSION_CACHE.pop(key, None)


def purge_expired() -> None:
    now = int(time.time())
    _exec("DELETE FROM sessions WHERE expires_at <= %s", (now,))
    _exec("DELETE FROM auth_tokens WHERE expires_at <= %s OR used_at IS NOT NULL", (now,))
    _exec("DELETE FROM rate_counters WHERE window_start < %s", (now - 86400,))
    _SESSION_CACHE.clear()
    _USER_CACHE.clear()


def create_auth_token(user_id: str, kind: str, settings: Settings | None = None) -> str:
    settings = settings or get_settings()
    token = new_token()
    now = int(time.time())
    ttl = (
        settings.verification_ttl_hours * 3600
        if kind == "verify"
        else settings.reset_ttl_minutes * 60
    )
    _exec(
        """INSERT INTO auth_tokens (id, user_id, kind, token_hash, created_at, expires_at, used_at)
           VALUES (%s, %s, %s, %s, %s, %s, NULL)""",
        (str(uuid.uuid4()), user_id, kind, token_hash(token), now, now + max(60, ttl)),
    )
    return token


def consume_auth_token(token: str, kind: str) -> str | None:
    if not token or len(token) > 256:
        return None
    row = _one(
        """SELECT * FROM auth_tokens
            WHERE token_hash = %s AND kind = %s AND used_at IS NULL AND expires_at > %s""",
        (token_hash(token), kind, int(time.time())),
    )
    if row is None:
        return None
    _exec("UPDATE auth_tokens SET used_at = %s WHERE id = %s", (int(time.time()), row["id"]))
    return str(row["user_id"])


def delete_auth_tokens(user_id: str, kind: str) -> None:
    _exec("DELETE FROM auth_tokens WHERE user_id = %s AND kind = %s", (user_id, kind))


def rate_limit(bucket: str, limit: int, window_seconds: int) -> None:
    """Fixed-window DB rate limiter. Shared across workers and restarts."""
    limit = max(1, int(limit))
    window = max(1, int(window_seconds))
    now = int(time.time())
    start = (now // window) * window
    key = bucket[:255]
    _exec(
        """INSERT INTO rate_counters (bucket, window_start, hits) VALUES (%s, %s, 1)
           ON DUPLICATE KEY UPDATE
             hits = IF(window_start = VALUES(window_start), hits + 1, 1),
             window_start = IF(window_start = VALUES(window_start), window_start, VALUES(window_start))""",
        (key, start),
    )
    row = _one("SELECT hits FROM rate_counters WHERE bucket = %s", (key,))
    if row and int(row["hits"]) > limit:
        raise AuthError("Too many attempts. Please wait a moment and try again.", status_code=429)


def audit(
    user_id: str | None,
    action: str,
    detail: dict | None = None,
    ip: str = "",
    user_agent: str = "",
) -> None:
    # Auditing must never add latency to a login or page load. Write it in a
    # background thread; a lost audit row is preferable to a slow sign-in.
    values = (
        user_id,
        action[:80],
        json.dumps(detail or {}, ensure_ascii=False) if detail else None,
        ip[:64],
        user_agent[:512],
        utc_iso(),
    )

    def write() -> None:
        try:
            _exec(
                """INSERT INTO audit_logs (user_id, action, detail, ip, user_agent, created_at)
                   VALUES (%s, %s, %s, %s, %s, %s)""",
                values,
            )
        except Exception:
            pass

    threading.Thread(target=write, daemon=True).start()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _unb64(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _secret(settings: Settings | None = None) -> bytes:
    return (settings or get_settings()).auth_secret.encode("utf-8")


def sign_csrf_token(token: str, settings: Settings | None = None) -> str:
    signature = hmac.new(_secret(settings), token.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{token}.{signature}"


def verify_csrf_token(value: str | None, settings: Settings | None = None) -> str | None:
    if not value or "." not in value:
        return None
    token, signature = value.rsplit(".", 1)
    expected = hmac.new(_secret(settings), token.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature, expected):
        return None
    return token


def sign_state(payload: dict, settings: Settings | None = None) -> str:
    body = _b64(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signature = hmac.new(_secret(settings), body.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{body}.{signature}"


def verify_state(value: str | None, settings: Settings | None = None) -> dict | None:
    if not value or "." not in value:
        return None
    body, signature = value.rsplit(".", 1)
    expected = hmac.new(_secret(settings), body.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature, expected):
        return None
    try:
        payload = json.loads(_unb64(body))
    except (ValueError, TypeError):
        return None
    return payload if isinstance(payload, dict) else None


def _send_email(to: str, subject: str, body: str, settings: Settings) -> None:
    if not settings.smtp_enabled:
        return
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as client:
        if settings.smtp_use_tls:
            client.starttls()
        if settings.smtp_user:
            client.login(settings.smtp_user, settings.smtp_password)
        client.send_message(message)


def send_verification_email(email: str, token: str, settings: Settings | None = None) -> None:
    settings = settings or get_settings()
    link = f"{settings.public_base_url.rstrip('/')}/verify-email?token={token}"
    _send_email(
        email,
        "Verify your Agent RAG email",
        f"Verify your email address by opening this link:\n\n{link}\n\n"
        "The link expires soon. If you did not create this account, ignore this message.",
        settings,
    )


def send_reset_email(email: str, token: str, settings: Settings | None = None) -> None:
    settings = settings or get_settings()
    link = f"{settings.public_base_url.rstrip('/')}/reset-password?token={token}"
    _send_email(
        email,
        "Reset your Agent RAG password",
        f"Reset your password by opening this link:\n\n{link}\n\n"
        "The link expires soon. If you did not request it, ignore this message.",
        settings,
    )


def google_auth_url(state: str, settings: Settings | None = None) -> str:
    settings = settings or get_settings()
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": f"{settings.api_base_url.rstrip('/')}/api/auth/google/callback",
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "access_type": "online",
        "prompt": "select_account",
    }
    return "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(params)


def verify_google_code(code: str, settings: Settings | None = None) -> dict[str, Any]:
    """Exchange an OAuth code and verify the returned Google ID token."""
    settings = settings or get_settings()
    if not settings.google_enabled:
        raise AuthError("Google sign-in is not configured.", status_code=503)
    try:
        token_response = httpx.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": f"{settings.api_base_url.rstrip('/')}/api/auth/google/callback",
                "grant_type": "authorization_code",
            },
            timeout=15,
        )
        payload = token_response.json()
        id_token = payload.get("id_token")
        if not id_token or token_response.status_code >= 400:
            raise AuthError("Google sign-in failed. Please try again.", status_code=401)

        try:
            from google.auth.transport import requests as google_requests
            from google.oauth2 import id_token as google_id_token

            info = google_id_token.verify_oauth2_token(
                id_token, google_requests.Request(), settings.google_client_id
            )
        except ImportError:
            info = httpx.get(
                "https://oauth2.googleapis.com/tokeninfo",
                params={"id_token": id_token},
                timeout=15,
            ).json()
            if str(info.get("aud") or "") != settings.google_client_id:
                raise AuthError("Google sign-in token was not intended for this app.", status_code=401)

        if info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
            raise AuthError("Google sign-in token issuer was invalid.", status_code=401)
        if not info.get("email_verified"):
            raise AuthError("A verified Google email is required.", status_code=403)
        return {
            "sub": str(info.get("sub") or ""),
            "email": str(info.get("email") or ""),
            "name": str(info.get("name") or ""),
        }
    except AuthError:
        raise
    except Exception as exc:
        raise AuthError("Google sign-in could not be completed.", status_code=401) from exc
