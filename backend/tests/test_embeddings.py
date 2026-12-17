from __future__ import annotations

import requests

from app.config import Settings
from app.services.embeddings import GeminiEmbeddings


class FakeResponse:
    ok = True
    status_code = 200
    text = ""

    def __init__(self, vectors: list[list[float]]) -> None:
        self._vectors = vectors

    def json(self) -> dict:
        return {"embeddings": [{"values": vector} for vector in self._vectors]}


def test_gemini_base_url_uses_v1beta() -> None:
    settings = Settings(
        llm_api_key="test-key",
        llm_base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
    )
    assert settings.embedding_api_base == "https://generativelanguage.googleapis.com/v1beta"


def test_gemini_embeddings_batch(monkeypatch) -> None:
    captured: dict = {}

    def fake_post(self, url, json, timeout):  # type: ignore[no-untyped-def]
        captured["url"] = url
        captured["json"] = json
        return FakeResponse([[3.0, 4.0], [5.0, 12.0]])

    monkeypatch.setattr(requests.Session, "post", fake_post)
    settings = Settings(
        llm_api_key="test-key",
        embedding_model="gemini-embedding-001",
        embedding_dimensions=768,
    )
    service = GeminiEmbeddings(settings)

    vectors = service.embed_documents(["first", "second"])

    assert vectors[0] == [0.6, 0.8]
    assert vectors[1][0] == 0.38462
    assert captured["json"]["requests"][0]["taskType"] == "RETRIEVAL_DOCUMENT"
    assert captured["json"]["requests"][0]["outputDimensionality"] == 768
    assert "key=test-key" in captured["url"]


def test_gemini_embeddings_require_key() -> None:
    settings = Settings(llm_api_key="")
    try:
        GeminiEmbeddings(settings)
    except RuntimeError as exc:
        assert "LLM_API_KEY" in str(exc)
    else:
        raise AssertionError("Expected RuntimeError when no API key is configured")
