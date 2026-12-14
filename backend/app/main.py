from __future__ import annotations

from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .api import chat, chats, documents, status
from .config import get_settings
from .services.documents import DocumentStore
from .services.vectorstore import get_vector_store


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Agent RAG API",
        version="1.0.0",
        description="Multi-document research assistant with page-level citations.",
    )

    if settings.allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.allowed_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    app.include_router(status.router)
    app.include_router(documents.router)
    app.include_router(chats.router)
    app.include_router(chat.router)

    @app.get("/api/health")
    def health() -> dict:
        return {
            "status": "ok",
            "time": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "mode": "llm" if settings.llm_enabled else "demo",
            "embeddingModel": get_vector_store(settings).embeddings.model_id,
            "documents": len(DocumentStore(settings).list()),
            "chunks": get_vector_store(settings).count(),
        }

    return app


app = create_app()
