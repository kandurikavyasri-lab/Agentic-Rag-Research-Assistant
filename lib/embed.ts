import { config, hasLLM } from './config'

const LOCAL_DIM = 640

export function embedModelId(): string {
  return hasLLM() ? `openai:${config.embedModel}` : `local:hashed-${LOCAL_DIM}`
}

function fnv1a(term: string): number {
  let h = 2166136261
  for (let i = 0; i < term.length; i++) {
    h ^= term.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function normalise(vector: number[]): number[] {
  let norm = 0
  for (const v of vector) norm += v * v
  norm = Math.sqrt(norm) || 1
  return vector.map((v) => Math.round((v / norm) * 1e5) / 1e5)
}

/**
 * Deterministic hashed bag-of-words embedding.
 * Used in demo mode so the whole pipeline runs without any API key.
 * Good enough for keyword-ish semantic recall over a handful of documents.
 */
export function localEmbed(text: string): number[] {
  const vector = new Array<number>(LOCAL_DIM).fill(0)
  const words = text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []

  const tf = new Map<string, number>()
  for (const word of words) tf.set(word, (tf.get(word) ?? 0) + 1)
  for (const [term, count] of tf) vector[fnv1a(term) % LOCAL_DIM] += 1 + Math.log(count)

  for (let i = 0; i < words.length - 1; i++) {
    vector[fnv1a(`${words[i]}_${words[i + 1]}`) % LOCAL_DIM] += 0.45
  }

  return normalise(vector)
}

async function remoteEmbed(input: string[]): Promise<number[][]> {
  const res = await fetch(`${config.baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({ model: config.embedModel, input }),
    signal: AbortSignal.timeout(120_000),
  })

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300)
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        'The embedding provider rejected the API key. Check OPENAI_API_KEY and OPENAI_BASE_URL, or leave the key empty to use demo mode.',
      )
    }
    if (res.status === 404) {
      throw new Error(
        `The embedding endpoint was not found at ${config.baseUrl}/embeddings. Use a provider that supports embeddings, or clear the API key for demo mode.`,
      )
    }
    throw new Error(`Embedding request failed (${res.status}). ${detail}`)
  }

  const json = (await res.json()) as { data?: { embedding: number[]; index: number }[] }
  const rows = json.data ?? []
  if (rows.length !== input.length) {
    throw new Error('The embedding endpoint returned an unexpected number of vectors.')
  }
  return rows.sort((a, b) => a.index - b.index).map((row) => normalise(row.embedding))
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (!texts.length) return []
  if (!hasLLM()) return texts.map(localEmbed)

  const out: number[][] = []
  const BATCH = 64
  for (let i = 0; i < texts.length; i += BATCH) {
    out.push(...(await remoteEmbed(texts.slice(i, i + BATCH))))
  }
  return out
}

export async function embedOne(text: string): Promise<number[]> {
  const [vector] = await embedTexts([text])
  return vector
}
