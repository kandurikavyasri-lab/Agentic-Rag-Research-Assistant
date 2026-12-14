import { useRef, useState } from 'react'
import { extensionOf, formatBytes, formatDate, relativeTime } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import type { ChatSession, Doc } from '@/lib/types'

type Tab = 'documents' | 'history'

type Props = {
  docs: Doc[]
  uploading: string[]
  uploadProgress: number | null
  errors: string[]
  chunkCount: number
  chats: ChatSession[]
  activeChatId: string | null
  chatLoading?: boolean
  onPick: () => void
  onUpload: (files: File[]) => void
  onDelete: (id: string) => void
  onOpenDoc: (id: string) => void
  onSelectChat: (id: string) => void
  onDeleteChat: (id: string) => void
  onRenameChat: (id: string, title: string) => void
  onNewChat: () => void
  onClearErrors: () => void
  onClose?: () => void
  className?: string
}

export default function Library({
  docs,
  uploading,
  uploadProgress,
  errors,
  chunkCount,
  chats,
  activeChatId,
  chatLoading = false,
  onPick,
  onUpload,
  onDelete,
  onOpenDoc,
  onSelectChat,
  onDeleteChat,
  onRenameChat,
  onNewChat,
  onClearErrors,
  onClose,
  className = '',
}: Props) {
  const [tab, setTab] = useState<Tab>('documents')
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const { t } = useI18n()

  return (
    <aside className={`flex min-h-0 flex-col border-r border-line-soft bg-ink-900/40 ${className}`}>
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-mist-500">{t('workspace')}</h2>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-mist-500">
            {t(docs.length === 1 ? 'docsCountOne' : 'docsCount', { count: docs.length })}
          </span>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-1.5 py-0.5 text-[10px] text-mist-400 md:hidden"
            >
              {t('close')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="mx-3 mt-3 grid grid-cols-2 gap-0.5 rounded-lg border border-line-soft bg-ink-950/50 p-0.5">
        {(
          [
            ['documents', t('documents')],
            ['history', t('history')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={`rounded-md px-2 py-1.5 text-[10.5px] font-medium transition ${
              tab === value ? 'bg-ink-700/80 text-mist-100 shadow-sm' : 'text-mist-500 hover:text-mist-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'documents' ? (
        <>
          <div className="px-3 pt-3">
            <div
              onDragEnter={(event) => {
                event.preventDefault()
                depth.current += 1
                setDragging(true)
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={(event) => {
                event.preventDefault()
                depth.current -= 1
                if (depth.current <= 0) {
                  depth.current = 0
                  setDragging(false)
                }
              }}
              onDrop={(event) => {
                event.preventDefault()
                depth.current = 0
                setDragging(false)
                const files = Array.from(event.dataTransfer.files ?? [])
                if (files.length) onUpload(files)
              }}
              className={`rounded-xl border border-dashed border-line bg-ink-800/40 px-3 py-4 text-center transition ${dragging ? 'dropzone-active' : ''}`}
            >
              <svg viewBox="0 0 24 24" className="mx-auto h-5 w-5 text-mist-500" aria-hidden>
                <path
                  d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <p className="mt-2 text-[11.5px] leading-snug text-mist-300">
                {t('dropPdfs')}
                <br />
                <span className="text-mist-500">{t('or')}</span>{' '}
                <button
                  type="button"
                  onClick={onPick}
                  className="text-brass-300 underline decoration-brass-500/40 underline-offset-2 hover:text-brass-200"
                >
                  {t('browseFiles')}
                </button>
              </p>
              <p className="mt-2 text-[9.5px] uppercase tracking-[0.14em] text-mist-500">{t('uploadFormats')}</p>
            </div>
          </div>

          {uploading.length > 0 ? (
            <div className="mx-3 mt-3 rounded-lg border border-brass-500/20 bg-brass-500/[0.06] px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 text-[10.5px] text-brass-200">
                <span className="truncate">
                  {uploadProgress !== null && uploadProgress < 100
                    ? t('uploadingFiles', { count: uploading.length })
                    : t('indexingFiles')}
                </span>
                {uploadProgress !== null ? <span className="shrink-0 tabular-nums">{uploadProgress}%</span> : null}
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-ink-700">
                <div
                  className={`h-full rounded-full bg-brass-400 transition-[width] duration-200 ${
                    uploadProgress === 100 ? 'animate-pulse' : ''
                  }`}
                  style={{ width: `${uploadProgress ?? 18}%` }}
                />
              </div>
              <p className="mt-1 truncate text-[9.5px] text-mist-500">{uploading.join(', ')}</p>
            </div>
          ) : null}

          {errors.length > 0 ? (
            <div className="mx-3 mt-3 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  {errors.map((error) => (
                    <p key={error} className="text-[10.5px] leading-relaxed text-red-200">
                      {error}
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={onClearErrors}
                  aria-label={t('dismissUploadErrors')}
                  className="shrink-0 text-[10px] text-red-300/70 hover:text-red-200"
                >
                  ×
                </button>
              </div>
            </div>
          ) : null}

          <div className="scroll-area mt-3 flex-1 overflow-y-auto px-2 pb-4">
            {docs.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <p className="text-[11px] leading-relaxed text-mist-500">
                  {t('noDocumentsTitle')}
                  <br />
                  {t('noDocumentsHint')}
                </p>
                <p className="mt-2 text-[9.5px] leading-relaxed text-mist-500/70">
                  {t('selectableText')}
                </p>
              </div>
            ) : (
              <ul className="space-y-1">
                {docs.map((doc) => (
                  <li
                    key={doc.id}
                    className="group rounded-lg border border-transparent px-2 py-2 transition hover:border-line-soft hover:bg-ink-800/60"
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-[1px] flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line-soft bg-ink-700/60 text-[8.5px] font-semibold tracking-wide text-brass-300/90">
                        {extensionOf(doc.name)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenDoc(doc.id)}
                        className="min-w-0 flex-1 text-left"
                        title={t('viewDocument', { name: doc.name })}
                      >
                        <p className="truncate text-[11.5px] leading-snug text-mist-200">{doc.name}</p>
                        <p className="text-[9.5px] text-mist-500">
                          {formatBytes(doc.size)} ·{' '}
                          {t(doc.pages === 1 ? 'pagesCountOne' : 'pagesCount', { count: doc.pages })} ·{' '}
                          {t(doc.chunks === 1 ? 'chunksCountOne' : 'chunksCount', { count: doc.chunks })}
                        </p>
                        <p className="flex items-center gap-1 text-[9px] text-mist-500/80">
                          <span className="inline-block h-1 w-1 rounded-full bg-emerald-400/80" />
                          {t('indexed')} · {formatDate(doc.createdAt)}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(doc.id)}
                        aria-label={`${t('removeDocument')} ${doc.name}`}
                        title={t('removeDocument')}
                        className="mt-0.5 shrink-0 rounded p-0.5 text-mist-500 opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <svg viewBox="0 0 14 14" className="h-3 w-3" aria-hidden>
                          <path
                            d="M2.5 4h9M5.5 2.5h3M4 4l.5 7.5h5L10 4"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    </div>
                    {doc.skippedPages ? (
                      <p className="mt-1 pl-9 text-[9.5px] leading-relaxed text-brass-300/70">
                        {t('scannedPages', { count: doc.skippedPages })}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="px-3 pt-3">
            <button
              type="button"
              onClick={onNewChat}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-brass-500/25 bg-brass-500/[0.08] px-2 py-2 text-[11px] font-medium text-brass-200 transition hover:border-brass-500/50 hover:bg-brass-500/[0.14]"
            >
              <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden>
                <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              {t('newConversation')}
            </button>
          </div>

          <div className="scroll-area mt-3 flex-1 overflow-y-auto px-2 pb-4">
            {chatLoading ? (
              <div className="flex items-center justify-center gap-2 px-3 py-8 text-[10.5px] text-mist-500">
                <span className="h-3 w-3 animate-spin rounded-full border border-brass-500/30 border-t-brass-400" />
                {t('loadingConversation')}
              </div>
            ) : chats.length === 0 ? (
              <p className="px-3 py-8 text-center text-[11px] leading-relaxed text-mist-500">
                {t('noConversations')}
                <br />
                {t('askToStart')}
              </p>
            ) : (
              <ul className="space-y-1">
                {chats.map((chat) => {
                  const active = chat.id === activeChatId
                  return (
                    <li
                      key={chat.id}
                      className={`group rounded-lg border px-2 py-2 transition ${
                        active
                          ? 'border-brass-500/30 bg-brass-500/[0.07]'
                          : 'border-transparent hover:border-line-soft hover:bg-ink-800/60'
                      }`}
                    >
                      <div className="flex items-start gap-1">
                        <button
                          type="button"
                          onClick={() => onSelectChat(chat.id)}
                          className="min-w-0 flex-1 text-left"
                          title={chat.title}
                        >
                          <p
                            className={`truncate text-[11.5px] leading-snug ${
                              active ? 'text-brass-100' : 'text-mist-200'
                            }`}
                          >
                            {chat.title}
                          </p>
                          <p className="text-[9.5px] text-mist-500">
                            {relativeTime(chat.updatedAt)} ·{' '}
                            {t(chat.messageCount === 1 ? 'messagesCountOne' : 'messagesCount', {
                              count: chat.messageCount,
                            })}
                          </p>
                          {chat.preview ? (
                            <p className="mt-0.5 line-clamp-1 text-[9.5px] leading-relaxed text-mist-500/80">
                              {chat.preview.replace(/[#*_>`]/g, ' ').slice(0, 110)}
                            </p>
                          ) : null}
                        </button>
                        <div className="flex shrink-0 flex-col gap-0.5 opacity-100 transition focus-within:opacity-100 md:opacity-0 md:group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => onRenameChat(chat.id, chat.title)}
                            aria-label={`${t('renameConversation')}: ${chat.title}`}
                            title={t('renameConversation')}
                            className="rounded p-0.5 text-mist-500 hover:bg-ink-700 hover:text-mist-200"
                          >
                            <svg viewBox="0 0 14 14" className="h-3 w-3" aria-hidden>
                              <path
                                d="M9.5 2.5 11.5 4.5 5 11H3V9l6.5-6.5Z"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteChat(chat.id)}
                            aria-label={`${t('deleteConversation')}: ${chat.title}`}
                            title={t('deleteConversation')}
                            className="rounded p-0.5 text-mist-500 hover:bg-red-500/10 hover:text-red-300"
                          >
                            <svg viewBox="0 0 14 14" className="h-3 w-3" aria-hidden>
                              <path
                                d="M2.5 4h9M5.5 2.5h3M4 4l.5 7.5h5L10 4"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </button>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </>
      )}

      <div className="flex items-center justify-between border-t border-line-soft px-4 py-2.5 text-[9.5px] uppercase tracking-[0.12em] text-mist-500">
        <span>{t(chunkCount === 1 ? 'chunksIndexedOne' : 'chunksIndexed', { count: chunkCount })}</span>
        <span className="text-mist-500/70">{t('hybridSearch')}</span>
      </div>
    </aside>
  )
}
