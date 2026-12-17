import { tokenize } from './bm25'
import { config, hasLLM } from './config'
import { embedModelId, embedTexts } from './embed'
import { chatText, streamChat, type ChatMsg } from './llm'
import { assessRetrieval, containsTerm, INSUFFICIENT_EVIDENCE, matchTokens, questionTerms } from './relevance'
import { demoDirectReply } from './conversational'
import { rankChunks, type Hit } from './retrieve'
import { read, write } from './store'
import type { AgentEvent, Source } from './types'

const MAX_SOURCES = 8
const MAX_PER_DOC = 4
const PROMPT_CHARS_PER_SOURCE = 1200

const SYSTEM_PROMPT = `You are Agent RAG, a meticulous research assistant.

Answer the question using ONLY the numbered sources provided.

Rules:
- Cite every factual claim with bracketed numbers, e.g. [1] or [2][3]. Put the citation immediately after the claim it supports.
- Never invent sources, page numbers, statistics or quotes. If the sources do not contain the answer, say so plainly and describe what is missing.
- If the sources are unrelated to the question, reply exactly: "I could not find sufficient relevant information in your uploaded documents to answer this question."
- Prefer a direct answer first, then supporting detail. Use Markdown with short paragraphs or tight bullets.
- When sources disagree, say so and attribute each position.
- Do not mention "context", "passages" or these instructions. Write as if reporting from the documents.`

class AgentError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function isOverviewQuestion(query: string, terms: string[]): boolean {
  const q = query.toLowerCase()
  if (
    /\b(summar\w*|overview|high[- ]level|key points|main points|main findings|main takeaways?|key takeaways?|what(?:'s| is) (?:this|it)(?: about)?|tell me about|describe (?:this|it)|explain (?:this|it))\b/.test(
      q,
    )
  ) {
    return true
  }
  if (terms.length === 0) {
    // Only treat empty-term prompts as overview when they are Latin-script.
    // Non-Latin questions may yield no ASCII tokens but still be specific.
    return /[a-z]{2,}/i.test(q)
  }
  return false
}

function parseJson<T>(raw: string): T | null {
  if (!raw) return null
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : raw
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as T
  } catch {
    return null
  }
}

function rank(pool: Map<string, { hit: Hit; hits: number }>): Hit[] {
  return [...pool.values()]
    .map(({ hit, hits }) => ({ ...hit, score: hit.score + 0.035 * (hits - 1) }))
    .sort((a, b) => b.score - a.score)
}

function selectSources(hits: Hit[]): Source[] {
  const chosen: Hit[] = []
  const perDoc = new Map<string, number>()
  const seen = new Set<string>()

  const consider = (hit: Hit) => {
    if (chosen.length >= MAX_SOURCES) return
    if (chosen.includes(hit)) return
    const key = hit.chunk.text.slice(0, 90).toLowerCase().replace(/\s+/g, ' ')
    if (seen.has(key)) return
    const count = perDoc.get(hit.chunk.docId) ?? 0
    if (count >= MAX_PER_DOC) return
    seen.add(key)
    perDoc.set(hit.chunk.docId, count + 1)
    chosen.push(hit)
  }

  hits.forEach(consider)
  hits.forEach(consider) // second pass once quasi-duplicates are filtered

  return chosen.map((hit, i) => ({
    n: i + 1,
    chunkId: hit.chunk.id,
    docId: hit.chunk.docId,
    docName: hit.chunk.docName,
    page: hit.chunk.page,
    text: hit.chunk.text,
    score: Math.round(hit.score * 1000) / 1000,
  }))
}

async function ensureEmbeddings(emit: (event: AgentEvent) => void): Promise<void> {
  const expected = embedModelId()
  const store = await read()
  if (!store.chunks.length) return
  if (store.embedModel === expected && store.chunks.every((chunk) => chunk.vector.length > 0)) return

  emit({ type: 'status', text: 'Re-indexing documents for the active embedding model' })
  const vectors = await embedTexts(store.chunks.map((chunk) => chunk.text))
  await write((state) => {
    state.chunks.forEach((chunk, i) => {
      chunk.vector = vectors[i]
    })
    state.embedModel = expected
  })
}

