// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Chunk, Doc } from '@/lib/types'
import { makeTempDataDir, removeTempDataDir, sseEvents } from './helpers'

let dir = ''
let chatRoute: typeof import('@/app/api/chat/route')
let chatStore: typeof import('@/lib/chat-store')
let store: typeof import('@/lib/store')
let embed: typeof import('@/lib/embed')

const doc: Doc = {
  id: 'doc-paper',
  name: 'attention.pdf',
  size: 2048,
  pages: 2,
  chunks: 2,
  createdAt: new Date().toISOString(),
  mime: 'application/pdf',
  file: '00000000-0000-0000-0000-000000000000.pdf',
}

function makeChunk(page: number, index: number, text: string): Chunk {
  return {
    id: `doc-paper-${index}`,
    docId: doc.id,
    docName: doc.name,
    page,
    index,
    text,
    vector: embed.localEmbed(text),
  }
}

async function seed(): Promise<void> {
  await store.write((state) => {
    state.docs = [doc]
    state.chunks = [
      makeChunk(
        1,
        0,
        'The transformer architecture uses self attention and dispenses with recurrence in the encoder and decoder.',
      ),
      makeChunk(
        2,
        1,
        'The big transformer reaches 28.4 BLEU on the WMT 2014 English to German translation task after 3.5 days.',
      ),
    ]
    state.embedModel = embed.embedModelId()
  })
}

