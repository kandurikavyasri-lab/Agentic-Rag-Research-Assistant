from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path

from ..config import Settings, get_settings
from ..models import Doc
from . import db as sql_db


@dataclass
class StoredChunk:
    id: str
    doc_id: str
    doc_name: str
    page: int
    index: int
    text: str
    user_id: str = sql_db.LEGACY_USER_ID


class DocumentStore:
    """Document metadata persisted in MySQL; originals live on local disk."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.data_dir = self.settings.resolved_data_dir()
        self.files_dir = self.data_dir / "files"
        self.files_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        sql_db.initialize()

    def _read(self, user_id: str = sql_db.LEGACY_USER_ID) -> list[Doc]:
        connection = sql_db.connection()
        try:
            cursor = connection.cursor(dictionary=True)
            try:
                cursor.execute(
                    """SELECT id, name, size, pages, chunks, created_at, mime, file, skipped_pages
                         FROM documents
                        WHERE user_id = %s
                        ORDER BY created_at DESC""",
                    (user_id,),
                )
                rows = cursor.fetchall()
            finally:
                cursor.close()
        finally:
            connection.close()
        return [
            Doc(
                id=str(row["id"]),
                name=str(row["name"]),
                size=int(row["size"]),
                pages=int(row["pages"]),
                chunks=int(row["chunks"]),
                createdAt=str(row["created_at"]),
                mime=str(row["mime"]),
                file=str(row["file"]),
                skippedPages=int(row["skipped_pages"]) if row.get("skipped_pages") else None,
            )
            for row in rows
        ]

    def _exec(self, query: str, params: tuple) -> int:
        connection = sql_db.connection()
        try:
            cursor = connection.cursor()
            try:
                cursor.execute(query, params)
                connection.commit()
                return cursor.rowcount
            finally:
                cursor.close()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def list(self, user_id: str = sql_db.LEGACY_USER_ID) -> list[Doc]:
        with self._lock:
            return self._read(user_id)

    def get(self, doc_id: str, user_id: str = sql_db.LEGACY_USER_ID) -> Doc | None:
        return next((doc for doc in self.list(user_id) if doc.id == doc_id), None)

    def upsert(self, doc: Doc, user_id: str = sql_db.LEGACY_USER_ID) -> None:
        with self._lock:
            self._exec(
                """INSERT INTO documents
                     (id, user_id, name, size, pages, chunks, created_at, mime, file, skipped_pages)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   ON DUPLICATE KEY UPDATE
                     user_id = VALUES(user_id), name = VALUES(name), size = VALUES(size),
                     pages = VALUES(pages), chunks = VALUES(chunks),
                     created_at = VALUES(created_at), mime = VALUES(mime),
                     file = VALUES(file), skipped_pages = VALUES(skipped_pages)""",
                (
                    doc.id,
                    user_id,
                    doc.name,
                    doc.size,
                    doc.pages,
                    doc.chunks,
                    doc.createdAt,
                    doc.mime,
                    doc.file,
                    doc.skippedPages,
                ),
            )

    def delete(self, doc_id: str, user_id: str = sql_db.LEGACY_USER_ID) -> Doc | None:
        with self._lock:
            removed = self.get(doc_id, user_id)
            if removed is None:
                return None
            self._exec(
                "DELETE FROM documents WHERE id = %s AND user_id = %s", (doc_id, user_id)
            )
            return removed

    def store_file(self, name: str, data: bytes, user_id: str = sql_db.LEGACY_USER_ID) -> Path:
        target = self.file_path(name, user_id)
        target.write_bytes(data)
        return target

    def file_path(self, name: str, user_id: str = sql_db.LEGACY_USER_ID) -> Path:
        if user_id and user_id != sql_db.LEGACY_USER_ID:
            directory = self.files_dir / user_id
            directory.mkdir(parents=True, exist_ok=True)
            return directory / Path(name).name
        return self.files_dir / Path(name).name

    def delete_file(self, name: str, user_id: str = sql_db.LEGACY_USER_ID) -> None:
        try:
            self.file_path(name, user_id).unlink(missing_ok=True)
        except OSError:
            pass
