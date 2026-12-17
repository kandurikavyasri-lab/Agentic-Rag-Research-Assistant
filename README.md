# Agent RAG — AI Research Assistant

A full-stack, multi-document research assistant. Upload PDFs, reports, TXT or Markdown files,
ask a question in plain language, and get an answer grounded in **your** library with
**document- and page-level citations** that open the original source at the cited page.

The current application is:

- **Frontend:** React 19 + Vite 8 + TypeScript + Tailwind CSS 4
- **Backend:** Python 3.13 + FastAPI
- **PDF extraction:** PyMuPDF (page-preserving)
- **Embeddings:** Gemini REST embeddings (`gemini-embedding-001`) by default, with a deterministic
  hash backend for offline tests
- **Vector store:** ChromaDB
- **Answer generation:** configurable OpenAI-compatible LLM through LangChain; a deterministic
  demo mode works without any API key
- **Chat history and document metadata:** MySQL (`agent_rag` database)
- **Retrieval:** hybrid Chroma dense search + BM25, followed by a deterministic relevance gate

The original Next.js implementation is still in the repository and remains runnable. It is kept
as a reference until you decide to remove it. Its historical README is preserved at
[`docs/legacy-nextjs-readme.md`](docs/legacy-nextjs-readme.md).

---

## Project structure

```text
.
├─ backend/                       Python + FastAPI service
│  ├─ app/
│  │  ├─ main.py                  FastAPI application factory
│  │  ├─ config.py                environment settings (pydantic-settings)
│  │  ├─ models.py                API, document, chat and source models
│  │  ├─ api/
│  │  │  ├─ chat.py               POST /api/chat (SSE streaming)
│  │  │  ├─ chats.py              chat history CRUD
│  │  │  ├─ documents.py          upload, detail, file and delete endpoints
│  │  │  └─ status.py             workspace statistics
│  │  └─ services/
│  │     ├─ db.py                 MySQL connection pool and schema bootstrap
│  │     ├─ pdf.py                PyMuPDF extraction and validation
│  │     ├─ chunking.py           page-preserving overlapping chunker
│  │     ├─ embeddings.py         Gemini / hash embeddings
│  │     ├─ vectorstore.py        persistent ChromaDB collection
│  │     ├─ bm25.py               lexical scoring
│  │     ├─ retrieval.py          hybrid dense + BM25 ranking
│  │     ├─ relevance.py          evidence gate and insufficient-evidence handling
│  │     ├─ agent.py              plan → retrieve → evaluate → answer → verify
│  │     ├─ llm.py                LangChain OpenAI-compatible chat model
│  │     ├─ ingest.py             upload → extract → chunk → embed → index
│  │     ├─ documents.py          document metadata and original files
│  │     └─ chat_db.py            MySQL chat history
│  ├─ scripts/
│  │  ├─ migrate_legacy_data.py   copy and re-index the Next.js demo data
│  │  └─ make_sample_pdf.py       create a PDF for manual smoke tests
│  ├─ tests/                      pytest suite
│  ├─ data/                       original files and Chroma index (metadata lives in MySQL)
│  ├─ requirements.txt
│  ├─ pytest.ini
│  └─ .env.example
├─ frontend/                      React + Vite frontend
│  ├─ src/
│  │  ├─ App.tsx                  workspace / dashboard entry
│  │  ├─ pages/Workspace.tsx      copied workspace UI
│  │  ├─ pages/Dashboard.tsx      copied dashboard UI
│  │  ├─ components/              chat, library, viewer, trace, markdown, sources
│  │  ├─ lib/                     types, formatting and upload helpers
│  │  └─ index.css                Tailwind 4 theme and component styles
│  ├─ index.html
│  ├─ vite.config.ts              `/api` proxy to FastAPI on port 8000
│  └─ package.json
├─ app/                           legacy Next.js application (kept intact)
├─ components/ lib/               legacy Next.js frontend/backend modules
├─ .data/                         original demo data (kept intact)
└─ docs/legacy-nextjs-readme.md   original Next.js documentation
```