async function planQueries(
  question: string,
  history: ChatMsg[],
  emit: (event: AgentEvent) => void,
): Promise<{ queries: string[]; direct?: string }> {
  if (!hasLLM()) {
    const direct = demoDirectReply(question)
    if (direct) return { queries: [], direct }

    const keywords = Array.from(new Set(tokenize(question))).slice(0, 8).join(' ')
    return { queries: Array.from(new Set([question, keywords || question])) }
  }

  const recent = history
    .slice(-2)
    .map((message) => `${message.role}: ${message.content.slice(0, 300)}`)
    .join('\n')

  try {
    const raw = await chatText(
      [
        {
          role: 'system',
          content:
            'You plan document retrieval for a research assistant. Reply with JSON only, no prose, no code fences.',
        },
        {
          role: 'user',
          content: `Research question: "${question}"
${recent ? `\nRecent conversation:\n${recent}\n` : ''}
First decide whether answering requires evidence from the uploaded documents.
- Questions about the documents, their findings, methods, data or comparisons DO require retrieval.
- A greeting, thanks, or a short question about what the assistant can do does NOT require retrieval; answer it directly and briefly, and mention that document questions are grounded in the uploaded library.

If retrieval is needed, write 1 to 3 short, specific search queries that would surface the evidence.
Reuse the terminology of the documents. Vary the angle across queries rather than paraphrasing once.

Return exactly:
{"needsRetrieval": true, "queries": ["query one", "query two"], "directAnswer": null}
or
{"needsRetrieval": false, "queries": [], "directAnswer": "short reply"}`,
        },
      ],
      { temperature: 0.1, maxTokens: 320 },
    )
    const parsed = parseJson<{ needsRetrieval?: boolean; queries?: unknown[]; directAnswer?: unknown }>(raw)
    const directAnswer = typeof parsed?.directAnswer === 'string' ? parsed.directAnswer.trim().slice(0, 1200) : ''
    if (parsed?.needsRetrieval === false && directAnswer) {
      return { queries: [], direct: directAnswer }
    }

    const planned = (parsed?.queries ?? [])
      .filter((q): q is string => typeof q === 'string' && q.trim().length > 2)
      .map((q) => q.trim().slice(0, 220))
    const all = Array.from(new Set([question, ...planned]))
    return { queries: all.slice(0, 3) }
  } catch {
    emit({ type: 'trace', step: 'Plan', detail: 'Falling back to the raw question as the search query' })
    return { queries: [question] }
  }
}

async function critique(
  question: string,
  hits: Hit[],
): Promise<{ sufficient: boolean; query?: string; reason?: string }> {
  if (!hits.length) return { sufficient: false, query: question, reason: 'Nothing retrieved' }

  const context = hits
    .slice(0, 8)
    .map((hit, i) => `[${i + 1}] ${hit.chunk.docName} p.${hit.chunk.page}\n${hit.chunk.text.slice(0, 700)}`)
    .join('\n\n')

  try {
    const raw = await chatText(
      [
        {
          role: 'system',
          content:
            'You audit whether retrieved passages are sufficient to answer a research question. Reply with JSON only.',
        },
        {
          role: 'user',
          content: `Question: "${question}"

Retrieved passages:
${context}

These passages were found by keyword and vector similarity. Some may be off-topic.

Decide whether they contain enough evidence to answer the question fully.
- Passages that merely share words with the question, or that come from the same document, are NOT sufficient.
- The requested fact, definition, comparison or explanation must actually be present.

If they are off-topic or missing a clear piece of evidence, write ONE targeted follow-up search query that would find it (different wording from the question, not a generic restatement). If they are sufficient, return null for the query.

Return exactly: {"sufficient": true|false, "followUpQuery": "..."|null, "reason": "short reason"}`,
        },
      ],
      { temperature: 0, maxTokens: 260 },
    )

    const parsed = parseJson<{ sufficient?: boolean; followUpQuery?: string | null; reason?: string }>(raw)
    if (!parsed) return { sufficient: true }
    const followUp = typeof parsed.followUpQuery === 'string' ? parsed.followUpQuery.trim() : ''
    return {
      sufficient: parsed.sufficient === true,
      query: parsed.sufficient === true ? undefined : followUp || undefined,
      reason: parsed.reason,
    }
  } catch {
    // If the audit fails we stop rather than looping on a broken model.
    return { sufficient: true }
  }
}

function buildAnswerMessages(question: string, history: ChatMsg[], sources: Source[]): ChatMsg[] {
  const context = sources
    .map((source) => `[${source.n}] ${source.docName} — page ${source.page}\n${source.text.slice(0, PROMPT_CHARS_PER_SOURCE)}`)
    .join('\n\n')

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history.slice(-4),
    {
      role: 'user',
      content: `Sources:\n\n${context}\n\n---\n\nQuestion: ${question}`,
    },
  ]
}

