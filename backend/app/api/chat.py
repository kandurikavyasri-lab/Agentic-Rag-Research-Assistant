from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse

from ..config import get_settings
from ..services import auth as auth_service
from ..services.agent import run_agent
from ..services.chat_db import get_chat_db, title_from_question
from ..services.llm import LLMService
from ..services.models_catalog import list_free_models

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


def _prepare_chat(requested_id: Any, question: str, user_id: str) -> dict[str, Any] | None:
    try:
        db = get_chat_db(get_settings())
        if (
            isinstance(requested_id, str)
            and requested_id
            and db.chat_exists(requested_id, user_id)
        ):
            existing = db.get_chat(requested_id, user_id)
            if existing is not None:
                return {"id": existing.id, "title": existing.title, "created": False}
        created = db.create_chat(title_from_question(question), user_id)
        db.add_message(created.id, "user", question, user_id=user_id)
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
    requested_model = payload.get("model") if isinstance(payload, dict) else None
    requested_model = requested_model.strip() if isinstance(requested_model, str) else ""
    user_id = auth_service.current_user_id(request)
    chat_session = _prepare_chat(payload.get("chatId"), question, user_id)
    settings = get_settings()

    if chat_session:
        try:
            if not chat_session["created"]:
                get_chat_db(settings).add_message(
                    chat_session["id"], "user", question, user_id=user_id
                )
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

        # Resolve model (only allow configured/free models). The frontend lists
        # free models from several providers, but this app keeps one provider key
        # in .env, so a different hosted provider cannot be used implicitly.
        selected_model = settings.llm_model
        llm_settings = settings
        if requested_model:
            allowed: dict[str, str] = {settings.llm_model: settings.llm_provider}
            try:
                catalog = await list_free_models(settings)
                for option in catalog.get("models", []):
                    if isinstance(option, dict) and option.get("id"):
                        allowed[str(option["id"])] = str(option.get("provider") or settings.llm_provider)
            except Exception:
                pass
            if requested_model not in allowed:
                yield send({"type": "error", "message": "Selected model is not available. Choose a free model from the list."})
                return
            selected_model = requested_model
            selected_provider = allowed[requested_model].strip().lower()
            if selected_provider != settings.llm_provider.strip().lower():
                if selected_provider == "ollama":
                    # Local Ollama is free and needs no key.
                    llm_settings = settings.model_copy(
                        update={
                            "llm_provider": "ollama",
                            "llm_base_url": "http://127.0.0.1:11434/v1",
                            "llm_api_key": "ollama",
                        }
                    )
                else:
                    yield send(
                        {
                            "type": "error",
                            "message": (
                                f"{selected_provider} is not configured. Add its free key to backend/.env or "
                                "choose the configured Gemini model."
                            ),
                        }
                    )
                    return

        llm = LLMService(llm_settings, model=selected_model)
        if llm.enabled:
            yield send({"type": "trace", "step": "Model", "detail": f"Using {selected_model}"})

        try:
            async for event in run_agent(
                question,
                history,
                llm_settings,
                llm=llm,
                language=language,
                user_id=user_id,
            ):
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
                        user_id=user_id,
                    )
                except Exception:
                    pass

    return StreamingResponse(
        events(),
        media_type="text/event-stream; charset=utf-8",
        headers=SSE_HEADERS,
    )
