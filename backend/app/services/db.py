from __future__ import annotations

import threading

import mysql.connector
from mysql.connector import Error as MySQLError
from mysql.connector import pooling

from ..config import get_settings

# Existing rows created before authentication existed are assigned to this
# non-login, blocked account. It keeps their data intact without exposing it.
LEGACY_USER_ID = "00000000-0000-0000-0000-000000000000"

_SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS users (
      id               VARCHAR(36)  NOT NULL,
      email            VARCHAR(320) NOT NULL,
      email_normalized VARCHAR(320) NOT NULL,
      password_hash    TEXT         NULL,
      name             VARCHAR(160) NOT NULL DEFAULT '',
      email_verified   TINYINT(1)   NOT NULL DEFAULT 0,
      status           ENUM('active','blocked') NOT NULL DEFAULT 'active',
      is_legacy        TINYINT(1)   NOT NULL DEFAULT 0,
      google_sub       VARCHAR(255) NULL,
      created_at       VARCHAR(32)  NOT NULL,
      last_login_at    VARCHAR(32)  NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_users_email (email_normalized),
      UNIQUE KEY uq_users_google_sub (google_sub)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS chats (
      id         VARCHAR(36)  NOT NULL,
      user_id    VARCHAR(36)  NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
      title      VARCHAR(255) NOT NULL,
      created_at VARCHAR(32)  NOT NULL,
      updated_at VARCHAR(32)  NOT NULL,
      PRIMARY KEY (id),
      KEY idx_chats_user_updated (user_id, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS messages (
      id         VARCHAR(36)  NOT NULL,
      chat_id    VARCHAR(36)  NOT NULL,
      user_id    VARCHAR(36)  NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
      role       ENUM('user','assistant') NOT NULL,
      content    LONGTEXT     NOT NULL,
      sources    JSON         NULL,
      trace      JSON         NULL,
      mode       VARCHAR(16)  NULL,
      error      TINYINT(1)   NOT NULL DEFAULT 0,
      created_at VARCHAR(32)  NOT NULL,
      PRIMARY KEY (id),
      KEY idx_messages_chat (chat_id, created_at),
      KEY idx_messages_user (user_id, created_at),
      CONSTRAINT fk_messages_chat FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS documents (
      id            VARCHAR(36)  NOT NULL,
      user_id       VARCHAR(36)  NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
      name          TEXT         NOT NULL,
      size          BIGINT       NOT NULL,
      pages         INT          NOT NULL,
      chunks        INT          NOT NULL,
      created_at    VARCHAR(32)  NOT NULL,
      mime          VARCHAR(255) NOT NULL,
      file          TEXT         NOT NULL,
      skipped_pages INT          NULL,
      PRIMARY KEY (id),
      KEY idx_documents_user (user_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS chunks (
      id        VARCHAR(128) NOT NULL,
      doc_id    VARCHAR(36)  NOT NULL,
      user_id   VARCHAR(36)  NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
      doc_name  TEXT         NOT NULL,
      page      INT          NOT NULL,
      idx       INT          NOT NULL,
      text      LONGTEXT     NOT NULL,
      embedding JSON         NULL,
      PRIMARY KEY (id),
      KEY idx_chunks_doc_id (doc_id),
      KEY idx_chunks_user (user_id),
      CONSTRAINT fk_chunks_doc FOREIGN KEY (doc_id) REFERENCES documents(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS app_meta (
      meta_key   VARCHAR(191) NOT NULL,
      meta_value TEXT         NOT NULL,
      PRIMARY KEY (meta_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash   VARCHAR(64)  NOT NULL,
      user_id      VARCHAR(36)  NOT NULL,
      created_at   BIGINT       NOT NULL,
      expires_at   BIGINT       NOT NULL,
      last_seen_at BIGINT       NOT NULL,
      ip           VARCHAR(64)  NULL,
      user_agent   VARCHAR(512) NULL,
      revoked      TINYINT(1)   NOT NULL DEFAULT 0,
      PRIMARY KEY (token_hash),
      KEY idx_sessions_user (user_id),
      KEY idx_sessions_expires (expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS auth_tokens (
      id         VARCHAR(36)  NOT NULL,
      user_id    VARCHAR(36)  NOT NULL,
      kind       ENUM('verify','reset') NOT NULL,
      token_hash VARCHAR(64)  NOT NULL,
      created_at BIGINT       NOT NULL,
      expires_at BIGINT       NOT NULL,
      used_at    BIGINT       NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_auth_tokens_hash (token_hash),
      KEY idx_auth_tokens_user (user_id, kind)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS rate_counters (
      bucket      VARCHAR(255) NOT NULL,
      window_start BIGINT      NOT NULL,
      hits        INT          NOT NULL DEFAULT 0,
      PRIMARY KEY (bucket)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS audit_logs (
      id         BIGINT       NOT NULL AUTO_INCREMENT,
      user_id    VARCHAR(36)  NULL,
      action     VARCHAR(80)  NOT NULL,
      detail     JSON         NULL,
      ip         VARCHAR(64)  NULL,
      user_agent VARCHAR(512) NULL,
      created_at VARCHAR(32)  NOT NULL,
      PRIMARY KEY (id),
      KEY idx_audit_user (user_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
]

# (table, column, definition) applied only when the column is absent so that
# databases created before the ownership columns keep all of their data.
_ADD_COLUMNS = [
    ("chats", "user_id", f"VARCHAR(36) NOT NULL DEFAULT '{LEGACY_USER_ID}'"),
    ("messages", "user_id", f"VARCHAR(36) NOT NULL DEFAULT '{LEGACY_USER_ID}'"),
    ("documents", "user_id", f"VARCHAR(36) NOT NULL DEFAULT '{LEGACY_USER_ID}'"),
    ("chunks", "user_id", f"VARCHAR(36) NOT NULL DEFAULT '{LEGACY_USER_ID}'"),
]

_ADD_INDEXES = [
    ("chats", "idx_chats_user_updated", "(user_id, updated_at)"),
    ("messages", "idx_messages_user", "(user_id, created_at)"),
    ("documents", "idx_documents_user", "(user_id, created_at)"),
    ("chunks", "idx_chunks_user", "(user_id)"),
]

_pool: pooling.MySQLConnectionPool | None = None
_pool_lock = threading.Lock()


def connection_config() -> dict:
    settings = get_settings()
    return {
        "host": settings.mysql_host,
        "port": settings.mysql_port,
        "user": settings.mysql_user,
        "password": settings.mysql_password,
        "database": settings.mysql_database,
        "charset": "utf8mb4",
        "use_unicode": True,
        "autocommit": True,
    }


def _ensure_database() -> None:
    settings = get_settings()
    config = {
        "host": settings.mysql_host,
        "port": settings.mysql_port,
        "user": settings.mysql_user,
        "password": settings.mysql_password,
    }
    connection = mysql.connector.connect(**config)
    try:
        cursor = connection.cursor()
        try:
            cursor.execute(
                f"CREATE DATABASE IF NOT EXISTS `{settings.mysql_database}` "
                "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
        finally:
            cursor.close()
    finally:
        connection.close()


def get_pool() -> pooling.MySQLConnectionPool:
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                config = connection_config()
                try:
                    _pool = pooling.MySQLConnectionPool(
                        pool_name="agent_rag",
                        pool_size=8,
                        **config,
                    )
                except MySQLError:
                    _ensure_database()
                    _pool = pooling.MySQLConnectionPool(
                        pool_name="agent_rag",
                        pool_size=8,
                        **config,
                    )
    return _pool


def _has_column(cursor, table: str, column: str) -> bool:
    cursor.execute(
        """SELECT 1 FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = %s AND column_name = %s
            LIMIT 1""",
        (table, column),
    )
    return cursor.fetchone() is not None


def _has_index(cursor, table: str, index: str) -> bool:
    cursor.execute(
        """SELECT 1 FROM information_schema.statistics
            WHERE table_schema = DATABASE() AND table_name = %s AND index_name = %s
            LIMIT 1""",
        (table, index),
    )
    return cursor.fetchone() is not None


def _run_migrations(cursor) -> None:
    for table, column, definition in _ADD_COLUMNS:
        if not _has_column(cursor, table, column):
            cursor.execute(f"ALTER TABLE `{table}` ADD COLUMN `{column}` {definition}")
    for table, index, columns in _ADD_INDEXES:
        if not _has_index(cursor, table, index):
            cursor.execute(f"ALTER TABLE `{table}` ADD KEY `{index}` {columns}")
    cursor.execute(
        """INSERT IGNORE INTO users
             (id, email, email_normalized, name, email_verified, status, is_legacy, created_at)
           VALUES (%s, %s, %s, %s, 1, 'blocked', 1, %s)""",
        (
            LEGACY_USER_ID,
            "legacy@localhost.invalid",
            "legacy@localhost.invalid",
            "Legacy local data",
            "2026-01-01T00:00:00.000Z",
        ),
    )


def initialize() -> None:
    global _pool
    _ensure_database()
    if _pool is not None:
        return
    connection = get_pool().get_connection()
    try:
        cursor = connection.cursor()
        try:
            for statement in _SCHEMA_STATEMENTS:
                cursor.execute(statement)
            _run_migrations(cursor)
            connection.commit()
        finally:
            cursor.close()
    finally:
        connection.close()


def connection():
    return get_pool().get_connection()
