from __future__ import annotations

import pytest

from app.config import get_settings
from app.services import auth as auth_service
from app.services import models_catalog
from app.services.auth import AuthError, clear_auth_caches


def test_memory_rate_limit_does_not_use_database(monkeypatch) -> None:
    clear_auth_caches()

    def explode():  # type: ignore[no-untyped-def]
        raise AssertionError("Rate limiting must not query the database")

    monkeypatch.setattr(auth_service.sql_db, "connection", explode)

    for _ in range(3):
        auth_service.memory_rate_limit("test:fast", 3, 60)
    with pytest.raises(AuthError) as exc:
        auth_service.memory_rate_limit("test:fast", 3, 60)
    assert exc.value.status_code == 429
    clear_auth_caches()


def test_session_cache_serves_repeated_calls_from_memory(monkeypatch) -> None:
    clear_auth_caches()
    calls: list[str] = []

    def fake_one(query: str, params: tuple = ()) -> dict | None:  # type: ignore[no-untyped-def]
        calls.append(query)
        return {
            "token_hash": "abc",
            "user_id": "user-1",
            "last_seen_at": 9999999999,
            "revoked": 0,
            "expires_at": 9999999999,
        }

    monkeypatch.setattr(auth_service, "_one", fake_one)
    monkeypatch.setattr(auth_service, "_cached_user", lambda _: {"id": "user-1"})

    first = auth_service.get_session("token")
    second = auth_service.get_session("token")
    assert first == second == {"id": "user-1"}
    assert len(calls) == 1
    clear_auth_caches()


@pytest.mark.asyncio
async def test_models_catalog_is_cached(monkeypatch) -> None:
    models_catalog.clear_models_cache()
    calls: list[int] = []

    async def fake_fetch() -> list:  # type: ignore[no-untyped-def]
        calls.append(1)
        return []

    monkeypatch.setattr(models_catalog, "fetch_openrouter_free_models", fake_fetch)
    settings = get_settings()
    first = await models_catalog.list_free_models(settings)
    second = await models_catalog.list_free_models(settings)
    assert first == second
    assert len(calls) == 1
    models_catalog.clear_models_cache()
