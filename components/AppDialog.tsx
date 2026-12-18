'use client'

import { useEffect, useRef, useState } from 'react'

type ConfirmDialogProps = {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'default' | 'danger'
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onCancel])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center px-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 bg-ink-950/70 backdrop-blur-[2px]" aria-label="Close dialog" onClick={onCancel} />
      <div className="relative w-full max-w-md rounded-2xl border border-line bg-ink-900 p-5 shadow-2xl shadow-black/40">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-mist-500">Confirm action</p>
        <h2 className="mt-2 font-serif text-[22px] tracking-tight text-mist-100">{title}</h2>
        <p className="mt-3 text-[13px] leading-6 text-mist-300">{message}</p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-line px-3 py-2 text-[12px] font-medium text-mist-200 transition hover:border-line-strong hover:bg-white/[0.03]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-3 py-2 text-[12px] font-semibold transition ${
              tone === 'danger'
                ? 'border border-red-500/30 bg-red-500/15 text-red-200 hover:bg-red-500/25'
                : 'border border-brass-500/30 bg-brass-500/15 text-brass-100 hover:bg-brass-500/25'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

type PromptDialogProps = {
  open: boolean
  title: string
  message: string
  initialValue?: string
  placeholder?: string
  confirmLabel?: string
  cancelLabel?: string
  onConfirm: (value: string) => void
  onCancel: () => void
}

export function PromptDialog({
  open,
  title,
  message,
  initialValue = '',
  placeholder = '',
  confirmLabel = 'Save',
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}: PromptDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initialValue)

  useEffect(() => {
    if (!open) return
    setValue(initialValue)
    const t = window.setTimeout(() => inputRef.current?.select(), 20)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, initialValue, onCancel])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center px-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 bg-ink-950/70 backdrop-blur-[2px]" aria-label="Close dialog" onClick={onCancel} />
      <form
        className="relative w-full max-w-md rounded-2xl border border-line bg-ink-900 p-5 shadow-2xl shadow-black/40"
        onSubmit={(event) => {
          event.preventDefault()
          onConfirm(value)
        }}
      >
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-mist-500">Edit</p>
        <h2 className="mt-2 font-serif text-[22px] tracking-tight text-mist-100">{title}</h2>
        <p className="mt-3 text-[13px] leading-6 text-mist-300">{message}</p>
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          className="mt-4 w-full rounded-xl border border-line bg-ink-950/60 px-3 py-2.5 text-[13px] text-mist-100 outline-none transition focus:border-brass-500/60"
        />
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-line px-3 py-2 text-[12px] font-medium text-mist-200 transition hover:border-line-strong hover:bg-white/[0.03]"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            className="rounded-lg border border-brass-500/30 bg-brass-500/15 px-3 py-2 text-[12px] font-semibold text-brass-100 transition hover:bg-brass-500/25"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}
