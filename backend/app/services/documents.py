from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass
from pathlib import Path

from ..config import Settings, get_settings
from ..models import Doc


@dataclass
class StoredChunk:
    id: str
    doc_id: str
    doc_name: str
    page: int
    index: int
    text: str


class DocumentStore:
    """Document metadata persisted as JSON; originals live beside it."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.data_dir = self.settings.resolved_data_dir()
        self.files_dir = self.data_dir / "files"
        self.path = self.data_dir / "documents.json"
        self._lock = threading.RLock()
        self.files_dir.mkdir(parents=True, exist_ok=True)

    def _read(self) -> list[Doc]:
        try:
            payload = json.loads(self.path.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            return []
        docs = payload.get("docs", []) if isinstance(payload, dict) else []
        return [Doc(**doc) for doc in docs if isinstance(doc, dict)]

    def _write(self, docs: list[Doc]) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        payload = {"version": 1, "docs": [doc.model_dump() for doc in docs]}
        temporary = self.path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temporary, self.path)

    def list(self) -> list[Doc]:
        with self._lock:
            return self._read()

    def get(self, doc_id: str) -> Doc | None:
        return next((doc for doc in self.list() if doc.id == doc_id), None)

    def upsert(self, doc: Doc) -> None:
        with self._lock:
            docs = [existing for existing in self._read() if existing.id != doc.id]
            docs.insert(0, doc)
            self._write(docs)

    def delete(self, doc_id: str) -> Doc | None:
        with self._lock:
            docs = self._read()
            removed = next((doc for doc in docs if doc.id == doc_id), None)
            if removed is None:
                return None
            self._write([doc for doc in docs if doc.id != doc_id])
            return removed

    def store_file(self, name: str, data: bytes) -> Path:
        target = self.files_dir / name
        target.write_bytes(data)
        return target

    def file_path(self, name: str) -> Path:
        return self.files_dir / Path(name).name

    def delete_file(self, name: str) -> None:
        try:
            self.file_path(name).unlink(missing_ok=True)
        except OSError:
            pass
