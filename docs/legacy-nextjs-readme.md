# Agent RAG — AI Research Assistant

A full-stack, multi-document research assistant. Upload PDFs, reports, TXT or Markdown files, ask a
question in plain language, and get an answer grounded in **your** library with **document- and
page-level citations** that open the original source at the cited page.

The app is implemented, built, tested, and has been run end-to-end in production mode. It works
offline in **demo mode** with no API key; adding an OpenAI-compatible key enables LLM-written
answers and the full multi-round agent loop.

---

## Status at a glance

| Item | Status |
| --- | --- |
| Frontend | Implemented (`app/page.tsx`, `app/dashboard/page.tsx`, `components/`) |
| Backend | Implemented as Next.js Route Handlers (`app/api/`) |
| PDF extraction + page numbers | Implemented (`lib/pdf.ts`) |
| Overlapping chunks + embeddings + vector index | Implemented (`lib/chunk.ts`, `lib/embed.ts`, `lib/store.ts`) |
| Agentic plan → retrieve → critique → answer | Implemented (`lib/agent.ts`); critique/follow-up requires LIVE mode |
| Persisted chat history | Implemented with SQLite via Node's built-in `node:sqlite` (`lib/chat-store.ts`) |
| Citations + source preview | Implemented; inline chips open the PDF at the cited page |
| Automated tests | **69 tests / 13 files pass** (`npm test`) |
| Type-check | Passes (`npm run typecheck`) |
| Production build | Passes (`npm run build`) |
| Live smoke test | **10/10 checks pass** (`npm run smoke` against `npm start`) |
| Real LLM provider calls | **Not verified** — no API key was available in this environment |
| Scanned-PDF OCR | Detected and explained, not implemented |

