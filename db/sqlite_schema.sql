-- Agent RAG (FastAPI backend) — SQLite schema
-- ------------------------------------------------
-- The running Python backend creates this automatically on first start
-- (see backend/app/services/chat_db.py). This script is provided for
-- manual setup / inspection.
--
-- Default database file: backend/data/agent-rag.db
--
-- Apply manually (optional):
--   sqlite3 backend/data/agent-rag.db < db/sqlite_schema.sql

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS chats (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  created_at TEXT NOT NULL,  -- ISO-8601 UTC, e.g. 2026-05-08T12:34:56.789Z
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id         TEXT PRIMARY KEY,
  chat_id    TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content    TEXT NOT NULL,
  sources    TEXT,            -- JSON array of cited source objects, or NULL
  trace      TEXT,            -- JSON array of agent trace steps, or NULL
  mode       TEXT,            -- 'llm' | 'demo' | NULL
  error      INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_chat
  ON messages(chat_id, created_at);

-- Notes:
-- - Document metadata is stored as JSON at backend/data/documents.json.
-- - Original uploaded files are stored under backend/data/files/.
-- - Vector embeddings are stored in a persistent ChromaDB collection under
--   backend/data/chroma/ (created automatically; no SQL schema).
-- - For the optional PostgreSQL + pgvector migration, use db/schema.sql.
