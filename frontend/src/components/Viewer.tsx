import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/auth'
import { useI18n } from '@/lib/i18n'
import type { Source } from '@/lib/types'

type Props = {
  source: Source
  onClose: () => void
}

function isPdfName(name: string): boolean {
  return name.toLowerCase().endsWith('.pdf')
}

export default function Viewer({ source, onClose }: Props) {
  const { t } = useI18n()
  const pdf = isPdfName(source.docName)
  const url = `/api/documents/${source.docId}/file#page=${source.page}`
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (pdf) return
    const controller = new AbortController()

    void (async () => {
      try {
        const response = await apiFetch(`/api/documents/${source.docId}/file`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok) throw new Error(`The original file is unavailable (${response.status}).`)
        setText(await response.text())
      } catch (caught) {
        if ((caught as Error).name === 'AbortError') return
        setError(caught instanceof Error ? caught.message : 'The original file is unavailable.')
      }
    })()

    return () => controller.abort()
  }, [pdf, source.docId])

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`${source.docName}, ${t('page', { page: source.page })}`}
    >
      <button
        type="button"
        className="absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
        onClick={onClose}
        aria-label={t('close')}
      />
      <div className="relative flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-ink-900 shadow-[0_30px_120px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5 sm:px-4">
          <span className="cite-chip">{source.n}</span>
          <div className="min-w-0">
            <p className="truncate text-[12px] text-mist-200">{source.docName}</p>
            <p className="text-[9.5px] uppercase tracking-[0.14em] text-mist-500">
              {pdf ? t('page', { page: source.page }) : t('plainTextSource')}
            </p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-300 transition hover:border-brass-500/50 hover:text-brass-300"
            >
              {t('newTab')}
            </a>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-300 transition hover:border-red-400/40 hover:text-red-300"
            >
              {t('close')}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          {pdf ? (
            <iframe
              key={url}
              src={url}
              title={`${source.docName} — ${t('page', { page: source.page })}`}
              className="h-full min-h-0 w-full bg-neutral-200"
            />
          ) : error ? (
            <div className="m-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-[12px] text-red-200">
              {error}
            </div>
          ) : text === null ? (
            <div className="flex items-center justify-center gap-2 py-16 text-[12px] text-mist-400">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brass-500/30 border-t-brass-400" />
              {t('loadingOriginalText')}
            </div>
          ) : (
            <div className="scroll-area h-full overflow-y-auto bg-ink-950/60 px-4 py-4 sm:px-6">
              <div className="mb-4 rounded-xl border border-brass-500/25 bg-brass-500/[0.06] px-3 py-2.5">
                <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-brass-400/80">{t('citedPassage')}</p>
                <p className="mt-1 text-[12px] leading-relaxed text-mist-300">{source.text}</p>
              </div>
              <p className="mb-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-mist-500">{t('fullSource')}</p>
              <pre className="whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-mist-300">
                {text}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
