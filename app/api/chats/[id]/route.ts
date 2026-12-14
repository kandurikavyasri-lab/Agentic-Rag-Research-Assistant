import { deleteChat, getChat, renameChat } from '@/lib/chat-store'
import { log } from '@/lib/logger'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  try {
    const chat = getChat(id)
    if (!chat) return Response.json({ error: 'Conversation not found.' }, { status: 404 })
    return Response.json({ chat })
  } catch (error) {
    log.error('could not read chat', { error, chatId: id })
    return Response.json({ error: 'Chat history is unavailable.' }, { status: 500 })
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  let title = ''
  try {
    const payload = (await request.json()) as { title?: unknown }
    if (typeof payload.title === 'string') title = payload.title
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  if (!title.trim()) return Response.json({ error: 'A title is required.' }, { status: 400 })

  try {
    if (!renameChat(id, title)) {
      return Response.json({ error: 'Conversation not found.' }, { status: 404 })
    }
    return Response.json({ ok: true, title: title.trim().slice(0, 120) })
  } catch (error) {
    log.error('could not rename chat', { error, chatId: id })
    return Response.json({ error: 'Chat history is unavailable.' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  try {
    if (!deleteChat(id)) {
      return Response.json({ error: 'Conversation not found.' }, { status: 404 })
    }
    return Response.json({ ok: true, id })
  } catch (error) {
    log.error('could not delete chat', { error, chatId: id })
    return Response.json({ error: 'Chat history is unavailable.' }, { status: 500 })
  }
}
