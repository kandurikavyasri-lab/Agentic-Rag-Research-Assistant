import { isStopword } from './bm25'

/**
 * Shown whenever retrieval cannot support an answer. It is deliberately a
 * single, stable sentence so the UI and tests can rely on it.
 */
export const INSUFFICIENT_EVIDENCE =
  'I could not find sufficient relevant information in your uploaded documents to answer this question.'

/**
 * Question scaffolding that says nothing about the topic itself. Removing it
 * stops "according to the document" or "please explain" from earning credit.
 */
const GENERIC_QUERY_WORDS = new Set(
  `document documents doc docs pdf uploaded upload library file files paper papers article articles author authors
   according please explain describe summarize summarise tell give show find mention mentions mentioned discuss
   discusses discussed discussion information info details detail thing things something anything say says said
   report reports reported reporting overview each about key main point points topic topics content contents
   inside brief briefly overall general generally me my our us we`
    .split(/\s+/)
    .filter(Boolean),
)

/** Token window used to decide whether key terms occur in the same passage. */
export const PROXIMITY_WINDOW = 6

export type Evidence = {
  /** True only when the passage matches enough of the question's topic. */
  relevant: boolean
  /** Combined 0..1 score: weighted coverage, local co-occurrence and phrases. */
  score: number
  /** Share of weighted question terms present anywhere in the passage. */
  coverage: number
  /** Best share of weighted terms found together inside one local window. */
  proximity: number
  /** An adjacent pair of question terms appears verbatim. */
  phrase: boolean
  terms: string[]
  matchedTerms: string[]
  threshold: number
  reason: string
}

export type RelevanceModel = {
  terms: string[]
  assess: (text: string, docName: string) => Evidence
}

export type Candidate<T> = {
  item: T
  evidence: Evidence
}

/**
 * Split text into lowercase match tokens. Hyphens and punctuation become
 * separators, while decimal numbers such as 28.4 stay intact.
 */
export function matchTokens(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? []
}

/** Topic terms from a question, with stopwords and question scaffolding removed. */
export function questionTerms(question: string): string[] {
  const terms: string[] = []
  for (const token of matchTokens(question)) {
    if (token.length < 2) continue
    if (isStopword(token) || GENERIC_QUERY_WORDS.has(token)) continue
    if (!terms.includes(token)) terms.push(token)
  }
  return terms
}

/**
 * Light stemming by prefix. "reach" matches "reaches", "learn" matches
 * "learning" and "limitation" matches "limitations", without turning unrelated
 * short words into matches. Numbers must match exactly.
 */
export function termMatches(queryTerm: string, textTerm: string): boolean {
  if (queryTerm === textTerm) return true
  if (/\d/.test(queryTerm) || /\d/.test(textTerm)) return false

  const [short, long] =
    queryTerm.length <= textTerm.length ? [queryTerm, textTerm] : [textTerm, queryTerm]
  if (short.length < 5) return false
  if (long.startsWith(short) && long.length - short.length <= 4) return true
  // Handle common inflections like operate/operators, require/required.
  const stem = short.endsWith('e') ? short.slice(0, -1) : short
  return stem.length >= 5 && long.startsWith(stem) && long.length - stem.length <= 4
}

export function containsTerm(tokens: string[], term: string): boolean {
  return tokens.some((token) => termMatches(term, token))
}

function documentNameTokens(name: string): string[] {
  return matchTokens(name.replace(/\.(pdf|txt|md|markdown)$/i, '').replace(/[_-]+/g, ' '))
}

function percent(value: number): number {
  return Math.round(value * 100)
}

/**
 * Build a question-specific relevance model. Term weights come from the corpus
 * itself: a term absent from every chunk (or one mentioned once) matters much
 * more than a word repeated everywhere.
 */
