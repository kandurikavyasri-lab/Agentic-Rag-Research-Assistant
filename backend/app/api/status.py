from __future__ import annotations

from fastapi import APIRouter, Request

from ..config import get_settings
from ..services import auth as auth_service
from ..services.documents import DocumentStore
from ..services.embeddings import get_embedding_service
from ..services.vectorstore import get_vector_store

router = APIRouter(tags=["status"])


@router.get("/api/status")
def status(request: Request) -> dict:
    settings = get_settings()
    user_id = auth_service.current_user_id(request)
    store = DocumentStore(settings)
    docs = store.list(user_id)
    vectors = get_vector_store(settings)
    dense, lexical = settings.weights

    return {
        "mode": "llm" if settings.llm_enabled else "demo",
        "provider": settings.llm_provider,
        "chatModel": settings.llm_model if settings.llm_enabled else None,
        "selectedModel": settings.llm_model,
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
        "chunkCount": vectors.count(user_id),
        "storageBytes": sum(doc.size or 0 for doc in docs),
    }
