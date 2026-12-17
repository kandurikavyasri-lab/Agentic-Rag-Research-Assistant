from __future__ import annotations

import json
import re
import threading
import uuid
from typing import Any

from ..config import Settings, get_settings
from ..models import ChatDetail, ChatSession, Source, StoredChatMessage, TraceStep
from . import db as sql_db

DEFAULT_TITLE = "New research"


def utc_now() -> str:
    """Match JavaScript's Date.toISOString() output exactly."""
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def title_from_question(question: str) -> str:
    flat = re.sub(r"```[\s\S]*?```", " ", question)
    flat = re.sub(r"[#*_>`]", " ", flat)
    flat = re.sub(r"\s+", " ", flat).strip()
    if not flat:
        return DEFAULT_TITLE
    title = f"{flat[:69].rstrip()}…" if len(flat) > 72 else flat
    return title[0].upper() + title[1:]


def _parse_json(raw: Any) -> Any:
    if not raw:
        return None
    if isinstance(raw, (list, dict)):
        return raw
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return None


def _dump(value: Any) -> str | None:
    if not value:
        return None
    return json.dumps(value, ensure_ascii=False, default=lambda item: item.model_dump() if hasattr(item, "model_dump") else str(item))


class ChatDatabase:
    """MySQL chat history stored in the agent_rag database."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self._lock = threading.RLock()
        sql_db.initialize()

    def _fetchone(self, query: str, params: tuple = ()) -> dict | None:
        connection = sql_db.connection()
        try:
            cursor = connection.cursor(dictionary=True)
            try:
                cursor.execute(query, params)
                return cursor.fetchone()
            finally:
                cursor.close()
        finally:
            connection.close()

    def _fetchall(self, query: str, params: tuple = ()) -> list[dict]:
        connection = sql_db.connection()
        try:
            cursor = connection.cursor(dictionary=True)
            try:
                cursor.execute(query, params)
                return cursor.fetchall()
            finally:
                cursor.close()
        finally:
            connection.close()

    def _execute(self, query: str, params: tuple = ()) -> int:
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

    def _session(self, row: dict) -> ChatSession:
        return ChatSession(
            id=str(row["id"]),
            title=str(row["title"]),
            createdAt=str(row["created_at"]),
            updatedAt=str(row["updated_at"]),
            messageCount=int(row.get("message_count") or 0),
            preview=row.get("preview"),
        )

    def _message(self, row: dict) -> StoredChatMessage:
        sources = _parse_json(row.get("sources"))
        trace = _parse_json(row.get("trace"))
        return StoredChatMessage(
            id=str(row["id"]),
            chatId=str(row["chat_id"]),
            role=str(row["role"]),  # type: ignore[arg-type]
            content=str(row["content"]),
            sources=[Source(**source) for source in sources] if isinstance(sources, list) else None,
            trace=[TraceStep(**step) for step in trace] if isinstance(trace, list) else None,
            mode=str(row["mode"]) if row.get("mode") in ("llm", "demo") else None,
            error=bool(row.get("error")),
            createdAt=str(row["created_at"]),
        )

    def create_chat(
        self, title: str = DEFAULT_TITLE, user_id: str = sql_db.LEGACY_USER_ID
    ) -> ChatSession:
        now = utc_now()
        session = ChatSession(
            id=str(uuid.uuid4()),
            title=title.strip()[:120] or DEFAULT_TITLE,
            createdAt=now,
            updatedAt=now,
            messageCount=0,
            preview=None,
        )
        self._execute(
            """INSERT INTO chats (id, user_id, title, created_at, updated_at)
               VALUES (%s, %s, %s, %s, %s)""",
            (session.id, user_id, session.title, now, now),
        )
        return session

    def list_chats(
        self, user_id: str = sql_db.LEGACY_USER_ID, limit: int = 60
    ) -> list[ChatSession]:
        rows = self._fetchall(
            """
            SELECT c.id, c.title, c.created_at, c.updated_at,
                   (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
                   (SELECT m.content FROM messages m WHERE m.chat_id = c.id
                     ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS preview
              FROM chats c
             WHERE c.user_id = %s
             ORDER BY c.updated_at DESC
             LIMIT %s
            """,
            (user_id, max(1, min(200, limit))),
        )
        return [self._session(row) for row in rows]

    def get_chat(
        self, chat_id: str, user_id: str = sql_db.LEGACY_USER_ID
    ) -> ChatDetail | None:
        row = self._fetchone(
            """
            SELECT c.id, c.title, c.created_at, c.updated_at,
                   (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
                   (SELECT m.content FROM messages m WHERE m.chat_id = c.id
                     ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS preview
              FROM chats c
             WHERE c.id = %s AND c.user_id = %s
            """,
            (chat_id, user_id),
        )
        if row is None:
            return None
        messages = self._fetchall(
            """SELECT * FROM messages
                WHERE chat_id = %s AND user_id = %s
                ORDER BY created_at ASC, id ASC""",
            (chat_id, user_id),
        )
        session = self._session(row)
        return ChatDetail(**session.model_dump(), messages=[self._message(message) for message in messages])

    def chat_exists(self, chat_id: str, user_id: str = sql_db.LEGACY_USER_ID) -> bool:
        return (
            self._fetchone(
                "SELECT 1 AS ok FROM chats WHERE id = %s AND user_id = %s",
                (chat_id, user_id),
            )
            is not None
        )

    def add_message(
        self,
        chat_id: str,
        role: str,
        content: str,
        sources: list[Source] | None = None,
        trace: list[TraceStep] | None = None,
        mode: str | None = None,
        error: bool = False,
        user_id: str = sql_db.LEGACY_USER_ID,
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
        # Ownership check before any write: a caller must not be able to append
        # to a conversation belonging to another account.
        current = self._fetchone(
            "SELECT title FROM chats WHERE id = %s AND user_id = %s", (chat_id, user_id)
        )
        if current is None:
            raise PermissionError("Conversation not found.")
        self._execute(
            """INSERT INTO messages
                 (id, chat_id, user_id, role, content, sources, trace, mode, error, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (
                message.id,
                chat_id,
                user_id,
                role,
                content,
                _dump(sources),
                _dump(trace),
                mode,
                1 if error else 0,
                now,
            ),
        )
        should_retitle = (
            role == "user" and current.get("title") == DEFAULT_TITLE
        )
        title = title_from_question(content) if should_retitle else current["title"]
        self._execute(
            """UPDATE chats SET updated_at = %s, title = %s
                WHERE id = %s AND user_id = %s""",
            (now, title, chat_id, user_id),
        )
        return message

    def rename_chat(
        self, chat_id: str, title: str, user_id: str = sql_db.LEGACY_USER_ID
    ) -> bool:
        clean = re.sub(r"\s+", " ", title).strip()[:120]
        if not clean:
            return False
        return self._execute(
            """UPDATE chats SET title = %s, updated_at = %s
                WHERE id = %s AND user_id = %s""",
            (clean, utc_now(), chat_id, user_id),
        ) > 0

    def delete_chat(self, chat_id: str, user_id: str = sql_db.LEGACY_USER_ID) -> bool:
        return self._execute(
            "DELETE FROM chats WHERE id = %s AND user_id = %s", (chat_id, user_id)
        ) > 0

    def delete_all_chats(self, user_id: str = sql_db.LEGACY_USER_ID) -> None:
        self._execute("DELETE FROM messages WHERE user_id = %s", (user_id,))
        self._execute("DELETE FROM chats WHERE user_id = %s", (user_id,))


_DATABASES: dict[str, ChatDatabase] = {}


def get_chat_db(settings: Settings | None = None) -> ChatDatabase:
    settings = settings or get_settings()
    key = "mysql"
    if key not in _DATABASES:
        _DATABASES[key] = ChatDatabase(settings)
    return _DATABASES[key]


def close_chat_dbs() -> None:
    _DATABASES.clear()