See [Verification](#verification) for the exact commands and results, and
[Limitations](#limitations) for the honest gaps.

---

## Why Next.js instead of FastAPI + React/Vite?

The recommended stack was React + Vite + TypeScript, Tailwind, FastAPI, LangChain, PyMuPDF,
ChromaDB and SQLite. This machine has **no working Python installation** (`python` and `py` are
unavailable), so a FastAPI service could not be installed, run, or tested here. Shipping untested
Python would have meant claiming a backend existed without ever executing it.

Instead, the project uses the existing **Next.js 16 / React 19 / TypeScript / Tailwind 4**
codebase already present in the workspace:

- **Backend:** Next.js Route Handlers on the Node runtime — a real HTTP API, not a mock.
- **PDF extraction:** `unpdf` (PDF.js-based), page by page, with magic-byte validation.
- **Embeddings:** hosted OpenAI-compatible embeddings in LIVE mode; deterministic local hashed
  embeddings in demo mode. No LangChain dependency is needed for this pipeline.
- **Vector storage:** a persistent JSON vector index with atomic writes. It stores real vectors and
  supports the full hybrid search path. A Postgres + pgvector migration guide and schema ship in
  `docs/` and `db/`.
- **Chat history:** SQLite through Node's built-in `node:sqlite` module (Node 22.5+; verified on
  Node 26.1.0).

This is a deliberate, justified deviation, not an unfinished FastAPI project. The same functional
requirements are met: upload, extraction with pages, overlapping chunks, embeddings, retrieval,
grounded answers, citations, deletion cleanup, chat history, validation, tests, and a production
build.

---

## Features

### Library and ingestion
- Drag-and-drop or browse upload, multiple files per request, XHR progress bar.
- PDF, TXT and Markdown support; PDFs are checked by magic bytes, not just extension/MIME.
- Per-file size limit and per-request file cap, both configurable.
- Safe storage names (UUIDs); original filenames are metadata only, so path traversal is impossible.
- Page-preserving extraction; scanned pages without a text layer are detected and reported per
  document instead of silently producing empty chunks.
- Sentence-aware overlapping chunks (~950 characters, 180-character overlap), never spanning pages.
- Real embeddings, then a persistent index. Deleting a document removes its chunks, file and
  metadata in one operation.

### Agentic question answering
- **Analyze:** decides whether the question needs document evidence; greetings and capability
  questions are answered directly. LIVE mode rewrites the question into up to three targeted
  queries; demo mode uses the question plus extracted keywords.
- **Retrieve:** hybrid search — cosine similarity plus BM25 — with configurable weights and top-K.
  Results from all queries merge into a candidate pool; passages found by multiple queries get a
  bonus. Ranking also rewards topic coverage, phrase matches and local co-occurrence so a passage
  that addresses the whole question outranks a single shared keyword.
- **Check evidence:** every candidate must pass an absolute relevance threshold based on weighted
  key-term coverage, local co-occurrence, phrase matches and corpus rarity. If nothing passes, the
  answer is withheld with a clear message and no sources are cited.
- **Critique:** in LIVE mode an evidence audit decides whether the passages are sufficient and, if
  not, issues a targeted follow-up query for another round (bounded by `MAX_ROUNDS`).
- **Select:** de-duplicates, caps chunks per document, and limits the answer to eight sources.
- **Answer:** streams a grounded answer with inline `[n]` citations. Demo mode quotes verbatim
  evidence instead of synthesising prose.
- **Verify:** citation audit flags markers outside the provided source list; answers with no
  citations are called out in the trace.

The UI exposes this as a live **agent trace** — plan, retrieval, re-search, answer, verify — rather
than hiding it behind a spinner.

### Chat and documents
- Streaming answers over Server-Sent Events.
- Conversation history persisted locally, with rename, delete, and "new chat".
- Reopening a saved conversation restores messages, sources, trace and mode.
- Document detail modal with per-page chunk counts and indexed excerpts.
- Original PDF viewer opens at the cited page; text sources preview inline.
- Citations that do not resolve to a retrieved source (for example a bibliography number such as
  `[36]` inside quoted evidence) stay plain text instead of becoming dead links.
- Empty states, inline errors, dismissible toasts, upload progress, and keyboard-friendly controls.
- Responsive layout with an off-canvas library on mobile and visible chat actions on touch screens.
- Overview dashboard at `/dashboard` with library statistics, recent documents, recent
  conversations and the retrieval workflow.

### Security and operations
- Magic-byte PDF validation, extension allow-list, size and count limits.
- UUID storage names and path resolution checks; uploaded filenames never become filesystem paths.
- API keys stay server-side; no secret is exposed to the browser bundle.
- Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy`, COOP) configured in `next.config.ts`.
- No permissive CORS by default; `ALLOWED_ORIGINS` opts specific origins in.
- HTTP `Range` support for the PDF viewer.
- Structured logs without document text or secrets.
- Atomic index writes; deletion cleans up originals, chunks and the index entry.

---

## Quick start (Windows PowerShell)

Requirements: **Node.js 22.5+** (built with Node 26.1.0) and npm. No Python required.

```powershell
cd "C:\Users\HI\Documents\Default Project"
npm install
npm run dev
```

Open <http://localhost:3000>. Upload a PDF and ask a question. The app starts in **DEMO** mode, so
no key is needed.

### Enable LIVE mode

```powershell
Copy-Item .env.example .env.local
notepad .env.local
```

Set at least:

```env
OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://api.openai.com/v1
CHAT_MODEL=gpt-4o-mini
EMBED_MODEL=text-embedding-3-small
```

Restart `npm run dev`. The header badge changes from `DEMO` to `LIVE`, and `/api/status` reports
`"mode":"llm"`. The endpoint must implement **both** `/chat/completions` and `/embeddings`, because
documents are embedded at ingestion time. Chat-only gateways will not work.

Provider presets are in `.env.example`:

| Provider | `OPENAI_BASE_URL` | Notes |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | Paid; default quality |
| Ollama | `http://localhost:11434/v1` | Free/local; `ollama pull llama3.1 nomic-embed-text` |
| LM Studio | `http://localhost:1234/v1` | Free/local GUI; enable the OpenAI-compatible server |
| Together AI | `https://api.together.xyz/v1` | Hosted OSS chat + embedding models |
| vLLM / LiteLLM / Azure proxy | your gateway URL | Any OpenAI-compatible chat + embeddings gateway |

Switching `EMBED_MODEL` changes vector dimensions; the next question or eval run re-embeds the
whole index automatically. That is convenient but costs API calls on a large library.

### Production mode

```powershell
npm run build
npm start
```

The production server listens on <http://localhost:3000>.

---

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENAI_API_KEY` | *(empty)* | Enables LLM answers and agent self-critique. Empty = demo mode. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible base URL; must serve chat **and** embeddings |
| `CHAT_MODEL` | `gpt-4o-mini` | Answer/planning/critique model |
| `EMBED_MODEL` | `text-embedding-3-small` | Embedding model; changing it re-embeds the index |
| `MAX_ROUNDS` | `2` | Maximum agent search rounds (1–5) |
| `HYBRID_DENSE_WEIGHT` | `0.6` | Cosine-similarity share of the hybrid score (normalised) |
| `HYBRID_LEXICAL_WEIGHT` | `0.4` | BM25 share of the hybrid score (normalised) |
| `RETRIEVE_TOP_K` | `8` | Passages retrieved per query (1–20); the agent cites at most 8 |
| `RELEVANCE_THRESHOLD` | `0.45` | Minimum absolute relevance (0.1–0.95) before a passage may be cited |
| `AGENT_RAG_DATA_DIR` | `.data` | Index, originals and chat database location |
| `MAX_FILE_MB` | `32` | Per-file upload limit in MiB (1–200) |
| `MAX_FILES_PER_UPLOAD` | `20` | Files accepted per upload request (1–50) |
| `ALLOWED_ORIGINS` | *(empty)* | Optional comma-separated browser origins for cross-origin use |
| `DATABASE_URL` | *(unset)* | Only for the optional pgvector migration |

`AGENT_RAG_DATA_DIR` must be writable by the server process. Tests use temporary directories and
never touch your real `.data`.

---

## How a question is answered

```text
question
   │
   ├─ 1. ANALYZE   conversational? answer directly and stop.
   │               otherwise plan 1–3 search queries        (LLM; heuristic in demo)
   │
   ├─ 2. RETRIEVE  hybrid search: dense + BM25, top-K per query
   │               merge into a candidate pool; multi-query hits get a bonus
   │
   ├─ 3. CRITIQUE  enough evidence?                           (LIVE mode only)
   │               no → targeted follow-up query → back to 2  (≤ MAX_ROUNDS)
   │
   ├─ 4. CHECK     absolute relevance gate: key-term coverage, local
   │               co-occurrence, phrase matches and corpus rarity.
   │               nothing relevant → withhold the answer and cite nothing.
   │
   ├─ 5. SELECT    de-duplicate, max 4 chunks per document, max 8 sources
   │
   ├─ 6. ANSWER    stream a grounded answer; every claim cites [n]
   │
   └─ 7. VERIFY    audit citation markers; flag unknown or missing citations
```

### Citation integrity

Sources are numbered once, before generation, and the model is instructed to cite only those
numbers. Clicking a chip opens `/api/documents/:id/file#page=N`, the original PDF at that page.
Only sources actually used are returned in the final event: cited sources in LIVE mode, quoted
passages in demo mode. Unknown markers stay verbatim text and are reported by the audit.

### Tuning retrieval

The dense/lexical blend is the main retrieval lever. A labelled eval harness uses the real
embedding and ranking code:

```powershell
Copy-Item eval\questions.example.json eval\questions.json
# edit eval\questions.json with questions about YOUR documents
npm run eval
```

It sweeps blends from `1.0/0.0` to `0.0/1.0` and prints recall@k, MRR and latency. Options:
`npm run eval -- --questions path\to\file.json`, `--k 5`, `--step 0.05`. Re-run after changing
chunking, embeddings or the document set.

---

## API

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/status` | Mode, models, retrieval config, counts, storage usage |
| `GET` | `/api/documents` | Document list (`docs[]`) |
| `POST` | `/api/documents` | Multipart upload (`files`); validates, extracts, chunks, embeds, indexes |
| `GET` | `/api/documents/:id` | Document detail with indexed page excerpts |
| `DELETE` | `/api/documents/:id` | Delete document, chunks, metadata and original file |
| `GET` | `/api/documents/:id/file` | Stream the original file; supports `Range` |
| `POST` | `/api/chat` | `{ question, history?, chatId? }` → `text/event-stream` |
| `GET` | `/api/chats` | Conversation list with previews |
| `GET` | `/api/chats/:id` | Conversation messages and metadata |
| `PATCH` | `/api/chats/:id` | Rename a conversation |
| `DELETE` | `/api/chats/:id` | Delete a conversation |

Chat stream events: `chat` (conversation id), `status`, `trace`, `sources`, `token`, `done`,
`error`.

Errors use JSON `{ "error": "..." }` with appropriate status codes (`400` invalid request or
malformed multipart, `404` missing document/chat, `413` too many files, `422` rejected files —
unsupported type, empty, oversized or unreadable — with a per-file `errors[]` list, `500`
unexpected failure). The chat endpoint validates body shape and caps question length.

---

## Data and privacy

- Everything is stored locally under `.data/` by default (git-ignored):
  - `store.json` — document metadata, chunks, vectors, embedding-model id;
  - `files/` — original uploads;
  - `agent-rag.db` — SQLite chat history.
- Deleting a document removes its file, chunks and metadata. Deleting a conversation removes its
  messages.
- **Demo mode:** no network calls and no data leaves the machine.
- **LIVE mode:** chunk text is sent to the configured provider for embeddings at ingestion and for
  answers at question time. Uploaded files are not sent as files; extracted text is.
- No auth and no multi-tenancy. This is a single-user local research tool. Do not expose it to the
  public internet without adding authentication, per-user scoping and rate limiting.

---

## Verification

All commands below were actually run in this workspace on Windows with Node 26.1.0.

```powershell
npm run typecheck   # tsc --noEmit — passed
npm test            # 13 test files, 69 tests — passed
npm run build       # production build — passed, no warnings
npm start           # production server on http://localhost:3000
npm run smoke       # 10/10 live checks against the running server — passed
```

Final smoke output (empty library, production build):

```text
PASS  API status — mode=demo, 0 docs, 0 chunks
PASS  Workspace page renders
PASS  Security headers present
PASS  Overview dashboard renders
PASS  Upload PDF — 2 pages, 2 chunks
PASS  Grounded answer — found ORBIT-42
PASS  Page citations — 1 source(s), page 1
PASS  Conversation persisted — a6e03edd
PASS  Document deleted — 0 documents remain
PASS  Test conversation cleaned up

10 live checks passed against http://localhost:3000
```

The smoke test generates a two-page PDF, uploads it through the real API, asks a question whose
answer is only in that PDF, checks the grounded answer and page citation, verifies chat persistence,
deletes the document, and removes the test conversation. It cleans up after itself.

Automated coverage includes:

- PDF magic-byte validation, page-preserving extraction, malformed/scanned input handling.
- Chunk overlap, page boundaries, short documents.
- BM25 scoring and hybrid ranking, including numeric queries.
- Agent plan/direct reply, retrieval, citation audit, unanswerable questions, multi-document
  evidence, LLM failure fallback (mocked HTTP).
- Document upload/list/detail/delete, invalid types, oversize files, missing API key.
- Chat persistence, rename/delete, SSE events.
- UI: library, citation chips, unknown-marker handling, responsive controls.

A manual browser pass also verified: upload a real 15-page arXiv PDF (58 chunks), the correct
`28.4 BLEU` answer, citation click → PDF page 8, document detail, history rename/delete controls,
dashboard, and mobile layouts at 390 px.

**Not verified:** real hosted LLM/embedding calls, because no API key was available. LIVE-mode code
paths are covered with mocked HTTP tests and fail gracefully, but they have not been exercised
against a live provider in this environment.

---

## Project structure

```text
app/
  page.tsx                       Main workspace: upload, chat, history, modals
  dashboard/page.tsx             Overview: stats, recent documents/conversations
  layout.tsx, globals.css        Root layout, design tokens, responsive styles
  api/
    status/route.ts              Mode, models, retrieval config, counts
    documents/route.ts           List + multipart ingest
    documents/[id]/route.ts      Detail + delete
    documents/[id]/file/route.ts Original file streaming (Range)
    chat/route.ts                SSE agent endpoint + persistence
    chats/route.ts               Conversation list
    chats/[id]/route.ts          Conversation detail/rename/delete
components/
  Library.tsx                    Dropzone, documents, history, progress, errors
  ChatMessage.tsx                Bubbles, streaming state, sources, citations
  Markdown.tsx                   Markdown + safe citation chips
  SourceList.tsx                 Source cards
  Trace.tsx                      Agent trace timeline
  Viewer.tsx                     PDF/text source viewer
  DocumentDetail.tsx             Per-page excerpts, delete, open original
  Toasts.tsx                     Dismissible notifications
lib/
  config.ts                      Env parsing, limits, retrieval config
  pdf.ts                         PDF/TXT/MD extraction, magic bytes, scanned pages
  chunk.ts                       Sentence-aware overlapping chunker
  embed.ts                       Hosted or local hashed embeddings
  bm25.ts                        BM25 tokenizer/scoring
  retrieve.ts                    Hybrid ranking
  agent.ts                       Analyze → retrieve → critique → answer → verify
  llm.ts                         OpenAI-compatible chat client (stream + JSON)
  store.ts                       Persistent vector index, atomic writes, safe paths
  chat-store.ts                  SQLite chat schema and queries
  logger.ts, format.ts, types.ts
  upload.ts                      Upload response parsing + actionable 502/limit errors
scripts/
  smoke-test.mjs                 Live end-to-end check
  eval-hybrid.ts                 Retrieval weight sweep
tests/                           69 Vitest tests + helpers
db/
  schema.sql                     Optional Postgres + pgvector schema
  docker-compose.yml             Local pgvector stack
docs/
  pgvector-migration.md          Step-by-step vector-DB cutover
eval/
  questions.example.json         Labelled eval-set template
```

---

## Optional: Postgres + pgvector

The JSON index is intentional for a laptop demo: zero infra, inspectable, fast for a few hundred
pages. For concurrent writes or thousands of chunks, `docs/pgvector-migration.md`, `db/schema.sql`
and `db/docker-compose.yml` provide a complete cutover. Original files can stay in `.data/files/`;
only metadata and vectors move. This migration is **not applied** in the running app.

---

## Limitations

- **LIVE LLM calls are unverified** in this environment (no key). Demo mode is the verified path.
- **Scanned PDFs** are detected and reported, but OCR (Tesseract) is not implemented. Pages without
  a text layer are skipped with a visible notice.
- **Demo mode is extractive**, not generative: it quotes evidence. The full self-critique and
  follow-up loop requires LIVE mode.
- **Single-user, no auth, no rate limiting.** Not ready for public deployment.
- **JSON vector index**: the whole index is read into memory per request. Fine for a laptop-sized
  library; use pgvector for scale.
- Chunk size is fixed; an OCR/layout-aware chunker and a cross-encoder reranker are the next
  quality improvements.
- Long conversations are not summarised; only the last few turns are sent as history.
- The PDF viewer relies on the browser's built-in PDF renderer. Text sources preview inline.

---

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `No documents are indexed yet` | Upload a file first; check `/api/status` counts. |
| Upload shows `502 Bad Gateway` / "app server is not responding" | The Next.js server is stopped or restarting. Start `npm run dev`, wait for `Ready`, then upload again. The UI now reports this instead of "unexpected response". |
| `Could not read a text layer` | The PDF is scanned or protected. Run OCR first or upload a text-based file. |
| Badge says `DEMO` after adding a key | Restart the server; ensure `.env.local` is in the project root and the key is non-empty. |
| `fetch failed` in smoke test | Start the server (`npm run dev` or `npm start`) before `npm run smoke`. |
| LLM errors but demo works | The provider must serve both chat and embeddings; check `OPENAI_BASE_URL` and model names. |
| Port 3000 in use | Stop the other process or run `npm run dev -- -p 3001` and set `SMOKE_BASE_URL`. |

---

Built as a complete, runnable implementation of the Agent RAG research-assistant brief.
