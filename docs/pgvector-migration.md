# Moving Agent RAG from the JSON store to pgvector

The JSON store (`.data/store.json`) is deliberately simple: one process, one writer,
vectors in memory. It is fine for a laptop demo and a few hundred pages. Move to
Postgres + pgvector when you need:

- durable writes and concurrent requests without whole-file rewrites,
- more than a few thousand chunks without loading every vector into memory,
- SQL filtering/joins (e.g. per-collection or per-user libraries),
- managed backups and a path to multi-user deployment.

This guide is a **cutover**, not a dual-write migration. Keep the JSON file and
`.data/files/` backed up until the new stack is verified.

---

## 1. Architecture after the move

| Concern | Before | After |
| --- | --- | --- |
| Document + chunk metadata | `.data/store.json` | `documents`, `chunks` tables |
| Vectors | `chunks[].vector` in JSON | `chunks.embedding vector(N)` + HNSW index |
| Lexical index | BM25 computed in Node | `tsvector` column + GIN index |
| Original PDFs | `.data/files/` | unchanged (local disk), or S3/R2 later |
| In-memory cache | module-level JSON cache | short-lived index cache, invalidated on writes |

The original uploads stay on disk in this guide. Only metadata, text and vectors
move to Postgres. That keeps `/api/documents/:id/file` working unchanged and avoids
a second storage migration at the same time.

---

## 2. Start Postgres locally

```powershell
docker compose -f db/docker-compose.yml up -d
docker compose -f db/docker-compose.yml ps
```

The compose file publishes **5433** (so it will not fight a local Postgres on 5432)
and mounts `db/schema.sql` into the entrypoint. The schema only runs when the
volume is first created. To re-apply it manually:

```powershell
psql "postgres://agentrag:agentrag@localhost:5433/agentrag" -f db/schema.sql
```

Managed alternatives: Supabase and Neon both provide pgvector; use their pooled
connection string and set `PGSSL=require` (see below).

### Embedding dimension

`db/schema.sql` declares `vector(1536)` for `text-embedding-3-small`.

| Embedding model | Dimension |
| --- | --- |
| `text-embedding-3-small` | 1536 |
| `text-embedding-3-large` | 3072 |
| local demo (`local:hashed-640`) | 640 |

Pick the dimension **before** ingesting. To migrate a demo index, either change
the column to `vector(640)`, or switch to a live embedding model first and let the
app re-embed (this costs API calls). Mixed dimensions cannot share a column or an
HNSW index.

---

## 3. Install the driver and configure

```powershell
npm install pg
npm install --save-dev @types/pg
```

`.env.local`:

```env
DATABASE_URL=postgres://agentrag:agentrag@localhost:5433/agentrag
# Local Docker: leave unset. Managed providers: require
PGSSL=disable
PG_POOL_MAX=5
```

Add `pg` to `next.config.ts` so Next keeps it external:

```ts
const nextConfig: NextConfig = {
  serverExternalPackages: ['unpdf', 'pg'],
}
```

---

## 4. Add the connection pool

New file `lib/db.ts`:

```ts
import { Pool } from 'pg'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is not set.')

const globalForPg = globalThis as unknown as { agentRagPool?: Pool }

export const pool =
  globalForPg.agentRagPool ??
  new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX ?? 5),
    ssl: process.env.PGSSL === 'require' ? { rejectUnauthorized: false } : undefined,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  })

// Reuse the pool across hot reloads in development.
if (process.env.NODE_ENV !== 'production') globalForPg.agentRagPool = pool
```

For a managed database, prefer supplying the provider's CA instead of
`rejectUnauthorized: false`.

---

## 5. Add the Postgres store

New file `lib/store-pg.ts`. It mirrors the narrow operations the app actually
needs, instead of the old "load and mutate the whole world" API.

