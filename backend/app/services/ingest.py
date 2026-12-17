from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from ..config import Settings, get_settings
from ..models import Doc
from . import db as sql_db
from .chunking import chunk_pages
from .documents import DocumentStore, StoredChunk
from .pdf import is_supported, parse_upload, safe_filename, scanned_pdf_message
from .vectorstore import VectorStore, get_vector_store


@dataclass
class IngestResult:
    doc: Doc | None
    error: str | None = None
    warning: str | None = None


def _extension_for(name: str, mime: str) -> str:
    lower = name.lower()
    if lower.endswith(".pdf") or mime == "application/pdf":
        return ".pdf"
    if lower.endswith(".md") or lower.endswith(".markdown"):
        return ".md"
    return ".txt"


def _mb(data: int) -> str:
    return f"{round(data / 1024 / 1024)} MB"


def ingest_file(
    name: str,
    mime: str,
    data: bytes,
    settings: Settings | None = None,
    store: DocumentStore | None = None,
    vectors: VectorStore | None = None,
    user_id: str = sql_db.LEGACY_USER_ID,
) -> IngestResult:
    settings = settings or get_settings()
    store = store or DocumentStore(settings)
    vectors = vectors or get_vector_store(settings)
    display_name = safe_filename(name)

    if not is_supported(name, mime):
        return IngestResult(None, f"{display_name}: unsupported file type (PDF, TXT and Markdown only)")
    if len(data) == 0:
        return IngestResult(None, f"{display_name}: the file is empty")
    if len(data) > settings.max_file_bytes:
        return IngestResult(None, f"{display_name}: larger than {_mb(settings.max_file_bytes)}")

    try:
        parsed = parse_upload(name, mime, data)
    except ValueError as exc:
        return IngestResult(None, f"{display_name}: {exc}")

    if parsed.char_count < 20 or not any(page.strip() for page in parsed.pages):
        message = (
            scanned_pdf_message(display_name, parsed.empty_pages, parsed.total_pages)
            if parsed.kind == "pdf"
            else f"{display_name}: no readable text was found in this file"
        )
        return IngestResult(None, message)

    raw_chunks = chunk_pages(parsed.pages)
    if not raw_chunks:
        message = (
            scanned_pdf_message(display_name, parsed.empty_pages, parsed.total_pages)
            if parsed.kind == "pdf"
            else f"{display_name}: no readable text was found in this file"
        )
        return IngestResult(None, message)

    warning = None
    if parsed.kind == "pdf" and parsed.empty_pages:
        warning = scanned_pdf_message(display_name, parsed.empty_pages, parsed.total_pages)

    doc_id = str(uuid.uuid4())
    stored_name = f"{doc_id}{_extension_for(name, mime)}"
    doc = Doc(
        id=doc_id,
        name=display_name,
        size=len(data),
        pages=parsed.total_pages,
        chunks=len(raw_chunks),
        createdAt=datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        mime=mime or ("application/pdf" if stored_name.endswith(".pdf") else "text/plain"),
        file=stored_name,
        skippedPages=len(parsed.empty_pages) or None,
    )

    chunks = [
        StoredChunk(
            id=f"{doc_id}-{index}",
            doc_id=doc_id,
            doc_name=doc.name,
            page=raw.page,
            index=raw.index,
            text=raw.text,
            user_id=user_id,
        )
        for index, raw in enumerate(raw_chunks)
    ]

    store.store_file(stored_name, data, user_id)
    try:
        vectors.replace_document(doc_id, chunks)
        store.upsert(doc, user_id)
    except Exception:
        store.delete_file(stored_name, user_id)
        try:
            vectors.delete_document(doc_id)
        except Exception:
            pass
        raise

    return IngestResult(doc, warning=warning)


def delete_document(
    doc_id: str,
    settings: Settings | None = None,
    user_id: str = sql_db.LEGACY_USER_ID,
) -> tuple[Doc, int] | None:
    settings = settings or get_settings()
    store = DocumentStore(settings)
    vectors = get_vector_store(settings)
    doc = store.get(doc_id, user_id)
    if doc is None:
        return None
    chunks = vectors.chunks_for_document(doc_id, user_id)
    vectors.delete_document(doc_id)
    store.delete(doc_id, user_id)
    store.delete_file(doc.file, user_id)
    return doc, len(chunks)
