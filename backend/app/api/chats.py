from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..config import get_settings
from ..services import auth as auth_service
from ..services.chat_db import get_chat_db, title_from_question

router = APIRouter(tags=["chats"])


@router.get("/api/chats")
def list_chats(request: Request) -> dict:
    settings = get_settings()
    try:
        chats = get_chat_db(settings).list_chats(auth_service.current_user_id(request))
        return {"chats": [chat.model_dump() for chat in chats]}
    except Exception:
        return JSONResponse({"error": "Chat history is unavailable.", "chats": []}, status_code=500)


@router.post("/api/chats")
async def create_chat(request: Request) -> JSONResponse:
    title = ""
    try:
        payload = await request.json()
        if isinstance(payload, dict) and isinstance(payload.get("title"), str):
            title = title_from_question(payload["title"])
    except Exception:
        pass

    try:
        chat = get_chat_db(get_settings()).create_chat(
            title or "New research", auth_service.current_user_id(request)
        )
        return JSONResponse({"chat": chat.model_dump()}, status_code=201)
    except Exception:
        return JSONResponse({"error": "Chat history is unavailable."}, status_code=500)


@router.get("/api/chats/{chat_id}")
def get_chat(chat_id: str, request: Request) -> JSONResponse:
    try:
        chat = get_chat_db(get_settings()).get_chat(
            chat_id, auth_service.current_user_id(request)
        )
    except Exception:
        return JSONResponse({"error": "Chat history is unavailable."}, status_code=500)
    if chat is None:
        return JSONResponse({"error": "Conversation not found."}, status_code=404)
    return JSONResponse({"chat": chat.model_dump()})


@router.patch("/api/chats/{chat_id}")
async def rename_chat(chat_id: str, request: Request) -> JSONResponse:
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON body."}, status_code=400)

    title = payload.get("title") if isinstance(payload, dict) else None
    if not isinstance(title, str) or not title.strip():
        return JSONResponse({"error": "A title is required."}, status_code=400)

    try:
        if not get_chat_db(get_settings()).rename_chat(
            chat_id, title, auth_service.current_user_id(request)
        ):
            return JSONResponse({"error": "Conversation not found."}, status_code=404)
    except Exception:
        return JSONResponse({"error": "Chat history is unavailable."}, status_code=500)
    return JSONResponse({"ok": True})


@router.delete("/api/chats/{chat_id}")
def delete_chat(chat_id: str, request: Request) -> JSONResponse:
    try:
        if not get_chat_db(get_settings()).delete_chat(
            chat_id, auth_service.current_user_id(request)
        ):
            return JSONResponse({"error": "Conversation not found."}, status_code=404)
    except Exception:
        return JSONResponse({"error": "Chat history is unavailable."}, status_code=500)
    return JSONResponse({"ok": True})
