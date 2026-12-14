from __future__ import annotations

from collections.abc import AsyncIterator

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from ..config import Settings, get_settings

ChatMsg = dict[str, str]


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

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self._model = None

    @property
    def enabled(self) -> bool:
        return self.settings.llm_enabled

    @property
    def model_name(self) -> str:
        return self.settings.llm_model

    def _build(self, streaming: bool = False):
        if not self.enabled:
            raise RuntimeError("No language model configured.")
        from langchain_openai import ChatOpenAI

        # A fresh instance keeps streaming and non-streaming calls independent.
        return ChatOpenAI(
            model=self.settings.llm_model,
            api_key=self.settings.llm_api_key,
            base_url=self.settings.llm_base_url.rstrip("/"),
            temperature=self.settings.llm_temperature,
            streaming=streaming,
            timeout=120,
            max_retries=1,
        )

    async def chat_text(self, messages: list[ChatMsg], temperature: float | None = None, max_tokens: int | None = None) -> str:
        model = self._build()
        if temperature is not None:
            model.temperature = temperature
        if max_tokens is not None:
            model.max_tokens = max_tokens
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
        model = self._build(streaming=True)
        if temperature is not None:
            model.temperature = temperature
        if max_tokens is not None:
            model.max_tokens = max_tokens
        async for chunk in model.astream(_messages(messages)):
            content = chunk.content
            if isinstance(content, list):
                text = "".join(str(part) for part in content)
            else:
                text = str(content)
            if text:
                yield text
