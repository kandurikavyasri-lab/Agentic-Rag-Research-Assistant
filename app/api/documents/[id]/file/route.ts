import { read, readFile } from '@/lib/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function contentType(mime: string): string {
  if (mime === 'application/pdf') return 'application/pdf'
  if (mime.includes('markdown')) return 'text/markdown; charset=utf-8'
  return 'text/plain; charset=utf-8'
}

/** Streams the original upload back so citations can deep-link to a page. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const store = await read()
  const doc = store.docs.find((candidate) => candidate.id === id)

  if (!doc) {
    return new Response('Document not found.', { status: 404 })
  }

  try {
    const buffer = await readFile(doc.file)
    const total = buffer.byteLength
    const headers = new Headers({
      'Content-Type': contentType(doc.mime),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
    })

    const requested = request.headers.get('range')
    if (requested) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(requested.trim())
      if (match) {
        const start = match[1] ? Number(match[1]) : 0
        const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1
        if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
          const chunk = buffer.subarray(start, end + 1)
          headers.set('Content-Range', `bytes ${start}-${end}/${total}`)
          headers.set('Content-Length', String(chunk.byteLength))
          return new Response(new Uint8Array(chunk), { status: 206, headers })
        }
        headers.set('Content-Range', `bytes */${total}`)
        return new Response('Requested range not satisfiable.', { status: 416, headers })
      }
    }

    headers.set('Content-Length', String(total))
    return new Response(new Uint8Array(buffer), { headers })
  } catch {
    return new Response('Original file is no longer available.', { status: 410 })
  }
}
