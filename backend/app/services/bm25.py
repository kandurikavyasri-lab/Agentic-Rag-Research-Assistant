from __future__ import annotations

import math
import re

STOPWORDS = set(
    """a an the and or but if then than that this these those of in on at to for from with by as is are was were be been being
    it its their there here we you i they he she not no do does did can could should would may might will about into over
    under more most other such using used use also per via while what which who whom whose when where why how""".split()
)


def is_stopword(token: str) -> bool:
    return token in STOPWORDS


def tokenize(text: str) -> list[str]:
    raw = re.findall(r"[a-z0-9][a-z0-9'.\-]*", text.lower())
    tokens: list[str] = []
    for token in raw:
        clean = re.sub(r"^[^a-z0-9]+|[^a-z0-9]+$", "", token)
        if len(clean) > 1 and clean not in STOPWORDS:
            tokens.append(clean)
    return tokens


def bm25_scores(query: str, documents: list[str]) -> list[float]:
    query_terms = list(dict.fromkeys(tokenize(query)))
    count = len(documents)
    if not count or not query_terms:
        return [0.0] * count

    tokenized = [tokenize(document) for document in documents]
    average_length = sum(len(tokens) for tokens in tokenized) / count or 1.0

    document_frequency: dict[str, int] = {}
    for tokens in tokenized:
        for term in set(tokens):
            document_frequency[term] = document_frequency.get(term, 0) + 1

    k1 = 1.2
    b = 0.75
    scores: list[float] = []
    for tokens in tokenized:
        if not tokens:
            scores.append(0.0)
            continue
        term_frequency: dict[str, int] = {}
        for token in tokens:
            term_frequency[token] = term_frequency.get(token, 0) + 1

        score = 0.0
        for term in query_terms:
            frequency = term_frequency.get(term, 0)
            if not frequency:
                continue
            n = document_frequency.get(term, 0)
            idf = math.log(1 + (count - n + 0.5) / (n + 0.5))
            score += (idf * (frequency * (k1 + 1))) / (
                frequency + k1 * (1 - b + (b * len(tokens) / average_length))
            )
        scores.append(score)
    return scores
