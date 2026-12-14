import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from './config'
import type { ChatDetail, ChatSession, Mode, Source, StoredChatMessage, TraceStep } from './types'

type ChatRow = {
  id: string
  title: string
  created_at: string
  updated_at: string
  message_count?: number
  preview?: string | null
}

type MessageRow = {
  id: string
  chat_id: string
  role: 'user' | 'assistant'
  content: string
  sources: string | null
  trace: string | null
  mode: string | null
  error: number
  created_at: string
}

type InsertMessage = {
  role: 'user' | 'assistant'
  content: string
  sources?: Source[] | null
  trace?: TraceStep[] | null
  mode?: Mode | null
  error?: boolean
}

const DB_PATH = path.join(config.dataDir, 'agent-rag.db')
const DEFAULT_TITLE = 'New research'

/**
 * Keep one connection per process. Next.js hot reload evaluates modules more
 * than once, so the handle is parked on globalThis instead of a module local.
 */
const globalForDb = globalThis as typeof globalThis & {
  __agentRagDb?: DatabaseSync
}

function db(): DatabaseSync {
  if (globalForDb.__agentRagDb) return globalForDb.__agentRagDb

  // DatabaseSync is synchronous and creates the file lazily; the directory has
  // to exist first. mkdirSync keeps this module importable from tests as well.
  mkdirSync(config.dataDir, { recursive: true })

  const database = new DatabaseSync(DB_PATH)
  database.exec('PRAGMA journal_mode = WAL;')
  database.exec('PRAGMA foreign_keys = ON;')
  database.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      sources TEXT,
      trace TEXT,
      mode TEXT,
      error INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_messages_chat
      ON messages(chat_id, created_at);
  `)

  globalForDb.__agentRagDb = database
  return database
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function toSession(row: ChatRow): ChatSession {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: Number(row.message_count ?? 0),
    preview: row.preview ?? null,
  }
}

function toMessage(row: MessageRow): StoredChatMessage {
  return {
    id: row.id,
    chatId: row.chat_id,
    role: row.role,
    content: row.content,
    sources: parseJson<Source[]>(row.sources),
    trace: parseJson<TraceStep[]>(row.trace),
    mode: row.mode === 'llm' || row.mode === 'demo' ? row.mode : null,
    error: row.error === 1,
    createdAt: row.created_at,
  }
}

export function titleFromQuestion(question: string): string {
  const flat = question
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_>`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!flat) return DEFAULT_TITLE
  const title = flat.length > 72 ? `${flat.slice(0, 69).trimEnd()}…` : flat
  return title.charAt(0).toUpperCase() + title.slice(1)
}

export function createChat(title = DEFAULT_TITLE): ChatSession {
  const now = new Date().toISOString()
  const session: ChatSession = {
    id: randomUUID(),
    title: title.trim().slice(0, 120) || DEFAULT_TITLE,
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
    preview: null,
  }

  db()
    .prepare('INSERT INTO chats (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(session.id, session.title, now, now)

  return session
}

export function listChats(limit = 60): ChatSession[] {
  const rows = db()
    .prepare(
      `SELECT c.id, c.title, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
              (SELECT m.content FROM messages m WHERE m.chat_id = c.id
                ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS preview
         FROM chats c
        ORDER BY c.updated_at DESC
        LIMIT ?`,
    )
    .all(Math.max(1, Math.min(200, limit))) as ChatRow[]

  return rows.map(toSession)
}

export function getChat(id: string): ChatDetail | null {
  const row = db()
    .prepare(
      `SELECT c.id, c.title, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
              (SELECT m.content FROM messages m WHERE m.chat_id = c.id
                ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS preview
         FROM chats c
        WHERE c.id = ?`,
    )
    .get(id) as ChatRow | undefined

  if (!row) return null

  const messages = db()
    .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(id) as MessageRow[]

  return { ...toSession(row), messages: messages.map(toMessage) }
}

export function chatExists(id: string): boolean {
  const row = db().prepare('SELECT 1 AS ok FROM chats WHERE id = ?').get(id) as { ok: number } | undefined
  return Boolean(row)
}

export function addMessage(chatId: string, input: InsertMessage): StoredChatMessage {
  const now = new Date().toISOString()
  const message: StoredChatMessage = {
    id: randomUUID(),
    chatId,
    role: input.role,
    content: input.content,
    sources: input.sources ?? null,
    trace: input.trace ?? null,
    mode: input.mode ?? null,
    error: input.error ?? false,
    createdAt: now,
  }

  const database = db()
  database
    .prepare(
      `INSERT INTO messages
        (id, chat_id, role, content, sources, trace, mode, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      message.id,
      chatId,
      message.role,
      message.content,
      message.sources ? JSON.stringify(message.sources) : null,
      message.trace ? JSON.stringify(message.trace) : null,
      message.mode,
      message.error ? 1 : 0,
      now,
    )

  const current = database.prepare('SELECT title FROM chats WHERE id = ?').get(chatId) as
    | { title: string }
    | undefined
  const shouldRetitle = input.role === 'user' && current?.title === DEFAULT_TITLE
  const title = shouldRetitle ? titleFromQuestion(input.content) : current?.title ?? DEFAULT_TITLE

  database.prepare('UPDATE chats SET updated_at = ?, title = ? WHERE id = ?').run(now, title, chatId)
  return message
}

export function renameChat(id: string, title: string): boolean {
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!clean) return false
  const result = db()
    .prepare('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?')
    .run(clean, new Date().toISOString(), id)
  return Number(result.changes) > 0
}

export function deleteChat(id: string): boolean {
  const result = db().prepare('DELETE FROM chats WHERE id = ?').run(id)
  return Number(result.changes) > 0
}

export function deleteAllChats(): void {
  db().exec('DELETE FROM messages; DELETE FROM chats;')
}

/** Test helper: close the shared connection so a temp data dir can be removed. */
export function closeChatDb(): void {
  globalForDb.__agentRagDb?.close()
  delete globalForDb.__agentRagDb
}

export async function ensureDataDir(): Promise<void> {
  await fs.mkdir(config.dataDir, { recursive: true })
}

export { DB_PATH }