---

## Prerequisites

- **Python 3.13** (3.12 also works)
- **Node.js 20.19+ or 22.12+** (Node 26 is used here)
- **MySQL 8.0** running at `127.0.0.1:3306` with a user that can create/use the `agent_rag` database
- On Windows, the **Microsoft Visual C++ 2015–2022 x64 Redistributable** is required by PyMuPDF:

  ```powershell
  winget install -e --id Microsoft.VCRedist.2015+.x64
  ```

The default deployment uses the Gemini embedding API, so no local model download is needed.
Set `AGENT_RAG_EMBEDDING_BACKEND=sentence-transformers` only if you explicitly want local embeddings.

---

## Setup

Run these commands from the project root.

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

If `python` resolves to a Microsoft Store alias, use the interpreter directly, for example:

```powershell
& "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe" -m venv .venv
```

### 2. Frontend

```powershell
cd ..\frontend
npm install
```

### 3. Import the existing demo data (optional)

The original `.data` directory is left untouched. To copy its documents and chat history into the
FastAPI backend (chat history is imported into MySQL) and rebuild the Chroma index with PyMuPDF:

```powershell
cd ..\backend
.\.venv\Scripts\python.exe scripts\migrate_legacy_data.py
```

Use `--force` to replace existing MySQL chat history and re-index the documents. The script keeps
the original document IDs and imports the legacy SQLite chat history, including the conversation
`Explain python variables with examples`.

---

## Run the complete application

Open two terminals.

**Terminal 1 — FastAPI backend**

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

**Terminal 2 — Vite frontend**

```powershell
cd frontend
npm run dev
```

Open **http://localhost:5173**. Vite proxies `/api` to `http://127.0.0.1:8000`, so the UI and API
run as one application during development.

Useful URLs:

- Workspace: `http://localhost:5173/`
- Dashboard: `http://localhost:5173/dashboard`
- API docs: `http://127.0.0.1:8000/docs`
- Health check: `http://127.0.0.1:8000/api/health`

### Production build of the frontend

```powershell
cd frontend
npm run build
npm run preview
```

Serve `frontend/dist` behind a web server that rewrites unknown paths to `index.html` (the
dashboard route is `/dashboard`). Keep the `/api` proxy pointing at FastAPI.

---

## Configuration

Settings are read from `backend/.env` and from the existing project `.env.local`. Never commit real
keys. Start from [`backend/.env.example`](backend/.env.example). The MySQL connection defaults to
`root/root` at `127.0.0.1:3306` with database `agent_rag`; override it with `MYSQL_HOST`,
`MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD` and `MYSQL_DATABASE`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_RAG_DATA_DIR` | `backend/data` | Original files and Chroma index (metadata/chat in MySQL) |
| `AGENT_RAG_EMBEDDING_BACKEND` | `gemini` | `gemini`, `sentence-transformers` (optional), or `hash` |
| `AGENT_RAG_EMBEDDING_MODEL` | `gemini-embedding-001` | Gemini embedding model id |
| `AGENT_RAG_EMBEDDING_DIMENSIONS` | `768` | Gemini embedding output dimensions |
| `AGENT_RAG_CHROMA_COLLECTION` | `agent-rag` | Chroma collection name |
| `RETRIEVE_TOP_K` | `8` | Ranked passages per query |
| `HYBRID_DENSE_WEIGHT` | `0.6` | Dense share of the hybrid score |
| `HYBRID_LEXICAL_WEIGHT` | `0.4` | BM25 share of the hybrid score |
| `RELEVANCE_THRESHOLD` | `0.45` | Minimum evidence score before citing |
| `MAX_ROUNDS` | `1` | Live-mode retrieval/critique rounds (1 is fastest) |
| `MAX_FILE_MB` | `32` | Per-file upload limit |
| `MAX_FILES_PER_UPLOAD` | `20` | Files per upload request |
| `LLM_PROVIDER` | `openrouter` | `openrouter`, `groq`, or `ollama` (local/free) |
| `LLM_API_KEY` / `OPENAI_API_KEY` | empty | Provider key (leave empty for demo mode; Ollama can use `ollama`) |
| `LLM_BASE_URL` | `https://openrouter.ai/api/v1` | OpenAI-compatible endpoint |
| `LLM_MODEL` | `meta-llama/llama-3.1-8b-instruct:free` | Default selected free model |
| `LLM_TEMPERATURE` | `0.2` | Generation temperature |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Direct browser origins |
| `MYSQL_HOST` / `MYSQL_PORT` | `127.0.0.1` / `3306` | MySQL server |
| `MYSQL_USER` / `MYSQL_PASSWORD` | `root` / `root` | MySQL credentials |
| `MYSQL_DATABASE` | `agent_rag` | MySQL database for chat + document metadata |

