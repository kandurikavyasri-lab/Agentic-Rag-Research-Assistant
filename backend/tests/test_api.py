from __future__ import annotations

import json
import uuid
from pathlib import Path

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.services import db as sql_db
from app.services.auth import clear_auth_caches
from conftest import TEST_PASSWORD, AuthTestClient, authenticated_client
from app.services.embeddings import clear_embedding_cache
from app.services.language import insufficient_message
from app.services.vectorstore import clear_vector_store_cache


def make_pdf(pages: list[str]) -> bytes:
    document = fitz.open()
    for text in pages:
        page = document.new_page()
        page.insert_text((72, 96), text, fontsize=12)
    data = document.tobytes()
    document.close()
    return data


def _truncate_tables() -> None:
    connection = sql_db.connection()
    try:
        cursor = connection.cursor()
        try:
            cursor.execute("DELETE FROM messages")
            cursor.execute("DELETE FROM chats")
            cursor.execute("DELETE FROM chunks")
            cursor.execute("DELETE FROM documents")
            cursor.execute("DELETE FROM app_meta")
            cursor.execute("DELETE FROM sessions")
            cursor.execute("DELETE FROM auth_tokens")
            cursor.execute("DELETE FROM rate_counters")
            cursor.execute("DELETE FROM audit_logs")
            cursor.execute("DELETE FROM users")
            connection.commit()
        finally:
            cursor.close()
    finally:
        connection.close()


@pytest.fixture()
def data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    directory = tmp_path / "data"
    monkeypatch.setenv("AGENT_RAG_DATA_DIR", str(directory))
    monkeypatch.setenv("AGENT_RAG_EMBEDDING_BACKEND", "hash")
    monkeypatch.setenv("LLM_API_KEY", "")
    monkeypatch.setenv("OPENAI_API_KEY", "")
    monkeypatch.setenv("RELEVANCE_THRESHOLD", "0.45")
    get_settings.cache_clear()
    clear_embedding_cache()
    clear_vector_store_cache()
    clear_auth_caches()
    sql_db.initialize()
    _truncate_tables()
    return directory


@pytest.fixture()
def client(data_dir: Path) -> AuthTestClient:
    return authenticated_client()


def read_sse(response) -> list[dict]:
    events = []
    for line in response.iter_lines():
        if not line:
            continue
        text = line.decode("utf-8") if isinstance(line, bytes) else line
        if text.startswith("data:"):
            events.append(json.loads(text[5:].strip()))
    return events


@pytest.fixture()
def orbit_pdf() -> bytes:
    return make_pdf(
        [
            "ORBIT-42 FIELD MANUAL\nSection 1. Overview of the portable reactor.",
            "The ORBIT-42 engine reaches a maximum speed of 42,000 rpm. "
            "Its cooling loop uses liquid sodium and must be inspected every 500 hours.",
            "Section 3. Safety. Operators must wear a visor while the reactor is running.",
        ]
    )


def upload(client: TestClient, pdf: bytes, name: str = "orbit.pdf"):
    return client.post(
        "/api/documents",
        files={"files": (name, pdf, "application/pdf")},
    )


def test_upload_indexes_document_and_pages(client: TestClient, orbit_pdf: bytes) -> None:
    response = upload(client, orbit_pdf)
    assert response.status_code == 201, response.text
    payload = response.json()
    assert payload["documentCount"] == 1
    doc = payload["docs"][0]
    assert doc["name"] == "orbit.pdf"
    assert doc["pages"] == 3
    assert doc["chunks"] >= 1

    status = client.get("/api/status").json()
    assert status["documentCount"] == 1
    assert status["chunkCount"] == doc["chunks"]
    assert status["mode"] == "demo"

    detail = client.get(f"/api/documents/{doc['id']}").json()
    assert detail["doc"]["id"] == doc["id"]
    assert [page["page"] for page in detail["pages"]] == [1, 2, 3]
    assert "ORBIT-42" in detail["pages"][1]["excerpt"]

    original = client.get(f"/api/documents/{doc['id']}/file")
    assert original.status_code == 200
    assert original.headers["content-type"] == "application/pdf"
    assert original.content.startswith(b"%PDF")


def test_retrieval_returns_page_level_citation(client: TestClient, orbit_pdf: bytes) -> None:
    doc = upload(client, orbit_pdf).json()["docs"][0]

    response = client.post(
        "/api/chat",
        json={"question": "What maximum speed does the ORBIT-42 engine reach?"},
    )
    assert response.status_code == 200
    events = read_sse(response)

    done = next(event for event in events if event["type"] == "done")
    assert done["mode"] == "demo"
    assert done["sources"], "expected at least one cited source"
    assert all(source["docId"] == doc["id"] for source in done["sources"])
    assert any(source["page"] == 2 for source in done["sources"])

    answer = "".join(event.get("text", "") for event in events if event["type"] == "token")
    assert "ORBIT-42" in answer
    assert "p. 2" in answer


