from __future__ import annotations

import os
import uuid

from fastapi.testclient import TestClient

# Keep backend tests away from the development/production database.
# Override AGENT_RAG_TEST_MYSQL_DATABASE if you want a different test DB.
os.environ.setdefault("MYSQL_HOST", "127.0.0.1")
os.environ.setdefault("MYSQL_PORT", "3306")
os.environ.setdefault("MYSQL_USER", "root")
os.environ.setdefault("MYSQL_PASSWORD", "root")
os.environ["MYSQL_DATABASE"] = os.getenv("AGENT_RAG_TEST_MYSQL_DATABASE", "agent_rag_test")
os.environ.setdefault("AUTH_SECRET", "test-only-auth-secret-not-for-production")

TEST_PASSWORD = "TestPassw0rd!2026"


class AuthTestClient(TestClient):
    """TestClient that always sends the CSRF header on unsafe requests."""

    csrf_token: str = ""
    user_id: str = ""
    email: str = ""

    def request(self, method: str, url: str, **kwargs):
        if method.upper() in {"POST", "PUT", "PATCH", "DELETE"}:
            headers = dict(kwargs.pop("headers", None) or {})
            headers.setdefault("X-CSRF-Token", self.csrf_token)
            kwargs["headers"] = headers
        return super().request(method, url, **kwargs)


def authenticated_client() -> AuthTestClient:
    from app.main import create_app

    client = AuthTestClient(create_app())
    response = client.get("/api/auth/csrf")
    client.csrf_token = response.json()["csrfToken"]
    client.email = f"test-{uuid.uuid4().hex[:12]}@example.test"
    registered = client.post(
        "/api/auth/register",
        json={"email": client.email, "password": TEST_PASSWORD, "name": "Test User"},
    )
    if registered.status_code == 201:
        client.user_id = registered.json()["user"]["id"]
    else:
        logged_in = client.post(
            "/api/auth/login", json={"email": client.email, "password": TEST_PASSWORD}
        )
        assert logged_in.status_code == 200, logged_in.text
        client.user_id = logged_in.json()["user"]["id"]
    return client
