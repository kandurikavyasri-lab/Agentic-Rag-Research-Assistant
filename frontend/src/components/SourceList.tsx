import type { Source } from '@/lib/types'
import { useI18n } from '@/lib/i18n'

type Props = {
  sources: Source[]
  onOpen: (source: Source) => void
}

export default function SourceList({ sources, onOpen }: Props) {
  const { t } = useI18n()
  if (!sources.length) return null

  return (
    <div className="pt-1">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-mist-500">
          {t('sources')} · {sources.length}
        </span>
        <span className="h-px flex-1 bg-line-soft" />
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {sources.map((source) => (
          <button
            key={source.chunkId}
            type="button"
            onClick={() => onOpen(source)}
            className="group flex flex-col rounded-xl border border-line-soft bg-ink-900/60 p-3 text-left transition hover:border-brass-500/40 hover:bg-ink-800/80"
          >
            <div className="flex w-full items-center gap-2">
              <span className="cite-chip">{source.n}</span>
              <span className="truncate text-[11.5px] text-mist-200">{source.docName}</span>
              <span className="ml-auto shrink-0 text-[10px] text-mist-500">p. {source.page}</span>
            </div>
            <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-mist-400">{source.text}</p>
            <span className="mt-2 inline-flex items-center gap-1 text-[10px] text-brass-400/70 opacity-0 transition group-hover:opacity-100">
              {t('openPage')}
              <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" aria-hidden>
                <path d="M3 9 9 3M4.5 3H9v4.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
