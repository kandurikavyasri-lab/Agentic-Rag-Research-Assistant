"""Copy the existing Next.js demo data into the FastAPI backend.

The legacy demo keeps originals in ``.data/files``, document metadata in
``.data/store.json`` and chat history in ``.data/agent-rag.db``. This script
copies the originals and the SQLite database, then rebuilds the Chroma index
from the PDFs with PyMuPDF while keeping the original document IDs.

Usage (from the project root):

    backend\\.venv\\Scripts\\python.exe backend\\scripts\\migrate_legacy_data.py
    backend\\.venv\\Scripts\\python.exe backend\\scripts\\migrate_legacy_data.py --force
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.config import get_settings  # noqa: E402
from app.models import Doc  # noqa: E402
from app.services.chunking import chunk_pages  # noqa: E402
from app.services.documents import DocumentStore, StoredChunk  # noqa: E402
from app.services.pdf import parse_upload  # noqa: E402
from app.services.vectorstore import get_vector_store  # noqa: E402


def copy_chat_database(source: Path, destination: Path, force: bool) -> str:
    if not source.exists():
        return "no legacy chat database found"
    if destination.exists() and not force:
        return f"{destination} already exists (use --force to replace)"

    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(".db.tmp")
    temporary.unlink(missing_ok=True)
    src = sqlite3.connect(source)
    dst = sqlite3.connect(temporary)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    temporary.replace(destination)
    return f"copied chat history to {destination}"


def load_legacy_docs(store_path: Path) -> list[Doc]:
    payload = json.loads(store_path.read_text(encoding="utf-8"))
    return [Doc(**doc) for doc in payload.get("docs", []) if isinstance(doc, dict)]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source",
        type=Path,
        default=PROJECT_DIR / ".data",
        help="Legacy data directory (default: <project>/.data)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Replace an existing backend chat database and re-index documents",
    )
    args = parser.parse_args()

    source: Path = args.source.resolve()
    settings = get_settings()
    data_dir = settings.resolved_data_dir()
    store_path = source / "store.json"

    if not store_path.exists():
        print(f"error: {store_path} was not found")
        return 1

    docs = load_legacy_docs(store_path)
    print(f"legacy source : {source}")
    print(f"backend data  : {data_dir}")
    print(f"documents     : {len(docs)}")

    data_dir.mkdir(parents=True, exist_ok=True)
    document_store = DocumentStore(settings)
    vectors = get_vector_store(settings)

    migrated = 0
    for doc in docs:
        original = source / "files" / doc.file
        if not original.exists():
            print(f"  ! {doc.name}: original file {original} is missing, skipped")
            continue

        data = original.read_bytes()
        if args.force:
            vectors.delete_document(doc.id)

        parsed = parse_upload(doc.name, doc.mime, data)
        raw_chunks = chunk_pages(parsed.pages)
        chunks = [
            StoredChunk(
                id=f"{doc.id}-{index}",
                doc_id=doc.id,
                doc_name=doc.name,
                page=raw.page,
                index=raw.index,
                text=raw.text,
            )
            for index, raw in enumerate(raw_chunks)
        ]

        document_store.store_file(doc.file, data)
        vectors.replace_document(doc.id, chunks)
        document_store.upsert(doc.model_copy(update={"pages": parsed.total_pages, "chunks": len(chunks)}))
        migrated += 1
        skipped = f" ({len(parsed.empty_pages)} scanned pages skipped)" if parsed.empty_pages else ""
        print(f"  + {doc.name}: {parsed.total_pages} pages, {len(chunks)} chunks{skipped}")

    print(copy_chat_database(source / "agent-rag.db", data_dir / "agent-rag.db", args.force))
    print(f"done: {migrated} document(s), {vectors.count()} chunk(s) in ChromaDB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
