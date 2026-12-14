import { deleteFile, read, write } from '@/lib/store'
import { log } from '@/lib/logger'
import type { DocumentDetail, DocumentPage } from '@/lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const store = await read()
  const doc = store.docs.find((candidate) => candidate.id === id)
  if (!doc) return Response.json({ error: 'Document not found.' }, { status: 404 })

  const byPage = new Map<number, typeof store.chunks>()
  for (const chunk of store.chunks.filter((candidate) => candidate.docId === id)) {
    const list = byPage.get(chunk.page) ?? []
    list.push(chunk)
    byPage.set(chunk.page, list)
  }

  const pages: DocumentPage[] = [...byPage.entries()]
    .sort(([a], [b]) => a - b)
    .map(([page, chunks]) => ({
      page,
      chunks: chunks.length,
      excerpt:
        chunks
          .map((chunk) => chunk.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 360) + (chunks.map((chunk) => chunk.text).join(' ').length > 360 ? '…' : ''),
    }))

  const detail: DocumentDetail = { doc, pages }
  return Response.json(detail)
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params

  try {
    const removed = await write((store) => {
      const doc = store.docs.find((candidate) => candidate.id === id)
      if (!doc) return null
      const chunkCount = store.chunks.filter((chunk) => chunk.docId === id).length
      store.docs = store.docs.filter((candidate) => candidate.id !== id)
      store.chunks = store.chunks.filter((chunk) => chunk.docId !== id)
      return { doc, chunkCount }
    })

    if (!removed) {
      return Response.json({ error: 'Document not found.' }, { status: 404 })
    }

    await deleteFile(removed.doc.file)
    log.info('document deleted', {
      id,
      name: removed.doc.name,
      chunksRemoved: removed.chunkCount,
    })
    return Response.json({ ok: true, id, chunksRemoved: removed.chunkCount })
  } catch (error) {
    log.error('document deletion failed', { error, id })
    return Response.json({ error: 'The document could not be deleted.' }, { status: 500 })
  }
}
