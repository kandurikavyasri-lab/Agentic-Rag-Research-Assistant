// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { chunkPages, splitSentences } from '@/lib/chunk'

const sentence = (n: number) =>
  `Sentence ${n} reports a distinct finding about retrieval quality and citation accuracy in the study.`

describe('splitSentences', () => {
  it('does not split decimals or abbreviations at a period', () => {
    const parts = splitSentences('RAG reaches 44.5 EM on Natural Questions. It also reaches 37.4 on TriviaQA.')
    expect(parts).toHaveLength(2)
    expect(parts[0]).toContain('44.5')
    expect(parts[1]).toContain('37.4')
  })

  it('returns no units for whitespace', () => {
    expect(splitSentences('   \n ')).toEqual([])
  })
})

describe('chunkPages', () => {
  it('preserves page numbers and chunk order', () => {
    const chunks = chunkPages(['First page content that is long enough to pass the minimum chunk length. '.repeat(3), 'Second page material, also long enough to be indexed on its own page. '.repeat(3)])
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks[0].page).toBe(1)
    expect(chunks[chunks.length - 1].page).toBe(2)
    expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_, i) => i))
  })

  it('skips empty pages but keeps later page numbers intact', () => {
    const chunks = chunkPages(['', 'A page with actual text that is long enough to be kept by the chunker. '.repeat(3)])
    expect(chunks.every((chunk) => chunk.page === 2)).toBe(true)
  })

  it('splits long pages with overlapping sentences', () => {
    const text = Array.from({ length: 12 }, (_, i) => sentence(i)).join(' ')
    const chunks = chunkPages([text])
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.text.length <= 1000)).toBe(true)
    expect(chunks[0].text).toContain('Sentence 0')
    expect(chunks[chunks.length - 1].text).toContain('Sentence 11')
    const overlap = chunks[1].text.slice(0, 120)
    expect(chunks[0].text).toContain(overlap.slice(0, 60))
  })

  it('returns an empty list for a document without usable text', () => {
    expect(chunkPages(['', '   ', '\n'])).toEqual([])
  })
})
