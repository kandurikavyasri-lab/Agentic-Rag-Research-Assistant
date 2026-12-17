-- Agent RAG — MySQL 8.0 schema
-- ------------------------------------------------
-- Creates a local MySQL database and tables for Agent RAG.
--
-- NOTE: The current FastAPI app uses SQLite (chats) + JSON (documents) +
-- ChromaDB (vectors) by default and auto-creates its own storage.
-- This MySQL script is provided as a separate/local database setup as requested.
-- To make the app use MySQL you would need to update the backend configuration/code.
--
-- Run:
--   mysql -h 127.0.0.1 -P 3306 -u root -p < db/mysql_schema.sql

CREATE DATABASE IF NOT EXISTS agent_rag
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE agent_rag;

-- Chat sessions (matches the app's chat model)
CREATE TABLE IF NOT EXISTS chats (
  id         VARCHAR(36)  NOT NULL,
  title      VARCHAR(255) NOT NULL,
  created_at VARCHAR(32)  NOT NULL,  -- ISO-8601 UTC, e.g. 2026-05-08T12:34:56.789Z
  updated_at VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY idx_chats_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Chat messages (matches the app's message model)
CREATE TABLE IF NOT EXISTS messages (
  id         VARCHAR(36)  NOT NULL,
  chat_id    VARCHAR(36)  NOT NULL,
  role       ENUM('user','assistant') NOT NULL,
  content    LONGTEXT     NOT NULL,
  sources    JSON         NULL,      -- JSON array of cited source objects
  trace      JSON         NULL,      -- JSON array of agent trace steps
  mode       VARCHAR(16)  NULL,      -- 'llm' | 'demo'
  error      TINYINT(1)   NOT NULL DEFAULT 0,
  created_at VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY idx_messages_chat (chat_id, created_at),
  CONSTRAINT fk_messages_chat
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Document metadata (equivalent of the app's document store)
CREATE TABLE IF NOT EXISTS documents (
  id         VARCHAR(36)  NOT NULL,
  name       TEXT         NOT NULL,
  size       BIGINT       NOT NULL,
  pages      INT          NOT NULL,
  chunks     INT          NOT NULL,
  created_at VARCHAR(32)  NOT NULL,
  mime       VARCHAR(255) NOT NULL,
  file       TEXT         NOT NULL,  -- stored filename under backend/data/files/
  skipped_pages INT       NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Document chunks (text + metadata). Embedding stored as JSON array.
-- Note: MySQL 8.0 has no native pgvector type; for vector search use the
-- app's default ChromaDB store, or migrate to PostgreSQL + pgvector (db/schema.sql).
CREATE TABLE IF NOT EXISTS chunks (
  id         VARCHAR(128) NOT NULL,
  doc_id     VARCHAR(36)  NOT NULL,
  doc_name   TEXT         NOT NULL,
  page       INT          NOT NULL,
  idx        INT          NOT NULL,
  text       LONGTEXT     NOT NULL,
  embedding  JSON         NULL,      -- vector as JSON array of numbers (optional)
  PRIMARY KEY (id),
  KEY idx_chunks_doc_id (doc_id),
  CONSTRAINT fk_chunks_doc
    FOREIGN KEY (doc_id) REFERENCES documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Optional app metadata key/value store
CREATE TABLE IF NOT EXISTS app_meta (
  meta_key   VARCHAR(191) NOT NULL,
  meta_value TEXT         NOT NULL,
  PRIMARY KEY (meta_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