function post(body: unknown): Promise<Response> {
  return chatRoute.POST(
    new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

beforeAll(async () => {
  dir = await makeTempDataDir()
  process.env.AGENT_RAG_DATA_DIR = dir
  process.env.OPENAI_API_KEY = ''
  vi.resetModules()

  store = await import('@/lib/store')
  embed = await import('@/lib/embed')
  chatStore = await import('@/lib/chat-store')
  chatRoute = await import('@/app/api/chat/route')
})

beforeEach(async () => {
  await seed()
  chatStore.deleteAllChats()
})

afterAll(async () => {
  chatStore.closeChatDb()
  await removeTempDataDir(dir)
})

describe('chat API', () => {
  it('streams an evidence-based answer and persists the conversation', async () => {
    const response = await post({
      question: 'What BLEU score does the transformer reach on the WMT 2014 English to German task?',
      history: [],
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')

    const events = sseEvents(await response.text())
    const chatEvent = events.find((event) => event.type === 'chat') as { chatId: string; title: string }
    const done = events.find((event) => event.type === 'done') as {
      type: string
      mode: string
      sources: { n: number; page: number; docName: string }[]
    }
    const answer = events
      .filter((event) => event.type === 'token')
      .map((event) => String(event.text))
      .join('')

    expect(chatEvent.chatId).toMatch(/[0-9a-f-]{36}/)
    expect(chatEvent.title).toContain('BLEU score')
    expect(done.mode).toBe('demo')
    expect(done.sources.length).toBeGreaterThan(0)
    expect(done.sources[0].docName).toBe('attention.pdf')
    expect(answer).toContain('28.4')

    const saved = chatStore.getChat(chatEvent.chatId)
    expect(saved?.messages).toHaveLength(2)
    expect(saved?.messages[0].role).toBe('user')
    expect(saved?.messages[0].content).toContain('BLEU score')
    expect(saved?.messages[1].role).toBe('assistant')
    expect(saved?.messages[1].content).toContain('28.4')
    expect(saved?.messages[1].sources?.length).toBeGreaterThan(0)
    expect(saved?.messages[1].mode).toBe('demo')
  })

  it('returns the insufficient-evidence message without citing unrelated passages', async () => {
    const response = await post({ question: 'What is the capital of France?', history: [] })
    const events = sseEvents(await response.text())
    const chatEvent = events.find((event) => event.type === 'chat') as { chatId: string }
    const done = events.find((event) => event.type === 'done') as {
      type: string
      sources: unknown[]
    }
    const answer = events
      .filter((event) => event.type === 'token')
      .map((event) => String(event.text))
      .join('')

    expect(answer).toBe(
      'I could not find sufficient relevant information in your uploaded documents to answer this question.',
    )
    expect(done.sources).toEqual([])

    const saved = chatStore.getChat(chatEvent.chatId)
    expect(saved?.messages[1].content).toBe(answer)
    expect(saved?.messages[1].sources).toEqual([])
    expect(saved?.messages[1].error).toBe(false)
  })

  it('appends to an existing conversation when chatId is supplied', async () => {
    const initial = sseEvents(
      await (await post({ question: 'What is the transformer architecture based on?', history: [] })).text(),
    )
    const chatId = (initial.find((event) => event.type === 'chat') as { chatId: string }).chatId

    const second = sseEvents(
      await (
        await post({
          question: 'What score does it reach on the translation task?',
          history: [{ role: 'user', content: 'What is the transformer architecture based on?' }],
          chatId,
        })
      ).text(),
    )
    expect((second.find((event) => event.type === 'chat') as { chatId: string }).chatId).toBe(chatId)

    const saved = chatStore.getChat(chatId)
    expect(saved?.messages).toHaveLength(4)
    expect(saved?.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('creates a new conversation when the supplied chatId does not exist', async () => {
    const events = sseEvents(
      await (await post({ question: 'What limitations are reported?', chatId: 'missing-chat-id' })).text(),
    )
    const chatEvent = events.find((event) => event.type === 'chat') as { chatId: string }
    expect(chatEvent.chatId).not.toBe('missing-chat-id')
    expect(chatStore.getChat(chatEvent.chatId)?.messages).toHaveLength(2)
  })

  it('rejects malformed requests', async () => {
    const badJson = await chatRoute.POST(
      new Request('http://localhost/api/chat', { method: 'POST', body: '{' }),
    )
    expect(badJson.status).toBe(400)

    const empty = await post({ question: '   ', history: [] })
    expect(empty.status).toBe(400)

    const tooLong = await post({ question: 'x'.repeat(4001), history: [] })
    expect(tooLong.status).toBe(400)
  })

  it('reports a clear error when no documents are indexed and saves the failed turn', async () => {
    await store.write((state) => {
      state.docs = []
      state.chunks = []
    })

    const events = sseEvents(await (await post({ question: 'What do the documents say?', history: [] })).text())
    const error = events.find((event) => event.type === 'error') as { message: string }
    expect(error.message).toMatch(/No documents are indexed/i)

    const chatEvent = events.find((event) => event.type === 'chat') as { chatId: string }
    const saved = chatStore.getChat(chatEvent.chatId)
    expect(saved?.messages).toHaveLength(2)
    expect(saved?.messages[1].error).toBe(true)
  })

  it('answers a greeting without documents and saves the reply', async () => {
    await store.write((state) => {
      state.docs = []
      state.chunks = []
    })

    const events = sseEvents(await (await post({ question: 'hi', history: [] })).text())
    expect(events.some((event) => event.type === 'error')).toBe(false)

    const done = events.find((event) => event.type === 'done') as {
      type: string
      mode: string
      rounds: number
      sources: unknown[]
    }
    expect(done.type).toBe('done')
    expect(done.mode).toBe('demo')
    expect(done.rounds).toBe(0)
    expect(done.sources).toEqual([])

    const tokens = events
      .filter((event) => event.type === 'token')
      .map((event) => String(event.text))
      .join('')
    expect(tokens).toContain('Hello')

    const chatEvent = events.find((event) => event.type === 'chat') as { chatId: string }
    const saved = chatStore.getChat(chatEvent.chatId)
    expect(saved?.messages).toHaveLength(2)
    expect(saved?.messages[0].role).toBe('user')
    expect(saved?.messages[0].content).toBe('hi')
    expect(saved?.messages[1].role).toBe('assistant')
    expect(saved?.messages[1].content).toContain('Hello')
    expect(saved?.messages[1].error).toBe(false)
  })
})