function bestExcerpt(text: string, terms: string[], maxLength = 300): { snippet: string; score: number } {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return { snippet: '', score: 0 }
  const lower = flat.toLowerCase()

  let bestStart = 0
  let bestScore = -1
  const stride = 30

  for (let start = 0; start < flat.length; start += stride) {
    const window = lower.slice(start, start + maxLength)
    const windowTokens = matchTokens(window)
    let score = 0
    for (const term of terms) {
      if (containsTerm(windowTokens, term)) score += 1
    }
    if (score > bestScore) {
      bestScore = score
      bestStart = start
    }
  }

  let start = bestStart
  if (start > 0) {
    const space = flat.indexOf(' ', start)
    start = space === -1 ? start : space + 1
  }

  let end = Math.min(flat.length, start + maxLength)
  if (end < flat.length) {
    const space = flat.lastIndexOf(' ', end)
    if (space > start) end = space
  }

  return {
    snippet: `${start > 0 ? '\u2026' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '\u2026' : ''}`,
    score: Math.max(bestScore, 0),
  }
}

const HEADING_WORDS = new Set(
  `abstract introduction related background method methods methodology approach results evaluation evaluations experiments
   discussion conclusion conclusions limitations analysis implementation training findings overview system appendix references
   acknowledgements`
    .split(/\s+/)
    .filter(Boolean),
)

const LEADING_PREPOSITIONS = new Set(['on', 'in', 'for', 'with', 'from', 'by', 'at', 'about'])

/**
 * PDF text often glues a section heading onto the following sentence
 * ("5 Results and limitations RAG obtains 44.5…"). When an excerpt starts with
 * that pattern, trim the number and heading so the quote opens with prose.
 */
function tidyExcerpt(snippet: string): string {
  const lead = /^(\u2026?)(\d{1,2}(?:\.\d{1,2})*)\s+(?=[A-Z])/.exec(snippet)
  if (!lead) return snippet

  const prefix = lead[1]
  const body = snippet.slice(lead[0].length)

  const wordOf = (raw: string) => raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  const tokens = [...body.matchAll(/\S+/g)]

  for (let i = 0; i < tokens.length && (tokens[i].index ?? 0) < 90; i++) {
    const word = wordOf(tokens[i][0])
    if (!/^[A-Z]/.test(word) || HEADING_WORDS.has(word.toLowerCase())) continue

    const next = tokens[i + 1] ? wordOf(tokens[i + 1][0]) : ''
    if (!next || !/^[a-z]/.test(next)) continue

    let start = tokens[i].index ?? 0
    const previous = i > 0 ? wordOf(tokens[i - 1][0]) : ''
    if (LEADING_PREPOSITIONS.has(previous.toLowerCase()) && /^[A-Z]/.test(previous)) {
      start = tokens[i - 1].index ?? start
    }

    const trimmed = body.slice(start).trim()
    return trimmed ? `${prefix || (start > 0 ? '\u2026' : '')}${trimmed}` : snippet
  }

  return `${prefix}${body.trim()}`
}

/**
 * Demo answers quote evidence instead of synthesising it. Only passages that
 * actually contributed a quote are returned, so the citation list never
 * advertises documents the answer did not use.
 */
function demoAnswer(question: string, sources: Source[]): { text: string; used: Source[] } {
  const terms = questionTerms(question)

  const scored = sources.map((source) => {
    const excerpt = bestExcerpt(source.text, terms)
    return { source, snippet: tidyExcerpt(excerpt.snippet), relevance: excerpt.score }
  })

  // Keep quotes that competed with the strongest passage. A single shared term
  // in an unrelated document is not evidence, so low-relevance tail sources drop out.
  const best = Math.max(0, ...scored.map((item) => item.relevance))
  const floor = best > 0 ? Math.max(1, Math.ceil(best / 2)) : 0

  let excerpts = scored
    .filter((item) => item.snippet.length > 40 && item.relevance >= floor && item.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || b.source.score - a.source.score)
    .slice(0, 5)

  // If term matching found nothing, fall back to the sources the agent
  // already selected (they passed evidence checks / overview fallback).
  if (!excerpts.length) {
    excerpts = scored
      .filter((item) => item.snippet.length > 40)
      .sort((a, b) => b.relevance - a.relevance || b.source.score - a.source.score)
      .slice(0, 3)
  }

  if (!excerpts.length) return { text: INSUFFICIENT_EVIDENCE, used: [] }

  const picked = excerpts

  const used = picked.map((item, i) => ({ ...item.source, n: i + 1 }))
  const lines: string[] = ['**Relevant evidence**', '']

  used.forEach((source, i) => {
    lines.push(`- "${picked[i].snippet}" — ${source.docName}, p. ${source.page} [${source.n}]`)
  })

  const docs = new Set(used.map((source) => source.docId)).size
  lines.push('')
  lines.push(
    `_${used.length} passage${used.length === 1 ? '' : 's'} quoted from ${docs} document${docs === 1 ? '' : 's'}. Demo mode quotes evidence verbatim instead of synthesising an answer — add \`OPENAI_API_KEY\` to \`.env.local\` for LLM answers and multi-round agent search._`,
  )

  return { text: lines.join('\n'), used }
}

