from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.services.chat_db import close_chat_dbs
from app.services.embeddings import clear_embedding_cache
from app.services.vectorstore import clear_vector_store_cache


def make_pdf(pages: list[str]) -> bytes:
    document = fitz.open()
    for text in pages:
        page = document.new_page()
        page.insert_text((72, 96), text, fontsize=12)
    data = document.tobytes()
    document.close()
    return data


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
    close_chat_dbs()
    return directory


@pytest.fixture()
def client(data_dir: Path) -> TestClient:
    from app.main import create_app

    return TestClient(create_app())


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

    assert answer == (
        "మీ అప్‌లోడ్ చేసిన పత్రాలలో ఈ ప్రశ్నకు సమాధానం ఇవ్వడానికి సరిపడా సంబంధిత సమాచారం నాకు దొరకలేదు."
    )
    assert done["sources"] == []
    assert done["language"] == "te-IN"


def test_legacy_chat_database_is_compatible(client: TestClient, data_dir: Path) -> None:
    data_dir.mkdir(parents=True, exist_ok=True)
    database = data_dir / "agent-rag.db"
    with sqlite3.connect(database) as connection:
        connection.executescript(
            """
            CREATE TABLE chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
            CREATE TABLE messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
              sources TEXT, trace TEXT, mode TEXT, error INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
            INSERT INTO chats VALUES ('legacy-chat', 'Old research', '2026-10-28T08:10:11.764Z', '2026-10-28T08:12:56.479Z');
            INSERT INTO messages VALUES ('m1', 'legacy-chat', 'user', 'Explain variables', NULL, NULL, NULL, 0, '2026-10-28T08:10:11.764Z');
            """
        )
    close_chat_dbs()

    chats = client.get("/api/chats").json()["chats"]
    assert chats[0]["id"] == "legacy-chat"
    detail = client.get("/api/chats/legacy-chat").json()["chat"]
    assert detail["messages"][0]["content"] == "Explain variables"
