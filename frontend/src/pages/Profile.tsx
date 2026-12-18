import Link from '@/components/Link'
import { useEffect, useState } from 'react'
import { apiFetch, useAuth } from '@/lib/auth'
import { useI18n } from '@/lib/i18n'

type Notice = { kind: 'success' | 'error'; message: string } | null

export default function Profile() {
  const { user, refresh, signOut } = useAuth()
  const { t } = useI18n()

  const [name, setName] = useState(user?.name || '')
  const [savingName, setSavingName] = useState(false)
  const [nameNotice, setNameNotice] = useState<Notice>(null)

  useEffect(() => {
    setName(user?.name || '')
  }, [user?.name])

  async function saveName(event: React.FormEvent) {
    event.preventDefault()
    setNameNotice(null)
    const trimmed = name.trim()
    if (trimmed.length < 2) {
      setNameNotice({ kind: 'error', message: 'Name must be at least 2 characters.' })
      return
    }
    setSavingName(true)
    try {
      const response = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(data.error || 'Could not update profile.')
      await refresh()
      setNameNotice({ kind: 'success', message: 'Profile name updated.' })
    } catch (error) {
      setNameNotice({ kind: 'error', message: error instanceof Error ? error.message : 'Could not update profile.' })
    } finally {
      setSavingName(false)
    }
  }

  return (
    <div className="app-shell min-h-[100dvh] overflow-x-hidden">
      <header className="border-b border-line bg-ink-950/85 backdrop-blur">
        <div className="flex h-14 w-full items-center gap-3 px-3 sm:px-5">
          <Link href="/" className="flex min-w-0 items-center gap-2.5" title="Agent RAG workspace">
            <img src="/logo.jpeg" alt="Agent RAG logo" className="h-8 w-8 rounded-lg object-cover ring-1 ring-line-soft" />
            <span className="font-serif text-[17px] tracking-tight text-mist-100">
              Agent<span className="text-brass-400">RAG</span>
            </span>
          </Link>
          <div className="ml-auto flex items-center gap-2">
            <Link
              href="/"
              className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-300 transition hover:border-brass-500/40 hover:text-brass-300"
            >
              Workspace
            </Link>
            <Link
              href="/dashboard"
              className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-300 transition hover:border-brass-500/40 hover:text-brass-300"
            >
              {t('overview')}
            </Link>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-400 transition hover:border-red-500/40 hover:text-red-300"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
        <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-brass-400">Account</p>
        <h1 className="mt-2 font-serif text-4xl tracking-tight text-mist-100">Profile</h1>
        <p className="mt-2 text-[13px] leading-6 text-mist-400">View your account details and manage your name.</p>

        <section className="mt-8 max-w-2xl rounded-2xl border border-line bg-ink-900/55 p-5">
          <h2 className="font-serif text-2xl tracking-tight text-mist-100">Profile details</h2>
          <p className="mt-1 text-[12px] text-mist-500">Basic information for your account.</p>

          <div className="mt-5 space-y-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-mist-500">Email</p>
              <p className="mt-1 rounded-xl border border-line bg-ink-950/40 px-3 py-2.5 text-[13px] text-mist-200">{user?.email || '—'}</p>
            </div>

            <form onSubmit={saveName} className="space-y-3">
              <div>
                <label htmlFor="profile-name" className="text-[10px] font-semibold uppercase tracking-[0.14em] text-mist-500">Name</label>
                <input
                  id="profile-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-ink-950/60 px-3 py-2.5 text-[13px] text-mist-100 outline-none transition focus:border-brass-500/60"
                  placeholder="Your name"
                  maxLength={120}
                />
              </div>
              {nameNotice ? (
                <p className={`text-[12px] ${nameNotice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}`}>{nameNotice.message}</p>
              ) : null}
              <button
                type="submit"
                disabled={savingName}
                className="rounded-lg border border-brass-500/30 bg-brass-500/15 px-3 py-2 text-[12px] font-semibold text-brass-100 transition hover:bg-brass-500/25 disabled:opacity-50"
              >
                {savingName ? 'Saving...' : 'Save name'}
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  )
}
