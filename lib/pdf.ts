import { extractText, getDocumentProxy } from 'unpdf'

const MAX_PAGES = 400
const SCANNED_PAGE_CHARS = 20

export type ParsedDocument = {
  pages: string[]
  totalPages: number
  /** 1-based pages that had no usable text layer. */
  emptyPages: number[]
  charCount: number
  kind: 'pdf' | 'text'
}

const LIGATURES: Record<string, string> = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\uFB05': 'st',
  '\uFB06': 'st',
  '\u00AD': '',
}

export function cleanPage(input: string): string {
  let text = input
  for (const [from, to] of Object.entries(LIGATURES)) text = text.split(from).join(to)
  return text
    .replace(/\u0000/g, '')
    .replace(/\r/g, '')
    .replace(/([A-Za-z])-\n([a-z])/g, '$1$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function looksLikePdf(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 1024))
  return head.includes('%PDF-')
}

/**
 * Parse a PDF (or plain-text/Markdown) upload while preserving page numbers.
 *
 * Scanned pages are not silently dropped: they are reported back to the caller
 * so the API can explain that OCR is required instead of returning a confusing
 * "no text" error.
 */
export async function parseUpload(name: string, mime: string, bytes: Uint8Array): Promise<ParsedDocument> {
  const isPdf = mime === 'application/pdf' || name.toLowerCase().endsWith('.pdf')

  if (isPdf) {
    if (!looksLikePdf(bytes)) {
      throw new Error('this file is not a valid PDF (missing the %PDF header)')
    }

    try {
      // PDF.js transfers ownership of the buffer to its worker, which detaches the
      // caller's view. Hand it a copy so the original bytes can still be saved.
      const pdf = await getDocumentProxy(bytes.slice())
      const { totalPages, text } = await extractText(pdf, { mergePages: false })
      const allPages = (Array.isArray(text) ? text : [text]).map(cleanPage)
      const pages = allPages.slice(0, MAX_PAGES)
      const emptyPages = pages
        .map((page, index) => ({ page, number: index + 1 }))
        .filter((entry) => entry.page.length < SCANNED_PAGE_CHARS)
        .map((entry) => entry.number)

      return {
        pages,
        totalPages: Math.min(totalPages, MAX_PAGES),
        emptyPages,
        charCount: pages.reduce((sum, page) => sum + page.length, 0),
        kind: 'pdf',
      }
    } catch (error) {
      if (error instanceof Error && /password|encrypt/i.test(error.message)) {
        throw new Error('this PDF is password-protected. Remove the password and upload it again')
      }
      if (error instanceof Error && /not a valid PDF|missing the %PDF/.test(error.message)) throw error
      throw new Error('the PDF could not be opened. It may be corrupted or password-protected')
    }
  }

  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  if (decoded.includes('\u0000')) {
    throw new Error('this is a binary file, not plain text')
  }

  const pages = decoded.includes('\f') ? decoded.split('\f').map(cleanPage) : [cleanPage(decoded)]
  const trimmed = pages.slice(0, MAX_PAGES)
  const emptyPages = trimmed
    .map((page, index) => ({ page, number: index + 1 }))
    .filter((entry) => entry.page.length < SCANNED_PAGE_CHARS)
    .map((entry) => entry.number)

  return {
    pages: trimmed,
    totalPages: trimmed.length,
    emptyPages,
    charCount: trimmed.reduce((sum, page) => sum + page.length, 0),
    kind: 'text',
  }
}

const SUPPORTED_EXTENSIONS = ['.pdf', '.txt', '.md', '.markdown']
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/octet-stream',
  '',
])

export function isSupported(name: string, mime: string): boolean {
  const lower = name.toLowerCase()
  const extensionOk = SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext))
  return extensionOk && ALLOWED_MIMES.has((mime || '').toLowerCase())
}

/** Human-readable OCR guidance for a document whose pages have no text layer. */
export function scannedPdfMessage(name: string, emptyPages: number[], totalPages: number): string {
  if (emptyPages.length >= totalPages) {
    return `${name}: no selectable text was found. This looks like a scanned PDF — run OCR (e.g. OCRmyPDF) before uploading, or upload a text-based PDF.`
  }
  const listed = emptyPages.slice(0, 6).join(', ')
  const suffix = emptyPages.length > 6 ? `, … (${emptyPages.length} pages total)` : ''
  return `${name}: pages ${listed}${suffix} appear to be scanned images; only text-based pages were indexed. Run OCR to include them.`
}

export { MAX_PAGES }
