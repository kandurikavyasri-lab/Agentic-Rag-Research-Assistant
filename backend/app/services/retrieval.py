from __future__ import annotations

from dataclasses import dataclass

from ..config import Settings
from .bm25 import bm25_scores
from .documents import StoredChunk
from .relevance import PROXIMITY_WINDOW, match_tokens, question_terms, term_matches


@dataclass
class Hit:
    chunk: StoredChunk
    score: float
    dense: float
    lexical: float
    coverage: float
    proximity: float
    phrase: bool


def _normalise_weights(dense: float, lexical: float) -> tuple[float, float]:
    dense = max(0.0, dense)
    lexical = max(0.0, lexical)
    total = dense + lexical
    if total <= 0:
        return 0.6, 0.4
    return dense / total, lexical / total


def rank_candidates(
    query: str,
    chunks: list[StoredChunk],
    dense_scores: dict[str, float],
    weights: tuple[float, float],
    k: int,
) -> list[Hit]:
    if not chunks:
        return []

    dense_weight, lexical_weight = _normalise_weights(*weights)
    lexical = bm25_scores(query, [chunk.text for chunk in chunks])
    max_lexical = max(lexical, default=0.0) or 1e-9
    terms = question_terms(query)

    scored: list[Hit] = []
    for chunk, bm25 in zip(chunks, lexical):
        dense = max(0.0, dense_scores.get(chunk.id, 0.0))
        lex = bm25 / max_lexical
        tokens = [
            *match_tokens(chunk.doc_name.removesuffix(".pdf").removesuffix(".txt").removesuffix(".md")),
            *match_tokens(chunk.text),
        ]

        occurrences: list[list[int]] = []
        for term in terms:
            occurrences.append([index for index, token in enumerate(tokens) if term_matches(term, token)])
        matched = sum(1 for found in occurrences if found)
        coverage = matched / len(terms) if terms else 0.0

        proximity = 0.0
        for anchor in [index for found in occurrences for index in found]:
            local = sum(
                1 / len(terms)
                for found in occurrences
                if any(abs(index - anchor) <= PROXIMITY_WINDOW for index in found)
            )
            proximity = max(proximity, local)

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

        lexical_quality = (
            0.45 * lex + 0.25 * coverage + 0.2 * proximity + (0.1 if phrase else 0.0)
            if terms
            else lex
        )
        scored.append(
            Hit(
                chunk=chunk,
                score=dense_weight * dense + lexical_weight * lexical_quality,
                dense=dense,
                lexical=lexical_quality,
                coverage=coverage,
                proximity=proximity,
                phrase=phrase,
            )
        )

    scored.sort(key=lambda hit: (-hit.score, hit.chunk.index))
    return scored[: max(1, k)]


def candidate_count(settings: Settings) -> int:
    return max(40, settings.top_k_value * 8)
