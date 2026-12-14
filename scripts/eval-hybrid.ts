/**
 * Hybrid-retrieval tuning harness.
 *
 *   npm run eval
 *
 * Reads a labelled eval set (default: eval/questions.json), embeds the questions
 * with the configured embedding model, then sweeps the dense/lexical blend and
 * reports recall@k and MRR for each setting.
 *
 * This is not a benchmark of the LLM — it measures retrieval only, which is the
 * part of RAG that most often needs tuning.
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { loadEnvFile } from 'node:process'
import type { Hit } from '../lib/retrieve'

type Expected = { doc: string; page?: number }
type EvalCase = { question: string; expect: Expected[] }

type Args = {
  file: string
  k: number
  step: number
}

function parseArgs(argv: string[], defaultK: number): Args {
  const args: Args = {
    file: 'eval/questions.json',
    k: defaultK,
    step: 0.1,
  }

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (flag === '--questions' && value) {
      args.file = value
      i++
    } else if (flag === '--k' && value) {
      args.k = Math.max(1, Math.min(50, Number(value) || args.k))
      i++
    } else if (flag === '--step' && value) {
      args.step = Math.max(0.01, Math.min(0.5, Number(value) || args.step))
      i++
    }
  }

  return args
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000
}

function percent(n: number): string {
  return `${(n * 100).toFixed(1)}%`
}

function matches(hit: Hit, expected: Expected): boolean {
  const target = expected.doc.toLowerCase()
  const docOk = hit.chunk.docId === expected.doc || hit.chunk.docName.toLowerCase() === target
  if (!docOk) return false
  return expected.page === undefined || hit.chunk.page === expected.page
}

async function loadCases(file: string): Promise<EvalCase[]> {
  let raw: string
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      throw new Error(
        `No eval set at ${file}.\n` +
          'Copy eval/questions.example.json to eval/questions.json and replace the examples with questions about your own documents.',
      )
    }
    throw error
  }
  const parsed = JSON.parse(raw) as { questions?: EvalCase[]; cases?: EvalCase[] }
  const cases = parsed.questions ?? parsed.cases

  if (!Array.isArray(cases) || !cases.length) {
    throw new Error(`${file} must contain a non-empty "questions" array.`)
  }

  return cases.map((entry, index) => {
    if (!entry || typeof entry.question !== 'string' || !entry.question.trim()) {
      throw new Error(`Question ${index + 1} is missing a "question" string.`)
    }
    if (!Array.isArray(entry.expect) || !entry.expect.length) {
      throw new Error(`Question ${index + 1} needs at least one entry in "expect".`)
    }
    for (const expected of entry.expect) {
      if (!expected || typeof expected.doc !== 'string' || !expected.doc.trim()) {
        throw new Error(`Question ${index + 1} has an "expect" entry without a "doc" name.`)
      }
      if (expected.page !== undefined && (!Number.isInteger(expected.page) || expected.page < 1)) {
        throw new Error(`Question ${index + 1} has an invalid page number.`)
      }
    }
    return { question: entry.question.trim(), expect: entry.expect }
  })
}

async function main(): Promise<void> {
  // Load configuration before importing modules that read process.env at load time.
  for (const file of ['.env.local', '.env']) {
    if (existsSync(file)) loadEnvFile(file)
  }

  const { config } = await import('../lib/config')
  const { embedModelId, embedTexts } = await import('../lib/embed')
  const { rankChunks } = await import('../lib/retrieve')
  const { read, write } = await import('../lib/store')

  const args = parseArgs(process.argv.slice(2), config.retrieval.topK)
  const cases = await loadCases(args.file)
  const store = await read()

  if (!store.chunks.length) {
    console.error('No documents are indexed. Upload your PDFs first, then re-run `npm run eval`.')
    process.exit(1)
  }

  const model = embedModelId()
  if (store.embedModel !== model) {
    console.log(
      `Index is embedded with ${store.embedModel ?? 'an unknown model'}; re-embedding ${store.chunks.length} chunks with ${model}…`,
    )
    const vectors = await embedTexts(store.chunks.map((chunk) => chunk.text))
    await write((state) => {
      state.chunks.forEach((chunk, index) => {
        chunk.vector = vectors[index]
      })
      state.embedModel = model
    })
  }

  console.log(`Embedding ${cases.length} questions with ${model}…`)
  const queryVectors = await embedTexts(cases.map((entry) => entry.question))
  const chunks = store.chunks

  type Row = {
    dense: number
    lexical: number
    recall: number
    mrr: number
    ms: number
  }

  const evaluate = (weights: { dense: number; lexical: number }): Row => {
    let hits = 0
    let reciprocal = 0
    const started = performance.now()

    for (let i = 0; i < cases.length; i++) {
      const ranked = rankChunks(queryVectors[i], cases[i].question, chunks, weights).slice(0, args.k)
      const rank = ranked.findIndex((hit) => cases[i].expect.some((expected) => matches(hit, expected)))
      if (rank !== -1) {
        hits += 1
        reciprocal += 1 / (rank + 1)
      }
    }

    const elapsed = performance.now() - started
    return {
      ...weights,
      recall: hits / cases.length,
      mrr: reciprocal / cases.length,
      ms: elapsed / cases.length,
    }
  }

  const rows: Row[] = []
  for (let dense = 0; dense <= 1.0001; dense += args.step) {
    const normalized = round(Math.min(1, dense))
    rows.push(evaluate({ dense: normalized, lexical: round(1 - normalized) }))
  }

  const isCurrent = (row: Row) =>
    Math.abs(row.dense - config.retrieval.weights.dense) < 0.001 &&
    Math.abs(row.lexical - config.retrieval.weights.lexical) < 0.001

  rows.sort(
    (a, b) =>
      b.mrr - a.mrr ||
      b.recall - a.recall ||
      Number(isCurrent(b)) - Number(isCurrent(a)) ||
      Math.abs(a.dense - 0.5) - Math.abs(b.dense - 0.5),
  )
  const best = rows[0]
  const current = rows.find(isCurrent)

  console.log('')
  console.log(
    `Hybrid sweep — ${cases.length} questions · ${chunks.length} chunks · top-${args.k} · dense+lexical = 1.0`,
  )
  if (cases.length < 10) {
    console.log(`Note: ${cases.length} questions is a small sample; treat the ranking as a hint, not a verdict.`)
  }
  console.log('')
  console.log('dense  lexical  recall   MRR     ms/query  note')
  for (const row of rows) {
    const note = isCurrent(row) ? 'current' : ''
    console.log(
      `${row.dense.toFixed(2)}   ${row.lexical.toFixed(2)}     ${percent(row.recall).padEnd(7)} ${row.mrr.toFixed(3)}   ${row.ms.toFixed(1).padStart(6)}   ${note}`,
    )
  }

  console.log('')
  console.log(
    `Best: dense=${best.dense.toFixed(2)} lexical=${best.lexical.toFixed(2)} → recall@${args.k} ${percent(best.recall)}, MRR ${best.mrr.toFixed(3)}`,
  )
  if (current) {
    console.log(
      `Current: dense=${current.dense.toFixed(2)} lexical=${current.lexical.toFixed(2)} → recall@${args.k} ${percent(current.recall)}, MRR ${current.mrr.toFixed(3)}`,
    )
  }

  const bestMisses: string[] = []
  for (let i = 0; i < cases.length; i++) {
    const ranked = rankChunks(queryVectors[i], cases[i].question, chunks, {
      dense: best.dense,
      lexical: best.lexical,
    }).slice(0, args.k)
    if (!ranked.some((hit) => cases[i].expect.some((expected) => matches(hit, expected)))) {
      bestMisses.push(cases[i].question)
    }
  }
  if (bestMisses.length) {
    console.log('')
    console.log(`Missed by the best setting (${bestMisses.length}):`)
    for (const question of bestMisses.slice(0, 6)) console.log(`  - ${question}`)
  }

  console.log('')
  console.log(
    current && isCurrent(best)
      ? 'Your current blend is already the best on this eval set. Keep these values:'
      : 'To apply the best blend, add these to .env.local and restart the dev server:',
  )
  console.log(`HYBRID_DENSE_WEIGHT=${best.dense.toFixed(2)}`)
  console.log(`HYBRID_LEXICAL_WEIGHT=${best.lexical.toFixed(2)}`)
  console.log(`RETRIEVE_TOP_K=${args.k}`)
  console.log('')
  console.log(
    'Note: labels and embeddings determine the winner. Re-run after changing chunking, embeddings, or the document set.',
  )
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
