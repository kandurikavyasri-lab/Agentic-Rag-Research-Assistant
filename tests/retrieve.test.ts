// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { localEmbed } from '@/lib/embed'
import { rankChunks, search } from '@/lib/retrieve'
import type { Chunk } from '@/lib/types'

function chunk(overrides: Partial<Chunk> & Pick<Chunk, 'id' | 'text' | 'vector' | 'page' | 'index'>): Chunk {
  return {
    docId: 'doc-1',
    docName: 'paper.pdf',
    ...overrides,
  }
}

const chunks: Chunk[] = [
  chunk({ id: 'a', text: 'transformer self attention translation architecture', vector: [1, 0], page: 1, index: 0 }),
  chunk({ id: 'b', text: 'dataset evaluation benchmark accuracy', vector: [0, 1], page: 2, index: 1 }),
  chunk({ id: 'c', text: 'attention rareterm specific evidence', vector: [0.85, 0.15], page: 3, index: 2 }),
]

describe('rankChunks', () => {
  it('ranks by dense cosine when the lexical weight is zero', () => {
    const ranked = rankChunks([1, 0], 'something unrelated', chunks, { dense: 1, lexical: 0 }, 3)
    expect(ranked[0].chunk.id).toBe('a')
    expect(ranked.every((hit) => hit.lexical >= 0)).toBe(true)
  })

  it('ranks by BM25 when the dense weight is zero', () => {
    const ranked = rankChunks([1, 0], 'rareterm', chunks, { dense: 0, lexical: 1 }, 3)
    expect(ranked[0].chunk.id).toBe('c')
    expect(ranked[0].lexical).toBeGreaterThan(0)
  })

  it('honours top-k and normalises weights', () => {
    const ranked = rankChunks([1, 0], 'attention', chunks, { dense: 3, lexical: 1 }, 2)
    expect(ranked).toHaveLength(2)
    expect(ranked[0].score).toBeLessThanOrEqual(1)
    expect(ranked[0].chunk.id).toBe('a')
  })

  it('returns an empty list without chunks and handles empty queries', () => {
    expect(rankChunks([1, 0], 'anything', [], { dense: 1, lexical: 0 }, 5)).toEqual([])
    const ranked = rankChunks([1, 0], '', chunks, { dense: 1, lexical: 0 }, 3)
    expect(ranked).toHaveLength(3)
  })

  it('ranks topic coverage and phrases above a keyword collision', () => {
    const relevant =
      'Machine learning models are trained to recognise patterns in data instead of following hand-written rules.'
    const keywordTrap =
      'Python string methods and file types are covered here. Learning Python is useful, and a virtual machine runs bytecode.'
    const topicChunks: Chunk[] = [
      chunk({
        id: 'trap',
        text: keywordTrap,
        vector: localEmbed(keywordTrap),
        page: 75,
        index: 0,
      }),
      chunk({
        id: 'relevant',
        text: relevant,
        vector: localEmbed(relevant),
        page: 3,
        index: 1,
      }),
    ]

    const ranked = rankChunks(localEmbed('What is machine learning?'), 'What is machine learning?', topicChunks, {
      dense: 0,
      lexical: 1,
    }, 2)

    expect(ranked[0].chunk.id).toBe('relevant')
    expect(ranked[0].coverage).toBe(1)
    expect(ranked[0].proximity).toBe(1)
    expect(ranked[0].phrase).toBe(true)
    expect(ranked[1].phrase).toBe(false)
    expect(ranked[1].proximity).toBeLessThan(1)
  })

  it('uses the configured search wrapper', () => {
    expect(search([1, 0], 'attention', chunks)).toHaveLength(3)
  })
})