```ts
import { pool } from './db'
import type { Chunk, Doc } from './types'

type Index = { docs: Doc[]; chunks: Chunk[]; embedModel: string | null }

let cache: Index | null = null

export function invalidateCache(): void {
  cache = null
}

const parseVector = (value: string): number[] => JSON.parse(value) as number[]

export async function readIndex(): Promise<Index> {
  if (cache) return cache

  const [docs, chunks, meta] = await Promise.all([
    pool.query<Doc>(
      `SELECT id, name, size, pages, chunks, created_at::text AS "createdAt", mime, file
       FROM documents ORDER BY created_at DESC`,
    ),
    pool.query<{
      id: string
      docId: string
      docName: string
      page: number
      index: number
      text: string
      embedding: string
    }>(
      `SELECT id, doc_id AS "docId", doc_name AS "docName", page, idx AS "index", text,
              embedding::text AS embedding
       FROM chunks`,
    ),
    pool.query<{ value: string }>(`SELECT value FROM app_meta WHERE key = 'embed_model'`),
  ])

  cache = {
    docs: docs.rows,
    chunks: chunks.rows.map(({ embedding, ...row }) => ({ ...row, vector: parseVector(embedding) })),
    embedModel: meta.rows[0]?.value ?? null,
  }
  return cache
}

export async function listDocs(): Promise<Doc[]> {
  return (await readIndex()).docs
}

export async function getDoc(id: string): Promise<Doc | null> {
  const { rows } = await pool.query<Doc>(
    `SELECT id, name, size, pages, chunks, created_at::text AS "createdAt", mime, file
     FROM documents WHERE id = $1`,
    [id],
  )
  return rows[0] ?? null
}

export async function addDocument(doc: Doc, chunks: Chunk[], embedModel: string): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO documents (id, name, size, pages, chunks, created_at, mime, file)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [doc.id, doc.name, doc.size, doc.pages, doc.chunks, doc.createdAt, doc.mime, doc.file],
    )

    // For large documents, batch these with UNNEST/VALUES instead of one round trip per chunk.
    for (const chunk of chunks) {
      await client.query(
        `INSERT INTO chunks (id, doc_id, doc_name, page, idx, text, embedding)
         VALUES ($1, $2, $3, $4, $5, $6, $7::vector)`,
        [chunk.id, chunk.docId, chunk.docName, chunk.page, chunk.index, chunk.text, `[${chunk.vector.join(',')}]`],
      )
    }

    await client.query(
      `INSERT INTO app_meta (key, value) VALUES ('embed_model', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [embedModel],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
    invalidateCache()
  }
}

export async function removeDocument(id: string): Promise<Doc | null> {
  const { rows } = await pool.query<Doc>(
    `DELETE FROM documents WHERE id = $1
     RETURNING id, name, size, pages, chunks, created_at::text AS "createdAt", mime, file`,
    [id],
  )
  invalidateCache()
  return rows[0] ?? null
}