function streamText(text: string, emit: (event: AgentEvent) => void): Promise<void> {
  return (async () => {
    const step = 90
    for (let i = 0; i < text.length; i += step) {
      emit({ type: 'token', text: text.slice(i, i + step) })
      await sleep(10)
    }
  })()
}

export async function runAgent(
  question: string,
  history: ChatMsg[],
  emit: (event: AgentEvent) => void,
): Promise<void> {
  const query = question.trim()
  if (!query) throw new AgentError('Please enter a question.')

  const initial = await read()

  await ensureEmbeddings(emit)

  emit({ type: 'status', text: 'Analyzing the question' })
  const plan = await planQueries(query, history, emit)

  if (plan.direct) {
    emit({ type: 'trace', step: 'Analyze', detail: 'Conversational request — document retrieval is not needed' })
    emit({ type: 'status', text: 'Replying' })
    await streamText(plan.direct, emit)
    emit({ type: 'done', mode: hasLLM() ? 'llm' : 'demo', rounds: 0, sources: [] })
    return
  }

  if (!initial.chunks.length) {
    throw new AgentError('No documents are indexed yet. Upload a PDF, TXT or Markdown file first.')
  }

  let queries = plan.queries
  emit({ type: 'trace', step: 'Plan', detail: queries.map((q) => `"${q}"`).join('  ·  ') })

  const pool = new Map<string, { hit: Hit; hits: number }>()
  const asked = new Set<string>()
  let rounds = 0

  for (let round = 0; round < config.maxRounds; round++) {
    const fresh = queries.filter((q) => q && !asked.has(q.toLowerCase()))
    if (!fresh.length) break
    fresh.forEach((q) => asked.add(q.toLowerCase()))
    rounds += 1

    emit({
      type: 'status',
      text: rounds === 1 ? `Searching ${fresh.length} quer${fresh.length === 1 ? 'y' : 'ies'}` : `Following up · round ${rounds}`,
    })

    const vectors = await embedTexts(fresh)
    const before = pool.size
    fresh.forEach((q, i) => {
      for (const hit of rankChunks(vectors[i], q, initial.chunks, config.retrieval.weights, config.retrieval.topK)) {
        const existing = pool.get(hit.chunk.id)
        if (existing) {
          existing.hits += 1
          existing.hit.score = Math.max(existing.hit.score, hit.score)
        } else {
          pool.set(hit.chunk.id, { hit, hits: 1 })
        }
      }
    })

    emit({
      type: 'trace',
      step: rounds === 1 ? 'Retrieve' : 'Re-search',
      detail: `${pool.size - before} new passages · ${pool.size} in candidate pool`,
    })

    if (!hasLLM() || round === config.maxRounds - 1) break

    const verdict = await critique(query, rank(pool).slice(0, 8))
    if (verdict.sufficient || !verdict.query) break

    emit({ type: 'trace', step: 'Gap found', detail: verdict.reason || 'Missing evidence — searching again' })
    queries = [verdict.query]
  }

  const ranked = rank(pool)
  const assessed = assessRetrieval(
    query,
    ranked.map((hit) => ({ text: hit.chunk.text, docName: hit.chunk.docName, hit })),
    initial.chunks.map((chunk) => chunk.text),
    config.relevanceThreshold,
  )
  const best = assessed.best

  emit({ type: 'status', text: 'Checking evidence' })
  emit({
    type: 'trace',
    step: 'Evidence check',
    detail: best
      ? `${assessed.relevant.length} of ${assessed.candidates} passages passed · ${best.evidence.reason}`
      : 'No passages were retrieved.',
  })

  // Rank passes that answer the question, not just those that mention a word.
  const relevantHits = assessed.relevant
    .slice()
    .sort(
      (a, b) =>
        b.item.hit.score * 0.65 +
        b.evidence.score * 0.35 -
        (a.item.hit.score * 0.65 + a.evidence.score * 0.35),
    )
    .map((candidate) => candidate.item.hit)

  let sources = selectSources(relevantHits)
  let relaxedEvidence = false

  if (!sources.length && ranked.length) {
    const terms = questionTerms(query)
    const overview = isOverviewQuestion(query, terms)

    // Overview questions ("summarize this", "what is this about?") have no
    // concrete topic terms to match. Fall back to the top retrieval-ranked
    // passages so the user gets a grounded answer instead of a dead end.
    if (overview) {
      sources = selectSources(ranked)
      relaxedEvidence = sources.length > 0
      if (relaxedEvidence) {
        emit({
          type: 'trace',
          step: 'Evidence check',
          detail: 'Overview question — using top retrieved passages.',
        })
      }
    }
  }

  if (!sources.length) {
    emit({
      type: 'trace',
      step: 'Answer',
      detail: 'Insufficient evidence — unrelated passages were withheld instead of being cited.',
    })
    emit({ type: 'sources', sources: [] })
    await streamText(INSUFFICIENT_EVIDENCE, emit)
    emit({ type: 'done', mode: hasLLM() ? 'llm' : 'demo', rounds, sources: [] })
    return
  }

  emit({ type: 'status', text: hasLLM() ? 'Composing the answer' : 'Extracting evidence' })

  let answer = ''
  let usedSources = sources

  if (hasLLM()) {
    emit({ type: 'sources', sources })
    emit({
      type: 'trace',
      step: 'Answer',
      detail: `${sources.length} sources across ${new Set(sources.map((s) => s.docId)).size} document(s)`,
    })
    answer = await streamChat(buildAnswerMessages(query, history, sources), (token) =>
      emit({ type: 'token', text: token }),
    )
    auditCitations(answer, sources, emit)

    const cited = new Set([...answer.matchAll(/\[(\d{1,2})\]/g)].map((match) => Number(match[1])))
    const referenced = sources.filter((source) => cited.has(source.n))
    if (referenced.length) usedSources = referenced
  } else {
    const demo = demoAnswer(query, sources)
    answer = demo.used.length ? demo.text : INSUFFICIENT_EVIDENCE
    usedSources = demo.used
    emit({ type: 'sources', sources: usedSources })
    emit({
      type: 'trace',
      step: 'Answer',
      detail: `${usedSources.length} quoted source${usedSources.length === 1 ? '' : 's'} across ${
        new Set(usedSources.map((s) => s.docId)).size
      } document(s)`,
    })
  }

  if (!hasLLM()) await streamText(answer, emit)
  emit({ type: 'done', mode: hasLLM() ? 'llm' : 'demo', rounds, sources: usedSources })
}

