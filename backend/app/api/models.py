from __future__ import annotations

from fastapi import APIRouter

from ..config import get_settings
from ..services.models_catalog import list_free_models

router = APIRouter(tags=["models"])


@router.get("/api/models")
async def models() -> dict:
    settings = get_settings()
    payload = await list_free_models(settings)
    payload["selectedModel"] = settings.llm_model
    payload["provider"] = settings.llm_provider
    payload["llmEnabled"] = settings.llm_enabled
    return payload
