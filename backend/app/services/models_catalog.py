from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

import httpx

from ..config import Settings, get_settings


@dataclass(frozen=True)
class ModelOption:
    id: str
    label: str
    provider: str
    free: bool = True
    context: int | None = None
    note: str = ""


# Curated fallback list (only free models). These are OpenRouter ":free" models
# or local Ollama models. Availability can change; /api/models also tries a live
# OpenRouter catalog fetch and filters to free models.
FALLBACK_FREE_MODELS: list[ModelOption] = [
    ModelOption("gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite (Free tier)", "gemini", note="Google AI Studio free tier · configured default"),
    ModelOption("meta-llama/llama-3.1-8b-instruct:free", "Llama 3.1 8B Instruct (Free)", "openrouter", note="Good general Q&A"),
    ModelOption("meta-llama/llama-3.2-3b-instruct:free", "Llama 3.2 3B Instruct (Free)", "openrouter", note="Fast/light"),
    ModelOption("google/gemma-2-9b-it:free", "Gemma 2 9B IT (Free)", "openrouter", note="Good instruction following"),
    ModelOption("mistralai/mistral-7b-instruct:free", "Mistral 7B Instruct (Free)", "openrouter", note="Balanced"),
    ModelOption("qwen/qwen-2.5-7b-instruct:free", "Qwen 2.5 7B Instruct (Free)", "openrouter", note="Strong multilingual"),
    ModelOption("microsoft/phi-3-mini-128k-instruct:free", "Phi-3 Mini 128K (Free)", "openrouter", note="Long context"),
    ModelOption("huggingfaceh4/zephyr-7b-beta:free", "Zephyr 7B Beta (Free)", "openrouter", note="Lightweight"),
    ModelOption("openchat/openchat-7b:free", "OpenChat 7B (Free)", "openrouter", note="Chat tuned"),
    # Local free options (require local Ollama install; no API cost).
    ModelOption("llama3.1", "Ollama: llama3.1 (Local Free)", "ollama", note="Runs on your machine"),
    ModelOption("llama3.2", "Ollama: llama3.2 (Local Free)", "ollama", note="Runs on your machine"),
    ModelOption("gemma2", "Ollama: gemma2 (Local Free)", "ollama", note="Runs on your machine"),
    ModelOption("mistral", "Ollama: mistral (Local Free)", "ollama", note="Runs on your machine"),
    ModelOption("qwen2.5", "Ollama: qwen2.5 (Local Free)", "ollama", note="Runs on your machine"),
]


def _is_free_openrouter_model(item: dict) -> bool:
    model_id = str(item.get("id", ""))
    if model_id.endswith(":free"):
        return True
    pricing = item.get("pricing") or {}
    try:
        prompt = float(pricing.get("prompt", 1))
        completion = float(pricing.get("completion", 1))
    except (TypeError, ValueError):
        return False
    return prompt == 0 and completion == 0


async def fetch_openrouter_free_models() -> list[ModelOption]:
    url = "https://openrouter.ai/api/v1/models"
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.get(url)
        response.raise_for_status()
        payload = response.json()

    models: list[ModelOption] = []
    for item in payload.get("data", []):
        if not isinstance(item, dict) or not _is_free_openrouter_model(item):
            continue
        model_id = str(item.get("id", "")).strip()
        if not model_id:
            continue
        name = str(item.get("name") or model_id).strip()
        context = item.get("context_length")
        models.append(
            ModelOption(
                id=model_id,
                label=f"{name} (Free)",
                provider="openrouter",
                free=True,
                context=int(context) if isinstance(context, (int, float)) else None,
                note="OpenRouter free model",
            )
        )

    # Stable ordering: known good families first, then alpha.
    priority = ("llama", "gemma", "qwen", "mistral", "phi", "deepseek")
    def sort_key(option: ModelOption):
        lower = option.id.lower()
        rank = next((i for i, token in enumerate(priority) if token in lower), len(priority))
        return (rank, option.label.lower())
    models.sort(key=sort_key)
    return models[:40]


def _gemini_api_base(settings: Settings) -> str:
    base = settings.embedding_api_base.strip().rstrip("/")
    if base:
        return base
    return "https://generativelanguage.googleapis.com/v1beta"


def _normalize_gemini_model_id(name: str) -> str:
    model_id = str(name or "").strip()
    if model_id.startswith("models/"):
        model_id = model_id[len("models/") :]
    return model_id


def _is_selectable_gemini_chat_model(item: dict) -> bool:
    methods = item.get("supportedGenerationMethods") or []
    if not isinstance(methods, list):
        return False
    normalized = {str(method).strip() for method in methods}
    if "generateContent" not in normalized:
        return False
    model_id = _normalize_gemini_model_id(str(item.get("name", ""))).lower()
    if not model_id:
        return False
    # Exclude non-chat / media / embedding / agent-only model families from the chat dropdown.
    blocked_tokens = (
        "embedding",
        "embed",
        "imagen",
        "veo",
        "lyria",
        "tts",
        "aqa",
        "robotics",
        "image",          # image-generation models (e.g. Nano Banana)
        "nano-banana",
        "deep-research",
        "antigravity",
        "computer-use",
        "customtools",
    )
    return not any(token in model_id for token in blocked_tokens)


