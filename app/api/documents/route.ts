import { randomUUID } from 'node:crypto'
import { chunkPages } from '@/lib/chunk'
import { config } from '@/lib/config'
import { embedModelId, embedTexts } from '@/lib/embed'
import { log } from '@/lib/logger'
import { isSupported, parseUpload, scannedPdfMessage } from '@/lib/pdf'
import { deleteFile, read, safeFilename, saveFile, write } from '@/lib/store'
import type { Chunk, Doc } from '@/lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const store = await read()
  return Response.json({ docs: store.docs })
}

function extensionFor(name: string, mime: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.pdf') || mime === 'application/pdf') return '.pdf'
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return '.md'
  return '.txt'
}

function mb(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`
}

export async function POST(request: Request) {
  try {
    return await ingest(request)
  } catch (error) {
    // Never let an unexpected failure surface as an HTML error page: the client
    // parses this endpoint as JSON and needs a readable reason.
    log.error('document upload failed', { error })
    return Response.json(
      {
        error:
          'The server failed before the upload could be indexed. Check the server terminal for details, then retry.',
      },
      { status: 500 },
    )
  }
}

async function ingest(request: Request) {
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return Response.json({ error: 'Expected a multipart/form-data upload.' }, { status: 400 })
  }

  const files = form.getAll('files').filter((value): value is File => value instanceof File)
  if (!files.length) {
    return Response.json({ error: 'No files were received.' }, { status: 400 })
  }
  if (files.length > config.maxFilesPerUpload) {
    return Response.json(
      { error: `Too many files at once. The limit is ${config.maxFilesPerUpload} per upload.` },
      { status: 413 },
    )
  }

  const created: Doc[] = []
  const errors: string[] = []
  const warnings: string[] = []

  for (const file of files) {
    const displayName = safeFilename(file.name)

    try {
      if (!isSupported(file.name, file.type)) {
        errors.push(`${displayName}: unsupported file type (PDF, TXT and Markdown only)`)
        continue
      }
      if (file.size === 0) {
        errors.push(`${displayName}: the file is empty`)
        continue
      }
      if (file.size > config.maxFileBytes) {
        errors.push(`${displayName}: larger than ${mb(config.maxFileBytes)}`)
        continue
      }

      const bytes = new Uint8Array(await file.arrayBuffer())
      const parsed = await parseUpload(file.name, file.type, bytes)

      if (parsed.charCount < 20 || !parsed.pages.some((page) => page.trim())) {
        errors.push(
          parsed.kind === 'pdf'
            ? scannedPdfMessage(displayName, parsed.emptyPages, parsed.totalPages)
            : `${displayName}: no readable text was found in this file`,
        )
        continue
      }

      const rawChunks = chunkPages(parsed.pages)
      if (!rawChunks.length) {
        errors.push(
          parsed.kind === 'pdf'
            ? scannedPdfMessage(displayName, parsed.emptyPages, parsed.totalPages)
            : `${displayName}: no readable text was found in this file`,
        )
        continue
      }

      if (parsed.kind === 'pdf' && parsed.emptyPages.length) {
        warnings.push(scannedPdfMessage(displayName, parsed.emptyPages, parsed.totalPages))
      }

      const id = randomUUID()
      const storedName = `${id}${extensionFor(file.name, file.type)}`
      const vectors = await embedTexts(rawChunks.map((chunk) => chunk.text))

      const doc: Doc = {
        id,
        name: displayName,
        size: file.size,
        pages: parsed.totalPages,
        chunks: rawChunks.length,
        createdAt: new Date().toISOString(),
        mime: file.type || (storedName.endsWith('.pdf') ? 'application/pdf' : 'text/plain'),
        file: storedName,
        ...(parsed.emptyPages.length ? { skippedPages: parsed.emptyPages.length } : {}),
      }

      const chunks: Chunk[] = rawChunks.map((raw, i) => ({
        id: `${id}-${i}`,
        docId: id,
        docName: doc.name,
        page: raw.page,
        index: raw.index,
        text: raw.text,
        vector: vectors[i],
      }))

      await saveFile(storedName, bytes)
      try {
        await write((store) => {
          store.docs.unshift(doc)
          store.chunks.push(...chunks)
          store.embedModel = embedModelId()
        })
      } catch (error) {
        await deleteFile(storedName)
        throw error
      }

      created.push(doc)
      log.info('document ingested', {
        id,
        name: doc.name,
        pages: doc.pages,
        chunks: doc.chunks,
        skippedPages: doc.skippedPages ?? 0,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'indexing failed'
      log.warn('document ingestion failed', { name: displayName, error: message })
      errors.push(`${displayName}: ${message}`)
    }
  }

  return Response.json(
    {
      docs: created,
      errors,
      warnings,
      documentCount: created.length,
      limits: { maxFileBytes: config.maxFileBytes, maxFiles: config.maxFilesPerUpload },
    },
    { status: created.length ? 201 : 422 },
  )
}
