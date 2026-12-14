from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse

from ..config import get_settings
from ..services.agent import run_agent
from ..services.chat_db import get_chat_db, title_from_question

router = APIRouter(tags=["chat"])

SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


def _sanitise_history(input_value: Any) -> list[dict[str, str]]:
    if not isinstance(input_value, list):
        return []
    history: list[dict[str, str]] = []
    for entry in input_value[-6:]:
        if not isinstance(entry, dict) or not isinstance(entry.get("content"), str):
            continue
        role = "assistant" if entry.get("role") == "assistant" else "user"
        content = entry["content"][:4000].strip()
        if content:
            history.append({"role": role, "content": content})
    return history


def _prepare_chat(requested_id: Any, question: str) -> dict[str, Any] | None:
    try:
        db = get_chat_db(get_settings())
        if isinstance(requested_id, str) and requested_id and db.chat_exists(requested_id):
            existing = db.get_chat(requested_id)
            if existing is not None:
                return {"id": existing.id, "title": existing.title, "created": False}
        created = db.create_chat(title_from_question(question))
        db.add_message(created.id, "user", question)
        return {"id": created.id, "title": created.title, "created": True}
    except Exception:
        return None


@router.post("/api/chat")
async def chat(request: Request) -> Any:
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON body."}, status_code=400)

    question = payload.get("question") if isinstance(payload, dict) else None
    question = question.strip() if isinstance(question, str) else ""
    if not question:
        return JSONResponse({"error": "A question is required."}, status_code=400)
    if len(question) > 4000:
        return JSONResponse({"error": "That question is too long."}, status_code=400)

    history = _sanitise_history(payload.get("history"))
    language = payload.get("language") if isinstance(payload, dict) else None
    chat_session = _prepare_chat(payload.get("chatId"), question)
    settings = get_settings()

    if chat_session:
        try:
            if not chat_session["created"]:
                get_chat_db(settings).add_message(chat_session["id"], "user", question)
        except Exception:
            pass

    async def events() -> AsyncIterator[str]:
        answer = ""
        sources: list[dict[str, Any]] = []
        trace: list[dict[str, Any]] = []
        mode = "demo"
        failure: str | None = None

        def send(event: dict[str, Any]) -> str:
            return f"data: {json.dumps(event, ensure_ascii=False, separators=(',', ':'))}\n\n"

        if chat_session:
            yield send({"type": "chat", "chatId": chat_session["id"], "title": chat_session["title"]})

        try:
            async for event in run_agent(question, history, settings, language=language):
                kind = event.get("type")
                if kind == "token":
                    answer += event.get("text", "")
                elif kind == "trace":
                    trace.append({"step": event.get("step"), "detail": event.get("detail")})
                elif kind == "sources":
                    sources = event.get("sources") or []
                elif kind == "done":
                    mode = event.get("mode", "demo")
                    sources = event.get("sources") or []
                elif kind == "error":
                    failure = event.get("message")
                yield send(event)
        except Exception as exc:
            failure = str(exc) or "The agent failed to answer."
            yield send({"type": "error", "message": failure})
        finally:
            if chat_session and (answer or failure):
                try:
                    get_chat_db(settings).add_message(
                        chat_session["id"],
                        "assistant",
                        answer or failure or "",
                        sources=sources,  # type: ignore[arg-type]
                        trace=trace,  # type: ignore[arg-type]
                        mode=mode,  # type: ignore[arg-type]
                        error=bool(failure) and not answer,
                    )
                except Exception:
                    pass

    return StreamingResponse(
        events(),
        media_type="text/event-stream; charset=utf-8",
        headers=SSE_HEADERS,
    )
