import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'

/** Temporary private data dir so tests never touch the real `.data` folder. */
export async function makeTempDataDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'agent-rag-test-'))
}

export async function removeTempDataDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

/** Build a small, real PDF with a selectable text layer. */
export async function makeTextPdf(pages: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)

  for (const text of pages) {
    const page = pdf.addPage([612, 792])
    page.drawText(text, {
      x: 50,
      y: 720,
      size: 12,
      font,
      maxWidth: 500,
      lineHeight: 16,
    })
  }

  return pdf.save()
}

/** A PDF whose pages contain no text layer, like a scan. */
export async function makeBlankPdf(pageCount = 1): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  for (let i = 0; i < pageCount; i++) pdf.addPage([612, 792])
  return pdf.save()
}

export function sseEvents(raw: string): Record<string, unknown>[] {
  return raw
    .split('\n\n')
    .map((frame) => frame.split('\n').find((line) => line.startsWith('data:')))
    .filter((line): line is string => Boolean(line))
    .map((line) => JSON.parse(line.slice(5)) as Record<string, unknown>)
}
