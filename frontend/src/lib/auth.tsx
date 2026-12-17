import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export type AuthUser = {
  id: string
  email: string
  name: string
  emailVerified: boolean
  hasPassword: boolean
}

export type AuthConfig = {
  googleEnabled: boolean
  passwordEnabled: boolean
  requireEmailVerification: boolean
}

type AuthState = {
  ready: boolean
  authenticated: boolean
  user: AuthUser | null
  config: AuthConfig
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const DEFAULT_CONFIG: AuthConfig = {
  googleEnabled: false,
  passwordEnabled: true,
  requireEmailVerification: false,
}

const AuthContext = createContext<AuthState | null>(null)

const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '')
let csrfToken = ''
let bootstrapPromise: Promise<void> | null = null

export function apiUrl(path: string): string {
  if (!API_BASE) return path
  if (/^https?:\/\//i.test(path)) return path
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
}

/** Fetch and cache the signed CSRF token before any state-changing request. */
export function bootstrapCsrf(): Promise<void> {
  if (!bootstrapPromise) {
    bootstrapPromise = fetch(apiUrl('/api/auth/csrf'), { credentials: 'include', cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : {}))
      .then((data: { csrfToken?: string }) => {
        csrfToken = data.csrfToken || ''
      })
      .catch(() => {
        csrfToken = ''
      })
  }
  return bootstrapPromise
}

export function getCsrfToken(): string {
  return csrfToken
}

/** fetch wrapper that always sends session cookies and the CSRF header. */
export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  await bootstrapCsrf()
  const method = (init.method || 'GET').toUpperCase()
  const headers = new Headers(init.headers || {})
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) {
    headers.set('X-CSRF-Token', csrfToken)
  }
  const resolved = typeof input === 'string' ? apiUrl(input) : input
  return fetch(resolved, { ...init, headers, credentials: 'include' })
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [user, setUser] = useState<AuthUser | null>(null)
  const [config, setConfig] = useState<AuthConfig>(DEFAULT_CONFIG)

  const refresh = useCallback(async () => {
    await bootstrapCsrf()
    const [meResponse, configResponse] = await Promise.all([
      apiFetch('/api/auth/me', { cache: 'no-store' }),
      apiFetch('/api/auth/config', { cache: 'no-store' }),
    ])
    const me = (await meResponse.json()) as { authenticated?: boolean; user?: AuthUser | null }
    const cfg = configResponse.ok
      ? ((await configResponse.json()) as Partial<AuthConfig>)
      : DEFAULT_CONFIG
    setAuthenticated(Boolean(me.authenticated))
    setUser(me.user ?? null)
    setConfig({ ...DEFAULT_CONFIG, ...cfg })
    setReady(true)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const signOut = useCallback(async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
    setAuthenticated(false)
    setUser(null)
    window.location.assign('/login')
  }, [])

  const value = useMemo<AuthState>(
    () => ({ ready, authenticated, user, config, refresh, signOut }),
    [ready, authenticated, user, config, refresh, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
