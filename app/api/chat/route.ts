import { runAgent } from '@/lib/agent'
import { addMessage, chatExists, createChat, getChat, titleFromQuestion } from '@/lib/chat-store'
import { log } from '@/lib/logger'
import type { ChatMsg } from '@/lib/llm'
import type { AgentEvent, Mode, Source, TraceStep } from '@/lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Payload = {
  question?: unknown
  history?: unknown
  chatId?: unknown
}

function sanitiseHistory(input: unknown): ChatMsg[] {
  if (!Array.isArray(input)) return []
  const history: ChatMsg[] = []

  for (const entry of input.slice(-6)) {
    if (!entry || typeof entry !== 'object') continue
    const candidate = entry as { role?: unknown; content?: unknown }
    if (typeof candidate.content !== 'string') continue

    const role = candidate.role === 'assistant' ? 'assistant' : 'user'
    const content = candidate.content.slice(0, 4000).trim()
    if (content) history.push({ role, content })
  }

  return history
}

type PersistedChat = { id: string; title: string; created: boolean }

/** Chat persistence must never block an answer, so all failures degrade silently. */
function prepareChat(requestedId: unknown, question: string): PersistedChat | null {
  try {
    if (typeof requestedId === 'string' && requestedId && chatExists(requestedId)) {
      const existing = getChat(requestedId)
      if (existing) return { id: existing.id, title: existing.title, created: false }
    }
    const created = createChat(titleFromQuestion(question))
    addMessage(created.id, { role: 'user', content: question })
    return { id: created.id, title: created.title, created: true }
  } catch (error) {
    log.error('chat persistence unavailable', { error })
    return null
  }
}

export async function POST(request: Request) {
  let payload: Payload
  try {
    payload = (await request.json()) as Payload
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const question = typeof payload.question === 'string' ? payload.question.trim() : ''
  if (!question) {
    return Response.json({ error: 'A question is required.' }, { status: 400 })
  }
  if (question.length > 4000) {
    return Response.json({ error: 'That question is too long.' }, { status: 400 })
  }

  const history = sanitiseHistory(payload.history)
  const encoder = new TextEncoder()
  const chat = prepareChat(payload.chatId, question)

  if (chat) {
    try {
      if (!chat.created) addMessage(chat.id, { role: 'user', content: question })
    } catch (error) {
      log.error('could not save user message', { error, chatId: chat.id })
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let answer = ''
      let sources: Source[] = []
      let trace: TraceStep[] = []
      let mode: Mode = 'demo'
      let failure: string | null = null

      const send = (event: AgentEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        } catch {
          // Client disconnected.
        }
      }

      const emit = (event: AgentEvent) => {
        if (event.type === 'token') answer += event.text
        else if (event.type === 'trace') trace.push({ step: event.step, detail: event.detail })
        else if (event.type === 'sources') sources = event.sources
        else if (event.type === 'done') {
          mode = event.mode
          sources = event.sources
        } else if (event.type === 'error') failure = event.message

        send(event)
      }

      if (chat) send({ type: 'chat', chatId: chat.id, title: chat.title })

      try {
        await runAgent(question, history, emit)
      } catch (error) {
        failure = error instanceof Error ? error.message : 'The agent failed to answer.'
        emit({ type: 'error', message: failure })
      } finally {
        if (chat && (answer || failure)) {
          try {
            addMessage(chat.id, {
              role: 'assistant',
              content: answer || failure || '',
              sources,
              trace,
              mode,
              error: Boolean(failure) && !answer,
            })
          } catch (error) {
            log.error('could not save assistant message', { error, chatId: chat.id })
          }
        }
        try {
          controller.close()
        } catch {
          // Already closed.
        }
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
