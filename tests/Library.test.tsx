import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Library from '@/components/Library'
import type { ChatSession, Doc } from '@/lib/types'

afterEach(cleanup)

const doc: Doc = {
  id: 'doc-1',
  name: 'attention.pdf',
  size: 2_215_244,
  pages: 15,
  chunks: 58,
  createdAt: '2026-10-27T10:00:00.000Z',
  mime: 'application/pdf',
  file: 'uuid.pdf',
}

const chat: ChatSession = {
  id: 'chat-1',
  title: 'What are the main findings?',
  createdAt: '2026-10-27T10:00:00.000Z',
  updatedAt: '2026-10-27T10:05:00.000Z',
  messageCount: 2,
  preview: 'The main findings are ...',
}

function renderLibrary(overrides: Partial<React.ComponentProps<typeof Library>> = {}) {
  const props: React.ComponentProps<typeof Library> = {
    docs: [],
    uploading: [],
    uploadProgress: null,
    errors: [],
    chunkCount: 0,
    chats: [],
    activeChatId: null,
    onPick: vi.fn(),
    onUpload: vi.fn(),
    onDelete: vi.fn(),
    onOpenDoc: vi.fn(),
    onSelectChat: vi.fn(),
    onDeleteChat: vi.fn(),
    onRenameChat: vi.fn(),
    onNewChat: vi.fn(),
    onClearErrors: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<Library {...props} />) }
}

describe('Library sidebar', () => {
  it('shows an empty document state and switches to history', () => {
    renderLibrary()

    expect(screen.getByText(/Your index is empty/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'History' }))
    expect(screen.getByText(/No conversations yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /new conversation/i })).toBeInTheDocument()
  })

  it('shows document metadata and opens the detail view', () => {
    const { props } = renderLibrary({ docs: [doc], chunkCount: 58 })

    expect(screen.getByText('attention.pdf')).toBeInTheDocument()
    expect(screen.getByText(/2\.1 MB · 15 pages · 58 chunks/)).toBeInTheDocument()
    expect(screen.getByText('58 chunks indexed')).toBeInTheDocument()

    fireEvent.click(screen.getByText('attention.pdf'))
    expect(props.onOpenDoc).toHaveBeenCalledWith('doc-1')

    fireEvent.click(screen.getByRole('button', { name: 'Remove attention.pdf' }))
    expect(props.onDelete).toHaveBeenCalledWith('doc-1')
  })

  it('shows upload progress and errors', () => {
    renderLibrary({
      uploading: ['paper.pdf'],
      uploadProgress: 42,
      errors: ['scan.pdf: scanned PDF needs OCR'],
    })

    expect(screen.getByText('Uploading 1 file…')).toBeInTheDocument()
    expect(screen.getByText('42%')).toBeInTheDocument()
    expect(screen.getByText(/needs OCR/)).toBeInTheDocument()
  })

  it('lists saved conversations and supports selecting and deleting them', () => {
    const { props } = renderLibrary({ chats: [chat], activeChatId: 'chat-1' })
    fireEvent.click(screen.getByRole('tab', { name: 'History' }))

    expect(screen.getByText('What are the main findings?')).toBeInTheDocument()
    fireEvent.click(screen.getByText('What are the main findings?'))
    expect(props.onSelectChat).toHaveBeenCalledWith('chat-1')

    fireEvent.click(screen.getByRole('button', { name: 'Delete What are the main findings?' }))
    expect(props.onDeleteChat).toHaveBeenCalledWith('chat-1')

    fireEvent.click(screen.getByRole('button', { name: 'Rename What are the main findings?' }))
    expect(props.onRenameChat).toHaveBeenCalledWith('chat-1', 'What are the main findings?')
  })
})
