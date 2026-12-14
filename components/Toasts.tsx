'use client'

export type Toast = {
  id: string
  kind: 'success' | 'error' | 'info'
  message: string
}

type Props = {
  toasts: Toast[]
  onDismiss: (id: string) => void
}

const STYLES: Record<Toast['kind'], string> = {
  success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100',
  error: 'border-red-500/30 bg-red-500/10 text-red-100',
  info: 'border-brass-500/30 bg-brass-500/10 text-brass-100',
}

const ICONS: Record<Toast['kind'], string> = {
  success: 'M3 8.5 6 11.5 13 4.5',
  error: 'M3 3l10 10M13 3 3 13',
  info: 'M8 7v6M8 4.5v.2',
}

export default function Toasts({ toasts, onDismiss }: Props) {
  if (!toasts.length) return null

  return (
    <div
      className="pointer-events-none fixed inset-x-3 bottom-3 z-[70] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4 sm:bottom-4"
      role="status"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border px-3.5 py-2.5 shadow-2xl backdrop-blur ${STYLES[toast.kind]}`}
        >
          <svg viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden>
            <path
              d={ICONS[toast.kind]}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <p className="min-w-0 flex-1 text-[11.5px] leading-relaxed">{toast.message}</p>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="shrink-0 rounded p-0.5 opacity-60 transition hover:opacity-100"
          >
            <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden>
              <path d="M3 3l6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  )
}
