from __future__ import annotations

import threading
from dataclasses import dataclass

import chromadb

from ..config import Settings, get_settings
from .documents import StoredChunk
from .embeddings import EmbeddingService, get_embedding_service


@dataclass
class DenseHit:
    chunk: StoredChunk
    dense: float


class VectorStore:
    """Persistent Chroma collection with document/page metadata."""

    def __init__(self, settings: Settings | None = None, embeddings: EmbeddingService | None = None) -> None:
        self.settings = settings or get_settings()
        self.embeddings = embeddings or get_embedding_service(self.settings)
        self.data_dir = self.settings.resolved_data_dir()
        self.path = self.data_dir / "chroma"
        self.path.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._client = chromadb.PersistentClient(path=str(self.path))
        self._collection = self._ensure_collection()

    def _collection_metadata(self) -> dict:
        return {
            "hnsw:space": "cosine",
            "embedding_model": self.embeddings.model_id,
        }

    def _ensure_collection(self):
        metadata = self._collection_metadata()
        collection = self._client.get_or_create_collection(
            name=self.settings.chroma_collection,
            metadata=metadata,
        )
        existing = collection.metadata or {}
        if existing.get("embedding_model") != metadata["embedding_model"]:
            # Embedding spaces are not compatible. Recreate instead of mixing vector
            # dimensions/models, which would break dense retrieval after a switch.
            self._client.delete_collection(self.settings.chroma_collection)
            collection = self._client.get_or_create_collection(
                name=self.settings.chroma_collection,
                metadata=metadata,
            )
        return collection

    @property
    def collection(self):
        return self._collection

    def count(self, user_id: str | None = None) -> int:
        if user_id is None:
            return int(self._collection.count())
        # Only ids are needed to count; skipping "metadatas" keeps this cheap.
        result = self._collection.get(where={"user_id": user_id}, include=[])
        return len(result.get("ids") or [])

    def reset(self) -> None:
        with self._lock:
            try:
                self._client.delete_collection(self.settings.chroma_collection)
            except Exception:
                pass
            self._collection = self._ensure_collection()

    def add_chunks(self, chunks: list[StoredChunk]) -> None:
        if not chunks:
            return
        vectors = self.embeddings.embed_documents([chunk.text for chunk in chunks])
        with self._lock:
            for start in range(0, len(chunks), 100):
                batch = chunks[start : start + 100]
                self._collection.add(
                    ids=[chunk.id for chunk in batch],
                    documents=[chunk.text for chunk in batch],
                    embeddings=vectors[start : start + 100],
                    metadatas=[
                        {
                            "doc_id": chunk.doc_id,
                            "user_id": chunk.user_id,
                            "doc_name": chunk.doc_name,
                            "page": int(chunk.page),
                            "chunk_index": int(chunk.index),
                        }
                        for chunk in batch
                    ],
                )

    def replace_document(self, doc_id: str, chunks: list[StoredChunk]) -> None:
        self.delete_document(doc_id)
        self.add_chunks(chunks)

    def delete_document(self, doc_id: str) -> None:
        with self._lock:
            result = self._collection.get(where={"doc_id": doc_id}, include=[])
            ids = [str(chunk_id) for chunk_id in (result.get("ids") or [])]
            if not ids:
                return

            for start in range(0, len(ids), 500):
                self._collection.delete(ids=ids[start : start + 500])

            remaining = self._collection.get(where={"doc_id": doc_id}, include=[])
            if remaining.get("ids"):
                raise RuntimeError(f"Could not remove every indexed chunk for document {doc_id}.")

    def all_chunks(self, user_id: str | None = None) -> list[StoredChunk]:
        if self.count(user_id) == 0:
            return []
        where = {"user_id": user_id} if user_id else None
        result = self._collection.get(where=where, include=["documents", "metadatas"])
        ids = result.get("ids") or []
        documents = result.get("documents") or []
        metadatas = result.get("metadatas") or []
        chunks: list[StoredChunk] = []
        for chunk_id, text, metadata in zip(ids, documents, metadatas):
            if not metadata:
                continue
            chunks.append(
                StoredChunk(
                    id=str(chunk_id),
                    doc_id=str(metadata.get("doc_id", "")),
                    doc_name=str(metadata.get("doc_name", "")),
                    page=int(metadata.get("page", 1)),
                    index=int(metadata.get("chunk_index", 0)),
                    text=str(text or ""),
                    user_id=str(metadata.get("user_id") or ""),
                )
            )
        return chunks

    def dense_query(self, query: str, k: int, user_id: str | None = None) -> list[DenseHit]:
        total = self.count(user_id)
        if total == 0:
            return []
        vector = self.embeddings.embed_query(query)
        where = {"user_id": user_id} if user_id else None
        result = self._collection.query(
            query_embeddings=[vector],
            n_results=max(1, min(k, total)),
            where=where,
            include=["documents", "metadatas", "distances"],
        )
        ids = (result.get("ids") or [[]])[0]
        documents = (result.get("documents") or [[]])[0]
        metadatas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]
        hits: list[DenseHit] = []
        for chunk_id, text, metadata, distance in zip(ids, documents, metadatas, distances):
            if not metadata:
                continue
            dense = max(0.0, min(1.0, 1.0 - float(distance)))
            hits.append(
                DenseHit(
                    chunk=StoredChunk(
                        id=str(chunk_id),
                        doc_id=str(metadata.get("doc_id", "")),
                        doc_name=str(metadata.get("doc_name", "")),
                        page=int(metadata.get("page", 1)),
                        index=int(metadata.get("chunk_index", 0)),
                        text=str(text or ""),
                        user_id=str(metadata.get("user_id") or ""),
                    ),
                    dense=dense,
                )
            )
        return hits

    def chunks_for_document(
        self, doc_id: str, user_id: str | None = None
    ) -> list[StoredChunk]:
        return [
            chunk
            for chunk in self.all_chunks(user_id)
            if chunk.doc_id == doc_id
        ]


_STORES: dict[str, VectorStore] = {}


def get_vector_store(settings: Settings | None = None) -> VectorStore:
    settings = settings or get_settings()
    key = str(settings.resolved_data_dir())
    if key not in _STORES:
        _STORES[key] = VectorStore(settings)
    return _STORES[key]


def clear_vector_store_cache() -> None:
    _STORES.clear()
