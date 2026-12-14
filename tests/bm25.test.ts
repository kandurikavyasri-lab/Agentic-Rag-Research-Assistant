// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { bm25Scores, tokenize } from '@/lib/bm25'

describe('tokenize', () => {
  it('removes stopwords and keeps numbers and decimals', () => {
    expect(tokenize('The model achieved 28.4 BLEU on WMT 2014')).toEqual([
      'model',
      'achieved',
      '28.4',
      'bleu',
      'wmt',
      '2014',
    ])
  })

  it('normalises punctuation around terms', () => {
    expect(tokenize('retrieval, retrieval. (RAG)')).toEqual(['retrieval', 'retrieval', 'rag'])
  })
})

describe('bm25Scores', () => {
  it('ranks the document containing a rare term first', () => {
    const docs = [
      'The transformer model uses attention for translation tasks.',
      'A rareterm appears only in this document about evaluation.',
      'Another document discusses attention and training.',
    ]
    const scores = bm25Scores('rareterm', docs)
    expect(scores[1]).toBeGreaterThan(scores[0])
    expect(scores[1]).toBeGreaterThan(scores[2])
  })

  it('matches exact figures', () => {
    const docs = ['The score was 28.4 on the task.', 'The score was 41.8 on another task.']
    const scores = bm25Scores('28.4', docs)
    expect(scores[0]).toBeGreaterThan(0)
    expect(scores[1]).toBe(0)
  })

  it('returns zeros when the query has no usable terms', () => {
    expect(bm25Scores('the and of', ['some text', 'other text'])).toEqual([0, 0])
    expect(bm25Scores('anything', [])).toEqual([])
  })
})
