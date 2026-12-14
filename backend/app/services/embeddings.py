from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Iterable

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


def _cached_snapshot(model_name: str) -> bool:
    """True when the embedding model is already in the Hugging Face cache.

    Loading a cached model without ``local_files_only`` still asks the Hub for
    metadata. On a slow or offline network that check can take minutes, so skip
    it whenever a snapshot is available and fall back to downloading otherwise.
    """
    try:
        from huggingface_hub.constants import HF_HUB_CACHE

        parts = model_name.split("/")
        folder = Path(HF_HUB_CACHE) / f"models--{'--'.join(parts)}"
        snapshots = folder / "snapshots"
        return snapshots.is_dir() and any(snapshots.iterdir())
    except Exception:  # pragma: no cover - defensive
        return False


class EmbeddingService:
    """SentenceTransformer embeddings in production, hashed embeddings in tests."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self._model: Embeddings | None = None

    @property
    def model_id(self) -> str:
        if self.settings.embedding_backend == "hash":
            return f"local:hash-{LOCAL_DIM}"
        return f"sentence-transformers:{self.settings.embedding_model.split('/')[-1]}"

    def _load(self) -> Embeddings:
        if self._model is not None:
            return self._model
        if self.settings.embedding_backend == "hash":
            self._model = HashEmbeddings()
            return self._model

        try:
            from langchain_huggingface import HuggingFaceEmbeddings
        except ImportError as exc:  # pragma: no cover - installation guard
            raise RuntimeError(
                "sentence-transformers is not installed. Run: pip install -r backend/requirements.txt"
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
