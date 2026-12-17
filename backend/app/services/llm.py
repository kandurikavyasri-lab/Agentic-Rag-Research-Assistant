from __future__ import annotations

from collections.abc import AsyncIterator
from functools import lru_cache
from typing import Any

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from ..config import Settings, get_settings

ChatMsg = dict[str, str]


@lru_cache(maxsize=32)
def _cached_chat_model(
    provider: str,
    model: str,
    api_key: str,
    base_url: str,
    temperature: float,
    streaming: bool,
    max_tokens: int | None,
    headers: tuple[tuple[str, str], ...] | None,
) -> Any:
    """Reuse one client per configuration instead of rebuilding it per call."""
    from langchain_openai import ChatOpenAI

    return ChatOpenAI(
        model=model,
        api_key=api_key,
        base_url=base_url,
        temperature=temperature,
        max_tokens=max_tokens,
        streaming=streaming,
        # Fail fast on a slow/queued provider instead of holding the UI for
        # two minutes. Free-tier retries only make the wait longer.
        timeout=30,
        max_retries=0,
        default_headers=dict(headers) if headers else None,
    )


def _messages(messages: list[ChatMsg]):
    converted = []
    for message in messages:
        role = message.get("role", "user")
        content = message.get("content", "")
        if role == "system":
            converted.append(SystemMessage(content=content))
        elif role == "assistant":
            converted.append(AIMessage(content=content))
        else:
            converted.append(HumanMessage(content=content))
    return converted


class LLMService:
    """Configurable OpenAI-compatible chat model through LangChain."""

    def __init__(self, settings: Settings | None = None, model: str | None = None) -> None:
        self.settings = settings or get_settings()
        self._model_override = model.strip() if isinstance(model, str) and model.strip() else None

    @property
    def enabled(self) -> bool:
        return self.settings.llm_enabled

    @property
    def model_name(self) -> str:
        return self._model_override or self.settings.llm_model

    @property
    def provider(self) -> str:
        return self.settings.llm_provider.strip().lower() or "openrouter"

    def _base_url(self) -> str:
        base = self.settings.llm_base_url.strip().rstrip("/")
        if self.provider == "ollama" and not base:
            return "http://localhost:11434/v1"
        if self.provider in {"gemini", "google"} and not base:
            return "https://generativelanguage.googleapis.com/v1beta/openai/"
        return base

    def _api_key(self) -> str:
        key = self.settings.llm_api_key.strip()
        if self.provider == "ollama" and not key:
            # langchain_openai requires a value; Ollama ignores it.
            return "ollama"
        return key

    def _build(
        self,
        streaming: bool = False,
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> Any:
        if not self.enabled:
            raise RuntimeError("No language model configured.")

        headers: tuple[tuple[str, str], ...] | None = None
        if self.provider == "openrouter":
            headers = (
                ("HTTP-Referer", "http://localhost:5173"),
                ("X-Title", "Agent RAG"),
            )

        return _cached_chat_model(
            self.provider,
            self.model_name,
            self._api_key(),
            self._base_url(),
            self.settings.llm_temperature if temperature is None else temperature,
            streaming,
            max_tokens,
            headers,
        )

    async def chat_text(self, messages: list[ChatMsg], temperature: float | None = None, max_tokens: int | None = None) -> str:
        model = self._build(temperature=temperature, max_tokens=max_tokens)
        response = await model.ainvoke(_messages(messages))
        content = response.content
        if isinstance(content, list):
            return "".join(str(part) for part in content).strip()
        return str(content).strip()

    async def stream_chat(
        self,
        messages: list[ChatMsg],
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> AsyncIterator[str]:
        model = self._build(streaming=True, temperature=temperature, max_tokens=max_tokens)
        async for chunk in model.astream(_messages(messages)):
            content = chunk.content
            if isinstance(content, list):
                text = "".join(str(part) for part in content)
            else:
                text = str(content)
            if text:
                yield text

    def supports_grounding(self) -> bool:
        provider = self.provider
        base = self._base_url().lower()
        return provider in {"gemini", "google"} or "generativelanguage.googleapis.com" in base

    async def grounded_chat_text(
        self,
        messages: list[ChatMsg],
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> str:
        """Answer using Gemini Google Search grounding (web)."""
        if not self.supports_grounding():
            raise RuntimeError("Web grounding is only configured for Gemini provider.")
        key = self._api_key()
        if not key:
            raise RuntimeError("No Gemini API key configured.")
        import httpx

        model = self.model_name
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        contents = []
        system_parts: list[str] = []
        for msg in messages:
            role = msg.get("role", "user")
            text = str(msg.get("content", ""))
            if role == "system":
                system_parts.append(text)
                continue
            contents.append({"role": "model" if role == "assistant" else "user", "parts": [{"text": text}]})
        if not contents:
            contents = [{"role": "user", "parts": [{"text": ""}]}]

        body: dict = {
            "contents": contents,
            "tools": [{"google_search": {}}],
            "generationConfig": {
                "temperature": self.settings.llm_temperature if temperature is None else temperature,
                "maxOutputTokens": 1024 if max_tokens is None else max_tokens,
            },
        }
        if system_parts:
            body["systemInstruction"] = {"parts": [{"text": "\n\n".join(system_parts)}]}

        async with httpx.AsyncClient(timeout=60) as client:
            resp = await client.post(url, params={"key": key}, json=body)
            resp.raise_for_status()
            data = resp.json()

        candidates = data.get("candidates") or []
        if not candidates:
            raise RuntimeError("Gemini returned no grounded answer.")
        parts = (((candidates[0] or {}).get("content") or {}).get("parts") or [])
        text = "".join(part.get("text", "") for part in parts if isinstance(part, dict)).strip()
        if not text:
            raise RuntimeError("Gemini returned an empty grounded answer.")
        return text
