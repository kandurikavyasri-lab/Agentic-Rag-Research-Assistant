from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Iterable
from urllib.parse import quote

import requests
from langchain_core.embeddings import Embeddings

from ..config import Settings, get_settings

LOCAL_DIM = 384


def _fnv1a(term: str) -> int:
    value = 2166136261
    for char in term:
        value ^= ord(char)
        value = (value * 16777619) & 0xFFFFFFFF
    return value


def _normalise(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(value * value for value in vector)) or 1.0
    return [round(value / norm, 5) for value in vector]


def embedding_model_id(settings: Settings) -> str:
    """Model identifier without loading any embedding model or vector store."""
    backend = settings.embedding_backend
    if backend == "hash":
        return f"local:hash-{LOCAL_DIM}"
    if backend == "gemini":
        model = settings.embedding_model.strip().removeprefix("models/")
        return f"gemini:{model}:{int(settings.embedding_dimensions)}d"
    return f"sentence-transformers:{settings.embedding_model.split('/')[-1]}"


class HashEmbeddings(Embeddings):
    """Deterministic offline embeddings used for tests and explicit fallback."""

    def __init__(self, dimension: int = LOCAL_DIM) -> None:
        self.dimension = dimension

    def _embed(self, text: str) -> list[float]:
        vector = [0.0] * self.dimension
        words = re.findall(r"[a-z0-9]{2,}", text.lower())
        counts: dict[str, int] = {}
        for word in words:
            counts[word] = counts.get(word, 0) + 1
        for term, count in counts.items():
            vector[_fnv1a(term) % self.dimension] += 1 + math.log(count)
        for index in range(len(words) - 1):
            vector[_fnv1a(f"{words[index]}_{words[index + 1]}") % self.dimension] += 0.45
        return _normalise(vector)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._embed(text) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed(text)


class GeminiEmbeddings(Embeddings):
    """Fast hosted embeddings via the free Gemini API (no local torch model)."""

    def __init__(self, settings: Settings) -> None:
        self.api_key = settings.llm_api_key.strip()
        if not self.api_key:
            raise RuntimeError(
                "Gemini embeddings need LLM_API_KEY. Set it in backend/.env or Render env, "
                "or set AGENT_RAG_EMBEDDING_BACKEND=hash for offline mode."
            )
        self.base_url = settings.embedding_api_base.rstrip("/")
        self.model = settings.embedding_model.strip().removeprefix("models/") or "gemini-embedding-001"
        self.dimensions = max(1, int(settings.embedding_dimensions))
        self.batch_size = settings.embedding_batch_size_value
        self._session = requests.Session()

    def _url(self, action: str) -> str:
        return (
            f"{self.base_url}/models/{quote(self.model, safe='-_.')}:{action}"
            f"?key={quote(self.api_key, safe='')}"
        )

    def _item(self, text: str, task_type: str | None) -> dict:
        item: dict = {
            "model": f"models/{self.model}",
            "content": {"parts": [{"text": text}]},
            "outputDimensionality": self.dimensions,
        }
        # Gemini Embedding 2 replaced taskType with prompt instructions.
        if task_type and "-embedding-2" not in self.model:
            item["taskType"] = task_type
        return item

    def _batch(self, texts: list[str], task_type: str | None) -> list[list[float]]:
        if not texts:
            return []
        payload = {"requests": [self._item(text, task_type) for text in texts]}
        try:
            response = self._session.post(
                self._url("batchEmbedContents"),
                json=payload,
                timeout=(5, 45),
            )
        except requests.RequestException as exc:
            raise RuntimeError(f"Gemini embedding request failed: {exc}") from exc

        if not response.ok:
            detail = response.text[:300].replace("\n", " ")
            raise RuntimeError(
                f"Gemini embedding API returned {response.status_code}: {detail}"
            )

        try:
            data = response.json()
            values = [item["values"] for item in data["embeddings"]]
        except (ValueError, KeyError, TypeError) as exc:
            raise RuntimeError("Gemini embedding API returned an unexpected response.") from exc

        if len(values) != len(texts):
            raise RuntimeError(
                f"Gemini embedding API returned {len(values)} vectors for {len(texts)} texts."
            )
        return [_normalise([float(value) for value in vector]) for vector in values]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), self.batch_size):
            vectors.extend(
                self._batch(texts[start : start + self.batch_size], "RETRIEVAL_DOCUMENT")
            )
        return vectors

    def embed_query(self, text: str) -> list[float]:
        return self._batch([text], "RETRIEVAL_QUERY")[0]


def _cached_snapshot(model_name: str) -> bool:
    """True when a sentence-transformers model is already in the HF cache."""
    try:
        from huggingface_hub.constants import HF_HUB_CACHE

        parts = model_name.split("/")
        folder = Path(HF_HUB_CACHE) / f"models--{'--'.join(parts)}"
        snapshots = folder / "snapshots"
        return snapshots.is_dir() and any(snapshots.iterdir())
    except Exception:  # pragma: no cover - defensive
        return False


class EmbeddingService:
    """Gemini embeddings by default; hash/local options remain available."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self._model: Embeddings | None = None

    @property
    def model_id(self) -> str:
        return embedding_model_id(self.settings)

    def _load(self) -> Embeddings:
        if self._model is not None:
            return self._model
        backend = self.settings.embedding_backend
        if backend == "hash":
            self._model = HashEmbeddings()
            return self._model
        if backend == "gemini":
            self._model = GeminiEmbeddings(self.settings)
            return self._model

        try:
            from langchain_huggingface import HuggingFaceEmbeddings
        except ImportError as exc:  # pragma: no cover - installation guard
            raise RuntimeError(
                "sentence-transformers is not installed. Use AGENT_RAG_EMBEDDING_BACKEND=gemini "
                "or install the optional local embedding dependencies."
            ) from exc

        model_kwargs: dict[str, object] = {"device": "cpu"}
        if _cached_snapshot(self.settings.embedding_model):
            model_kwargs["local_files_only"] = True

        self._model = HuggingFaceEmbeddings(
            model_name=self.settings.embedding_model,
            model_kwargs=model_kwargs,
            encode_kwargs={"normalize_embeddings": True},
        )
        return self._model

    def embed_documents(self, texts: Iterable[str]) -> list[list[float]]:
        return self._load().embed_documents(list(texts))

    def embed_query(self, text: str) -> list[float]:
        return self._load().embed_query(text)


def clear_embedding_cache() -> None:
    """Tests may override settings between cases."""
    global _SERVICE
    _SERVICE = None


_SERVICE: EmbeddingService | None = None


def get_embedding_service(settings: Settings | None = None) -> EmbeddingService:
    global _SERVICE
    if _SERVICE is None or (settings is not None and _SERVICE.settings is not settings):
        _SERVICE = EmbeddingService(settings)
    return _SERVICE
