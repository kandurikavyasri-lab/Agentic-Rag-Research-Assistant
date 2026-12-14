import { useI18n } from '@/lib/i18n'

type Step = { step: string; detail: string }

type Props = {
  steps: Step[]
  live: boolean
}

export default function Trace({ steps, live }: Props) {
  const { t } = useI18n()
  if (!steps.length && !live) return null

  return (
    <details
      open={live}
      className="group rounded-xl border border-line-soft bg-ink-900/70 px-3 py-2"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[11px] font-medium text-mist-400 select-none [&::-webkit-details-marker]:hidden">
        <span className="relative flex h-1.5 w-1.5">
          <span className={`absolute inline-flex h-full w-full rounded-full bg-brass-400 ${live ? 'animate-ping' : 'opacity-60'}`} />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-brass-400" />
        </span>
        {t('agentTrace')}
        <span className="text-[10.5px] font-normal text-mist-500">
          {t(steps.length === 1 ? 'stepsCountOne' : 'stepsCount', { count: steps.length })}
        </span>
        <svg
          viewBox="0 0 12 12"
          className="ml-auto h-2.5 w-2.5 text-mist-500 transition-transform group-open:rotate-180"
          aria-hidden
        >
          <path d="M2 4.5 6 8.5 10 4.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </summary>

      <ol className="mt-2 space-y-1.5 border-t border-line-soft pt-2">
        {steps.map((step, index) => (
          <li key={`${step.step}-${index}`} className="flex gap-2">
            <span className="mt-[1px] w-[62px] shrink-0 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-brass-400/80">
              {step.step}
            </span>
            <span className="text-[11.5px] leading-relaxed text-mist-400">{step.detail}</span>
          </li>
        ))}
        {live ? (
          <li className="flex gap-2">
            <span className="mt-[1px] w-[62px] shrink-0 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-brass-400/80">
              {t('working')}
            </span>
            <span className="flex items-center gap-1 pt-1">
              <span className="thinking-dot h-1 w-1 rounded-full bg-mist-400" />
              <span className="thinking-dot h-1 w-1 rounded-full bg-mist-400" />
              <span className="thinking-dot h-1 w-1 rounded-full bg-mist-400" />
            </span>
          </li>
        ) : null}
      </ol>
    </details>
  )
}
