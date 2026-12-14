from __future__ import annotations

import re
from dataclasses import dataclass

TARGET_CHARS = 950
OVERLAP_CHARS = 180
MIN_CHARS = 80


@dataclass
class RawChunk:
    page: int
    index: int
    text: str


def split_sentences(text: str) -> list[str]:
    normalised = re.sub(r"\s+", " ", text).strip()
    if not normalised:
        return []
    parts = re.split(r'(?<=[.!?])\s+(?=["\'(\[A-Z0-9])', normalised)
    return [part.strip() for part in parts if part.strip()]


def split_long_sentence(sentence: str, max_chars: int) -> list[str]:
    if len(sentence) <= max_chars:
        return [sentence]
    words = sentence.split(" ")
    pieces: list[str] = []
    buffer = ""
    for word in words:
        if buffer and len(buffer) + 1 + len(word) > max_chars:
            pieces.append(buffer.strip())
            buffer = word
        else:
            buffer += (" " if buffer else "") + word
    if buffer.strip():
        pieces.append(buffer.strip())
    return pieces


def page_units(text: str) -> list[str]:
    units: list[str] = []
    for paragraph in re.split(r"\n{2,}", text):
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        units.extend(split_sentences(paragraph))
    return units


def pack(units: list[str], target: int = TARGET_CHARS, overlap: int = OVERLAP_CHARS) -> list[str]:
    chunks: list[str] = []
    buffer: list[str] = []
    length = 0

    def flush() -> None:
        nonlocal length
        if not buffer:
            return
        chunks.append("\n".join(buffer).strip())
        while length > overlap and len(buffer) > 1:
            length -= len(buffer[0]) + 1
            buffer.pop(0)

    for unit in units:
        for piece in split_long_sentence(unit, target):
            if buffer and length + len(piece) > target:
                flush()
            buffer.append(piece)
            length += len(piece) + 1

    if buffer and (not chunks or length > overlap):
        chunks.append("\n".join(buffer).strip())

    return chunks


def chunk_pages(pages: list[str]) -> list[RawChunk]:
    output: list[RawChunk] = []
    index = 0
    for page_index, page in enumerate(pages):
        text = page.strip()
        if not text:
            continue
        pieces = pack(page_units(text))
        usable = [piece for piece in pieces if len(piece) >= MIN_CHARS]
        if not usable:
            output.append(RawChunk(page=page_index + 1, index=index, text=text))
            index += 1
            continue
        for piece in usable:
            output.append(RawChunk(page=page_index + 1, index=index, text=piece))
            index += 1
    return output