async def fetch_gemini_models(settings: Settings) -> list[ModelOption]:
    """List Gemini models available to the configured Google API key."""
    api_key = settings.llm_api_key.strip()
    provider = settings.llm_provider.strip().lower()
    if provider not in {"gemini", "google"} or not api_key:
        return []

    base = _gemini_api_base(settings)
    url = f"{base}/models"
    models: list[ModelOption] = []
    page_token = ""

    async with httpx.AsyncClient(timeout=10.0) as client:
        for _ in range(5):  # safety cap for pagination
            params: dict[str, str | int] = {"key": api_key, "pageSize": 100}
            if page_token:
                params["pageToken"] = page_token
            response = await client.get(url, params=params)
            response.raise_for_status()
            payload = response.json()

            for item in payload.get("models", []):
                if not isinstance(item, dict) or not _is_selectable_gemini_chat_model(item):
                    continue
                model_id = _normalize_gemini_model_id(str(item.get("name", "")))
                if not model_id:
                    continue
                display = str(item.get("displayName") or model_id).strip()
                description = str(item.get("description") or "").strip()
                input_limit = item.get("inputTokenLimit")
                context = int(input_limit) if isinstance(input_limit, (int, float)) else None
                note = "Google Gemini (API key)"
                if description:
                    note = description[:120]
                models.append(
                    ModelOption(
                        id=model_id,
                        label=display,
                        provider="gemini",
                        free=True,
                        context=context,
                        note=note,
                    )
                )

            page_token = str(payload.get("nextPageToken") or "").strip()
            if not page_token:
                break

    def sort_key(option: ModelOption):
        lower = option.id.lower()
        # Prefer flash/lite models first (usually faster/cheaper for this app), then pro, then others.
        family_rank = 3
        if "flash-lite" in lower or "flash_lite" in lower:
            family_rank = 0
        elif "flash" in lower:
            family_rank = 1
        elif "pro" in lower:
            family_rank = 2
        # Prefer newer/versioned names later in text sort by reversing isn't reliable; keep stable readable order.
        return (family_rank, lower)

    models.sort(key=sort_key)
    return models


async def _build_models_payload(settings: Settings) -> dict:
    source = "fallback"
    openrouter_models: list[ModelOption] = []
    gemini_models: list[ModelOption] = []

    try:
        openrouter_models = await fetch_openrouter_free_models()
        if openrouter_models:
            source = "openrouter"
    except Exception:
        openrouter_models = []

    try:
        gemini_models = await fetch_gemini_models(settings)
        if gemini_models:
            source = "gemini" if source == "fallback" else f"{source}+gemini"
    except Exception:
        gemini_models = []

    openrouter_ids = {model.id for model in openrouter_models}
    gemini_ids = {model.id for model in gemini_models}
    fallback_openrouter = [m for m in FALLBACK_FREE_MODELS if m.provider == "openrouter" and m.id not in openrouter_ids]
    fallback_gemini = [m for m in FALLBACK_FREE_MODELS if m.provider == "gemini" and m.id not in gemini_ids]
    ollama_models = [m for m in FALLBACK_FREE_MODELS if m.provider == "ollama"]

    provider = settings.llm_provider.strip().lower()
    if provider in {"gemini", "google"}:
        # Only show Gemini models when Gemini is configured (other providers are not selectable).
        models = gemini_models or fallback_gemini
    elif provider == "ollama":
        models = ollama_models
    elif provider == "openrouter":
        models = (openrouter_models or fallback_openrouter) + ollama_models
    else:
        # Unknown provider: show only models matching the configured provider.
        same_provider = [m for m in FALLBACK_FREE_MODELS if m.provider == provider]
        models = same_provider or [ModelOption(settings.llm_model, f"{settings.llm_model} (Configured)", provider, True, note="Configured default")]

    # Ensure configured default is present/selectable.
    default_id = (settings.llm_model or "").strip()
    if default_id and all(m.id != default_id for m in models):
        models.insert(0, ModelOption(default_id, f"{default_id} (Configured default)", settings.llm_provider or "openrouter", True, note="Configured default"))

    # Deduplicate by id
    seen: set[str] = set()
    unique: list[ModelOption] = []
    for model in models:
        if model.id in seen:
            continue
        seen.add(model.id)
        unique.append(model)

    return {
        "models": [
            {
                "id": model.id,
                "label": model.label,
                "provider": model.provider,
                "free": model.free,
                "context": model.context,
                "note": model.note,
            }
            for model in unique
        ],
        "source": source,
        "defaultModel": settings.llm_model,
        "defaultProvider": settings.llm_provider,
    }


_MODELS_CACHE_TTL = 600.0
_MODELS_CACHE: dict[str, tuple[float, dict]] = {}
_MODELS_LOCK = asyncio.Lock()


async def list_free_models(settings: Settings | None = None) -> dict:
    """Cache the OpenRouter catalog for 10 minutes instead of fetching on every call."""
    settings = settings or get_settings()
    key = f"{settings.llm_provider}|{settings.llm_model}"
    cached = _MODELS_CACHE.get(key)
    if cached is not None and time.monotonic() - cached[0] < _MODELS_CACHE_TTL:
        return cached[1]
    async with _MODELS_LOCK:
        cached = _MODELS_CACHE.get(key)
        if cached is not None and time.monotonic() - cached[0] < _MODELS_CACHE_TTL:
            return cached[1]
        payload = await _build_models_payload(settings)
        _MODELS_CACHE[key] = (time.monotonic(), payload)
        return payload


def clear_models_cache() -> None:
    _MODELS_CACHE.clear()


def allowed_model_ids(models_payload: dict) -> set[str]:
    return {str(item["id"]) for item in models_payload.get("models", []) if isinstance(item, dict) and item.get("id")}
