import path from 'node:path'

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/**
 * Hybrid-retrieval settings. Weights are normalised so a partial or stale
 * configuration can never silently produce scores outside the intended blend.
 */
function retrievalConfig() {
  const topK = clamp(Math.round(num(process.env.RETRIEVE_TOP_K, 8)), 1, 20)
  let dense = clamp(num(process.env.HYBRID_DENSE_WEIGHT, 0.6), 0, 1)
  let lexical = clamp(num(process.env.HYBRID_LEXICAL_WEIGHT, 0.4), 0, 1)

  if (dense + lexical <= 0) {
    dense = 0.6
    lexical = 0.4
  } else {
    const total = dense + lexical
    dense /= total
    lexical /= total
  }

  return { topK, weights: { dense, lexical } }
}

const maxFileMb = clamp(num(process.env.MAX_FILE_MB, 32), 1, 200)

export const config = {
  apiKey: (process.env.OPENAI_API_KEY ?? '').trim(),
  baseUrl: (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  chatModel: process.env.CHAT_MODEL?.trim() || 'gpt-4o-mini',
  embedModel: process.env.EMBED_MODEL?.trim() || 'text-embedding-3-small',
  maxRounds: clamp(Math.round(num(process.env.MAX_ROUNDS, 2)), 1, 5),
  maxFileBytes: Math.round(maxFileMb * 1024 * 1024),
  maxFilesPerUpload: clamp(Math.round(num(process.env.MAX_FILES_PER_UPLOAD, 20)), 1, 50),
  retrieval: retrievalConfig(),
  /** Minimum absolute relevance before a passage may be cited. */
  relevanceThreshold: clamp(num(process.env.RELEVANCE_THRESHOLD, 0.45), 0.1, 0.95),
  /** Everything private lives here: index, originals, chat database. */
  dataDir: path.resolve(
    /*turbopackIgnore: true*/ process.env.AGENT_RAG_DATA_DIR?.trim() ||
      path.join(process.cwd(), '.data'),
  ),
  /** Optional comma-separated origins; the app is same-origin by default. */
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
}

export const hasLLM = () => config.apiKey.length > 0
