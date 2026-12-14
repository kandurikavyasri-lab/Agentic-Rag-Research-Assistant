import { config, hasLLM } from './config'

export type ChatMsg = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

type ChatOptions = {
  temperature?: number
  maxTokens?: number
}

function authHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey}`,
  }
}

function body(messages: ChatMsg[], options: ChatOptions, stream: boolean) {
  return JSON.stringify({
    model: config.chatModel,
    messages,
    temperature: options.temperature ?? 0.2,
    stream,
    ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
  })
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const json = JSON.parse(text) as { error?: { message?: string } }
    return json.error?.message ?? text.slice(0, 300)
  } catch {
    return text.slice(0, 300) || `HTTP ${res.status}`
  }
}

export async function chatText(messages: ChatMsg[], options: ChatOptions = {}): Promise<string> {
  if (!hasLLM()) throw new Error('No language model configured.')

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: authHeaders(),
    body: body(messages, options, false),
    signal: AbortSignal.timeout(90_000),
  })
  if (!res.ok) throw new Error(`LLM request failed: ${await readError(res)}`)

  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return json.choices?.[0]?.message?.content?.trim() ?? ''
}

export async function streamChat(
  messages: ChatMsg[],
  onToken: (token: string) => void,
  options: ChatOptions = {},
): Promise<string> {
  if (!hasLLM()) throw new Error('No language model configured.')

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: authHeaders(),
    body: body(messages, options, true),
    signal: AbortSignal.timeout(300_000),
  })
  if (!res.ok) throw new Error(`LLM request failed: ${await readError(res)}`)
  if (!res.body) throw new Error('The LLM endpoint returned an empty response body.')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  let finished = false

  while (!finished) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''

    for (const raw of lines) {
      const line = raw.trim()
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue

      let json: {
        choices?: { delta?: { content?: string }; finish_reason?: string | null }[]
        error?: { message?: string }
      }
      try {
        json = JSON.parse(payload)
      } catch {
        // Keep-alive fragment or partial JSON; skip it.
        continue
      }

      if (json.error?.message) throw new Error(json.error.message)

      const choice = json.choices?.[0]
      const token = choice?.delta?.content
      if (token) {
        full += token
        onToken(token)
      }
      if (choice?.finish_reason) finished = true
    }
    if (finished) break
  }

  return full.trim()
}
