import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/auth'
import { formatBytes, formatDate } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import type { DocumentDetail as DocumentDetailType } from '@/lib/types'

type Props = {
  docId: string
  onClose: () => void
  onDelete: (id: string) => void
}

export default function DocumentDetail({ docId, onClose, onDelete }: Props) {
  const { t } = useI18n()
  const [detail, setDetail] = useState<DocumentDetailType | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void (async () => {
      try {
        const response = await apiFetch(`/api/documents/${docId}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const data = (await response.json().catch(() => ({}))) as DocumentDetailType & { error?: string }
        if (!response.ok) throw new Error(data.error || `Could not load the document (${response.status}).`)
        setDetail(data)
      } catch (caught) {
        if ((caught as Error).name === 'AbortError') return
        setError(caught instanceof Error ? caught.message : 'Could not load the document.')
      }
    })()

    return () => controller.abort()
  }, [docId])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [onClose])

  const doc = detail?.doc

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={doc ? `${doc.name} — ${t('document')}` : t('document')}
    >
      <button
        type="button"
        className="absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
        onClick={onClose}
        aria-label={t('close')}
      />
      <div className="relative flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-ink-900 shadow-[0_30px_120px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-brass-400/80">{t('document')}</p>
            <h2 className="mt-0.5 truncate font-serif text-[17px] text-mist-100">{doc?.name ?? t('loading')}</h2>
            {doc ? (
              <p className="mt-0.5 text-[10.5px] text-mist-500">
                {formatBytes(doc.size)} · {doc.pages} pages · {doc.chunks} indexed chunks · {formatDate(doc.createdAt)}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="shrink-0 rounded-lg border border-line px-2 py-1 text-[10.5px] text-mist-400 transition hover:border-red-400/40 hover:text-red-300"
          >
            {t('close')}
          </button>
        </div>

        {error ? (
          <div className="m-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-[12px] text-red-200">
            {error}
          </div>
        ) : !detail ? (
          <div className="flex items-center justify-center gap-2 py-16 text-[12px] text-mist-400">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brass-500/30 border-t-brass-400" />
            {t('loadingDocumentIndex')}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-4 py-2.5">
              <a
                href={`/api/documents/${detail.doc.id}/file`}
                target="_blank"
                rel="noreferrer noopener"
                className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-300 transition hover:border-brass-500/50 hover:text-brass-300"
              >
                {t('openOriginal')}
              </a>
              <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-[2px] text-[9px] font-semibold uppercase tracking-[0.1em] text-emerald-300">
                {t('indexed')}
              </span>
              {detail.doc.skippedPages ? (
                <span className="rounded-full border border-brass-500/25 bg-brass-500/10 px-2 py-[2px] text-[9px] text-brass-200">
                  {t('scannedPages', { count: detail.doc.skippedPages })}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => onDelete(detail.doc.id)}
                className="ml-auto rounded-lg border border-red-500/25 px-2.5 py-1 text-[10.5px] text-red-300/80 transition hover:border-red-400/50 hover:bg-red-500/10 hover:text-red-200"
              >
                {t('deleteDocument')}
              </button>
            </div>

            <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <p className="mb-2 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-mist-500">
                {t('indexedPages', { count: detail.pages.length })}
              </p>
              {detail.pages.length === 0 ? (
                <p className="rounded-lg border border-line-soft bg-ink-800/40 px-3 py-6 text-center text-[11.5px] text-mist-500">
                  {t('noIndexedText')}
                </p>
              ) : (
                <ol className="space-y-2">
                  {detail.pages.map((page) => (
                    <li key={page.page} className="rounded-xl border border-line-soft bg-ink-800/40 px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md border border-line bg-ink-700/70 px-1.5 py-0.5 text-[9px] font-semibold text-brass-300">
                          p. {page.page}
                        </span>
                        <span className="text-[9.5px] text-mist-500">
                          {page.chunks} chunk{page.chunks === 1 ? '' : 's'}
                        </span>
                        <a
                          href={`/api/documents/${detail.doc.id}/file#page=${page.page}`}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="ml-auto text-[9.5px] text-brass-400/70 hover:text-brass-300"
                        >
                          {t('openPage')}
                        </a>
                      </div>
                      <p className="mt-1.5 text-[11.5px] leading-relaxed text-mist-400">{page.excerpt}</p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
