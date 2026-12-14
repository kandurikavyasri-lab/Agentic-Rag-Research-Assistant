from __future__ import annotations

import pymupdf as fitz

from app.services.chunking import chunk_pages
from app.services.pdf import parse_upload


def make_pdf(pages: list[str]) -> bytes:
    document = fitz.open()
    for text in pages:
        page = document.new_page()
        page.insert_text((72, 96), text, fontsize=12)
    data = document.tobytes()
    document.close()
    return data


def test_pymupdf_extracts_each_page_in_order() -> None:
    parsed = parse_upload(
        "manual.pdf",
        "application/pdf",
        make_pdf(["First page about alpha.", "Second page about beta.", "Third page about gamma."]),
    )
    assert parsed.kind == "pdf"
    assert parsed.total_pages == 3
    assert "alpha" in parsed.pages[0]
    assert "beta" in parsed.pages[1]
    assert "gamma" in parsed.pages[2]
    assert parsed.empty_pages == []


def test_chunking_preserves_page_numbers() -> None:
    pages = [
        "Alpha paragraph. " * 40,
        "Beta paragraph. " * 40,
        "Gamma paragraph. " * 40,
    ]
    chunks = chunk_pages(pages)
    assert chunks
    assert {chunk.page for chunk in chunks} == {1, 2, 3}
    assert all(chunk.page >= 1 for chunk in chunks)
    assert [chunk.index for chunk in chunks] == list(range(len(chunks)))


def test_plain_text_upload_is_supported() -> None:
    parsed = parse_upload("notes.txt", "text/plain", b"Variables store references to objects.\n\nUse meaningful names.")
    assert parsed.kind == "text"
    assert parsed.total_pages == 1
    assert "Variables store references" in parsed.pages[0]


def test_password_free_pdf_check_rejects_non_pdf_bytes() -> None:
    try:
        parse_upload("broken.pdf", "application/pdf", b"not really a pdf")
    except ValueError as exc:
        assert "not a valid PDF" in str(exc)
    else:
        raise AssertionError("expected a ValueError for invalid PDF bytes")
