import Link from '@/components/Link'
import { apiFetch, useAuth } from '@/lib/auth'
import { useEffect, useState } from 'react'
import { formatBytes, formatDate, relativeTime } from '@/lib/format'
import type { ChatSession, Doc, Mode } from '@/lib/types'

type Status = {
  mode: Mode
  chatModel: string | null
  embedModel: string
  maxRounds: number
  retrieval: { topK: number; denseWeight: number; lexicalWeight: number }
  limits: { maxFileBytes: number; maxFilesPerUpload: number }
  documentCount: number
  pageCount: number
  chunkCount: number
  storageBytes: number
}

const WORKFLOW = [
  ['01', 'Analyse', 'The question is rewritten into targeted searches. Conversational input skips retrieval.'],
  ['02', 'Retrieve', 'Hybrid vector + BM25 search runs across every indexed document.'],
  ['03', 'Evaluate', 'The agent audits the evidence and issues a follow-up search when a gap remains.'],
  ['04', 'Answer', 'The model writes only from retrieved passages, one citation per claim.'],
  ['05', 'Verify', 'Citation markers are checked against the actual source list before they reach you.'],
]

export default function DashboardPage() {
  const { user, signOut } = useAuth()
  const [docs, setDocs] = useState<Doc[]>([])
  const [chats, setChats] = useState<ChatSession[]>([])
  const [status, setStatus] = useState<Status | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void (async () => {
      try {
        const [statusResponse, docsResponse, chatsResponse] = await Promise.all([
          apiFetch('/api/status', { cache: 'no-store', signal: controller.signal }),
          apiFetch('/api/documents', { cache: 'no-store', signal: controller.signal }),
          apiFetch('/api/chats', { cache: 'no-store', signal: controller.signal }),
        ])
        if (statusResponse.ok) setStatus((await statusResponse.json()) as Status)
        if (docsResponse.ok) {
          const data = (await docsResponse.json()) as { docs?: Doc[] }
          setDocs(data.docs ?? [])
        }
        if (chatsResponse.ok) {
          const data = (await chatsResponse.json()) as { chats?: ChatSession[] }
          setChats(data.chats ?? [])
        }
        if (!statusResponse.ok && !docsResponse.ok) throw new Error('The library could not be loaded.')
      } catch (caught) {
        if ((caught as Error).name === 'AbortError') return
        setError(caught instanceof Error ? caught.message : 'The library could not be loaded.')
      } finally {
        setLoading(false)
      }
    })()

    return () => controller.abort()
  }, [])

  const recentDocs = docs.slice(0, 5)
  const recentChats = chats.slice(0, 5)

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-ink-950/85 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5" title="Agent RAG workspace">
            <img src="/logo.jpeg" alt="Agent RAG logo" className="h-8 w-8 rounded-lg object-cover ring-1 ring-line-soft" />
            <span className="font-serif text-[17px] tracking-tight text-mist-100">
              Agent<span className="text-brass-400">RAG</span>
            </span>
            <span className="hidden text-[9.5px] font-medium uppercase tracking-[0.22em] text-mist-500 sm:inline">
              AI Research Assistant
            </span>
          </Link>

          <nav className="ml-auto flex items-center gap-2" aria-label="Main">
            <span className="hidden text-[10.5px] text-mist-500 sm:inline">
              {status ? `${status.chunkCount} chunks indexed` : 'Local library'}
            </span>
            <Link
              href="/"
              className="rounded-lg border border-brass-500/30 bg-brass-500/10 px-2.5 py-1 text-[10.5px] font-medium text-brass-200 transition hover:border-brass-400/60 hover:bg-brass-500/15"
            >
              Open workspace
            </Link>
            <span className="hidden max-w-[160px] truncate text-[10.5px] text-mist-500 md:inline" title={user?.email || ''}>
              {user?.name || user?.email || ''}
            </span>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-400 transition hover:border-red-500/40 hover:text-red-300"
            >
              Sign out
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <section className="relative overflow-hidden rounded-2xl border border-line bg-ink-900/55 px-5 py-7 sm:px-8 sm:py-9">
          <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-brass-500/10 blur-3xl" />
          <div className="relative">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.24em] text-brass-400/80">
              Research overview
            </p>
            <h1 className="mt-2 max-w-2xl font-serif text-[2rem] leading-[1.12] text-mist-100 sm:text-[2.6rem]">
              Your evidence base,
              <br className="sm:hidden" /> <span className="text-brass-300">at a glance.</span>
            </h1>
            <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-mist-400">
              Agent RAG indexes every document locally, retrieves across the whole collection, and answers with
              citations that open at the cited page. Start with the library, then ask a question.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Link
                href="/?upload=1"
                className="inline-flex items-center gap-1.5 rounded-xl bg-brass-400 px-3.5 py-2 text-[12px] font-semibold text-ink-950 transition hover:bg-brass-300"
              >
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
                  <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                Upload documents
              </Link>
              <Link
                href="/"
                className="rounded-xl border border-line px-3.5 py-2 text-[12px] text-mist-300 transition hover:border-brass-500/40 hover:text-brass-200"
              >
                Ask a question
              </Link>
              <span
                className={`ml-0.5 inline-flex items-center gap-1.5 rounded-full border px-2 py-[3px] text-[9px] font-semibold uppercase tracking-[0.12em] ${
                  status?.mode === 'llm'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-brass-500/30 bg-brass-500/10 text-brass-300'
                }`}
              >
                <span
                  className={`h-1 w-1 rounded-full ${status?.mode === 'llm' ? 'bg-emerald-400' : 'bg-brass-400'}`}
                />
                {status?.mode === 'llm' ? 'Live AI' : 'Demo mode'}
              </span>
            </div>
          </div>
        </section>

        {error ? (
          <div className="mt-5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[12px] text-red-200">
            {error}
          </div>
        ) : null}

        <section className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Library statistics">
          {[
            { label: 'Documents', value: status?.documentCount ?? docs.length, hint: 'indexed' },
            { label: 'Pages', value: status?.pageCount ?? docs.reduce((sum, doc) => sum + doc.pages, 0), hint: 'extracted' },
            { label: 'Chunks', value: status?.chunkCount ?? 0, hint: 'vectorised' },
            { label: 'Conversations', value: chats.length, hint: 'saved locally' },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-line-soft bg-ink-900/45 px-4 py-3.5">
              <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-mist-500">{stat.label}</p>
              <p className="mt-1 font-serif text-[1.7rem] leading-none text-mist-100">
                {loading ? <span className="inline-block h-6 w-10 animate-pulse rounded bg-ink-700" /> : stat.value}
              </p>
              <p className="mt-1 text-[9.5px] text-mist-500">{stat.hint}</p>
            </div>
          ))}
        </section>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-5">
          <section className="min-w-0 rounded-2xl border border-line-soft bg-ink-900/40 lg:col-span-3">
            <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-mist-400">Recent documents</h2>
              <span className="text-[10px] text-mist-500">{formatBytes(status?.storageBytes ?? 0)} total</span>
            </div>

            {loading ? (
              <div className="space-y-2 p-4">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="h-12 animate-pulse rounded-lg bg-ink-800/60" />
                ))}
              </div>
            ) : recentDocs.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="text-[12px] text-mist-400">No documents yet.</p>
                <p className="mx-auto mt-1 max-w-sm text-[10.5px] leading-relaxed text-mist-500">
                  Upload selectable-text PDFs, TXT or Markdown files. Each page is chunked and embedded before it can be
                  searched.
                </p>
                <Link
                  href="/?upload=1"
                  className="mt-3 inline-block rounded-lg border border-brass-500/30 bg-brass-500/10 px-3 py-1.5 text-[11px] text-brass-200 transition hover:border-brass-400/60"
                >
                  Add a document
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-line-soft">
                {recentDocs.map((doc) => (
                  <li key={doc.id}>
                    <Link
                      href={`/?doc=${encodeURIComponent(doc.id)}`}
                      className="group flex items-start gap-3 px-4 py-3 transition hover:bg-ink-800/40"
                    >
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line-soft bg-ink-700/60 text-[8.5px] font-semibold text-brass-300/90">
                        {(doc.name.split('.').pop() ?? 'DOC').toUpperCase().slice(0, 4)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] text-mist-200">{doc.name}</p>
                        <p className="mt-0.5 text-[9.5px] text-mist-500">
                          {formatBytes(doc.size)} · {doc.pages} pages · {doc.chunks} chunks
                          {doc.skippedPages ? ` · ${doc.skippedPages} scanned pages skipped` : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[9.5px] text-mist-500">{formatDate(doc.createdAt)}</p>
                        <p className="mt-1 flex items-center justify-end gap-1 text-[9px] text-emerald-400/80">
                          <span className="h-1 w-1 rounded-full bg-emerald-400/80" /> Indexed
                        </p>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="min-w-0 rounded-2xl border border-line-soft bg-ink-900/40 lg:col-span-2">
            <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-mist-400">Recent conversations</h2>
              <Link href="/" className="text-[10px] text-brass-400/70 transition hover:text-brass-300">
                New
              </Link>
            </div>

            {loading ? (
              <div className="space-y-2 p-4">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="h-10 animate-pulse rounded-lg bg-ink-800/60" />
                ))}
              </div>
            ) : recentChats.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="text-[12px] text-mist-400">No conversations yet.</p>
                <p className="mx-auto mt-1 max-w-xs text-[10.5px] leading-relaxed text-mist-500">
                  Every question is saved locally with its sources so you can reopen the thread later.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line-soft">
                {recentChats.map((chat) => (
                  <li key={chat.id}>
                    <Link
                      href={`/?chat=${encodeURIComponent(chat.id)}`}
                      className="block min-w-0 px-4 py-2.5 transition hover:bg-ink-800/40"
                    >
                      <p className="truncate text-[11.5px] text-mist-200">{chat.title}</p>
                      <p className="mt-0.5 text-[9.5px] text-mist-500">
                        {relativeTime(chat.updatedAt)} · {chat.messageCount} message{chat.messageCount === 1 ? '' : 's'}
                      </p>
                      {chat.preview ? (
                        <p className="mt-0.5 line-clamp-1 text-[9.5px] text-mist-500/75">
                          {chat.preview.replace(/[#*_>`]/g, ' ').slice(0, 100)}
                        </p>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-5">
          <section className="rounded-2xl border border-line-soft bg-ink-900/40 px-4 py-4 lg:col-span-3">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-mist-400">
              How an answer is built
            </h2>
            <ol className="mt-3 grid gap-2 sm:grid-cols-2">
              {WORKFLOW.map(([number, title, detail]) => (
                <li key={number} className="rounded-xl border border-line-soft bg-ink-800/30 px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-semibold tracking-[0.12em] text-brass-400/70">{number}</span>
                    <p className="text-[11px] font-medium text-mist-200">{title}</p>
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-mist-500">{detail}</p>
                </li>
              ))}
              <li className="rounded-xl border border-line-soft bg-ink-800/30 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[9px] font-semibold tracking-[0.12em] text-brass-400/70">!</span>
                  <p className="text-[11px] font-medium text-mist-200">Stop when evidence is thin</p>
                </div>
                <p className="mt-1 text-[10px] leading-relaxed text-mist-500">
                  If the library does not support an answer, the assistant says so rather than guessing.
                </p>
              </li>
            </ol>
          </section>

          <section className="rounded-2xl border border-line-soft bg-ink-900/40 px-4 py-4 lg:col-span-2">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-mist-400">AI configuration</h2>
            <dl className="mt-3 space-y-2 text-[10.5px]">
              {[
                ['Mode', status?.mode === 'llm' ? `Live · ${status.chatModel}` : 'Demo · local embeddings'],
                ['Embeddings', status?.embedModel ?? '—'],
                ['Retrieval', status ? `top-${status.retrieval.topK} · ${Math.round(status.retrieval.denseWeight * 100)}% vector / ${Math.round(status.retrieval.lexicalWeight * 100)}% keyword` : '—'],
                ['Agent rounds', status ? `${status.maxRounds} max` : '—'],
                ['Upload limit', status ? `${Math.round(status.limits.maxFileBytes / 1024 / 1024)} MB · ${status.limits.maxFilesPerUpload} files` : '—'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3 border-b border-line-soft pb-2 last:border-0 last:pb-0">
                  <dt className="shrink-0 text-mist-500">{label}</dt>
                  <dd className="min-w-0 text-right text-mist-300">{value}</dd>
                </div>
              ))}
            </dl>
            {status?.mode !== 'llm' ? (
              <p className="mt-3 rounded-lg border border-brass-500/20 bg-brass-500/[0.06] px-2.5 py-2 text-[9.5px] leading-relaxed text-brass-200/80">
                Demo mode runs the real retrieval pipeline and quotes evidence verbatim. Add an API key in{' '}
                <code>backend/.env</code> for LLM-written answers and self-critique.
              </p>
            ) : null}
          </section>
        </div>

        <p className="mt-8 border-t border-line-soft pt-4 text-[10px] leading-relaxed text-mist-500">
          Documents, vectors and conversations stay in <code className="text-mist-400">.data/</code> on this machine.
          In live mode, only the text needed for embedding and answering is sent to your configured provider.
        </p>
      </main>
    </div>
  )
}