def test_unsupported_question_returns_exact_message_and_no_sources(
    client: TestClient, orbit_pdf: bytes
) -> None:
    upload(client, orbit_pdf)

    response = client.post(
        "/api/chat",
        json={"question": "What is the capital of France and who wrote Hamlet?"},
    )
    events = read_sse(response)
    done = next(event for event in events if event["type"] == "done")
    answer = "".join(event.get("text", "") for event in events if event["type"] == "token")

    assert answer == (
        "I could not find sufficient relevant information in your uploaded documents to answer this question."
    )
    assert done["sources"] == []
    source_events = [event for event in events if event["type"] == "sources"]
    assert all(event["sources"] == [] for event in source_events)


def test_chat_without_documents_answers_in_general_mode(client: TestClient) -> None:
    response = client.post("/api/chat", json={"question": "Hello"})
    assert response.status_code == 200
    events = read_sse(response)

    done = next(event for event in events if event["type"] == "done")
    assert done["mode"] == "demo"
    assert done["sources"] == []
    assert not [event for event in events if event["type"] == "error"]

    answer = "".join(event.get("text", "") for event in events if event["type"] == "token")
    assert "Agent RAG" in answer
    assert "chat" in answer.lower()

    non_greeting = client.post(
        "/api/chat",
        json={"question": "Explain photosynthesis in one sentence."},
    )
    assert non_greeting.status_code == 200
    non_greeting_events = read_sse(non_greeting)
    assert not [event for event in non_greeting_events if event["type"] == "error"]
    guidance = "".join(
        event.get("text", "") for event in non_greeting_events if event["type"] == "token"
    )
    assert "free AI model" in guidance
    assert "upload a document" in guidance.lower()


def test_chat_history_persists_and_can_be_managed(client: TestClient, orbit_pdf: bytes) -> None:
    upload(client, orbit_pdf)

    response = client.post("/api/chat", json={"question": "What cools the ORBIT-42 engine?"})
    events = read_sse(response)
    created = next(event for event in events if event["type"] == "chat")
    chat_id = created["chatId"]

    chats = client.get("/api/chats").json()["chats"]
    assert len(chats) == 1
    assert chats[0]["id"] == chat_id
    assert chats[0]["messageCount"] == 2
    assert chats[0]["title"] == "What cools the ORBIT-42 engine?"

    detail = client.get(f"/api/chats/{chat_id}").json()["chat"]
    assert [message["role"] for message in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][1]["sources"]

    renamed = client.patch(f"/api/chats/{chat_id}", json={"title": "Cooling loop"})
    assert renamed.status_code == 200
    assert client.get(f"/api/chats/{chat_id}").json()["chat"]["title"] == "Cooling loop"

    assert client.delete(f"/api/chats/{chat_id}").status_code == 200
    assert client.get(f"/api/chats/{chat_id}").status_code == 404


def test_upload_validation_and_limits(client: TestClient) -> None:
    empty = client.post("/api/documents", files={"files": ("empty.pdf", b"", "application/pdf")})
    assert empty.status_code == 422
    assert "empty" in empty.json()["errors"][0]

    unsupported = client.post("/api/documents", files={"files": ("notes.exe", b"MZ...", "application/octet-stream")})
    assert unsupported.status_code == 422
    assert "unsupported file type" in unsupported.json()["errors"][0]

    scanned = client.post(
        "/api/documents",
        files={"files": ("blank.pdf", make_pdf([""]), "application/pdf")},
    )
    assert scanned.status_code == 422
    assert "no selectable text" in scanned.json()["errors"][0]


def test_multiple_files_upload_in_one_request(client: TestClient) -> None:
    pdf = make_pdf(["The NIMBUS-7 probe carries a spectrometer.", "Its battery lasts 900 days."])
    notes = b"Variables store references to objects.\n\nTheir names should be meaningful."

    response = client.post(
        "/api/documents",
        files=[
            ("files", ("nimbus.pdf", pdf, "application/pdf")),
            ("files", ("notes.txt", notes, "text/plain")),
        ],
    )
    assert response.status_code == 201, response.text
    payload = response.json()
    assert payload["documentCount"] == 2
    assert {doc["name"] for doc in payload["docs"]} == {"nimbus.pdf", "notes.txt"}
    assert payload["errors"] == []

    status = client.get("/api/status").json()
    assert status["documentCount"] == 2
    assert status["pageCount"] == 3
    assert status["chunkCount"] == sum(doc["chunks"] for doc in payload["docs"])


def test_delete_document_removes_chunks_and_file(client: TestClient, orbit_pdf: bytes) -> None:
    doc = upload(client, orbit_pdf).json()["docs"][0]
    assert client.delete(f"/api/documents/{doc['id']}").json()["chunksRemoved"] == doc["chunks"]
    assert client.get("/api/documents").json()["docs"] == []
    assert client.get("/api/status").json()["chunkCount"] == 0
    assert client.get(f"/api/documents/{doc['id']}/file").status_code == 404


