from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..config import Settings, get_settings
from ..models import ChatDetail, ChatSession, Source, StoredChatMessage, TraceStep

DEFAULT_TITLE = "New research"

_SCHEMA = """
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  sources TEXT,
  trace TEXT,
  mode TEXT,
  error INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_chat
  ON messages(chat_id, created_at);
"""


def utc_now() -> str:
    """Match JavaScript's Date.toISOString() output exactly."""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def title_from_question(question: str) -> str:
    import re

    flat = re.sub(r"```[\s\S]*?```", " ", question)
    flat = re.sub(r"[#*_>`]", " ", flat)
    flat = re.sub(r"\s+", " ", flat).strip()
    if not flat:
        return DEFAULT_TITLE
    title = f"{flat[:69].rstrip()}…" if len(flat) > 72 else flat
    return title[0].upper() + title[1:]


def _parse_json(raw: str | None) -> Any:
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


class ChatDatabase:
    """SQLite chat history using the same schema as the Next.js demo."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.data_dir = self.settings.resolved_data_dir()
        self.path = self.data_dir / "agent-rag.db"
        self._lock = threading.RLock()
        self._connection: sqlite3.Connection | None = None

    @property
    def connection(self) -> sqlite3.Connection:
        if self._connection is not None:
            return self._connection
        self.data_dir.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path, check_same_thread=False)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode = WAL;")
        connection.execute("PRAGMA foreign_keys = ON;")
        connection.executescript(_SCHEMA)
        connection.commit()
        self._connection = connection
        return connection

    def close(self) -> None:
        with self._lock:
            if self._connection is not None:
                self._connection.close()
                self._connection = None

    def _session(self, row: sqlite3.Row) -> ChatSession:
        return ChatSession(
            id=row["id"],
            title=row["title"],
            createdAt=row["created_at"],
            updatedAt=row["updated_at"],
            messageCount=int(row["message_count"] or 0),
            preview=row["preview"],
        )

    def _message(self, row: sqlite3.Row) -> StoredChatMessage:
        sources = _parse_json(row["sources"])
        trace = _parse_json(row["trace"])
        return StoredChatMessage(
            id=row["id"],
            chatId=row["chat_id"],
            role=row["role"],
            content=row["content"],
            sources=[Source(**source) for source in sources] if isinstance(sources, list) else None,
            trace=[TraceStep(**step) for step in trace] if isinstance(trace, list) else None,
            mode=row["mode"] if row["mode"] in ("llm", "demo") else None,
            error=bool(row["error"]),
            createdAt=row["created_at"],
        )

    _SESSION_SQL = """
        SELECT c.id, c.title, c.created_at, c.updated_at,
               (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
               (SELECT m.content FROM messages m WHERE m.chat_id = c.id
                 ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS preview
          FROM chats c
    """

    def create_chat(self, title: str = DEFAULT_TITLE) -> ChatSession:
        now = utc_now()
        session = ChatSession(
            id=str(uuid.uuid4()),
            title=title.strip()[:120] or DEFAULT_TITLE,
            createdAt=now,
            updatedAt=now,
            messageCount=0,
            preview=None,
        )
        with self._lock:
            connection = self.connection
            connection.execute(
                "INSERT INTO chats (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (session.id, session.title, now, now),
            )
            connection.commit()
        return session

    def list_chats(self, limit: int = 60) -> list[ChatSession]:
        with self._lock:
            rows = self.connection.execute(
                f"{self._SESSION_SQL} ORDER BY c.updated_at DESC LIMIT ?",
                (max(1, min(200, limit)),),
            ).fetchall()
        return [self._session(row) for row in rows]

    def get_chat(self, chat_id: str) -> ChatDetail | None:
        with self._lock:
            row = self.connection.execute(f"{self._SESSION_SQL} WHERE c.id = ?", (chat_id,)).fetchone()
            if row is None:
                return None
            messages = self.connection.execute(
                "SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC, rowid ASC",
                (chat_id,),
            ).fetchall()
        session = self._session(row)
        return ChatDetail(**session.model_dump(), messages=[self._message(message) for message in messages])

    def chat_exists(self, chat_id: str) -> bool:
        with self._lock:
            row = self.connection.execute("SELECT 1 FROM chats WHERE id = ?", (chat_id,)).fetchone()
        return row is not None

    def add_message(
        self,
        chat_id: str,
        role: str,
        content: str,
        sources: list[Source] | None = None,
        trace: list[TraceStep] | None = None,
        mode: str | None = None,
        error: bool = False,
    ) -> StoredChatMessage:
        now = utc_now()
        message = StoredChatMessage(
            id=str(uuid.uuid4()),
            chatId=chat_id,
            role=role,  # type: ignore[arg-type]
            content=content,
            sources=sources,
            trace=trace,
            mode=mode,  # type: ignore[arg-type]
            error=error,
            createdAt=now,
        )
        with self._lock:
            connection = self.connection
            connection.execute(
                """INSERT INTO messages
                     (id, chat_id, role, content, sources, trace, mode, error, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    message.id,
                    chat_id,
                    role,
                    content,
                    json.dumps(
                        [source.model_dump() if hasattr(source, "model_dump") else source for source in sources],
                        ensure_ascii=False,
                    )
                    if sources
                    else None,
                    json.dumps(
                        [step.model_dump() if hasattr(step, "model_dump") else step for step in trace],
                        ensure_ascii=False,
                    )
                    if trace
                    else None,
                    mode,
                    1 if error else 0,
                    now,
                ),
            )
            current = connection.execute("SELECT title FROM chats WHERE id = ?", (chat_id,)).fetchone()
            should_retitle = role == "user" and current is not None and current["title"] == DEFAULT_TITLE
            title = title_from_question(content) if should_retitle else (current["title"] if current else DEFAULT_TITLE)
            connection.execute(
                "UPDATE chats SET updated_at = ?, title = ? WHERE id = ?",
                (now, title, chat_id),
            )
            connection.commit()
        return message

    def rename_chat(self, chat_id: str, title: str) -> bool:
        import re

        clean = re.sub(r"\s+", " ", title).strip()[:120]
        if not clean:
            return False
        with self._lock:
            connection = self.connection
            cursor = connection.execute(
                "UPDATE chats SET title = ?, updated_at = ? WHERE id = ?",
                (clean, utc_now(), chat_id),
            )
            connection.commit()
        return cursor.rowcount > 0

    def delete_chat(self, chat_id: str) -> bool:
        with self._lock:
            connection = self.connection
            cursor = connection.execute("DELETE FROM chats WHERE id = ?", (chat_id,))
            connection.commit()
        return cursor.rowcount > 0

    def delete_all_chats(self) -> None:
        with self._lock:
            connection = self.connection
            connection.executescript("DELETE FROM messages; DELETE FROM chats;")
            connection.commit()


_DATABASES: dict[str, ChatDatabase] = {}


def get_chat_db(settings: Settings | None = None) -> ChatDatabase:
    settings = settings or get_settings()
    key = str(settings.resolved_data_dir())
    if key not in _DATABASES:
        _DATABASES[key] = ChatDatabase(settings)
    return _DATABASES[key]


def close_chat_dbs() -> None:
    for database in _DATABASES.values():
        database.close()
    _DATABASES.clear()
