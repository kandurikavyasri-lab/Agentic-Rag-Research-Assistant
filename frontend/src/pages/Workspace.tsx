import Link from '@/components/Link'
import { useCallback, useEffect, useRef, useState } from 'react'
import ChatMessage from '@/components/ChatMessage'
import DocumentDetail from '@/components/DocumentDetail'
import Library from '@/components/Library'
import Toasts, { type Toast } from '@/components/Toasts'
import { ConfirmDialog, PromptDialog } from '@/components/AppDialog'
import Viewer from '@/components/Viewer'
import { apiFetch, getCsrfToken, useAuth } from '@/lib/auth'
import { parseUploadResponse, type UploadPayload } from '@/lib/upload'
import { LANGUAGES, useI18n, type LanguageCode } from '@/lib/i18n'
import { useSpeechRecognition } from '@/lib/useSpeechRecognition'
import type {
  AgentEvent,
  ChatDetail,
  ChatSession,
  Doc,
  Mode,
  Source,
  StoredChatMessage,
  TraceStep,
} from '@/lib/types'

type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources?: Source[]
  trace?: TraceStep[]
  mode?: Mode
  error?: boolean
  streaming?: boolean
}

type StatusPayload = {
  mode: Mode
  provider?: string
  chatModel: string | null
  selectedModel?: string
  chunkCount: number
  limits?: { maxFileBytes: number; maxFilesPerUpload: number }
}

type ModelOption = {
  id: string
  label: string
  provider: string
  free: boolean
  note?: string
}

const SAMPLE_KEYS = ['sampleFindings', 'sampleMethods', 'sampleLimitations'] as const

const DEFAULT_MAX_BYTES = 32 * 1024 * 1024
const DEFAULT_MAX_FILES = 20

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
}

function isSupportedName(name: string): boolean {
  const lower = name.toLowerCase()
  return ['.pdf', '.txt', '.md', '.markdown'].some((extension) => lower.endsWith(extension))
}

