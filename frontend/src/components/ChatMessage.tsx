import Markdown from './Markdown'
import SourceList from './SourceList'
import Trace from './Trace'
import { useI18n } from '@/lib/i18n'
import type { Source } from '@/lib/types'

type Step = { step: string; detail: string }

type Props = {
  role: 'user' | 'assistant'
  content: string
  sources?: Source[]
  trace?: Step[]
  streaming?: boolean
  error?: boolean
  status?: string | null
  onOpenSource: (source: Source) => void
}

function Dots() {
  return (
    <span className="flex items-center gap-1">
      <span className="thinking-dot h-1 w-1 rounded-full bg-brass-400" />
      <span className="thinking-dot h-1 w-1 rounded-full bg-brass-400" />
      <span className="thinking-dot h-1 w-1 rounded-full bg-brass-400" />
    </span>
  )
}

export default function ChatMessage({
  role,
  content,
  sources = [],
  trace = [],
  streaming = false,
  error = false,
  status,
  onOpenSource,
}: Props) {
  const { t } = useI18n()
  if (role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-br-md border border-brass-500/20 bg-brass-500/10 px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap text-mist-100 sm:max-w-[75%]">
          {content}
        </div>
      </div>
    )
  }

  const cite = (n: number) => {
    const source = sources.find((candidate) => candidate.n === n)
    if (source) onOpenSource(source)
  }

  return (
    <div className="flex gap-3">
      <div className="mt-1 hidden h-7 w-7 shrink-0 items-center justify-center rounded-full border border-brass-500/25 bg-ink-800 font-serif text-[11px] text-brass-300 sm:flex">
        A
      </div>

      <div className="min-w-0 flex-1 space-y-3">
        {trace.length ? <Trace steps={trace} live={streaming && !content} /> : null}

        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-red-200">
            {content}
          </div>
        ) : content ? (
          <Markdown onCite={cite} valid={sources.map((source) => source.n)}>
            {content}
          </Markdown>
        ) : (
          <div className="flex items-center gap-2.5 py-1 text-[12.5px] text-mist-400">
            <Dots />
            <span>{status ?? t('thinking')}</span>
          </div>
        )}

        {!streaming && !error && sources.length ? (
          <SourceList sources={sources} onOpen={onOpenSource} />
        ) : null}
      </div>
    </div>
  )
}
