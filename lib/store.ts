import { promises as fs } from 'node:fs'
import path from 'node:path'
import { config } from './config'
import { log } from './logger'
import type { Chunk, Doc } from './types'

const DATA_DIR = config.dataDir
const STORE_PATH = path.join(DATA_DIR, 'store.json')
const FILES_DIR = path.join(DATA_DIR, 'files')

export type StoreShape = {
  version: 1
  /** Which embedding model produced the vectors currently in the store. */
  embedModel: string | null
  docs: Doc[]
  chunks: Chunk[]
}

const empty = (): StoreShape => ({ version: 1, embedModel: null, docs: [], chunks: [] })

let chain: Promise<unknown> = Promise.resolve()

/**
 * Read the index from disk on every call. Next.js builds each route as its own
 * module instance, so an in-memory cache here would make an upload performed by
 * `/api/documents` invisible to `/api/chat` until the server restarted.
 */
async function load(): Promise<StoreShape> {
  try {
    const raw = await fs.readFile(STORE_PATH, 'utf8')
    const parsed = JSON.parse(raw) as StoreShape
    return {
      version: 1,
      embedModel: parsed.embedModel ?? null,
      docs: Array.isArray(parsed.docs) ? parsed.docs : [],
      chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.warn('Vector store could not be read; starting empty', { error })
    }
    return empty()
  }
}

/** Read the current store without persisting. Mutate only through write(). */
export async function read(): Promise<StoreShape> {
  return load()
}

/** Serialised read-modify-write. The callback may mutate the store in place. */
export async function write<T>(fn: (store: StoreShape) => Promise<T> | T): Promise<T> {
  const run = chain.then(async () => {
    const store = await load()
    const result = await fn(store)
    await fs.mkdir(DATA_DIR, { recursive: true })
    const tmp = `${STORE_PATH}.${process.pid}.tmp`
    await fs.writeFile(tmp, JSON.stringify(store))
    await fs.rename(tmp, STORE_PATH)
    return result
  })
  chain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** Only basenames produced by the uploader are ever accepted. */
function filePath(name: string): string {
  const base = path.basename(name)
  if (base !== name || !/^[a-f0-9-]{36}\.(pdf|txt|md)$/i.test(base)) {
    throw new Error('Unsafe stored filename.')
  }
  return path.join(FILES_DIR, base)
}

export async function saveFile(name: string, data: Uint8Array): Promise<void> {
  await fs.mkdir(FILES_DIR, { recursive: true })
  await fs.writeFile(filePath(name), data)
}

export async function readFile(name: string): Promise<Buffer> {
  return fs.readFile(filePath(name))
}

export async function deleteFile(name: string): Promise<void> {
  try {
    await fs.unlink(filePath(name))
  } catch {
    // already gone
  }
}

/** Display-only sanitisation; storage always uses a generated UUID name. */
export function safeFilename(name: string): string {
  const base = path.basename(name.replace(/\\/g, '/'))
  const clean = base
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  return clean.slice(0, 160) || 'document'
}

export { DATA_DIR, FILES_DIR }
