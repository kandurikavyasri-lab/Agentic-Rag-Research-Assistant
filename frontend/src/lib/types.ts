export type Doc = {
  id: string
  name: string
  /** Size in bytes of the original upload. */
  size: number
  /** Number of pages extracted (1 for plain text). */
  pages: number
  /** Number of indexed chunks. */
  chunks: number
  createdAt: string
  mime: string
  /** Filename inside `.data/files`. */
  file: string
  /** Pages that looked scanned and were skipped during ingestion. */
  skippedPages?: number
}

export type Chunk = {
  id: string
  docId: string
  docName: string
  /** 1-based page number. */
  page: number
  /** Position of the chunk inside the document. */
  index: number
  text: string
  /** L2-normalised embedding. */
  vector: number[]
}

export type Source = {
  /** 1-based citation number used in the answer text as [n]. */
  n: number
  chunkId: string
  docId: string
  docName: string
  page: number
  text: string
  score: number
}

export type AgentEvent =
  | { type: 'status'; text: string }
  | { type: 'trace'; step: string; detail: string }
  | { type: 'sources'; sources: Source[] }
  | { type: 'token'; text: string }
  | { type: 'done'; mode: 'llm' | 'demo'; rounds: number; sources: Source[] }
  | { type: 'error'; message: string }
  /** Emitted by the chat route once the conversation is persisted. */
  | { type: 'chat'; chatId: string; title: string }

export type Mode = 'llm' | 'demo'

export type TraceStep = {
  step: string
  detail: string
}

export type StoredChatMessage = {
  id: string
  chatId: string
  role: 'user' | 'assistant'
  content: string
  sources: Source[] | null
  trace: TraceStep[] | null
  mode: Mode | null
  error: boolean
  createdAt: string
}

export type ChatSession = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  messageCount: number
  preview: string | null
}

export type ChatDetail = ChatSession & {
  messages: StoredChatMessage[]
}

export type DocumentPage = {
  page: number
  chunks: number
  excerpt: string
}

export type DocumentDetail = {
  doc: Doc
  pages: DocumentPage[]
}
