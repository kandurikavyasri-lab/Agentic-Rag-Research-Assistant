import { useEffect } from 'react'

import AuthPage from './pages/Auth'
import Dashboard from './pages/Dashboard'
import Workspace from './pages/Workspace'
import Profile from './pages/Profile'
import { useAuth } from './lib/auth'

function currentPath(): string {
  return window.location.pathname.replace(/\/+$/, '') || '/'
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const { ready, authenticated } = useAuth()

  useEffect(() => {
    if (ready && !authenticated) window.location.replace('/login')
  }, [ready, authenticated])

  if (!ready) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-ink-950 text-[12px] text-mist-500">
        Loading your workspace…
      </div>
    )
  }
  return authenticated ? <>{children}</> : null
}

export default function App() {
  const path = currentPath()

  useEffect(() => {
    const titles: Record<string, string> = {
      '/': 'Agent RAG - AI Research Assistant',
      '/dashboard': 'Research overview - Agent RAG',
      '/profile': 'Profile - Agent RAG',
      '/login': 'Sign in - Agent RAG',
      '/register': 'Create account - Agent RAG',
      '/reset-password': 'Reset password - Agent RAG',
      '/verify-email': 'Verify email - Agent RAG',
    }
    document.title = titles[path] ?? 'Agent RAG'
  }, [path])

  if (path === '/login') return <AuthPage mode="login" />
  if (path === '/register') return <AuthPage mode="register" />
  if (path === '/reset-password') return <AuthPage mode="reset" />
  if (path === '/verify-email') return <AuthPage mode="verify" />

  if (path === '/dashboard') {
    return (
      <AuthGate>
        <Dashboard />
      </AuthGate>
    )
  }

  if (path === '/profile') {
    return (
      <AuthGate>
        <Profile />
      </AuthGate>
    )
  }

  return (
    <AuthGate>
      <Workspace />
    </AuthGate>
  )
}
