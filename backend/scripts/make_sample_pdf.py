from __future__ import annotations

"""Create a small two-page PDF for manual smoke tests.

Usage:
    backend\\.venv\\Scripts\\python.exe backend\\scripts\\make_sample_pdf.py sample.pdf
"""

import sys
from pathlib import Path

import pymupdf as fitz


def main() -> int:
    target = Path(sys.argv[1] if len(sys.argv) > 1 else "sample.pdf")
    document = fitz.open()
    pages = [
        "ORBIT-42 FIELD MANUAL\nSection 1. Overview of the portable reactor.",
        "The ORBIT-42 engine reaches a maximum speed of 42,000 rpm. "
        "Its cooling loop uses liquid sodium and must be inspected every 500 hours.",
        "Section 3. Safety. Operators must wear a visor while the reactor is running.",
    ]
    for text in pages:
        page = document.new_page()
        page.insert_text((72, 96), text, fontsize=12)
    document.save(target)
    document.close()
    print(f"wrote {target} ({len(pages)} pages)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