### Demo mode vs live mode

- **Demo mode** (no API key / no local Ollama configured): the real PDF ingestion, chunking, embeddings, Chroma retrieval,
  BM25 ranking, relevance gate and page citations all run. Answers quote the strongest evidence
  verbatim instead of synthesising prose.
- **Live mode** (free model provider configured): the agent plans multiple searches, audits the evidence, and
  streams an LLM-written answer. Citations are checked against the retrieved source list before
  they reach the UI.

To enable live mode, edit `backend/.env` with a **free** option:

```dotenv
# OpenRouter (free models, needs a free key from https://openrouter.ai/keys)
LLM_PROVIDER=openrouter
LLM_API_KEY=your_openrouter_key
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_MODEL=meta-llama/llama-3.1-8b-instruct:free

# Groq (free tier, needs a free key)
# LLM_PROVIDER=groq
# LLM_API_KEY=your_groq_key
# LLM_BASE_URL=https://api.groq.com/openai/v1
# LLM_MODEL=llama-3.1-8b-instant

# Ollama (fully free/local, no API key)
# LLM_PROVIDER=ollama
# LLM_API_KEY=ollama
# LLM_BASE_URL=http://localhost:11434/v1
# LLM_MODEL=llama3.1
```

The workspace UI has a **model selector** (free models only). The backend also exposes `GET /api/models` and validates the selected model before chat.

---

## API

The FastAPI service preserves the JSON/SSE contract used by the existing UI.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Mode, models, retrieval settings, document/page/chunk counts |
| `GET` | `/api/documents` | List documents |
| `POST` | `/api/documents` | Multipart upload (`files`), multiple files per request |
| `GET` | `/api/documents/{id}` | Document metadata and per-page excerpts |
| `DELETE` | `/api/documents/{id}` | Delete a document, its file and its vectors |
| `GET` | `/api/documents/{id}/file` | Original file, with HTTP range support |
| `GET` | `/api/chats` | List conversations |
| `POST` | `/api/chats` | Create a conversation |
| `GET` | `/api/chats/{id}` | Conversation with messages, sources and traces |
| `PATCH` | `/api/chats/{id}` | Rename a conversation |
| `DELETE` | `/api/chats/{id}` | Delete a conversation |
| `POST` | `/api/chat` | Ask a question; returns `text/event-stream` events |
| `GET` | `/api/health` | Liveness and index summary |

SSE event types are unchanged: `chat`, `status`, `trace`, `sources`, `token`, `done`, `error`.

---

## Retrieval and citation behaviour

1. The question is turned into one or more search queries (LLM planner in live mode, the raw
   question plus keywords in demo mode).
2. Chroma returns dense candidates; BM25, weighted topic coverage, local co-occurrence and exact
   phrase evidence are blended into a hybrid score.
3. A deterministic relevance gate checks whether the requested topic is actually present. Passages
   that merely share a word with the question are rejected.
