import { config, hasLLM } from '@/lib/config'
import { embedModelId } from '@/lib/embed'
import { read } from '@/lib/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const store = await read()

  return Response.json({
    mode: hasLLM() ? 'llm' : 'demo',
    chatModel: hasLLM() ? config.chatModel : null,
    embedModel: embedModelId(),
    maxRounds: config.maxRounds,
    retrieval: {
      topK: config.retrieval.topK,
      denseWeight: Math.round(config.retrieval.weights.dense * 1000) / 1000,
      lexicalWeight: Math.round(config.retrieval.weights.lexical * 1000) / 1000,
      relevanceThreshold: config.relevanceThreshold,
    },
    limits: {
      maxFileBytes: config.maxFileBytes,
      maxFilesPerUpload: config.maxFilesPerUpload,
    },
    documentCount: store.docs.length,
    pageCount: store.docs.reduce((sum, doc) => sum + (doc.pages || 0), 0),
    chunkCount: store.chunks.length,
    storageBytes: store.docs.reduce((sum, doc) => sum + (doc.size || 0), 0),
  })
}