export function createRelevanceModel(
  question: string,
  corpus: string[],
  threshold: number,
): RelevanceModel {
  const terms = questionTerms(question)
  const corpusTokens = corpus.map(matchTokens)
  const count = Math.max(corpusTokens.length, 1)

  const weights = terms.map((term) => {
    const df = corpusTokens.reduce((sum, tokens) => sum + (containsTerm(tokens, term) ? 1 : 0), 0)
    return 1 + Math.log((count + 1) / (df + 1))
  })
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)

  const assess = (text: string, docName: string): Evidence => {
    if (!terms.length) {
      return {
        relevant: false,
        score: 0,
        coverage: 0,
        proximity: 0,
        phrase: false,
        terms,
        matchedTerms: [],
        threshold,
        reason: 'The question does not contain a searchable topic.',
      }
    }

    const tokens = [...documentNameTokens(docName), ...matchTokens(text)]
    const occurrences = terms.map((term) => {
      const found: number[] = []
      tokens.forEach((token, index) => {
        if (termMatches(term, token)) found.push(index)
      })
      return found
    })
    const matchedTerms = terms.filter((_, index) => occurrences[index].length > 0)

    const matchedWeight = terms.reduce(
      (sum, _term, index) => sum + (occurrences[index].length ? weights[index] : 0),
      0,
    )
    const coverage = totalWeight > 0 ? matchedWeight / totalWeight : 0

    let proximity = 0
    for (const anchor of occurrences.flat()) {
      let localWeight = 0
      terms.forEach((_term, index) => {
        if (occurrences[index].some((indexAt) => Math.abs(indexAt - anchor) <= PROXIMITY_WINDOW)) {
          localWeight += weights[index]
        }
      })
      proximity = Math.max(proximity, totalWeight > 0 ? localWeight / totalWeight : 0)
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

    const score = 0.55 * coverage + 0.3 * proximity + (phrase ? 0.15 : 0)

    let gate = false
    if (terms.length === 1) {
      gate = coverage >= 0.999
    } else if (terms.length === 2) {
      // Two-topic questions need both topics, and they must occur together.
      gate = coverage >= 0.999 && (phrase || proximity >= 0.999)
    } else {
      gate = coverage >= 0.5 && proximity >= 0.5
    }

    const relevant = gate && score >= threshold
    let reason: string
    if (!matchedTerms.length) {
      reason = 'None of the question’s key terms appear in this passage.'
    } else if (coverage < 0.5 && terms.length > 2) {
      reason = `Only ${matchedTerms.length} of ${terms.length} key terms matched (${percent(coverage)}% weighted).`
    } else if (proximity < 0.5 && terms.length > 2) {
      reason = `Key terms appear, but not together in one part of the passage (${percent(proximity)}% local co-occurrence).`
    } else if (!relevant) {
      reason = `The passage is related but too weak to answer the question (${percent(score)}% relevance, need ${percent(threshold)}%).`
    } else {
      reason = `Matched ${matchedTerms.length} of ${terms.length} key terms (${percent(coverage)}% weighted, ${percent(proximity)}% local co-occurrence${phrase ? ', exact phrase' : ''}).`
    }

    return {
      relevant,
      score,
      coverage,
      proximity,
      phrase,
      terms,
      matchedTerms,
      threshold,
      reason,
    }
  }

  return { terms, assess }
}

/**
 * Assess every retrieved candidate against the question, not against its source
 * document. Only passages that pass the absolute relevance threshold are
 * allowed into the answer or the citation list.
 */
export function assessRetrieval<T extends { text: string; docName: string }>(
  question: string,
  candidates: T[],
  corpus: string[],
  threshold: number,
): {
  candidates: number
  assessed: Candidate<T>[]
  relevant: Candidate<T>[]
  best: Candidate<T> | null
  model: RelevanceModel
} {
  const model = createRelevanceModel(question, corpus, threshold)
  const assessed = candidates.map((item) => ({
    item,
    evidence: model.assess(item.text, item.docName),
  }))

  const best = assessed.reduce<Candidate<T> | null>(
    (winner, candidate) => (!winner || candidate.evidence.score > winner.evidence.score ? candidate : winner),
    null,
  )

  return {
    candidates: assessed.length,
    assessed,
    relevant: assessed.filter((candidate) => candidate.evidence.relevant),
    best,
    model,
  }
}
