from __future__ import annotations

import re
from urllib.parse import quote

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from ..config import get_settings
from ..models import DocumentDetail, DocumentPage
from ..services import auth as auth_service
from ..services.documents import DocumentStore
from ..services.ingest import delete_document, ingest_file
from ..services.vectorstore import get_vector_store

router = APIRouter(tags=["documents"])


@router.get("/api/documents")
def list_documents(request: Request) -> dict:
    user_id = auth_service.current_user_id(request)
    return {
        "docs": [doc.model_dump() for doc in DocumentStore(get_settings()).list(user_id)]
    }


@router.post("/api/documents")
async def upload_documents(request: Request, files: list[UploadFile] | None = File(default=None)) -> JSONResponse:
    settings = get_settings()
    user_id = auth_service.current_user_id(request)
    files = files or []
    if not files:
        return JSONResponse({"error": "No files were received."}, status_code=400)
    if len(files) > settings.max_files_value:
        return JSONResponse(
            {"error": f"Too many files at once. The limit is {settings.max_files_value} per upload."},
            status_code=413,
        )

    created = []
    errors: list[str] = []
    warnings: list[str] = []

    for upload in files:
        name = upload.filename or "document"
        try:
            data = await upload.read()
            result = await run_in_threadpool(
                ingest_file,
                name,
                upload.content_type or "",
                data,
                settings,
                None,
                None,
                user_id,
            )
        except Exception:
            errors.append(f"{name}: indexing failed")
            continue

        if result.doc is not None:
            created.append(result.doc.model_dump())
        if result.error:
            errors.append(result.error)
        if result.warning:
            warnings.append(result.warning)

    if created:
        auth_service.audit(
            user_id,
            "document_upload",
            {"count": len(created), "names": [doc["name"] for doc in created][:20]},
            *_client_info(request),
        )

    payload = {
        "docs": created,
        "errors": errors,
        "warnings": warnings,
        "documentCount": len(created),
        "limits": {
            "maxFileBytes": settings.max_file_bytes,
            "maxFilesPerUpload": settings.max_files_value,
        },
    }
    return JSONResponse(payload, status_code=201 if created else 422)


def _client_info(request: Request) -> tuple[str, str]:
    ip = request.client.host if request.client else ""
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        ip = forwarded.split(",")[0].strip()
    return ip[:64], request.headers.get("user-agent", "")[:512]


@router.get("/api/documents/{doc_id}")
def document_detail(doc_id: str, request: Request) -> dict:
    settings = get_settings()
    user_id = auth_service.current_user_id(request)
    doc = DocumentStore(settings).get(doc_id, user_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found.")

    chunks = get_vector_store(settings).chunks_for_document(doc_id, user_id)
    by_page: dict[int, list[str]] = {}
    for chunk in chunks:
        by_page.setdefault(chunk.page, []).append(chunk.text)

    pages = []
    for page in sorted(by_page):
        joined = re.sub(r"\s+", " ", " ".join(by_page[page])).strip()
        pages.append(
            DocumentPage(
                page=page,
                chunks=len(by_page[page]),
                excerpt=joined[:360] + ("…" if len(joined) > 360 else ""),
            )
        )

    detail = DocumentDetail(doc=doc, pages=pages)
    return detail.model_dump()


@router.delete("/api/documents/{doc_id}")
def remove_document(doc_id: str, request: Request) -> dict:
    user_id = auth_service.current_user_id(request)
    removed = delete_document(doc_id, get_settings(), user_id)
    if removed is None:
        return JSONResponse({"error": "Document not found."}, status_code=404)
    doc, chunk_count = removed
    auth_service.audit(
        user_id,
        "document_delete",
        {"id": doc_id, "name": doc.name},
        *_client_info(request),
    )
    return {"ok": True, "id": doc_id, "chunksRemoved": chunk_count}


def _content_type(mime: str) -> str:
    if mime == "application/pdf":
        return "application/pdf"
    if "markdown" in mime:
        return "text/markdown; charset=utf-8"
    return "text/plain; charset=utf-8"


@router.get("/api/documents/{doc_id}/file")
def document_file(doc_id: str, request: Request) -> Response:
    settings = get_settings()
    user_id = auth_service.current_user_id(request)
    store = DocumentStore(settings)
    doc = store.get(doc_id, user_id)
    if doc is None:
        return Response("Document not found.", status_code=404)

    try:
        data = store.file_path(doc.file, user_id).read_bytes()
    except OSError:
        return Response("Original file is no longer available.", status_code=410)

    total = len(data)
    headers = {
        "Content-Type": _content_type(doc.mime),
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(doc.name)}",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Accept-Ranges": "bytes",
    }

    requested = request.headers.get("range")
    if requested:
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", requested.strip())
        if match:
            start = int(match.group(1)) if match.group(1) else 0
            end = int(match.group(2)) if match.group(2) else total - 1
            end = min(end, total - 1)
            if 0 <= start <= end < total:
                body = data[start : end + 1]
                headers["Content-Range"] = f"bytes {start}-{end}/{total}"
                headers["Content-Length"] = str(len(body))
                return Response(body, status_code=206, headers=headers)
            headers["Content-Range"] = f"bytes */{total}"
            return Response("Requested range not satisfiable.", status_code=416, headers=headers)

    headers["Content-Length"] = str(total)
    return Response(data, headers=headers)