export default function Page() {
  const { language, setLanguage, t } = useI18n()
  const { user, signOut } = useAuth()
  const [docs, setDocs] = useState<Doc[]>([])
  const [mode, setMode] = useState<Mode>('demo')
  const [chatModel, setChatModel] = useState<string | null>(null)
  const [chunkCount, setChunkCount] = useState(0)
  const [limits, setLimits] = useState({ maxFileBytes: DEFAULT_MAX_BYTES, maxFilesPerUpload: DEFAULT_MAX_FILES })
  const [models, setModels] = useState<ModelOption[]>([])
  const [selectedModel, setSelectedModel] = useState<string>(() => localStorage.getItem('agent-rag-model') || '')

  const [chats, setChats] = useState<ChatSession[]>([])
  const [activeChatId, setActiveChatId] = useState<string | null>(null)
  const [chatLoading, setChatLoading] = useState(false)

  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  const [uploading, setUploading] = useState<string[]>([])
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [uploadErrors, setUploadErrors] = useState<string[]>([])

  const [viewer, setViewer] = useState<Source | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])

  const fileInput = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const initialised = useRef(false)

  const appendTranscript = useCallback((transcript: string) => {
    const text = transcript.trim()
    if (!text) return
    setInput((previous) => {
      if (!previous.trim()) return text
      return `${previous}${/\s$/.test(previous) ? '' : ' '}${text}`
    })
    requestAnimationFrame(() => textareaRef.current?.focus())
  }, [])

  const speech = useSpeechRecognition({
    onFinal: appendTranscript,
    language,
    messages: {
      unsupported: t('speechUnsupported'),
      denied: t('speechDenied'),
      audioCapture: t('speechAudioCapture'),
      noSpeech: t('speechNoSpeech'),
      network: t('speechNetwork'),
      languageUnsupported: t('speechLanguageUnsupported'),
      aborted: t('speechAborted'),
      unexpected: t('speechUnexpected'),
      startFailed: t('speechStartFailed'),
    },
  })

  const notify = useCallback((message: string, kind: Toast['kind'] = 'success') => {
    const id = newId()
    setToasts((previous) => [...previous.slice(-3), { id, kind, message }])
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((toast) => toast.id !== id))
    }, 6500)
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id))
  }, [])

  type ConfirmState = {
    title: string
    message: string
    confirmLabel?: string
    cancelLabel?: string
    tone?: 'default' | 'danger'
  }
  type PromptState = {
    title: string
    message: string
    initialValue?: string
    placeholder?: string
    confirmLabel?: string
    cancelLabel?: string
  }
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [promptState, setPromptState] = useState<PromptState | null>(null)
  const confirmResolver = useRef<((value: boolean) => void) | null>(null)
  const promptResolver = useRef<((value: string | null) => void) | null>(null)

  const askConfirm = useCallback((state: ConfirmState) => {
    return new Promise<boolean>((resolve) => {
      confirmResolver.current = resolve
      setConfirmState(state)
    })
  }, [])

  const closeConfirm = useCallback((result: boolean) => {
    confirmResolver.current?.(result)
    confirmResolver.current = null
    setConfirmState(null)
  }, [])

  const askPrompt = useCallback((state: PromptState) => {
    return new Promise<string | null>((resolve) => {
      promptResolver.current = resolve
      setPromptState(state)
    })
  }, [])

  const closePrompt = useCallback((result: string | null) => {
    promptResolver.current?.(result)
    promptResolver.current = null
    setPromptState(null)
  }, [])

  const refreshDocs = useCallback(async () => {
    try {
      const [docsResponse, statusResponse, modelsResponse] = await Promise.all([
        apiFetch('/api/documents', { cache: 'no-store' }),
        apiFetch('/api/status', { cache: 'no-store' }),
        apiFetch('/api/models', { cache: 'no-store' }),
      ])

      if (docsResponse.ok) {
        const data = (await docsResponse.json()) as { docs?: Doc[] }
        setDocs(data.docs ?? [])
      }
      if (statusResponse.ok) {
        const data = (await statusResponse.json()) as StatusPayload
        setMode(data.mode ?? 'demo')
        setChatModel(data.chatModel ?? null)
        setChunkCount(data.chunkCount ?? 0)
        if (data.limits) setLimits(data.limits)
        if (data.selectedModel && !localStorage.getItem('agent-rag-model')) {
          setSelectedModel(data.selectedModel)
        }
      } else {
        // The status endpoint requires a session; fall back to the public
        // health endpoint so the Live/Demo badge still updates.
        try {
          const healthResponse = await apiFetch('/api/health', { cache: 'no-store' })
          if (healthResponse.ok) {
            const health = (await healthResponse.json()) as { mode?: Mode }
            if (health.mode === 'llm' || health.mode === 'demo') setMode(health.mode)
          }
        } catch {
          // Ignore; the badge defaults to demo.
        }
      }
      if (modelsResponse.ok) {
        const data = (await modelsResponse.json()) as { models?: ModelOption[]; defaultModel?: string }
        const list = (data.models ?? []).filter((m) => m.free)
        const available = new Set(list.map((m) => m.id))
        const configured = data.defaultModel && available.has(data.defaultModel) ? data.defaultModel : ''
        setModels(list)
        setSelectedModel((current) => {
          // Drop stale saved models (for example a retired Gemini model name).
          const next = current && available.has(current) ? current : configured || list[0]?.id || ''
          if (next) localStorage.setItem('agent-rag-model', next)
          else localStorage.removeItem('agent-rag-model')
          return next
        })
      }
    } catch {
      // The dev server may still be booting; the next action retries.
    }
  }, [])

  const refreshChats = useCallback(async () => {
    try {
      const response = await apiFetch('/api/chats', { cache: 'no-store' })
      if (!response.ok) return
      const data = (await response.json()) as { chats?: ChatSession[] }
      setChats(data.chats ?? [])
    } catch {
      // History is optional; answering still works if SQLite is unavailable.
    }
  }, [])

  const openChat = useCallback(
    async (id: string) => {
      speech.cancel()
      setLibraryOpen(false)
      setChatLoading(true)
      try {
        const response = await apiFetch(`/api/chats/${encodeURIComponent(id)}`, { cache: 'no-store' })
        const data = (await response.json().catch(() => ({}))) as { chat?: ChatDetail; error?: string }
        if (!response.ok || !data.chat) {
          throw new Error(data.error || `Could not open the conversation (${response.status}).`)
        }

        const chat = data.chat
        setActiveChatId(chat.id)
        setMessages(
          chat.messages.map((message: StoredChatMessage) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            sources: message.sources ?? undefined,
            trace: message.trace ?? undefined,
            mode: message.mode ?? undefined,
            error: message.error,
          })),
        )
        setStatus(null)
        setLibraryOpen(false)
        window.history.replaceState(null, '', `/?chat=${encodeURIComponent(chat.id)}`)
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Could not open the conversation.', 'error')
      } finally {
        setChatLoading(false)
      }
    },
    [notify, speech.cancel],
  )

  const newChat = useCallback(() => {
    if (busy) return
    speech.cancel()
    setMessages([])
    setActiveChatId(null)
    setStatus(null)
    setLibraryOpen(false)
    window.history.replaceState(null, '', '/')
    requestAnimationFrame(() => textareaRef.current?.focus())
  }, [busy, speech.cancel])

  useEffect(() => {
    if (initialised.current) return
    initialised.current = true

    void (async () => {
      await Promise.all([refreshDocs(), refreshChats()])
      const params = new URLSearchParams(window.location.search)
      const chatId = params.get('chat')
      const docId = params.get('doc')
      if (chatId) await openChat(chatId)
      if (docId) setDetailId(docId)
      if (params.get('upload') === '1') {
        window.setTimeout(() => fileInput.current?.click(), 300)
      }
    })()
  }, [openChat, refreshChats, refreshDocs])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    const streaming = messages[messages.length - 1]?.streaming
    if (distance < 260 || streaming) element.scrollTop = element.scrollHeight
  }, [messages])

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`
  }, [input])

  const upload = useCallback(
    (files: File[]) => {
      if (!files.length) return

      const errors: string[] = []
      const accepted: File[] = []
      const maxFiles = limits.maxFilesPerUpload

      for (const file of files) {
        if (!isSupportedName(file.name)) {
          errors.push(`${file.name}: unsupported file type (PDF, TXT and Markdown only)`)
          continue
        }
        if (file.size === 0) {
          errors.push(`${file.name}: the file is empty`)
          continue
        }
        if (file.size > limits.maxFileBytes) {
          errors.push(
            `${file.name}: larger than ${Math.round(limits.maxFileBytes / 1024 / 1024)} MB`,
          )
          continue
        }
        if (accepted.length >= maxFiles) {
          errors.push(`${file.name}: too many files (limit ${maxFiles} per upload)`)
          continue
        }
        accepted.push(file)
      }

      setUploadErrors(errors)
      errors.forEach((error) => notify(error, 'error'))
      if (!accepted.length) return

      const form = new FormData()
      accepted.forEach((file) => form.append('files', file))
      setUploading(accepted.map((file) => file.name))
      setUploadProgress(0)

      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/documents')
      xhr.withCredentials = true
      xhr.setRequestHeader('X-CSRF-Token', getCsrfToken())
      xhr.timeout = 10 * 60 * 1000

      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) return
        setUploadProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)))
      }

      const finish = async (payload: UploadPayload) => {
        const serverErrors = [...errors, ...(payload.errors ?? [])]
        const warnings = payload.warnings ?? []
        setUploadErrors(serverErrors)
        serverErrors.forEach((error) => notify(error, 'error'))
        warnings.forEach((warning) => notify(warning, 'info'))

        const uploaded = payload.docs ?? []
        const count = uploaded.length
        if (count) {
          // Make uploaded docs available immediately so the user can ask questions
          // even if the background refresh fails.
          setDocs((prev) => {
            const ids = new Set(prev.map((d) => d.id))
            return [...uploaded.filter((d) => !ids.has(d.id)), ...prev]
          })
          setChunkCount((prev) => prev + uploaded.reduce((sum, d) => sum + (d.chunks ?? 0), 0))

          notify(`${count} document${count === 1 ? '' : 's'} indexed and ready to search.`, 'success')
          const lines = uploaded.map((doc) => {
            const meta = [doc.pages ? `${doc.pages} page${doc.pages === 1 ? '' : 's'}` : '', doc.chunks ? `${doc.chunks} chunks` : '']
              .filter(Boolean)
              .join(', ')
            return meta ? `- **${doc.name}** (${meta})` : `- **${doc.name}**`
          })
          const content =
            count === 1
              ? `Indexed ${lines[0].replace(/^- /, '')}. You can now ask questions about it.`
              : `Indexed ${count} documents:\n${lines.join('\n')}\n\nYou can now ask questions across them.`
          setMessages((previous) => [
            ...previous,
            { id: newId(), role: 'assistant', content },
          ])
        } else if (!serverErrors.length) {
          notify(payload.error || 'The upload failed. Check the server log for details.', 'error')
        }

        setUploading([])
        setUploadProgress(null)
        setLibraryOpen(false)
        await Promise.all([refreshDocs(), refreshChats()])
        requestAnimationFrame(() => textareaRef.current?.focus())
      }

      xhr.onload = () => {
        const { payload } = parseUploadResponse(xhr.status, xhr.responseText, xhr.statusText)
        if (xhr.status >= 500 && !payload.error) payload.error = 'The server failed while indexing the upload.'
        void finish(payload)
      }

      xhr.onerror = () => {
        setUploading([])
        setUploadProgress(null)
        const message =
          'The app server could not be reached. Start it with "npm run dev" in the project folder, wait for "Ready", then retry the upload.'
        setUploadErrors([message])
        notify(message, 'error')
      }

      xhr.ontimeout = () => {
        setUploading([])
        setUploadProgress(null)
        const message = 'Upload timed out while indexing. Try a smaller document.'
        setUploadErrors([message])
        notify(message, 'error')
      }

      xhr.send(form)
    },
    [limits, notify, refreshChats, refreshDocs],
  )

  const removeDoc = useCallback(
    async (id: string) => {
      const doc = docs.find((candidate) => candidate.id === id)
      if (!doc) return
      if (busy) {
        notify('Wait for the current answer to finish before deleting a document.', 'info')
        return
      }
      const confirmed = await askConfirm({
        title: 'Remove document',
        message: `Remove "${doc.name}" and its vector index? This cannot be undone.`,
        confirmLabel: 'Remove',
        cancelLabel: 'Cancel',
        tone: 'danger',
      })
      if (!confirmed) return

      try {
        const response = await apiFetch(`/api/documents/${id}`, { method: 'DELETE' })
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        if (!response.ok) throw new Error(data.error || `Delete failed (${response.status}).`)
        setViewer((current) => (current?.docId === id ? null : current))
        setDetailId((current) => (current === id ? null : current))
        // A deep link (?doc=...) would otherwise reopen a 404 after deletion.
        const params = new URLSearchParams(window.location.search)
        if (params.get('doc') === id) {
          params.delete('doc')
          const query = params.toString()
          window.history.replaceState(null, '', query ? `/?${query}` : '/')
        }
        notify(`Deleted "${doc.name}" and its indexed chunks.`)
        await refreshDocs()
      } catch (error) {
        notify(error instanceof Error ? error.message : 'The document could not be deleted.', 'error')
      }
    },
    [askConfirm, busy, docs, notify, refreshDocs],
  )

  const removeChat = useCallback(
    async (id: string) => {
      if (busy) {
        notify('Wait for the current answer to finish before deleting a conversation.', 'info')
        return
      }
      const chat = chats.find((candidate) => candidate.id === id)
      const confirmed = await askConfirm({
        title: 'Delete conversation',
        message: `Delete "${chat?.title ?? 'this conversation'}"? This will remove its messages from history.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        tone: 'danger',
      })
      if (!confirmed) return

      try {
        const response = await apiFetch(`/api/chats/${id}`, { method: 'DELETE' })
        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string }
          throw new Error(data.error || `Delete failed (${response.status}).`)
        }
        if (activeChatId === id) {
          setMessages([])
          setActiveChatId(null)
          window.history.replaceState(null, '', '/')
        }
        await refreshChats()
        notify('Conversation deleted.')
      } catch (error) {
        notify(error instanceof Error ? error.message : 'The conversation could not be deleted.', 'error')
      }
    },
    [activeChatId, askConfirm, busy, chats, notify, refreshChats],
  )

  const renameChat = useCallback(
    async (id: string, current: string) => {
      const title = await askPrompt({
        title: 'Rename conversation',
        message: 'Choose a new name for this conversation.',
        initialValue: current,
        placeholder: 'Conversation name',
        confirmLabel: 'Save',
        cancelLabel: 'Cancel',
      })
      if (title === null) return
      if (!title.trim() || title.trim() === current) return

      try {
        const response = await apiFetch(`/api/chats/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: title.trim() }),
        })
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        if (!response.ok) throw new Error(data.error || 'Rename failed.')
        await refreshChats()
      } catch (error) {
        notify(error instanceof Error ? error.message : 'The conversation could not be renamed.', 'error')
      }
    },
    [askPrompt, notify, refreshChats],
  )

  const ask = useCallback(
    async (raw: string) => {
      const question = raw.trim()
      if (!question || busy) return

      const history = messages
        .filter((message) => !message.error && message.content.trim())
        .map((message) => ({ role: message.role, content: message.content }))
        .slice(-6)

      const userId = newId()
      const replyId = newId()
      const chatIdAtRequest = activeChatId

      setInput('')
      setBusy(true)
      setStatus(t('thinking'))
      setMessages((previous) => [
        ...previous,
        { id: userId, role: 'user', content: question },
        { id: replyId, role: 'assistant', content: '', streaming: true, trace: [] },
      ])

      const apply = (event: AgentEvent) => {
        switch (event.type) {
          case 'chat':
            setActiveChatId(event.chatId)
            window.history.replaceState(null, '', `/?chat=${encodeURIComponent(event.chatId)}`)
            break
          case 'status':
            setStatus(event.text)
            break
          case 'trace': {
            const { step, detail } = event
            setMessages((previous) =>
              previous.map((message) =>
                message.id === replyId
                  ? { ...message, trace: [...(message.trace ?? []), { step, detail }] }
                  : message,
              ),
            )
            break
          }
          case 'sources': {
            const { sources } = event
            setMessages((previous) =>
              previous.map((message) => (message.id === replyId ? { ...message, sources } : message)),
            )
            break
          }
          case 'token': {
            const { text } = event
            setStatus(null)
            setMessages((previous) =>
              previous.map((message) =>
                message.id === replyId ? { ...message, content: message.content + text } : message,
              ),
            )
            break
          }
          case 'done': {
            const { mode: answerMode, sources } = event
            setMessages((previous) =>
              previous.map((message) =>
                message.id === replyId
                  ? { ...message, streaming: false, mode: answerMode, sources }
                  : message,
              ),
            )
            break
          }
          case 'error': {
            const { message } = event
            setMessages((previous) =>
              previous.map((entry) =>
                entry.id === replyId
                  ? { ...entry, streaming: false, error: true, content: message }
                  : entry,
              ),
            )
            break
          }
        }
      }

      try {
        const response = await apiFetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question, history, chatId: chatIdAtRequest, language, model: selectedModel || undefined }),
        })

        if (!response.ok || !response.body) {
          const detail = await response.text().catch(() => '')
          let message = `Request failed (${response.status})`
          try {
            const parsed = JSON.parse(detail) as { error?: string }
            if (parsed.error) message = parsed.error
          } catch {
            if (detail) message = detail.slice(0, 300)
          }
          throw new Error(message)
        }

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const frames = buffer.split('\n\n')
          buffer = frames.pop() ?? ''

          for (const frame of frames) {
            const line = frame.split('\n').find((candidate) => candidate.startsWith('data:'))
            if (!line) continue
            try {
              apply(JSON.parse(line.slice(5)) as AgentEvent)
            } catch {
              // Skip malformed frame.
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Something went wrong.'
        setMessages((previous) =>
          previous.map((entry) =>
            entry.id === replyId
              ? { ...entry, streaming: false, error: true, content: message }
              : entry,
          ),
        )
        notify(message, 'error')
      } finally {
        setBusy(false)
        setStatus(null)
        setMessages((previous) =>
          previous.map((entry) => (entry.id === replyId ? { ...entry, streaming: false } : entry)),
        )
        await refreshChats()
        requestAnimationFrame(() => textareaRef.current?.focus())
      }
    },
    [activeChatId, busy, language, messages, notify, refreshChats, selectedModel, t],
  )

  const submitQuestion = useCallback(() => {
    if (busy) return
    speech.cancel()
    void ask(input)
  }, [ask, busy, input, speech.cancel])

  const hasMessages = messages.length > 0
  const micLabel = speech.listening
    ? t('stopRecording')
    : speech.processing
      ? t('cancelSpeechProcessing')
      : t('startVoiceInput')
  const latestTitle = chats.find((chat) => chat.id === activeChatId)?.title

  return (
    <div className="app-shell flex min-h-[100dvh] overflow-x-hidden">
      {libraryOpen ? (
        <button
          type="button"
          aria-label={t('closeSidebar')}
          onClick={() => setLibraryOpen(false)}
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm md:hidden"
        />
      ) : null}

      <Library
        chats={chats}
        activeChatId={activeChatId}
        chatLoading={chatLoading}
        onSelectChat={(id) => void openChat(id)}
        onDeleteChat={(id) => void removeChat(id)}
        onRenameChat={(id, title) => void renameChat(id, title)}
        onNewChat={newChat}
        onClose={libraryOpen ? () => setLibraryOpen(false) : undefined}
        onToggleSidebar={() => {
          if (window.matchMedia('(min-width: 768px)').matches) {
            setSidebarCollapsed((open) => !open)
          } else {
            setLibraryOpen((open) => !open)
          }
        }}
        className={`fixed inset-y-0 left-0 z-40 w-[86%] max-w-[330px] transition-transform duration-200 md:static md:z-auto md:min-h-[100dvh] md:w-[300px] md:shrink-0 ${
          libraryOpen ? 'translate-x-0' : '-translate-x-full'
        } ${sidebarCollapsed ? 'md:hidden' : 'md:flex md:translate-x-0'}`}
      />

      {sidebarCollapsed ? (
        <div className="hidden min-h-[100dvh] w-[68px] shrink-0 flex-col items-center border-r border-line-soft bg-ink-900/40 px-2 py-3 md:flex">
          <Link href="/" title="Agent RAG workspace" className="mb-4">
            <img src="/logo.jpeg" alt="Agent RAG logo" className="h-9 w-9 rounded-lg object-cover ring-1 ring-line-soft" />
          </Link>
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            aria-label={t('toggleSidebar')}
            title={t('toggleSidebar')}
            className="rounded-md border border-line p-2 text-mist-400 transition hover:border-brass-500/40 hover:text-brass-300"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
              <path d="M3 5h14M3 10h14M3 15h14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="z-30 shrink-0 border-b border-line bg-ink-950/85 backdrop-blur">
        <div className="flex h-14 w-full items-center gap-3 px-3 sm:px-5">
          <div className="min-w-0 md:hidden">
            <span className="font-serif text-[16px] tracking-tight text-mist-100">
              Agent<span className="text-brass-400">RAG</span>
            </span>
          </div>

          <div className="ml-auto flex items-center gap-2.5">


            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-[3px] text-[9px] font-semibold uppercase tracking-[0.12em] ${
                mode === 'llm'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-brass-500/30 bg-brass-500/10 text-brass-300'
              }`}
              title={mode === 'llm' ? `Answers by ${selectedModel || chatModel || 'LLM'}` : 'Local embeddings, extractive answers. Add an API key for LLM answers.'}
            >
              <span className={`h-1 w-1 rounded-full ${mode === 'llm' ? 'bg-emerald-400' : 'bg-brass-400'}`} />
              {mode === 'llm' ? t('live') : t('demo')}
            </span>

            <span className="hidden text-[10.5px] text-mist-500 lg:inline">
              {t(docs.length === 1 ? 'docsCountOne' : 'docsCount', { count: docs.length })} ·{' '}
              {t(chunkCount === 1 ? 'chunksCountOne' : 'chunksCount', { count: chunkCount })}
            </span>

            {hasMessages ? (
              <button
                type="button"
                onClick={newChat}
                disabled={busy}
                className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] text-mist-300 transition hover:border-brass-500/40 hover:text-brass-300 disabled:opacity-40"
              >
                {t('newChat')}
              </button>
            ) : null}

            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileOpen((open) => !open)}
                aria-label="Open profile menu"
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-ink-900/70 text-mist-200 transition hover:border-brass-500/40 hover:text-brass-300"
                title={user?.name || user?.email || 'Profile'}
              >
                <span className="text-[11px] font-semibold uppercase">
                  {(user?.name || user?.email || 'U').trim().charAt(0)}
                </span>
              </button>

              {profileOpen ? (
                <>
                  <button
                    type="button"
                    aria-label="Close profile menu"
                    className="fixed inset-0 z-40 cursor-default"
                    onClick={() => setProfileOpen(false)}
                  />
                  <div className="absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-line bg-ink-900/95 p-2 shadow-2xl shadow-black/40 backdrop-blur">
                    <div className="rounded-xl border border-line/70 bg-ink-950/40 px-3 py-3">
                      <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-mist-500">Signed in</p>
                      <p className="mt-1 truncate text-[13px] font-medium text-mist-100">{user?.name || 'User'}</p>
                      <p className="mt-0.5 truncate text-[11px] text-mist-400">{user?.email || 'No email available'}</p>
                    </div>
                    <div className="mt-2 space-y-1">
                      <Link
                        href="/profile"
                        onClick={() => setProfileOpen(false)}
                        className="flex w-full items-center rounded-lg px-3 py-2 text-[12px] text-mist-200 transition hover:bg-white/[0.04] hover:text-brass-300"
                      >
                        Profile
                      </Link>
                      <Link
                        href="/dashboard"
                        onClick={() => setProfileOpen(false)}
                        className="flex w-full items-center rounded-lg px-3 py-2 text-[12px] text-mist-200 transition hover:bg-white/[0.04] hover:text-brass-300"
                      >
                        {t('overview')}
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false)
                          void signOut()
                        }}
                        className="flex w-full items-center rounded-lg px-3 py-2 text-left text-[12px] text-red-200 transition hover:bg-red-500/10"
                      >
                        Sign out
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {mode === 'demo' ? (
        <div className="shrink-0 border-b border-brass-500/15 bg-brass-500/[0.05]">
          <div className="flex w-full items-center gap-2 px-3 py-1.5 text-[10px] leading-relaxed text-brass-200/75 sm:px-5">
            <p className="min-w-0">
              {t('demoBanner')} Add your Gemini key in <code className="text-brass-200">backend/.env</code> or run Ollama locally for full AI answers.
            </p>
          </div>
        </div>
      ) : null}

      <div className="relative flex min-h-0 flex-1">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div ref={scrollRef} className="scroll-area min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-7">
            <div className="mx-auto w-full max-w-3xl">
              {!libraryOpen ? (
                <button
                  type="button"
                  onClick={() => setLibraryOpen(true)}
                  aria-label={t('toggleSidebar')}
                  className="mb-4 inline-flex items-center gap-2 rounded-lg border border-line bg-ink-900/60 px-2.5 py-1.5 text-[11px] text-mist-300 transition hover:border-brass-500/40 hover:text-brass-300 md:hidden"
                >
                  <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden>
                    <path d="M3 5h14M3 10h14M3 15h14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                  <span>Menu</span>
                </button>
              ) : null}
              {chatLoading ? (
                <div className="flex min-h-[50vh] items-center justify-center gap-2.5 text-[12px] text-mist-400">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brass-500/30 border-t-brass-400" />
                  {t('loadingConversation')}
                </div>
              ) : hasMessages ? (
                <div className="space-y-7">
                  {latestTitle && activeChatId ? (
                    <p className="border-b border-line-soft pb-2 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-mist-500">
                      {latestTitle}
                    </p>
                  ) : null}
                  {messages.map((message) => (
                    <ChatMessage
                      key={message.id}
                      role={message.role}
                      content={message.content}
                      sources={message.sources}
                      trace={message.trace}
                      streaming={message.streaming}
                      error={message.error}
                      status={message.streaming ? status : null}
                      onOpenSource={setViewer}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex min-h-[58vh] flex-col justify-center py-8">
                  <p className="text-[9.5px] font-semibold uppercase tracking-[0.24em] text-brass-400/80">
                    {t('heroEyebrow')}
                  </p>
                  <h1 className="mt-3 font-serif text-[2.15rem] leading-[1.12] text-mist-100 sm:text-[2.75rem]">
                    {t('heroLine1')}
                    <br />
                    <span className="text-brass-300">{t('heroLine2')}</span>
                  </h1>
                  <p className="mt-4 max-w-xl text-[13.5px] leading-relaxed text-mist-400">
                    {t('heroBody')}
                  </p>

                  <div className="mt-7 grid gap-2 sm:grid-cols-3">
                    {[
                      { k: '01', t: t('stepUploadTitle'), d: t('stepUploadDesc') },
                      { k: '02', t: t('stepSearchTitle'), d: t('stepSearchDesc') },
                      { k: '03', t: t('stepVerifyTitle'), d: t('stepVerifyDesc') },
                    ].map((step) => (
                      <div key={step.k} className="rounded-xl border border-line-soft bg-ink-900/50 px-3 py-2.5">
                        <span className="text-[9px] font-semibold tracking-[0.14em] text-brass-400/70">{step.k}</span>
                        <p className="mt-1 text-[11.5px] font-medium text-mist-200">{step.t}</p>
                        <p className="text-[10px] text-mist-500">{step.d}</p>
                      </div>
                    ))}
                  </div>

                  {docs.length ? (
                    <div className="mt-7">
                      <p className="mb-2 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-mist-500">
                        {t('tryAsking')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {SAMPLE_KEYS.map((key) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => void ask(t(key))}
                            className="rounded-full border border-line bg-ink-900/40 px-3 py-1.5 text-[11.5px] text-mist-300 transition hover:border-brass-500/50 hover:text-brass-200"
                          >
                            {t(key)}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-7">
                      <button
                        type="button"
                        onClick={() => fileInput.current?.click()}
                        className="inline-flex items-center gap-2 rounded-xl border border-brass-500/30 bg-brass-500/10 px-3.5 py-2 text-[12px] font-medium text-brass-200 transition hover:border-brass-400/60 hover:bg-brass-500/15"
                      >
                        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
                          <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                        </svg>
                        {t('addFirstDocument')}
                      </button>
                      <p className="mt-2 text-[10.5px] text-mist-500">
                        {t('addFirstDocumentHint')}
                      </p>
                      <p className="mt-1 text-[10.5px] text-mist-500">{t('normalChatHint')}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="app-footer shrink-0 border-t border-line bg-ink-950/80 px-4 sm:px-7">
            {uploading.length > 0 ? (
              <div className="mx-auto mb-1.5 w-full max-w-3xl rounded-lg border border-brass-500/20 bg-brass-500/[0.06] px-2.5 py-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] text-brass-200">
                  <span className="truncate">
                    {uploadProgress !== null && uploadProgress < 100
                      ? t('uploadingFiles', { count: uploading.length })
                      : t('indexingFiles')}
                  </span>
                  {uploadProgress !== null ? <span className="shrink-0 tabular-nums">{uploadProgress}%</span> : null}
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-ink-700">
                  <div
                    className={`h-full rounded-full bg-brass-400 transition-[width] duration-200 ${
                      uploadProgress === 100 ? 'animate-pulse' : ''
                    }`}
                    style={{ width: `${uploadProgress ?? 18}%` }}
                  />
                </div>
                <p className="mt-0.5 truncate text-[9px] text-mist-500">{uploading.join(', ')}</p>
              </div>
            ) : null}

            {uploadErrors.length > 0 ? (
              <div className="mx-auto mb-1.5 flex w-full max-w-3xl items-start justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1.5">
                <div className="min-w-0 space-y-0.5">
                  {uploadErrors.map((error) => (
                    <p key={error} className="text-[10px] leading-relaxed text-red-200">
                      {error}
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setUploadErrors([])}
                  aria-label={t('dismissUploadErrors')}
                  className="shrink-0 text-[10px] text-red-300/70 hover:text-red-200"
                >
                  ×
                </button>
              </div>
            ) : null}

            <form
              onSubmit={(event) => {
                event.preventDefault()
                submitQuestion()
              }}
              className="mx-auto flex w-full max-w-3xl flex-col gap-2 rounded-2xl border border-line bg-ink-800/70 p-2 transition focus-within:border-brass-500/50"
            >
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    submitQuestion()
                  }
                }}
                rows={1}
                placeholder={docs.length ? t('askPlaceholder') : t('askAnyPlaceholder')}
                className="scroll-area max-h-[168px] min-h-[44px] w-full resize-none bg-transparent px-2 py-1.5 text-[13.5px] leading-relaxed text-mist-100 outline-none placeholder:text-mist-500"
              />

              <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2">
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={uploading.length > 0}
                    aria-label={t('browseFiles')}
                    title={t('browseFiles')}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line text-mist-400 transition hover:border-brass-500/40 hover:bg-brass-500/10 hover:text-brass-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {uploading.length > 0 ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-mist-500/30 border-t-mist-200" />
                    ) : (
                      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
                        <path
                          d="M14.5 6.5 8 13a3 3 0 0 1-4.2-4.2l7-7a2 2 0 0 1 2.8 2.8l-7 7a1 1 0 0 1-1.4-1.4l6.3-6.3"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>

                  <div className="min-w-0">
                    <label className="sr-only" htmlFor="chat-model-select">Model</label>
                    <select
                      id="chat-model-select"
                      value={selectedModel}
                      onChange={(event) => {
                        const value = event.target.value
                        setSelectedModel(value)
                        localStorage.setItem('agent-rag-model', value)
                      }}
                      className="h-8 max-w-[220px] rounded-lg border border-line bg-ink-900/60 px-2 text-[11px] text-mist-200 outline-none transition hover:border-brass-500/40 focus:border-brass-500/60 sm:max-w-[280px]"
                      aria-label="Select AI model"
                      title="Select model"
                    >
                      {models.length === 0 ? <option value={selectedModel || ''}>{selectedModel || 'Default model'}</option> : null}
                      {models.map((model) => (
                        <option key={model.id} value={model.id}>
                          {model.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={language}
                    onChange={(event) => setLanguage(event.target.value as LanguageCode)}
                    disabled={speech.listening || speech.processing}
                    aria-label={t('languageSettings')}
                    title={t('languageSettings')}
                    className="h-8 shrink-0 rounded-lg border border-line bg-ink-900/60 px-1.5 text-[11px] text-mist-300 outline-none transition hover:border-brass-500/40 focus:border-brass-500/60 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {LANGUAGES.map((entry) => (
                      <option key={entry.code} value={entry.code}>
                        {entry.nativeName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      if (speech.listening) speech.stop()
                      else if (speech.processing) speech.cancel()
                      else speech.start()
                    }}
                    aria-label={micLabel}
                    aria-pressed={speech.listening}
                    title={micLabel}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
                      speech.listening
                        ? 'border-brass-400/70 bg-brass-500/20 text-brass-300'
                        : speech.processing
                          ? 'border-line bg-ink-900/60 text-mist-300'
                          : 'border-line text-mist-400 hover:border-brass-500/40 hover:bg-brass-500/10 hover:text-brass-300'
                    }`}
                  >
                    {speech.processing ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-mist-500/30 border-t-mist-200" />
                    ) : speech.listening ? (
                      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
                        <rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
                        <rect
                          x="7.5"
                          y="2.5"
                          width="5"
                          height="9"
                          rx="2.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                        />
                        <path
                          d="M4.5 9.5v.5a5.5 5.5 0 0 0 11 0v-.5M10 15.5V18"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                  </button>
                  <button
                    type="submit"
                    disabled={!input.trim() || busy}
                    aria-label={t('send')}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brass-400 text-ink-950 transition hover:bg-brass-300 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-mist-500"
                  >
                    {busy ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink-950/30 border-t-ink-950" />
                    ) : (
                      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
                        <path d="M3 10 17 3l-4 14-3.2-5.2L3 10Z" fill="currentColor" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </form>

            {speech.phase !== 'idle' ? (
              <div
                role="status"
                aria-live="polite"
                className={`mx-auto mt-1.5 flex w-full max-w-3xl flex-wrap items-center gap-2 rounded-xl border px-2.5 py-1.5 text-[10.5px] leading-relaxed ${
                  speech.phase === 'error'
                    ? 'border-red-500/30 bg-red-500/10 text-red-200'
                    : speech.phase === 'listening'
                      ? 'border-brass-500/30 bg-brass-500/10 text-brass-200'
                      : 'border-line bg-ink-800/60 text-mist-300'
                }`}
              >
                {speech.phase === 'listening' ? (
                  <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-brass-300" aria-hidden />
                ) : null}
                {speech.phase === 'processing' ? (
                  <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-mist-500/30 border-t-mist-200" aria-hidden />
                ) : null}
                <span className="min-w-0 flex-1">
                  {speech.phase === 'listening'
                    ? speech.interim
                      ? `“${speech.interim}”`
                      : t('listeningHint')
                    : speech.phase === 'processing'
                      ? t('processing')
                      : speech.error}
                </span>
                {speech.phase === 'listening' ? (
                  <>
                    <button
                      type="button"
                      onClick={speech.stop}
                      className="shrink-0 rounded-md border border-brass-500/40 px-1.5 py-0.5 text-[9.5px] font-medium text-brass-200 transition hover:border-brass-400/70 hover:bg-brass-500/15"
                    >
                      {t('stopRecording')}
                    </button>
                    <button
                      type="button"
                      onClick={speech.cancel}
                      className="shrink-0 rounded-md border border-line px-1.5 py-0.5 text-[9.5px] text-mist-400 transition hover:border-line hover:text-mist-200"
                    >
                      {t('cancel')}
                    </button>
                  </>
                ) : null}
                {speech.phase === 'processing' ? (
                  <button
                    type="button"
                    onClick={speech.cancel}
                    className="shrink-0 rounded-md border border-line px-1.5 py-0.5 text-[9.5px] text-mist-400 transition hover:text-mist-200"
                  >
                    {t('cancel')}
                  </button>
                ) : null}
                {speech.phase === 'error' ? (
                  <>
                    {speech.supported ? (
                      <button
                        type="button"
                        onClick={speech.start}
                        className="shrink-0 rounded-md border border-red-400/40 px-1.5 py-0.5 text-[9.5px] font-medium text-red-200 transition hover:bg-red-500/15"
                      >
                        {t('tryAgain')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={speech.clearError}
                      className="shrink-0 rounded-md border border-red-400/25 px-1.5 py-0.5 text-[9.5px] text-red-200/80 transition hover:bg-red-500/15"
                    >
                      {t('dismiss')}
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}

            <p className="mx-auto mt-1.5 flex w-full max-w-3xl items-center justify-between gap-2 text-[9.5px] text-mist-500">
              <span>{speech.supported ? t('enterToSendMic') : t('enterToSend')}</span>
              <span className="hidden sm:inline">{t('verifyClaims')}</span>
            </p>
          </div>
        </main>
      </div>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length) upload(files)
        }}
      />

      {detailId ? <DocumentDetail docId={detailId} onClose={() => setDetailId(null)} onDelete={(id) => void removeDoc(id)} /> : null}
      {viewer ? <Viewer source={viewer} onClose={() => setViewer(null)} /> : null}
      <ConfirmDialog
        open={confirmState !== null}
        title={confirmState?.title ?? ''}
        message={confirmState?.message ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        cancelLabel={confirmState?.cancelLabel}
        tone={confirmState?.tone}
        onConfirm={() => closeConfirm(true)}
        onCancel={() => closeConfirm(false)}
      />
      <PromptDialog
        open={promptState !== null}
        title={promptState?.title ?? ''}
        message={promptState?.message ?? ''}
        initialValue={promptState?.initialValue}
        placeholder={promptState?.placeholder}
        confirmLabel={promptState?.confirmLabel}
        cancelLabel={promptState?.cancelLabel}
        onConfirm={(value) => closePrompt(value)}
        onCancel={() => closePrompt(null)}
      />
      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}
