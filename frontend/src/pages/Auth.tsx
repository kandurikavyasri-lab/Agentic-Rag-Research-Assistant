import Link from '@/components/Link'
import { useAuth, apiFetch } from '@/lib/auth'
import { useEffect, useState, type FormEvent } from 'react'

type Mode = 'login' | 'register' | 'verify' | 'reset'

function messageFrom(data: unknown, fallback: string): string {
  if (data && typeof data === 'object' && 'error' in data) {
    const value = (data as { error?: unknown }).error
    if (typeof value === 'string' && value) return value
  }
  return fallback
}

const fieldClass =
  'w-full rounded-lg border border-line bg-ink-900/70 px-3 py-2 text-[13px] text-mist-100 outline-none transition placeholder:text-mist-600 focus:border-brass-500/60'
const buttonClass =
  'w-full rounded-lg border border-brass-500/30 bg-brass-500/15 px-3 py-2 text-[12px] font-semibold text-brass-100 transition hover:bg-brass-500/25 disabled:cursor-not-allowed disabled:opacity-60'

export default function AuthPage({ mode }: { mode: Mode }) {
  const { config, refresh } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [token, setToken] = useState(() => new URLSearchParams(window.location.search).get('token') || '')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [resetSent, setResetSent] = useState(false)

  const params = new URLSearchParams(window.location.search)
  const googleError = params.get('error')

  useEffect(() => {
    if (mode === 'verify' && token && !busy) {
      void (async () => {
        setBusy(true)
        try {
          const response = await apiFetch('/api/auth/verify-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
          })
          const data = await response.json()
          if (response.ok) setNotice('Email verified. You can now sign in.')
          else setError(messageFrom(data, 'Verification failed.'))
        } catch {
          setError('Verification failed. Please try again.')
        } finally {
          setBusy(false)
        }
      })()
    }
  }, [mode, token, busy])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      if (mode === 'reset' && !resetSent) {
        const response = await apiFetch('/api/auth/reset/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        })
        const data = await response.json()
        if (!response.ok) throw new Error(messageFrom(data, 'Could not request a reset link.'))
        setResetSent(true)
        setNotice('If that email has an account, a reset link has been sent.')
        if (data.devToken) setToken(String(data.devToken))
        return
      }
      if (mode === 'reset') {
        const response = await apiFetch('/api/auth/reset/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, password }),
        })
        const data = await response.json()
        if (!response.ok) throw new Error(messageFrom(data, 'Could not reset the password.'))
        setNotice('Password updated. You can now sign in.')
        window.setTimeout(() => window.location.assign('/login'), 900)
        return
      }
      if (mode === 'verify') return

      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login'
      const body =
        mode === 'register'
          ? { email, password, name }
          : { email, password }
      const response = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(messageFrom(data, 'Sign-in failed.'))
      await refresh()
      if (data.verificationRequired) {
        setNotice('Check your email to verify your address before signing in.')
        if (data.devToken) setToken(String(data.devToken))
        return
      }
      window.location.assign('/')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const title =
    mode === 'register'
      ? 'Create your account'
      : mode === 'reset'
        ? 'Reset your password'
        : mode === 'verify'
          ? 'Verify your email'
          : 'Welcome back'

  return (
    <div className="flex min-h-[100dvh] flex-col bg-ink-950 text-mist-100">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/logo.jpeg" alt="Agent RAG logo" className="h-8 w-8 rounded-lg object-cover ring-1 ring-line-soft" />
            <span className="font-serif text-[17px] tracking-tight">
              Agent<span className="text-brass-400">RAG</span>
            </span>
            <span className="hidden text-[9.5px] font-medium uppercase tracking-[0.22em] text-mist-500 sm:inline">
              AI Research Assistant
            </span>
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-[400px] rounded-2xl border border-line bg-ink-900/60 p-6 shadow-2xl shadow-black/30">
          <img src="/logo.jpeg" alt="Agent RAG logo" className="mb-4 h-12 w-12 rounded-xl object-cover ring-1 ring-line-soft" />
          <h1 className="font-serif text-[26px] leading-tight">{title}</h1>
          <p className="mt-1.5 text-[12px] leading-relaxed text-mist-400">
            {mode === 'register'
              ? 'Upload documents, ask questions, and get cited answers — all private to your account.'
              : mode === 'reset'
                ? 'Choose a new password for your Agent RAG account.'
                : mode === 'verify'
                  ? 'Confirming your email address.'
                  : 'Sign in to continue to your private research workspace.'}
          </p>

          {googleError ? (
            <p className="mt-4 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
              Google sign-in was not completed. Please try again.
            </p>
          ) : null}
          {error ? (
            <p className="mt-4 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="mt-4 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
              {notice}
            </p>
          ) : null}

          {(mode === 'login' || mode === 'register') && config.googleEnabled ? (
            <>
              <button
                type="button"
                onClick={() => window.location.assign('/api/auth/google/start')}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg border border-line bg-ink-800/70 px-3 py-2 text-[12px] font-medium text-mist-100 transition hover:border-brass-500/40"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
                  <path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z" />
                  <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.5c-.9.6-2 1-3.4 1a6 6 0 0 1-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z" />
                  <path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3.1a10 10 0 0 0 0 9l3.3-2.6Z" />
                  <path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.5l3.3 2.6A6 6 0 0 1 12 6Z" />
                </svg>
                Continue with Google
              </button>
              <div className="my-4 flex items-center gap-3 text-[10px] uppercase tracking-[0.14em] text-mist-600">
                <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
              </div>
            </>
          ) : null}

          {mode !== 'verify' ? (
            <form onSubmit={(event) => void submit(event)} className="space-y-3">
              {mode === 'register' ? (
                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-mist-500">
                    Name
                  </span>
                  <input
                    className={fieldClass}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    autoComplete="name"
                    placeholder="Your name"
                  />
                </label>
              ) : null}

              {mode !== 'reset' || !resetSent ? (
                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-mist-500">
                    Email
                  </span>
                  <input
                    className={fieldClass}
                    type="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    placeholder="you@example.com"
                  />
                </label>
              ) : null}

              {mode === 'reset' && resetSent ? (
                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-mist-500">
                    Reset token
                  </span>
                  <input
                    className={fieldClass}
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    placeholder="Paste the token from your email"
                  />
                </label>
              ) : null}

              {mode !== 'reset' || resetSent ? (
                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-mist-500">
                    {mode === 'reset' ? 'New password' : 'Password'}
                  </span>
                  <input
                    className={fieldClass}
                    type="password"
                    required
                    minLength={12}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    placeholder="At least 12 characters"
                  />
                </label>
              ) : null}

              <button className={buttonClass} type="submit" disabled={busy}>
                {busy
                  ? 'Please wait…'
                  : mode === 'register'
                    ? 'Create account'
                    : mode === 'reset'
                      ? resetSent
                        ? 'Set new password'
                        : 'Send reset link'
                      : 'Sign in'}
              </button>
            </form>
          ) : (
            <button
              type="button"
              className={`${buttonClass} mt-6`}
              onClick={() => window.location.assign('/login')}
            >
              Go to sign in
            </button>
          )}

          <div className="mt-5 flex items-center justify-between text-[11px] text-mist-500">
            {mode === 'login' ? (
              <>
                <Link href="/register" className="hover:text-brass-300">
                  Create an account
                </Link>
                <Link href="/reset-password" className="hover:text-brass-300">
                  Forgot password?
                </Link>
              </>
            ) : mode === 'register' ? (
              <Link href="/login" className="hover:text-brass-300">
                Already have an account? Sign in
              </Link>
            ) : (
              <Link href="/login" className="hover:text-brass-300">
                Back to sign in
              </Link>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
