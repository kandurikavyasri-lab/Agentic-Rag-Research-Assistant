// @vitest-environment node
import { access, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeBlankPdf, makeTempDataDir, makeTextPdf, removeTempDataDir } from './helpers'

let dir = ''
let documents: typeof import('@/app/api/documents/route')
let document: typeof import('@/app/api/documents/[id]/route')
let fileRoute: typeof import('@/app/api/documents/[id]/file/route')
let store: typeof import('@/lib/store')

beforeAll(async () => {
  dir = await makeTempDataDir()
  process.env.AGENT_RAG_DATA_DIR = dir
  process.env.OPENAI_API_KEY = ''
  process.env.MAX_FILE_MB = '32'
  vi.resetModules()
  documents = await import('@/app/api/documents/route')
  document = await import('@/app/api/documents/[id]/route')
  fileRoute = await import('@/app/api/documents/[id]/file/route')
  store = await import('@/lib/store')
})

beforeEach(async () => {
  await store.write((state) => {
    state.docs = []
    state.chunks = []
    state.embedModel = null
  })
})

afterAll(async () => {
  await removeTempDataDir(dir)
})

function uploadRequest(files: { name: string; type: string; bytes: Uint8Array }[]): Request {
  const form = new FormData()
  for (const file of files) {
    const buffer = new ArrayBuffer(file.bytes.byteLength)
    new Uint8Array(buffer).set(file.bytes)
    form.append('files', new File([buffer], file.name, { type: file.type }))
  }
  return new Request('http://localhost/api/documents', { method: 'POST', body: form })
}

async function uploadPdf(name = 'attention.pdf'): Promise<Response> {
  const bytes = await makeTextPdf([
    'The Transformer uses self attention and removes recurrence from the encoder and decoder.',
    'The big model reaches 28.4 BLEU on the WMT 2014 English to German translation task.',
  ])
  return documents.POST(uploadRequest([{ name, type: 'application/pdf', bytes }]))
}

function context(id: string) {
  return { params: Promise.resolve({ id }) }
}

