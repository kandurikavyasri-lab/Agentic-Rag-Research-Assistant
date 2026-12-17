// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, Chunk, Doc } from '@/lib/types'
import { makeTempDataDir, removeTempDataDir } from './helpers'

let dir = ''
let agent: typeof import('@/lib/agent')
let store: typeof import('@/lib/store')
let embed: typeof import('@/lib/embed')

function doc(id: string, name: string): Doc {
  return {
    id,
    name,
    size: 1024,
    pages: 2,
    chunks: 2,
    createdAt: new Date().toISOString(),
    mime: 'application/pdf',
    file: `${id}.pdf`,
  }
}

function chunk(docId: string, docName: string, page: number, index: number, text: string): Chunk {
  return {
    id: `${docId}-${index}`,
    docId,
    docName,
    page,
    index,
    text,
    vector: embed.localEmbed(text),
  }
}

beforeAll(async () => {
  dir = await makeTempDataDir()
  process.env.AGENT_RAG_DATA_DIR = dir
  process.env.OPENAI_API_KEY = ''
  process.env.MAX_ROUNDS = '2'
  vi.resetModules()

  store = await import('@/lib/store')
  embed = await import('@/lib/embed')
  agent = await import('@/lib/agent')

  const paper = doc('doc-transformer', 'attention.pdf')
  const survey = doc('doc-survey', 'survey.pdf')
  const chunks = [
    chunk(
      paper.id,
      paper.name,
      1,
      0,
      'The transformer architecture relies entirely on self attention and removes recurrence from the encoder and decoder.',
    ),
    chunk(
      paper.id,
      paper.name,
      2,
      1,
      'The big transformer model reaches 28.4 BLEU on the WMT 2014 English to German translation task after training on eight GPUs.',
    ),
    chunk(
      survey.id,
      survey.name,
      1,
      2,
      'A survey of retrieval systems notes that hybrid search combines dense vectors with lexical matching for robustness.',
    ),
    chunk(
      survey.id,
      survey.name,
      2,
      3,
      'Reported limitations include scanned documents without a text layer and evaluation on small labelled sets.',
    ),
  ]

  await store.write((state) => {
    state.docs = [paper, survey]
    state.chunks = chunks
    state.embedModel = embed.embedModelId()
  })
})

afterAll(async () => {
  await removeTempDataDir(dir)
})

async function run(question: string): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  await agent.runAgent(question, [], (event) => events.push(event))
  return events
}

describe('agent (demo mode)', () => {
  it('retrieves evidence and answers with real page citations', async () => {
    const events = await run('What BLEU score does the transformer reach on the WMT 2014 English to German task?')
    const tokens = events.filter((event) => event.type === 'token').map((event) => event.text).join('')
    const done = events.find((event) => event.type === 'done')
    const sources = events.find((event) => event.type === 'sources')

    expect(done).toBeDefined()
    expect(done && done.type === 'done' && done.mode).toBe('demo')
    expect(done && done.type === 'done' && done.sources.length).toBeGreaterThan(0)
    expect(sources?.type).toBe('sources')
    expect(tokens).toContain('28.4')
    expect(tokens).toContain('attention.pdf')
    expect(tokens).toMatch(/p\.\s*2/)
    expect(events.some((event) => event.type === 'trace' && event.step === 'Retrieve')).toBe(true)

    if (sources?.type !== 'sources') throw new Error('missing sources')
    expect(sources.sources.map((source) => source.n)).toEqual(sources.sources.map((_, i) => i + 1))
    for (const source of sources.sources) {
      expect(['attention.pdf', 'survey.pdf']).toContain(source.docName)
      expect(source.page).toBeGreaterThanOrEqual(1)
      expect(source.page).toBeLessThanOrEqual(2)
      expect(source.text.length).toBeGreaterThan(20)
    }
  })

  it('keeps inline citation numbers within the retrieved source list', async () => {
    const events = await run('What limitations are reported in the survey?')
    const tokens = events.filter((event) => event.type === 'token').map((event) => event.text).join('')
    const done = events.find((event) => event.type === 'done')
    if (!done || done.type !== 'done') throw new Error('missing done')

    const cited = [...tokens.matchAll(/\[(\d{1,2})\]/g)].map((match) => Number(match[1]))
    expect(cited.length).toBeGreaterThan(0)
    expect(Math.max(...cited)).toBeLessThanOrEqual(done.sources.length)
  })

  it('skips retrieval for a greeting', async () => {
    const events = await run('hello')
    const done = events.find((event) => event.type === 'done')
    expect(done && done.type === 'done' && done.rounds).toBe(0)
    expect(done && done.type === 'done' && done.sources).toEqual([])
    expect(events.some((event) => event.type === 'trace' && event.step === 'Analyze')).toBe(true)
    expect(events.some((event) => event.type === 'trace' && event.step === 'Retrieve')).toBe(false)
  })

  it('answers an overview question using retrieved passages', async () => {
    const events = await run('summarize this document')
    const tokens = events.filter((event) => event.type === 'token').map((event) => event.text).join('')
    const done = events.find((event) => event.type === 'done')
    if (!done || done.type !== 'done') throw new Error('missing done')

    expect(done.sources.length).toBeGreaterThan(0)
    expect(tokens).not.toBe('I could not find sufficient relevant information in your uploaded documents to answer this question.')
    expect(events.some((event) => event.type === 'error')).toBe(false)
  })

  it('fails clearly when the library is empty', async () => {
    await store.write((state) => {
      state.docs = []
      state.chunks = []
    })
    await expect(agent.runAgent('What is in these documents?', [], () => undefined)).rejects.toThrow(
      /No documents are indexed/,
    )
  })

  it('answers a greeting even when the library is empty', async () => {
    const events = await run('hi')
    const done = events.find((event) => event.type === 'done')
    expect(done && done.type === 'done' && done.rounds).toBe(0)
    expect(done && done.type === 'done' && done.sources).toEqual([])
    expect(events.some((event) => event.type === 'trace' && event.step === 'Analyze')).toBe(true)
    expect(events.some((event) => event.type === 'trace' && event.step === 'Retrieve')).toBe(false)
    expect(events.some((event) => event.type === 'error')).toBe(false)
    const tokens = events.filter((event) => event.type === 'token').map((event) => String(event.text)).join('')
    expect(tokens).toContain('Hello')
  })
})
