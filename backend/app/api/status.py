from __future__ import annotations

from fastapi import APIRouter

from ..config import get_settings
from ..services.documents import DocumentStore
from ..services.embeddings import get_embedding_service
from ..services.vectorstore import get_vector_store

router = APIRouter(tags=["status"])


@router.get("/api/status")
def status() -> dict:
    settings = get_settings()
    store = DocumentStore(settings)
    docs = store.list()
    vectors = get_vector_store(settings)
    dense, lexical = settings.weights

    return {
        "mode": "llm" if settings.llm_enabled else "demo",
        "chatModel": settings.llm_model if settings.llm_enabled else None,
        "embedModel": get_embedding_service(settings).model_id,
        "maxRounds": settings.max_rounds_value,
        "retrieval": {
            "topK": settings.top_k_value,
            "denseWeight": round(dense, 3),
            "lexicalWeight": round(lexical, 3),
            "relevanceThreshold": settings.threshold,
        },
        "limits": {
            "maxFileBytes": settings.max_file_bytes,
            "maxFilesPerUpload": settings.max_files_value,
        },
        "documentCount": len(docs),
        "pageCount": sum(doc.pages or 0 for doc in docs),
        "chunkCount": vectors.count(),
        "storageBytes": sum(doc.size or 0 for doc in docs),
    }
