import { createChat, listChats, titleFromQuestion } from '@/lib/chat-store'
import { log } from '@/lib/logger'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    return Response.json({ chats: listChats() })
  } catch (error) {
    log.error('could not list chats', { error })
    return Response.json({ error: 'Chat history is unavailable.', chats: [] }, { status: 500 })
  }
}

export async function POST(request: Request) {
  let title = ''
  try {
    const payload = (await request.json().catch(() => ({}))) as { title?: unknown }
    if (typeof payload.title === 'string') title = titleFromQuestion(payload.title)
  } catch {
    // A body is optional.
  }

  try {
    const chat = createChat(title || undefined)
    return Response.json({ chat }, { status: 201 })
  } catch (error) {
    log.error('could not create chat', { error })
    return Response.json({ error: 'Chat history is unavailable.' }, { status: 500 })
  }
}
