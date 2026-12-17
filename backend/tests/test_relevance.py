from __future__ import annotations

from app.services.relevance import (
    INSUFFICIENT_EVIDENCE,
    assess_retrieval,
    create_relevance_model,
    match_tokens,
    question_terms,
)
from app.services.retrieval import rank_candidates
from app.services.documents import StoredChunk


def test_question_terms_drop_generic_words() -> None:
    terms = question_terms("According to the uploaded document, what are Python variables?")
    assert "python" in terms
    assert "variables" in terms
    assert "document" not in terms
    assert "uploaded" not in terms


def test_unrelated_passage_fails_the_gate() -> None:
    model = create_relevance_model("What is the capital of France?", ["The ORBIT-42 engine reaches 42,000 rpm."], 0.45)
    evidence = model.assign("The ORBIT-42 engine reaches 42,000 rpm.", "orbit.pdf")
    assert evidence.relevant is False
    assert evidence.score == 0


def test_matching_passage_passes_the_gate() -> None:
    model = create_relevance_model(
        "What maximum speed does the ORBIT-42 engine reach?",
        ["The ORBIT-42 engine reaches a maximum speed of 42,000 rpm."],
        0.45,
    )
    evidence = model.assign(
        "The ORBIT-42 engine reaches a maximum speed of 42,000 rpm.", "orbit.pdf"
    )
    assert evidence.relevant is True
    assert evidence.coverage == 1.0


def test_multi_part_question_passes_when_terms_are_spread_across_a_passage() -> None:
    text = (
        "Section 2. Performance and Cooling. The ORBIT-42 engine reaches a maximum "
        "speed of 42,000 rpm. Its cooling loop uses liquid sodium and must be "
        "inspected every 500 hours."
    )
    question = (
        "According to the PDF, what is the maximum speed of the ORBIT-42 engine, "
        "what does its cooling loop use, and how often must that cooling loop be inspected?"
    )
    model = create_relevance_model(question, [text], 0.45)
    evidence = model.assign(text, "ORBIT-42_Field_Manual.pdf")
    assert evidence.relevant is True
    assert evidence.score >= 0.45
    assert "42000" in match_tokens(text)


def test_assess_retrieval_keeps_only_relevant_candidates() -> None:
    corpus = [
        "The ORBIT-42 engine reaches a maximum speed of 42,000 rpm.",
        "Bananas are rich in potassium and grow in tropical climates.",
    ]
    candidates = [
        {"text": corpus[0], "docName": "orbit.pdf"},
        {"text": corpus[1], "docName": "fruit.pdf"},
    ]
    assessment = assess_retrieval(
        "What speed does ORBIT-42 reach?",
        candidates,
        corpus,
        0.45,
        lambda item: item["text"],
        lambda item: item["docName"],
    )
    assert len(assessment.relevant) == 1
    assert assessment.relevant[0].item["text"] == corpus[0]


def test_hybrid_ranking_prefers_specific_passage() -> None:
    chunks = [
        StoredChunk("a", "doc", "orbit.pdf", 1, 0, "The ORBIT-42 engine reaches 42,000 rpm."),
        StoredChunk("b", "doc", "fruit.pdf", 1, 1, "Bananas are rich in potassium."),
    ]
    hits = rank_candidates(
        "ORBIT-42 maximum speed",
        chunks,
        {"a": 0.9, "b": 0.1},
        (0.6, 0.4),
        2,
    )
    assert hits[0].chunk.id == "a"


def test_insufficient_evidence_message_is_exact() -> None:
    assert INSUFFICIENT_EVIDENCE == (
        "I could not find sufficient relevant information in your uploaded documents to answer this question."
    )