4. Only passages that pass are cited. Demo answers quote only the sources that contributed an
   excerpt.
5. If nothing is sufficiently relevant, the answer is exactly:

   > I could not find sufficient relevant information in your uploaded documents to answer this question.

   and the source list is empty.

The page number stored with every chunk comes from the PyMuPDF page it was extracted from, so
citations open the original PDF at that page.

---

## Tests and verification

### Backend

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest
```

Backend tests use MySQL database `agent_rag_test` by default and clear its tables between tests.
Set `AGENT_RAG_TEST_MYSQL_DATABASE` before running pytest if you need a different test database.

Covered by 18 tests:

- PyMuPDF page extraction and page ordering
- page-preserving chunking
- PDF/TXT validation, empty and scanned files
- multi-file upload in one request, document detail, range requests and deletion
- hybrid ranking and relevance gating
- exact insufficient-evidence message with zero sources
- page-level citations in the SSE answer
- MySQL chat persistence, rename, delete and legacy SQLite data import compatibility

### Frontend

```powershell
cd frontend
npm run typecheck
npm run build
```

### Legacy Next.js app

The original application was not modified. Its checks still pass:

```powershell
npm run typecheck
npm test
```

### Verified end-to-end

The FastAPI backend and Vite frontend were run together and exercised through the UI:

- Existing PDF preserved: **142 pages**, **191 chunks**, original document ID retained
- Existing conversation preserved: **6 messages**, original chat ID retained
- Uploaded a new 3-page PDF through the React UI → indexed, visible in the library
- Asked “What maximum speed does the ORBIT-42 engine reach?” → cited **page 2**, opened the
  viewer at `#page=2`
- Asked an unrelated question → exact insufficient-evidence message, **zero sources**
- Dashboard showed live document, page, chunk and conversation counts
- No browser console errors

---

## Data and privacy

- Original uploaded files and the Chroma index live under `backend/data/`; document metadata and
  chat history live in MySQL; the original `.data/` remains untouched.
- The embedding model runs locally on CPU.
- In demo mode nothing leaves the machine.
- In live mode only the retrieved passages needed to answer the question are sent to the configured
  LLM provider.
- `backend/.env` is excluded from version control. Use `.env.example` as the template.

---

## Troubleshooting

**`ImportError: DLL load failed while importing _extra` (PyMuPDF)**

Install the Visual C++ redistributable:

```powershell
winget install -e --id Microsoft.VCRedist.2015+.x64
```

`requirements.txt` pins `pymupdf>=1.25,<2`; PyMuPDF 2.x was not usable with this machine's runtime.

**Uploads are slow**

With the default Gemini embeddings, upload speed depends on the Gemini API and your network.
Switching embedding models changes the vector space; the app recreates the local Chroma collection
automatically, so re-upload documents after changing `AGENT_RAG_EMBEDDING_MODEL`.

**`python` opens the Microsoft Store**

A new terminal is needed after installing Python. Alternatively call the interpreter by absolute
path or use the virtual environment: `backend\.venv\Scripts\python.exe`.

**Frontend cannot reach the API**

Start FastAPI on port 8000 first, then Vite. Check `http://127.0.0.1:8000/api/health` and
`http://localhost:5173/api/status`.

**Port already in use**

Stop the process using port 8000 or 5173, or run Uvicorn with `--port 8001` and update the proxy
target in `frontend/vite.config.ts`.

---

## Legacy Next.js application

The Next.js 16 implementation remains under `app/`, `components/`, `lib/`, `tests/` and `.data/`.
It can still be run with:

```powershell
npm run dev
```

The Python/FastAPI migration deliberately kept it unchanged until the new stack passed its tests.
See [`docs/legacy-nextjs-readme.md`](docs/legacy-nextjs-readme.md) for its original documentation,
and `docs/pgvector-migration.md` for the historical Postgres/pgvector design note.
