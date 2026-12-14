import { bm25Scores } from './bm25'
import { config } from './config'
import { matchTokens, questionTerms, termMatches, PROXIMITY_WINDOW } from './relevance'
import type { Chunk } from './types'

export type Hit = {
  chunk: Chunk
  /** Hybrid score in [0, 1]. */
  score: number
  dense: number
  /** BM25 blended with topic coverage and phrase evidence. */
  lexical: number
  /** Share of the question's topic terms present in the chunk. */
  coverage: number
  /** Share of topic terms that occur together in a local window. */
  proximity: number
  /** An adjacent pair of question terms appears verbatim. */
  phrase: boolean
}

export type RetrievalWeights = {
  dense: number
  lexical: number
}

function dot(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length)
  let sum = 0
  for (let i = 0; i < n; i++) sum += a[i] * b[i]
  return sum
}

function normaliseWeights(weights: RetrievalWeights): RetrievalWeights {
  const dense = Math.max(0, weights.dense)
  const lexical = Math.max(0, weights.lexical)
  const total = dense + lexical
  if (total <= 0) return { dense: 0.6, lexical: 0.4 }
  return { dense: dense / total, lexical: lexical / total }
}

/**
 * Rank chunks with the configurable hybrid blend. Used by the agent and by the
 * eval harness, so the measured setting is exactly the one production uses.
 */
export function rankChunks(
  queryVector: number[],
  query: string,
  chunks: Chunk[],
  weights: RetrievalWeights = config.retrieval.weights,
  k: number = config.retrieval.topK,
): Hit[] {
  if (!chunks.length) return []

  const { dense: denseWeight, lexical: lexicalWeight } = normaliseWeights(weights)
  const lexical = bm25Scores(
    query,
    chunks.map((chunk) => chunk.text),
  )
  const maxLexical = Math.max(...lexical, 1e-9)
  const terms = questionTerms(query)

  const scored = chunks.map((chunk, i) => {
    const dense = Math.max(0, dot(queryVector, chunk.vector))
    const lex = lexical[i] / maxLexical
    const tokens = [
      ...matchTokens(chunk.docName.replace(/\.(pdf|txt|md|markdown)$/i, '').replace(/[_-]+/g, ' ')),
      ...matchTokens(chunk.text),
    ]

    const occurrences = terms.map((term) => {
      const found: number[] = []
      tokens.forEach((token, tokenIndex) => {
        if (termMatches(term, token)) found.push(tokenIndex)
      })
      return found
    })

    const matched = terms.reduce(
      (sum, _term, termIndex) => sum + (occurrences[termIndex].length ? 1 : 0),
      0,
    )
    const coverage = terms.length ? matched / terms.length : 0

    let proximity = 0
    for (const anchor of occurrences.flat()) {
      const local = terms.reduce(
        (sum, _term, termIndex) =>
          sum +
          (occurrences[termIndex].some((indexAt) => Math.abs(indexAt - anchor) <= PROXIMITY_WINDOW)
            ? 1 / terms.length
            : 0),
        0,
      )
      proximity = Math.max(proximity, local)
    }

    let phrase = false
    for (let termIndex = 0; termIndex < terms.length - 1 && !phrase; termIndex += 1) {
      for (let tokenIndex = 0; tokenIndex < tokens.length - 1; tokenIndex += 1) {
        if (
          termMatches(terms[termIndex], tokens[tokenIndex]) &&
          termMatches(terms[termIndex + 1], tokens[tokenIndex + 1])
        ) {
          phrase = true
          break
        }
      }
    }

    // Raw BM25 can be dominated by one common word. Coverage, local proximity
    // and phrase signals make a passage that addresses the whole topic outrank
    // a keyword collision spread across unrelated sentences.
    const lexicalQuality = terms.length
      ? 0.45 * lex + 0.25 * coverage + 0.2 * proximity + (phrase ? 0.1 : 0)
      : lex

    return {
      chunk,
      score: denseWeight * dense + lexicalWeight * lexicalQuality,
      dense,
      lexical: lexicalQuality,
      coverage,
      proximity,
      phrase,
    }
  })

  scored.sort((a, b) => b.score - a.score || a.chunk.index - b.chunk.index)
  return scored.slice(0, Math.max(1, k))
}

/** Convenience wrapper using the configured top-K and blend. */
export function search(queryVector: number[], query: string, chunks: Chunk[], k?: number): Hit[] {
  return rankChunks(queryVector, query, chunks, config.retrieval.weights, k ?? config.retrieval.topK)
}
