from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Callable, Generic, TypeVar

from .bm25 import is_stopword

INSUFFICIENT_EVIDENCE = (
    "I could not find sufficient relevant information in your uploaded documents to answer this question."
)

GENERIC_QUERY_WORDS = set(
    """document documents doc docs uploaded upload library file files paper papers article articles author authors
    pdf according please explain describe summarize summarise tell give show find mention mentions mentioned discuss
    discusses discussed discussion information info details detail thing things something anything say says said
    report reports reported reporting overview each often must briefly matter matters limit limits relevant relevance
    based answer answers question questions about key main point points topic topics content contents inside
    overall general generally me my our us we""".split()
)

PROXIMITY_WINDOW = 6


@lru_cache(maxsize=20000)
def match_tokens(text: str) -> list[str]:
    # Treat thousands separators as part of one number: "42,000" -> "42000".
    normalised = re.sub(r"(?<=\d),(?=\d{3}(?:\D|$))", "", text.lower())
    return re.findall(r"[a-z0-9]+(?:\.[0-9]+)?", normalised)


def question_terms(question: str) -> list[str]:
    terms: list[str] = []
    for token in match_tokens(question):
        if len(token) < 2:
            continue
        if is_stopword(token) or token in GENERIC_QUERY_WORDS:
            continue
        if token not in terms:
            terms.append(token)
    return terms


@lru_cache(maxsize=50000)
def term_matches(query_term: str, text_term: str) -> bool:
    if query_term == text_term:
        return True
    if re.search(r"\d", query_term) or re.search(r"\d", text_term):
        return False
    short, long = (query_term, text_term) if len(query_term) <= len(text_term) else (text_term, query_term)
    if len(short) < 5:
        return False
    if long.startswith(short) and len(long) - len(short) <= 4:
        return True
    stem = short[:-1] if short.endswith("e") else short
    return len(stem) >= 5 and long.startswith(stem) and len(long) - len(stem) <= 4


def contains_term(tokens: list[str], term: str) -> bool:
    return any(term_matches(term, token) for token in tokens)


@lru_cache(maxsize=2000)
def document_name_tokens(name: str) -> list[str]:
    stripped = re.sub(r"\.(pdf|txt|md|markdown)$", "", name, flags=re.I)
    return match_tokens(re.sub(r"[_-]+", " ", stripped))


@dataclass
class Evidence:
    relevant: bool
    score: float
    coverage: float
    proximity: float
    phrase: bool
    terms: list[str]
    matched_terms: list[str]
    threshold: float
    reason: str


@dataclass
class RelevanceModel:
    terms: list[str]
    assign: Callable[[str, str], Evidence]


def _percent(value: float) -> int:
    return round(value * 100)


def create_relevance_model(question: str, corpus: list[str], threshold: float) -> RelevanceModel:
    terms = question_terms(question)
    corpus_tokens = [match_tokens(text) for text in corpus]
    count = max(len(corpus_tokens), 1)

    weights: list[float] = []
    for term in terms:
        df = sum(1 for tokens in corpus_tokens if contains_term(tokens, term))
        weights.append(1 + math.log((count + 1) / (df + 1)))
    total_weight = sum(weights)

    def assess(text: str, doc_name: str) -> Evidence:
        if not terms:
            return Evidence(
                relevant=False,
                score=0.0,
                coverage=0.0,
                proximity=0.0,
                phrase=False,
                terms=terms,
                matched_terms=[],
                threshold=threshold,
                reason="The question does not contain a searchable topic.",
            )

        tokens = [*document_name_tokens(doc_name), *match_tokens(text)]
        occurrences: list[list[int]] = []
        for term in terms:
            occurrences.append([index for index, token in enumerate(tokens) if term_matches(term, token)])

        matched_terms = [term for term, found in zip(terms, occurrences) if found]
        matched_weight = sum(weight for weight, found in zip(weights, occurrences) if found)
        coverage = matched_weight / total_weight if total_weight > 0 else 0.0

        proximity = 0.0
        for anchor in [index for found in occurrences for index in found]:
            local_weight = 0.0
            for weight, found in zip(weights, occurrences):
                if any(abs(index - anchor) <= PROXIMITY_WINDOW for index in found):
                    local_weight += weight
            proximity = max(proximity, local_weight / total_weight if total_weight > 0 else 0.0)

        phrase = False
        for term_index in range(len(terms) - 1):
            if phrase:
                break
            for token_index in range(len(tokens) - 1):
                if term_matches(terms[term_index], tokens[token_index]) and term_matches(
                    terms[term_index + 1], tokens[token_index + 1]
                ):
                    phrase = True
                    break

        score = 0.55 * coverage + 0.3 * proximity + (0.15 if phrase else 0.0)

        if len(terms) == 1:
            gate = coverage >= 0.999
        elif len(terms) == 2:
            gate = coverage >= 0.999 and (phrase or proximity >= 0.6)
        else:
            # Multi-part questions spread their key terms across a passage. A
            # six-token window is too small for those, so require broad coverage
            # plus a meaningful local cluster (or an exact adjacent phrase).
            gate = coverage >= 0.5 and (phrase or proximity >= 0.25)

        relevant = gate and score >= threshold

        if not matched_terms:
            reason = "None of the question's key terms appear in this passage."
        elif coverage < 0.5 and len(terms) > 2:
            reason = f"Only {len(matched_terms)} of {len(terms)} key terms matched ({_percent(coverage)}% weighted)."
        elif proximity < 0.25 and len(terms) > 2:
            reason = (
                "Key terms appear, but not together in one part of the passage "
                f"({_percent(proximity)}% local co-occurrence)."
            )
        elif not relevant:
            reason = (
                "The passage is related but too weak to answer the question "
                f"({_percent(score)}% relevance, need {_percent(threshold)}%)."
            )
        else:
            reason = (
                f"Matched {len(matched_terms)} of {len(terms)} key terms "
                f"({_percent(coverage)}% weighted, {_percent(proximity)}% local co-occurrence"
                f"{', exact phrase' if phrase else ''})."
            )

        return Evidence(
            relevant=relevant,
            score=score,
            coverage=coverage,
            proximity=proximity,
            phrase=phrase,
            terms=terms,
            matched_terms=matched_terms,
            threshold=threshold,
            reason=reason,
        )

    return RelevanceModel(terms=terms, assign=assess)


T = TypeVar("T")


@dataclass
class Candidate(Generic[T]):
    item: T
    evidence: Evidence


@dataclass
class RetrievalAssessment(Generic[T]):
    candidates: int
    assessed: list[Candidate[T]]
    relevant: list[Candidate[T]]
    best: Candidate[T] | None
    model: RelevanceModel


def assess_retrieval(
    question: str,
    candidates: list[T],
    corpus: list[str],
    threshold: float,
    text_of: Callable[[T], str],
    name_of: Callable[[T], str],
) -> RetrievalAssessment[T]:
    model = create_relevance_model(question, corpus, threshold)
    assessed = [Candidate(item=item, evidence=model.assign(text_of(item), name_of(item))) for item in candidates]
    best = max(assessed, key=lambda candidate: candidate.evidence.score) if assessed else None
    return RetrievalAssessment(
        candidates=len(assessed),
        assessed=assessed,
        relevant=[candidate for candidate in assessed if candidate.evidence.relevant],
        best=best,
        model=model,
    )
