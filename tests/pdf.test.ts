// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isSupported, parseUpload, scannedPdfMessage } from '@/lib/pdf'
import { makeBlankPdf, makeTextPdf } from './helpers'

describe('PDF parsing', () => {
  it('extracts text page by page', async () => {
    const bytes = await makeTextPdf([
      'The Transformer uses self attention and removes recurrence from the encoder and decoder.',
      'The big model reaches 28.4 BLEU on the WMT 2014 English to German translation task.',
    ])

    const parsed = await parseUpload('attention.pdf', 'application/pdf', bytes)

    expect(parsed.kind).toBe('pdf')
    expect(parsed.totalPages).toBe(2)
    expect(parsed.pages).toHaveLength(2)
    expect(parsed.pages[0]).toContain('self attention')
    expect(parsed.pages[1]).toContain('28.4 BLEU')
    expect(parsed.emptyPages).toEqual([])
    expect(parsed.charCount).toBeGreaterThan(80)
  })

  it('detects a scanned PDF with no text layer', async () => {
    const bytes = await makeBlankPdf(2)
    const parsed = await parseUpload('scan.pdf', 'application/pdf', bytes)

    expect(parsed.kind).toBe('pdf')
    expect(parsed.totalPages).toBe(2)
    expect(parsed.charCount).toBe(0)
    expect(parsed.emptyPages).toEqual([1, 2])
    expect(scannedPdfMessage('scan.pdf', parsed.emptyPages, parsed.totalPages)).toMatch(/scanned|OCR/i)
  })

  it('rejects a file that lies about being a PDF', async () => {
    const bytes = new TextEncoder().encode('this is just text')
    await expect(parseUpload('fake.pdf', 'application/pdf', bytes)).rejects.toThrow(/%PDF|valid PDF/)
  })

  it('parses plain text and form-feed page breaks', async () => {
    const bytes = new TextEncoder().encode('Page one has a long enough body of text.\fPage two is separate.')
    const parsed = await parseUpload('notes.txt', 'text/plain', bytes)
    expect(parsed.kind).toBe('text')
    expect(parsed.pages).toHaveLength(2)
    expect(parsed.pages[0]).toContain('Page one')
    expect(parsed.pages[1]).toContain('Page two')
  })

  it('rejects binary content disguised as text', async () => {
    const bytes = new Uint8Array([104, 105, 0, 1, 2])
    await expect(parseUpload('notes.txt', 'text/plain', bytes)).rejects.toThrow(/binary/i)
  })
})

describe('isSupported', () => {
  it('accepts supported extensions with compatible MIME types', () => {
    expect(isSupported('paper.pdf', 'application/pdf')).toBe(true)
    expect(isSupported('NOTES.TXT', 'text/plain')).toBe(true)
    expect(isSupported('readme.md', 'text/markdown')).toBe(true)
    expect(isSupported('upload.pdf', '')).toBe(true)
  })

  it('rejects unknown extensions and incompatible MIME types', () => {
    expect(isSupported('payload.exe', 'application/octet-stream')).toBe(false)
    expect(isSupported('image.txt', 'image/png')).toBe(false)
  })
})
