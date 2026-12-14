const STOPWORDS = new Set(
  `a an the and or but if then than that this these those of in on at to for from with by as is are was were be been being
   it its their there here we you i they he she not no do does did can could should would may might will about into over
   under more most other such using used use also per via while what which who whom whose when where why how`
    .split(/\s+/)
    .filter(Boolean),
)

export function isStopword(token: string): boolean {
  return STOPWORDS.has(token)
}

export function tokenize(text: string): string[] {
  const raw = text.toLowerCase().match(/[a-z0-9][a-z0-9'.-]*/g) ?? []
  return raw
    .map((token) => token.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
    .filter((token) => token.length > 1 && !STOPWORDS.has(token))
}

/**
 * Okapi BM25 over an in-memory corpus. Cheap enough to rebuild per query for
 * a few thousand chunks, and it makes retrieval robust for rare terms like
 * model names, dataset names and numbers.
 */
export function bm25Scores(query: string, documents: string[]): number[] {
  const queryTerms = Array.from(new Set(tokenize(query)))
  const N = documents.length
  if (!N || !queryTerms.length) return documents.map(() => 0)

  const tokenized = documents.map(tokenize)
  const avgdl = tokenized.reduce((sum, tokens) => sum + tokens.length, 0) / N || 1

  const docFreq = new Map<string, number>()
  for (const tokens of tokenized) {
    for (const term of new Set(tokens)) docFreq.set(term, (docFreq.get(term) ?? 0) + 1)
  }

  const k1 = 1.2
  const b = 0.75

  return tokenized.map((tokens) => {
    if (!tokens.length) return 0
    const termFreq = new Map<string, number>()
    for (const token of tokens) termFreq.set(token, (termFreq.get(token) ?? 0) + 1)

    let score = 0
    for (const term of queryTerms) {
      const f = termFreq.get(term) ?? 0
      if (!f) continue
      const n = docFreq.get(term) ?? 0
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5))
      score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * tokens.length) / avgdl))
    }
    return score
  })
}
