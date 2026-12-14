-- Agent RAG — PostgreSQL + pgvector schema
--
-- Run once against an empty database:
--   psql "$env:DATABASE_URL" -f db/schema.sql
--
-- EMBEDDING DIMENSION
--   text-embedding-3-small  1536  (default below)
--   text-embedding-3-large  3072
--   local demo embeddings    640
-- pgvector fixes the dimension per column. Change vector(1536) to match the
-- embedding model you will actually query with, then rebuild the index.
-- Re-embed the corpus before switching dimensions; mixed dimensions cannot
-- share a column or an HNSW index.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
  id          uuid PRIMARY KEY,
  name        text        NOT NULL,
  size        bigint      NOT NULL,
  pages       integer     NOT NULL,
  chunks      integer     NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  mime        text        NOT NULL,
  file        text        NOT NULL
);

CREATE TABLE IF NOT EXISTS chunks (
  id         text PRIMARY KEY,
  doc_id     uuid    NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  doc_name   text    NOT NULL,
  page       integer NOT NULL CHECK (page > 0),
  idx        integer NOT NULL,
  text       text    NOT NULL,
  embedding  vector(1536) NOT NULL,
  -- Lexical half of hybrid retrieval. Generated, so it can never drift from text.
  tsv        tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED
);

-- Dense ANN index. HNSW is the best default for read-heavy research workloads.
CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw
  ON chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- BM25-style lexical index (Postgres full-text ranking).
CREATE INDEX IF NOT EXISTS chunks_tsv_gin ON chunks USING gin (tsv);
CREATE INDEX IF NOT EXISTS chunks_doc_id_idx ON chunks (doc_id);

-- Which embedding model produced the vectors currently stored.
CREATE TABLE IF NOT EXISTS app_meta (
  key   text PRIMARY KEY,
  value text NOT NULL
);
