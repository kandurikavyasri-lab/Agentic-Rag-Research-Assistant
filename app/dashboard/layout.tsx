import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Research overview — Agent RAG',
  description: 'Documents, index statistics, saved conversations and AI configuration at a glance.',
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return children
}
