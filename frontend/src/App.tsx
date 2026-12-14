import { useEffect } from 'react'

import Dashboard from './pages/Dashboard'
import Workspace from './pages/Workspace'

function currentPath(): string {
  return window.location.pathname.replace(/\/+$/, '') || '/'
}

export default function App() {
  const path = currentPath()
  const dashboard = path === '/dashboard'

  useEffect(() => {
    document.title = dashboard ? 'Research overview — Agent RAG' : 'Agent RAG — AI Research Assistant'
  }, [dashboard])

  return dashboard ? <Dashboard /> : <Workspace />
}
