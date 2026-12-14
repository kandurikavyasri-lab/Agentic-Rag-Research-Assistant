export type RawChunk = {
  page: number
  index: number
  text: string
}

const TARGET_CHARS = 950
const OVERLAP_CHARS = 180
const MIN_CHARS = 80

/**
 * Sentence splitting that never drops text.
 *
 * A naive `[^.!?]+[.!?]+` pattern loses everything before a decimal point
 * ("RAG gets 44.5 EM") because "44." looks like a sentence boundary. Splitting
 * only on punctuation that is *followed by whitespace* avoids that, and the
 * look-ahead keeps headings and leading fragments attached to what follows.
 */
export function splitSentences(text: string): string[] {
  const normalised = text.replace(/\s+/g, ' ').trim()
  if (!normalised) return []
  return normalised
    .split(/(?<=[.!?])\s+(?=["'(\[A-Z0-9])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

function splitLongSentence(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence]

  const words = sentence.split(' ')
  const pieces: string[] = []
  let buffer = ''

  for (const word of words) {
    if (buffer && (buffer + ' ' + word).length > max) {
      pieces.push(buffer.trim())
      buffer = word
    } else {
      buffer += ' ' + word
    }
  }
  if (buffer.trim()) pieces.push(buffer.trim())
  return pieces
}

/**
 * Split a page into paragraph units first, then sentences. Keeping headings on
 * their own line stops them from being glued to the sentence that follows,
 * which keeps quotes and chunk boundaries readable.
 */
function pageUnits(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .flatMap((paragraph) => splitSentences(paragraph))
}

function pack(units: string[], target: number, overlap: number): string[] {
  const chunks: string[] = []
  let buffer: string[] = []
  let length = 0

  const flush = () => {
    if (!buffer.length) return
    chunks.push(buffer.join('\n').trim())
    while (length > overlap && buffer.length > 1) {
      length -= (buffer[0]?.length ?? 0) + 1
      buffer.shift()
    }
  }

  for (const unit of units) {
    for (const piece of splitLongSentence(unit, target)) {
      if (buffer.length && length + piece.length > target) flush()
      buffer.push(piece)
      length += piece.length + 1
    }
  }

  // Only emit a trailing chunk if it contains something beyond the overlap tail
  // (or if nothing has been emitted yet, for very short documents).
  if (buffer.length && (!chunks.length || length > overlap)) {
    chunks.push(buffer.join('\n').trim())
  }

  return chunks
}

/**
 * Turn per-page text into overlapping chunks while preserving the page number,
 * so every retrieved passage can be cited as "document, page N".
 */
export function chunkPages(pages: string[]): RawChunk[] {
  const out: RawChunk[] = []
  let index = 0

  pages.forEach((page, p) => {
    const text = page.trim()
    if (!text) return

    const pieces = pack(pageUnits(text), TARGET_CHARS, OVERLAP_CHARS)
    const usable = pieces.filter((piece) => piece.length >= MIN_CHARS)

    // A short note or abstract can be the whole document. Keep it rather than
    // silently indexing nothing; only sub-80-character fragments on a page that
    // already has full chunks are treated as noise.
    if (!usable.length) {
      out.push({ page: p + 1, index: index++, text })
      return
    }

    for (const piece of usable) {
      out.push({ page: p + 1, index: index++, text: piece })
    }
  })

  return out
}
