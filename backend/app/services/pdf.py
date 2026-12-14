from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pymupdf as fitz

MAX_PAGES = 400
SCANNED_PAGE_CHARS = 20

LIGATURES = {
    "\ufb00": "ff",
    "\ufb01": "fi",
    "\ufb02": "fl",
    "\ufb03": "ffi",
    "\ufb04": "ffl",
    "\ufb05": "st",
    "\ufb06": "st",
    "\u00ad": "",
}


def clean_page(text: str) -> str:
    for source, replacement in LIGATURES.items():
        text = text.replace(source, replacement)
    text = text.replace("\x00", "").replace("\r", "")
    # Join words split across a line break by a hyphen.
    import re

    text = re.sub(r"([A-Za-z])-\n([a-z])", r"\1\2", text)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    return text.strip()


@dataclass
class ParsedDocument:
    pages: list[str]
    total_pages: int
    empty_pages: list[int]
    char_count: int
    kind: str


def _looks_like_pdf(data: bytes) -> bool:
    return data[:1024].find(b"%PDF-") >= 0


def parse_upload(name: str, mime: str, data: bytes) -> ParsedDocument:
    is_pdf = mime == "application/pdf" or name.lower().endswith(".pdf")
    if is_pdf:
        if not _looks_like_pdf(data):
            raise ValueError("this file is not a valid PDF (missing the %PDF header)")
        try:
            document = fitz.open(stream=data, filetype="pdf")
        except Exception as exc:  # pragma: no cover - defensive
            raise ValueError("the PDF could not be opened. It may be corrupted or password-protected") from exc

        try:
            if document.needs_pass:
                raise ValueError("this PDF is password-protected. Remove the password and upload it again")
            total_pages = min(document.page_count, MAX_PAGES)
            pages = [clean_page(document[i].get_text("text")) for i in range(total_pages)]
        finally:
            document.close()

        empty_pages = [index + 1 for index, page in enumerate(pages) if len(page) < SCANNED_PAGE_CHARS]
        return ParsedDocument(
            pages=pages,
            total_pages=total_pages,
            empty_pages=empty_pages,
            char_count=sum(len(page) for page in pages),
            kind="pdf",
        )

    try:
        decoded = data.decode("utf-8", errors="replace")
    except Exception as exc:  # pragma: no cover - defensive
        raise ValueError("this text file could not be decoded as UTF-8") from exc
    if "\x00" in decoded:
        raise ValueError("this is a binary file, not plain text")

    raw_pages = decoded.split("\f") if "\f" in decoded else [decoded]
    pages = [clean_page(page) for page in raw_pages][:MAX_PAGES]
    empty_pages = [index + 1 for index, page in enumerate(pages) if len(page) < SCANNED_PAGE_CHARS]
    return ParsedDocument(
        pages=pages,
        total_pages=len(pages),
        empty_pages=empty_pages,
        char_count=sum(len(page) for page in pages),
        kind="text",
    )


SUPPORTED_EXTENSIONS = (".pdf", ".txt", ".md", ".markdown")
ALLOWED_MIMES = {
    "application/pdf",
    "text/plain",
    "text/markdown",
    "text/x-markdown",
    "application/octet-stream",
    "",
}


def is_supported(name: str, mime: str) -> bool:
    lower = name.lower()
    extension_ok = any(lower.endswith(extension) for extension in SUPPORTED_EXTENSIONS)
    return extension_ok and (mime or "").lower() in ALLOWED_MIMES


def safe_filename(name: str) -> str:
    import re

    base = Path((name or "").replace("\\", "/")).name
    clean = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", base)
    clean = re.sub(r"\s+", " ", clean).strip()
    return clean[:160] or "document"


def scanned_pdf_message(name: str, empty_pages: list[int], total_pages: int) -> str:
    if len(empty_pages) >= total_pages:
        return (
            f"{name}: no selectable text was found. This looks like a scanned PDF - run OCR "
            "(e.g. OCRmyPDF) before uploading, or upload a text-based PDF."
        )
    listed = ", ".join(str(page) for page in empty_pages[:6])
    suffix = f", ... ({len(empty_pages)} pages total)" if len(empty_pages) > 6 else ""
    return (
        f"{name}: pages {listed}{suffix} appear to be scanned images; only text-based pages were indexed. "
        "Run OCR to include them."
    )
