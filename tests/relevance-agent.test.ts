// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, Chunk, Doc } from '@/lib/types'
import { makeTempDataDir, removeTempDataDir } from './helpers'

let dir = ''
let agent: typeof import('@/lib/agent')
let store: typeof import('@/lib/store')
let embed: typeof import('@/lib/embed')
let relevance: typeof import('@/lib/relevance')

type Page = { page: number; text: string }

function makeDoc(id: string, name: string, pages: Page[]): Doc {
  return {
    id,
    name,
    size: 2048,
    pages: pages.at(-1)?.page ?? 1,
    chunks: pages.length,
    createdAt: new Date().toISOString(),
    mime: 'application/pdf',
    file: `${id}.pdf`,
  }
}

async function seed(name: string, pages: Page[]): Promise<string> {
  const id = name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
  const doc = makeDoc(id, name, pages)
  const chunks: Chunk[] = pages.map((entry, index) => ({
    id: `${id}-${index}`,
    docId: id,
    docName: name,
    page: entry.page,
    index,
    text: entry.text,
    vector: embed.localEmbed(entry.text),
  }))

  await store.write((state) => {
    state.docs = [doc]
    state.chunks = chunks
    state.embedModel = embed.embedModelId()
  })
  return id
}

async function run(question: string): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  await agent.runAgent(question, [], (event) => events.push(event))
  return events
}

function answerOf(events: AgentEvent[]): string {
  return events
    .filter((event) => event.type === 'token')
    .map((event) => event.text)
    .join('')
}

beforeAll(async () => {
  dir = await makeTempDataDir()
  process.env.AGENT_RAG_DATA_DIR = dir
  process.env.OPENAI_API_KEY = ''
  process.env.MAX_ROUNDS = '1'
  process.env.RELEVANCE_THRESHOLD = '0.45'
  vi.resetModules()

  store = await import('@/lib/store')
  embed = await import('@/lib/embed')
  relevance = await import('@/lib/relevance')
  agent = await import('@/lib/agent')
})

afterAll(async () => {
  await removeTempDataDir(dir)
})

const PYTHON_PAGES: Page[] = [
  {
    page: 108,
    text: 'Python file types include text, binary and CSV files. The open function accepts mode strings such as r and w.',
  },
  {
    page: 75,
    text: 'String methods such as split, join and replace operate on Python strings. Learning Python is easier with worked examples.',
  },
  {
    page: 76,
    text: 'A virtual machine isolates bytecode execution. Machine code differs from Python bytecode and is not portable.',
  },
]

describe('agent relevance gate (demo mode)', () => {
  it('refuses to answer an unrelated machine-learning question from Python pages', async () => {
    await seed('python-notes.pdf', PYTHON_PAGES)
    const events = await run('What is machine learning?')
    const answer = answerOf(events)
    const done = events.find((event) => event.type === 'done')
    const sources = events.find((event) => event.type === 'sources')

    expect(answer).toBe(relevance.INSUFFICIENT_EVIDENCE)
    expect(answer).not.toMatch(/Python|string methods|file types/i)
    expect(done && done.type === 'done' && done.sources).toEqual([])
    expect(sources?.type === 'sources' ? sources.sources : null).toEqual([])
    expect(
      events.some(
        (event) => event.type === 'trace' && event.step === 'Evidence check' && /passed/.test(event.detail),
      ),
    ).toBe(true)
    expect(
      events.some(
        (event) => event.type === 'trace' && event.step === 'Answer' && /withheld/i.test(event.detail),
      ),
    ).toBe(true)
  })

  it('answers a relevant question with the correct page citation', async () => {
    await seed('ml-paper.pdf', [
      {
        page: 8,
        text: 'The transformer model reaches 91.2 percent accuracy on the WMT 2014 English to German translation task after training on eight GPUs.',
      },
    ])
    const events = await run(
      'What accuracy does the transformer reach on the WMT 2014 German translation task?',
    )
    const answer = answerOf(events)
    const done = events.find((event) => event.type === 'done')

    expect(answer).toContain('91.2')
    if (!done || done.type !== 'done') throw new Error('missing done event')
    expect(done.sources.length).toBeGreaterThan(0)
    expect(done.sources.every((source) => source.docName === 'ml-paper.pdf')).toBe(true)
    expect(done.sources.every((source) => source.page === 8)).toBe(true)
    expect(done.sources[0].text).toContain('91.2')
  })

  it('withholds an answer when the topic is present but the asked-for fact is absent', async () => {
    await seed('ml-paper.pdf', [
      {
        page: 8,
        text: 'The transformer model reaches 91.2 percent accuracy on the WMT 2014 English to German translation task after training on eight GPUs.',
      },
    ])
    const events = await run('What was the carbon footprint of training the transformer?')
    const done = events.find((event) => event.type === 'done')

    expect(answerOf(events)).toBe(relevance.INSUFFICIENT_EVIDENCE)
    expect(done && done.type === 'done' && done.sources).toEqual([])
  })

  it('still answers a relevant Python question from the Python pages', async () => {
    await seed('python-notes.pdf', PYTHON_PAGES)
    const events = await run('How do I split a Python string?')
    const answer = answerOf(events)
    const done = events.find((event) => event.type === 'done')

    expect(answer).toContain('split')
    if (!done || done.type !== 'done') throw new Error('missing done event')
    expect(done.sources).toHaveLength(1)
    expect(done.sources[0].docName).toBe('python-notes.pdf')
    expect(done.sources[0].page).toBe(75)
  })
})
