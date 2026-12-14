// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { makeTempDataDir, removeTempDataDir } from './helpers'

let dir = ''
let store: typeof import('@/lib/chat-store')

beforeAll(async () => {
  dir = await makeTempDataDir()
  process.env.AGENT_RAG_DATA_DIR = dir
  process.env.OPENAI_API_KEY = ''
  vi.resetModules()
  store = await import('@/lib/chat-store')
})

afterAll(async () => {
  store.closeChatDb()
  await removeTempDataDir(dir)
})

describe('chat store', () => {
  it('creates a chat and auto-titles it from the first question', () => {
    const chat = store.createChat()
    expect(chat.title).toBe('New research')

    store.addMessage(chat.id, {
      role: 'user',
      content: 'What limitations do the authors report about long documents?',
    })

    const detail = store.getChat(chat.id)
    expect(detail).not.toBeNull()
    expect(detail?.title).toBe('What limitations do the authors report about long documents?')
    expect(detail?.messages).toHaveLength(1)
    expect(detail?.messages[0].role).toBe('user')
  })

  it('round-trips sources, trace and mode for assistant messages', () => {
    const chat = store.createChat('Custom title')
    const user = store.addMessage(chat.id, { role: 'user', content: 'Summarise the method.' })
    const assistant = store.addMessage(chat.id, {
      role: 'assistant',
      content: 'The method uses attention [1].',
      sources: [
        {
          n: 1,
          chunkId: 'chunk-1',
          docId: 'doc-1',
          docName: 'paper.pdf',
          page: 4,
          text: 'The method uses self attention.',
          score: 0.9,
        },
      ],
      trace: [{ step: 'Retrieve', detail: '1 passage' }],
      mode: 'demo',
    })

    expect(user.id).not.toBe(assistant.id)
    const detail = store.getChat(chat.id)
    expect(detail?.messages).toHaveLength(2)
    expect(detail?.messages[1].sources?.[0].page).toBe(4)
    expect(detail?.messages[1].trace?.[0].step).toBe('Retrieve')
    expect(detail?.messages[1].mode).toBe('demo')
    expect(detail?.messages[1].error).toBe(false)
  })

  it('lists chats newest first with counts and previews', () => {
    const first = store.createChat('First')
    store.addMessage(first.id, { role: 'user', content: 'First question' })
    const second = store.createChat('Second')
    store.addMessage(second.id, { role: 'user', content: 'Second question' })

    const chats = store.listChats()
    expect(chats[0].id).toBe(second.id)
    expect(chats[0].messageCount).toBe(1)
    expect(chats[0].preview).toContain('Second question')
    expect(chats.some((chat) => chat.id === first.id)).toBe(true)
  })

  it('renames and deletes chats', () => {
    const chat = store.createChat('Old name')
    expect(store.renameChat(chat.id, '  New   name  ')).toBe(true)
    expect(store.getChat(chat.id)?.title).toBe('New name')
    expect(store.chatExists(chat.id)).toBe(true)
    expect(store.deleteChat(chat.id)).toBe(true)
    expect(store.chatExists(chat.id)).toBe(false)
    expect(store.getChat(chat.id)).toBeNull()
    expect(store.deleteChat(chat.id)).toBe(false)
  })
})