def test_multilingual_question_without_evidence_returns_localized_message(
    client: TestClient, orbit_pdf: bytes
) -> None:
    upload(client, orbit_pdf)

    response = client.post(
        "/api/chat",
        json={"question": "గరిష్ఠ వేగం ఎంత?", "language": "te-IN"},
    )
    events = read_sse(response)
    done = next(event for event in events if event["type"] == "done")
    answer = "".join(event.get("text", "") for event in events if event["type"] == "token")

    assert answer == insufficient_message("te-IN")
    assert done["sources"] == []
    assert done["language"] == "te-IN"


def test_legacy_chat_data_is_compatible(client: TestClient) -> None:
    connection = sql_db.connection()
    try:
        cursor = connection.cursor()
        try:
            cursor.execute(
                """INSERT INTO chats (id, user_id, title, created_at, updated_at)
                   VALUES (%s, %s, %s, %s, %s)""",
                (
                    "legacy-chat",
                    client.user_id,
                    "Old research",
                    "2026-10-28T08:10:11.764Z",
                    "2026-10-28T08:12:56.479Z",
                ),
            )
            cursor.execute(
                """INSERT INTO messages
                     (id, chat_id, user_id, role, content, sources, trace, mode, error, created_at)
                   VALUES (%s, %s, %s, %s, %s, NULL, NULL, NULL, 0, %s)""",
                (
                    "m1",
                    "legacy-chat",
                    client.user_id,
                    "user",
                    "Explain variables",
                    "2026-10-28T08:10:11.764Z",
                ),
            )
            connection.commit()
        finally:
            cursor.close()
    finally:
        connection.close()

    chats = client.get("/api/chats").json()["chats"]
    assert chats[0]["id"] == "legacy-chat"
    detail = client.get("/api/chats/legacy-chat").json()["chat"]
    assert detail["messages"][0]["content"] == "Explain variables"


def test_protected_endpoints_require_authentication(data_dir: Path) -> None:
    from app.main import create_app

    anonymous = TestClient(create_app())
    assert anonymous.get("/api/chats").status_code == 401
    assert anonymous.get("/api/documents").status_code == 401
    assert anonymous.get("/api/status").status_code == 401
    assert anonymous.post("/api/chat", json={"question": "hello"}).status_code in (401, 403)
    assert anonymous.get("/api/health").status_code == 200
    assert anonymous.get("/api/auth/me").json()["authenticated"] is False


def test_csrf_header_is_enforced(client: TestClient) -> None:
    bad = client.post(
        "/api/chat",
        json={"question": "hello"},
        headers={"X-CSRF-Token": "wrong-token"},
    )
    assert bad.status_code == 403


def test_register_login_logout_and_password_policy(data_dir: Path) -> None:
    from app.main import create_app

    client = AuthTestClient(create_app())
    client.csrf_token = client.get("/api/auth/csrf").json()["csrfToken"]
    email = f"auth-{uuid.uuid4().hex[:10]}@example.test"

    weak = client.post(
        "/api/auth/register", json={"email": email, "password": "short"}
    )
    assert weak.status_code == 400

    registered = client.post(
        "/api/auth/register",
        json={"email": email, "password": TEST_PASSWORD, "name": "Auth User"},
    )
    assert registered.status_code == 201, registered.text
    assert client.get("/api/auth/me").json()["authenticated"] is True

    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").json()["authenticated"] is False

    wrong = client.post("/api/auth/login", json={"email": email, "password": "WrongPassw0rd!1"})
    assert wrong.status_code == 401

    good = client.post("/api/auth/login", json={"email": email, "password": TEST_PASSWORD})
    assert good.status_code == 200, good.text
    assert client.get("/api/auth/me").json()["user"]["email"] == email


def test_one_user_cannot_see_another_users_data(client: AuthTestClient, orbit_pdf: bytes) -> None:
    doc = upload(client, orbit_pdf).json()["docs"][0]
    created = client.post("/api/chats", json={"title": "Private research"}).json()["chat"]
    chat_id = created["id"]

    other = authenticated_client()
    assert other.get("/api/documents").json()["docs"] == []
    assert other.get("/api/chats").json()["chats"] == []
    assert other.get(f"/api/documents/{doc['id']}").status_code == 404
    assert other.get(f"/api/documents/{doc['id']}/file").status_code == 404
    assert other.delete(f"/api/documents/{doc['id']}").status_code == 404
    assert other.get(f"/api/chats/{chat_id}").status_code == 404
    assert other.patch(f"/api/chats/{chat_id}", json={"title": "Stolen"}).status_code == 404
    assert other.delete(f"/api/chats/{chat_id}").status_code == 404

    response = other.post(
        "/api/chat", json={"question": "What maximum speed does ORBIT-42 reach?"}
    )
    events = read_sse(response)
    assert all(
        not event.get("sources")
        for event in events
        if event.get("type") in ("sources", "done")
    ), "another user's evidence leaked into the answer"
    assert all(event.get("type") != "error" or "No documents" in event.get("message", "") for event in events)