export async function setEmbedModel(model: string): Promise<void> {
  await pool.query(
    `INSERT INTO app_meta (key, value) VALUES ('embed_model', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [model],
  )
  if (cache) cache.embedModel = model
}

export async function setChunkVectors(rows: { id: string; vector: number[] }[]): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const row of rows) {
      await client.query(`UPDATE chunks SET embedding = $2::vector WHERE id = $1`, [
        row.id,
        `[${row.vector.join(',')}]`,
      ])
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
    invalidateCache()
  }
}
```

`documents` uses `ON DELETE CASCADE`, so deleting a document removes its chunks
without a second query.

---

## 6. Extract the file helpers

The three blob helpers in `lib/store.ts` only touch `.data/files/`. Move
`saveFile`, `readFile`, `deleteFile` and `safeFilename` into a new `lib/files.ts`
(identical bodies), then delete the JSON read/write code from `lib/store.ts`.

Update the imports:

- `app/api/documents/route.ts`
- `app/api/documents/[id]/route.ts`
- `app/api/documents/[id]/file/route.ts`

```ts
import { deleteFile, safeFilename, saveFile } from '@/lib/files'
import { readFile } from '@/lib/files'
```

---

## 7. Update the call sites

### `lib/agent.ts`

Replace `read` / `write` with the index API:

```ts
import { readIndex, setChunkVectors, setEmbedModel } from './store-pg'

async function ensureEmbeddings(emit: (event: AgentEvent) => void): Promise<void> {
  const expected = embedModelId()
  const index = await readIndex()
  if (!index.chunks.length) return
  if (index.embedModel === expected && index.chunks.every((chunk) => chunk.vector.length > 0)) return

  emit({ type: 'status', text: 'Re-indexing documents for the active embedding model' })
  const vectors = await embedTexts(index.chunks.map((chunk) => chunk.text))
  await setChunkVectors(index.chunks.map((chunk, i) => ({ id: chunk.id, vector: vectors[i] })))
  await setEmbedModel(expected)
}

export async function runAgent(/* … */) {
  const initial = await readIndex()
  if (!initial.chunks.length) throw new AgentError('No documents are indexed yet. …')

  await ensureEmbeddings(emit)
  const index = await readIndex() // refreshed after a possible re-embed
  // …use index.chunks everywhere the old code used initial.chunks
}
```

### `app/api/documents/route.ts`

```ts
// GET
import { listDocs } from '@/lib/store-pg'
const docs = await listDocs()
return Response.json({ docs })

// POST — after parse/chunk/embed
await saveFile(storedName, bytes)
try {
  await addDocument(doc, chunks, embedModelId())
} catch (error) {
  await deleteFile(storedName)
  throw error
}
```

### `app/api/documents/[id]/route.ts`

```ts
import { removeDocument } from '@/lib/store-pg'

const removed = await removeDocument(id)
if (!removed) return Response.json({ error: 'Document not found.' }, { status: 404 })
await deleteFile(removed.file)
return Response.json({ ok: true, id })
```

### `app/api/documents/[id]/file/route.ts`

```ts
import { getDoc } from '@/lib/store-pg'

const doc = await getDoc(id)
if (!doc) return new Response('Document not found.', { status: 404 })
// readFile(doc.file) stays exactly the same
```

### `app/api/status/route.ts`

```ts
const index = await readIndex()
documentCount: index.docs.length,
chunkCount: index.chunks.length,
```

At this point the app is persistent and concurrent at the metadata layer, but
retrieval still loads all chunks into memory and ranks them in JS. That is the
lowest-risk cutover.

---

## 8. Stage 2 — put hybrid retrieval in SQL

Once the persistence swap is verified, move ranking into Postgres. This is what
makes the migration pay off: the app stops loading every vector on each request.

Add to `lib/store-pg.ts`:

```ts
import type { HybridWeights } from './config'
import type { Hit } from './retrieve'

export async function searchChunks(
  queryVector: number[],
  query: string,
  k: number,
  weights: HybridWeights,
): Promise<Hit[]> {
  const vector = `[${queryVector.join(',')}]`
  const candidates = Math.max(40, k * 5)

  const { rows } = await pool.query(
    `WITH q AS (
       SELECT websearch_to_tsquery('english', $2) AS tsq
     ),
     vector_hits AS (
       SELECT id, GREATEST(0, 1 - (embedding <=> $1::vector)) AS dense
       FROM chunks
       ORDER BY embedding <=> $1::vector
       LIMIT $3
     ),
     lexical_hits AS (
       SELECT c.id, ts_rank_cd(c.tsv, q.tsq) AS lexical
       FROM chunks c, q
       WHERE c.tsv @@ q.tsq
       ORDER BY lexical DESC
       LIMIT $3
     ),
     max_lex AS (
       SELECT GREATEST(MAX(lexical), 1e-9) AS value FROM lexical_hits
     )
     SELECT c.id, c.doc_id AS "docId", c.doc_name AS "docName", c.page, c.idx AS "index", c.text,
            $4 * COALESCE(v.dense, 0)
              + $5 * COALESCE(l.lexical, 0) / (SELECT value FROM max_lex) AS score,
            COALESCE(v.dense, 0) AS dense,
            COALESCE(l.lexical, 0) / (SELECT value FROM max_lex) AS lexical
     FROM chunks c
     LEFT JOIN vector_hits v ON v.id = c.id
     LEFT JOIN lexical_hits l ON l.id = c.id
     WHERE v.id IS NOT NULL OR l.id IS NOT NULL
     ORDER BY score DESC
     LIMIT $6`,
    [vector, query, candidates, weights.dense, weights.lexical, k],
  )

  return rows.map((row) => ({
    chunk: {
      id: row.id,
      docId: row.docId,
      docName: row.docName,
      page: row.page,
      index: row.index,
      text: row.text,
      // The ranker only needs text/metadata; never feed this back into setChunkVectors.
      vector: [],
    },
    score: Number(row.score),
    dense: Number(row.dense),
    lexical: Number(row.lexical),
  }))
}
```

Then in `lib/agent.ts`, replace `search(vectors[i], q, initial.chunks)` with:

```ts
const hits = await searchChunks(vectors[i], q, config.retrieval.topK, config.retrieval.weights)
for (const hit of hits) {
  /* same pool-merge code as before */
}
```

Notes:

- `embedding::text AS embedding` is deliberately avoided in this hot path; the
  query returns scores, not vectors.
- The `vector` field on `Hit.chunk` is empty because the UI only needs text,
  document name and page. Do not feed these hits back into `setChunkVectors`.
- `pg` returns `numeric`/`double precision` as strings in some configurations;
  the `Number(...)` conversions keep the `Hit` type honest.
- `pg` also returns `timestamptz` as a JS `Date`, while `Doc.createdAt` is a
  string. The queries above cast it with `created_at::text` so the type contract
  holds and API responses stay JSON-safe. Alternatively configure a type parser
  with `pg.types.setTypeParser(1114, ...)`.
- Set `hnsw.ef_search` higher for better recall at the cost of latency, e.g.
  `SET hnsw.ef_search = 100` on connection, or `SET LOCAL` inside a transaction.
  The default is 40.
- Confirm the ANN index is used with `EXPLAIN (ANALYZE, BUFFERS)`. A sequential
  scan on `chunks` means the index is missing or the dimension changed.

### Keeping the eval harness useful

`npm run eval` currently uses the in-memory `rankChunks` path. After Stage 2,
port the sweep to `searchChunks` by passing weights through and rerunning the same
labelled set. Keep the eval labels unchanged — they measure the retrieval result,
regardless of whether JS or SQL computed it.

---

## 9. Migrate the existing index

Back up first:

```powershell
Copy-Item .data\store.json .data\store.backup.json
Copy-Item .data\files .data\files.backup -Recurse
```

Create `scripts/migrate-json-to-pg.mjs`:

```js
import { readFile } from 'node:fs/promises'
import pg from 'pg'

const { Pool } = pg
const store = JSON.parse(await readFile('.data/store.json', 'utf8'))
const expectedDim = Number(process.env.EMBED_DIM ?? 1536)

if (store.chunks.length) {
  const actual = store.chunks[0].vector.length
  if (actual !== expectedDim) {
    throw new Error(`Store vectors are ${actual}-d, but the schema expects ${expectedDim}-d. Re-embed first or change the schema.`)
  }
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const client = await pool.connect()

try {
  await client.query('BEGIN')

  for (const doc of store.docs) {
    await client.query(
      `INSERT INTO documents (id, name, size, pages, chunks, created_at, mime, file)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [doc.id, doc.name, doc.size, doc.pages, doc.chunks, doc.createdAt, doc.mime, doc.file],
    )
  }

  for (const chunk of store.chunks) {
    await client.query(
      `INSERT INTO chunks (id, doc_id, doc_name, page, idx, text, embedding)
       VALUES ($1, $2, $3, $4, $5, $6, $7::vector)
       ON CONFLICT (id) DO NOTHING`,
      [chunk.id, chunk.docId, chunk.docName, chunk.page, chunk.index, chunk.text, `[${chunk.vector.join(',')}]`],
    )
  }

  if (store.embedModel) {
    await client.query(
      `INSERT INTO app_meta (key, value) VALUES ('embed_model', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [store.embedModel],
    )
  }

  await client.query('COMMIT')
  console.log(`Migrated ${store.docs.length} documents and ${store.chunks.length} chunks.`)
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  client.release()
  await pool.end()
}
```

Run it after the schema and env are in place:

```powershell
node --env-file=.env.local scripts/migrate-json-to-pg.mjs
```

> If you were in demo mode, the store holds 640-d vectors. Either switch to a live
> embedding model first (which re-embeds the JSON store) or change the schema to
> `vector(640)` before migrating. Do not mix dimensions.

### Verify the migration

```powershell
psql $env:DATABASE_URL -c "SELECT count(*) AS docs FROM documents;"
psql $env:DATABASE_URL -c "SELECT count(*) AS chunks FROM chunks;"
psql $env:DATABASE_URL -c "SELECT embed_model FROM app_meta;"
```

Then start the app and check:

1. `/api/status` reports the same document/chunk counts.
2. An existing citation still opens the right PDF page.
3. Upload a new PDF, ask a question, then delete it — rows should disappear
   (`SELECT count(*) FROM chunks WHERE doc_id = '…'`).
4. `npm run eval` still returns the expected recall/MRR.

---

## 10. Cutover checklist

- [ ] `.data/store.json` and `.data/files/` backed up.
- [ ] Postgres reachable; `vector` extension installed.
- [ ] `vector(N)` matches the embedding model in use.
- [ ] `pg` installed; `serverExternalPackages` updated.
- [ ] `lib/db.ts`, `lib/store-pg.ts`, `lib/files.ts` added.
- [ ] Agent, documents, file and status routes switched.
- [ ] JSON read/write code removed (or kept on a branch for rollback).
- [ ] Migration script run; counts match.
- [ ] Hybrid SQL (Stage 2) selected and `EXPLAIN` shows the HNSW index.
- [ ] `npm run eval` re-run against the new retriever.
- [ ] `npm run verify` passes.

**Rollback:** keep the old `lib/store.ts` and `.data/` until the checklist passes.
Restoring is a code revert plus pointing the app back at the JSON store; no data
was deleted from `.data/` by the cutover.

---

## 11. Operations

- **Backups:** `pg_dump` the database; the PDFs still live in `.data/files/`, so
  back that directory up too (or move it to S3-compatible storage).
- **Pool size:** `PG_POOL_MAX=5` is plenty for a single-node app. Serverless
  functions need a pooled endpoint (Supabase pooler, Neon pooled URL, PgBouncer).
- **Index build:** build after bulk loading, not before. For large imports raise
  `maintenance_work_mem` and create the HNSW index afterwards.
- **`ef_search`:** tune alongside `RETRIEVE_TOP_K`; higher recall, more latency.
- **Files at scale:** local `.data/files/` breaks with multiple app instances.
  Move originals to S3/R2 and store the object key in `documents.file`; the file
  route becomes a redirect or a signed URL.
- **Auth/multi-tenancy:** add `owner_id` to `documents`, index it, and filter
  every query. Do that before exposing the app beyond localhost.

## 12. Alternatives

| Option | Fit |
| --- | --- |
| **pgvector** (this guide) | Best when you want one database for docs, chunks and vectors; SQL filtering; managed options (Supabase/Neon) |
| **Qdrant** | Strong filtering and hybrid search, but metadata/relational data lives elsewhere |
| **Chroma** | Fastest local prototype, less compelling at production scale |
| **Pinecone** | Fully managed ANN, no SQL joins, per-vector pricing |

For this app, pgvector keeps citations (`documents`/`chunks` join), lexical search
(`tsvector`) and vectors in one place, which is why it is the recommended path.