/**
 * Sources are numbered before generation and the prompt restricts citations to
 * that list. This audit surfaces any marker the model invented anyway, and also
 * reports an answer that cites nothing at all. It never rewrites the prose, and
 * it only runs for LLM answers: demo answers quote verbatim source text, whose
 * own bibliography markers (e.g. "[36]") are not citations of our sources.
 */
function auditCitations(answer: string, sources: Source[], emit: (event: AgentEvent) => void): void {
  const cited = new Set(
    [...answer.matchAll(/\[(\d{1,2})\]/g)]
      .map((match) => Number(match[1]))
      .filter((n) => Number.isFinite(n)),
  )
  const valid = new Set(sources.map((source) => source.n))
  const unknown = [...cited].filter((n) => !valid.has(n))

  if (unknown.length) {
    emit({
      type: 'trace',
      step: 'Verify',
      detail: `Model used marker(s) outside the provided sources: ${unknown.map((n) => `[${n}]`).join(', ')}`,
    })
    return
  }

  if (!cited.size) {
    emit({
      type: 'trace',
      step: 'Verify',
      detail: 'The answer contains no inline citations — check the sources before relying on it',
    })
    return
  }

  emit({
    type: 'trace',
    step: 'Verify',
    detail: `${cited.size} citation${cited.size === 1 ? '' : 's'} resolved to the ${sources.length} retrieved source${
      sources.length === 1 ? '' : 's'
    }`,
  })
}