describe('document API', () => {
  it('uploads multiple PDFs, preserves pages, and stores vectors', async () => {
    const paper = await makeTextPdf([
      'The Transformer uses self attention and removes recurrence from the encoder and decoder.',
      'The big model reaches 28.4 BLEU on the WMT 2014 English to German translation task.',
    ])
    const notes = new TextEncoder().encode(
      'A short research note about hybrid retrieval and lexical matching.',
    )

    const response = await documents.POST(
      uploadRequest([
        { name: 'attention.pdf', type: 'application/pdf', bytes: paper },
        { name: 'notes.txt', type: 'text/plain', bytes: notes },
      ]),
    )
    expect(response.status).toBe(201)

    const payload = (await response.json()) as {
      docs: { id: string; name: string; pages: number; chunks: number }[]
      errors: string[]
    }
    expect(payload.errors).toEqual([])
    expect(payload.docs).toHaveLength(2)

    const state = await store.read()
    expect(state.docs).toHaveLength(2)
    expect(state.chunks.length).toBeGreaterThan(1)
    expect(state.embedModel).toBe('local:hashed-640')
    expect(state.chunks.some((chunk) => chunk.page === 2 && /28\.4/.test(chunk.text))).toBe(true)
    expect(state.chunks.every((chunk) => chunk.vector.length === 640)).toBe(true)

    const stored = state.docs.find((entry) => entry.name === 'attention.pdf')
    expect(stored).toBeDefined()
    await expect(access(path.join(dir, 'files', stored!.file))).resolves.toBeUndefined()

    const listed = await documents.GET()
    expect(((await listed.json()) as { docs: unknown[] }).docs).toHaveLength(2)
  })

  it('returns document metadata, page excerpts, and the original PDF with range support', async () => {
    const response = await uploadPdf()
    const doc = ((await response.json()) as { docs: { id: string }[] }).docs[0]

    const detailResponse = await document.GET(new Request('http://localhost'), context(doc.id))
    expect(detailResponse.status).toBe(200)
    const detail = (await detailResponse.json()) as {
      doc: { name: string; pages: number }
      pages: { page: number; chunks: number; excerpt: string }[]
    }
    expect(detail.doc.name).toBe('attention.pdf')
    expect(detail.doc.pages).toBe(2)
    expect(detail.pages.map((page) => page.page)).toEqual([1, 2])
    expect(detail.pages[0].excerpt.length).toBeGreaterThan(20)

    const fileResponse = await fileRoute.GET(new Request('http://localhost'), context(doc.id))
    expect(fileResponse.status).toBe(200)
    expect(fileResponse.headers.get('content-type')).toBe('application/pdf')
    expect(fileResponse.headers.get('x-content-type-options')).toBe('nosniff')
    const bytes = new Uint8Array(await fileResponse.arrayBuffer())
    expect(new TextDecoder('latin1').decode(bytes.slice(0, 5))).toBe('%PDF-')

    const rangeResponse = await fileRoute.GET(
      new Request('http://localhost', { headers: { Range: 'bytes=0-9' } }),
      context(doc.id),
    )
    expect(rangeResponse.status).toBe(206)
    expect(rangeResponse.headers.get('content-range')).toMatch(/^bytes 0-9\//)
    expect((await rangeResponse.arrayBuffer()).byteLength).toBe(10)
  })

  it('deletes the document record, its vectors and its file', async () => {
    const response = await uploadPdf()
    const doc = ((await response.json()) as { docs: { id: string; file: string }[] }).docs[0]
    const storedFile = path.join(dir, 'files', doc.file)
    await expect(access(storedFile)).resolves.toBeUndefined()

    const deleteResponse = await document.DELETE(new Request('http://localhost'), context(doc.id))
    expect(deleteResponse.status).toBe(200)
    const payload = (await deleteResponse.json()) as { ok: boolean; chunksRemoved: number }
    expect(payload.ok).toBe(true)
    expect(payload.chunksRemoved).toBeGreaterThan(0)

    const state = await store.read()
    expect(state.docs).toEqual([])
    expect(state.chunks).toEqual([])
    await expect(access(storedFile)).rejects.toThrow()

    const again = await document.DELETE(new Request('http://localhost'), context(doc.id))
    expect(again.status).toBe(404)
  })

  it('sanitises traversal-style display names while storing a UUID filename', async () => {
    const response = await uploadPdf('../../evil.pdf')
    const doc = ((await response.json()) as { docs: { id: string; name: string; file: string }[] }).docs[0]
    expect(doc.name).toBe('evil.pdf')
    expect(doc.file).toMatch(/^[0-9a-f-]{36}\.pdf$/)
    expect(doc.file).not.toContain('..')
  })

  it('rejects unsupported, empty and scanned uploads with useful errors', async () => {
    const unsupported = await documents.POST(
      uploadRequest([{ name: 'payload.exe', type: 'application/octet-stream', bytes: new Uint8Array([1, 2, 3]) }]),
    )
    expect(unsupported.status).toBe(422)
    expect(JSON.stringify(await unsupported.json())).toMatch(/unsupported file type/i)

    const empty = await documents.POST(
      uploadRequest([{ name: 'empty.txt', type: 'text/plain', bytes: new Uint8Array() }]),
    )
    expect(empty.status).toBe(422)
    expect(JSON.stringify(await empty.json())).toMatch(/empty/i)

    const scan = await makeBlankPdf(2)
    const scanned = await documents.POST(
      uploadRequest([{ name: 'scan.pdf', type: 'application/pdf', bytes: scan }]),
    )
    expect(scanned.status).toBe(422)
    const scannedPayload = (await scanned.json()) as { errors: string[] }
    expect(scannedPayload.errors[0]).toMatch(/scanned|OCR/i)

    const badPdf = await documents.POST(
      uploadRequest([
        { name: 'fake.pdf', type: 'application/pdf', bytes: new TextEncoder().encode('not a pdf') },
      ]),
    )
    expect(badPdf.status).toBe(422)
    expect(JSON.stringify(await badPdf.json())).toMatch(/%PDF|valid PDF/i)
  })

  it('sees index changes written by another route instance', async () => {
    // Next.js can load lib/store separately for each route. A cached index in
    // one route must not hide an upload performed by another.
    await writeFile(
      path.join(dir, 'store.json'),
      JSON.stringify({
        version: 1,
        embedModel: 'local:hashed-640',
        docs: [
          {
            id: 'external-doc',
            name: 'external.pdf',
            size: 10,
            pages: 1,
            chunks: 0,
            createdAt: new Date().toISOString(),
            mime: 'application/pdf',
            file: '00000000-0000-0000-0000-000000000000.pdf',
          },
        ],
        chunks: [],
      }),
    )

    const state = await store.read()
    expect(state.docs.map((doc) => doc.name)).toEqual(['external.pdf'])
  })

  it('rejects a request with no files and a non-multipart body', async () => {
    const form = new FormData()
    const noFiles = await documents.POST(new Request('http://localhost/api/documents', { method: 'POST', body: form }))
    expect(noFiles.status).toBe(400)

    const badBody = await documents.POST(
      new Request('http://localhost/api/documents', { method: 'POST', body: 'not multipart' }),
    )
    expect(badBody.status).toBe(400)
  })
})
