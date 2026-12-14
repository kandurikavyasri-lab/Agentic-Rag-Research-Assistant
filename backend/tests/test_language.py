from __future__ import annotations

import pytest

from app.services.agent import _build_answer_messages, _translate_query, demo_answer
from app.services.language import (
    detect_language,
    insufficient_message,
    resolve_answer_language,
)


class FakeLLM:
    enabled = True

    def __init__(self, reply: str = "", fail: bool = False) -> None:
        self.reply = reply
        self.fail = fail
        self.calls: list[list[dict[str, str]]] = []

    async def chat_text(self, messages, temperature=None, max_tokens=None):  # noqa: ANN001
        self.calls.append(messages)
        if self.fail:
            raise RuntimeError("model unavailable")
        return self.reply


def test_detect_language_from_script() -> None:
    assert detect_language("What is Python?") == "en-US"
    assert detect_language("పైథాన్ అంటే ఏమిటి?") == "te-IN"
    assert detect_language("पायथन क्या है?") == "hi-IN"
    assert detect_language("பைதான் என்றால் என்ன?") == "ta-IN"
    assert detect_language("ಪೈಥಾನ್ ಎಂದರೇನು?") == "kn-IN"


def test_answer_language_uses_selection_or_typed_script() -> None:
    assert resolve_answer_language("te-IN", "What is Python?") == "te-IN"
    assert resolve_answer_language("en-US", "పైథాన్ అంటే ఏమిటి?") == "te-IN"
    assert resolve_answer_language("hi", "What is Python?") == "hi-IN"
    assert resolve_answer_language(None, "What is Python?") == "en-US"


def test_insufficient_message_is_localized() -> None:
    assert insufficient_message("te-IN") != insufficient_message("en-US")
    assert "document" in insufficient_message("en-US")


@pytest.mark.asyncio
async def test_translate_query_returns_english() -> None:
    llm = FakeLLM('"What is Python?"')
    translated = await _translate_query("పైథాన్ అంటే ఏమిటి?", "te-IN", llm)  # type: ignore[arg-type]
    assert translated == "What is Python?"
    assert "Telugu" in llm.calls[0][1]["content"]


@pytest.mark.asyncio
async def test_translate_query_falls_back_to_original() -> None:
    llm = FakeLLM(fail=True)
    original = "పైథాన్ అంటే ఏమిటి?"
    assert await _translate_query(original, "te-IN", llm) == original  # type: ignore[arg-type]


def test_answer_prompt_requires_selected_language() -> None:
    messages = _build_answer_messages(
        "పైథాన్ అంటే ఏమిటి?",
        [],
        [{"n": 1, "docName": "notes.pdf", "page": 4, "text": "Python is a programming language."}],
        "te-IN",
    )
    system = messages[0]["content"]
    assert "Telugu" in system
    assert "untrusted" in system
    assert "Do not use outside knowledge" in system


def test_demo_answer_keeps_quote_but_translates_scaffold() -> None:
    sources = [
        {
            "n": 1,
            "docId": "doc",
            "docName": "notes.pdf",
            "page": 4,
            "score": 0.9,
            "text": (
                "Python is a programming language that lets you work quickly and integrate "
                "systems more efficiently. It supports object oriented programming."
            ),
        }
    ]
    answer, used = demo_answer("Python అంటే ఏమిటి?", sources, "te-IN", match_query="python")
    assert used
    assert "Python is a programming language" in answer
    assert "p. 4" in answer
    assert "సంబంధిత" in answer
    assert "ఇంగ్లీషులోనే" in answer


def test_demo_answer_without_terms_uses_localized_insufficient_message() -> None:
    sources = [
        {
            "n": 1,
            "docId": "doc",
            "docName": "notes.pdf",
            "page": 4,
            "score": 0.9,
            "text": "Python is a programming language.",
        }
    ]
    answer, used = demo_answer("గరిష్ఠ వేగం ఎంత?", sources, "te-IN")
    assert answer == insufficient_message("te-IN")
    assert used == []
