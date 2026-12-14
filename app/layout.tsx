import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Agent RAG — AI Research Assistant',
  description:
    'Upload research papers and interrogate the whole library. Agentic retrieval with document- and page-level citations.',
}

export const viewport: Viewport = {
  themeColor: '#07080a',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
