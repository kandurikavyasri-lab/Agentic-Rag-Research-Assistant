import Link from '@/components/Link'
import { relativeTime } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import type { ChatSession } from '@/lib/types'

type Props = {
  chats: ChatSession[]
  activeChatId: string | null
  chatLoading?: boolean
  onSelectChat: (id: string) => void
  onDeleteChat: (id: string) => void
  onRenameChat: (id: string, title: string) => void
  onNewChat: () => void
  onClose?: () => void
  onToggleSidebar?: () => void
  className?: string
}

export default function Library({
  chats,
  activeChatId,
  chatLoading = false,
  onSelectChat,
  onDeleteChat,
  onRenameChat,
  onNewChat,
  onClose,
  onToggleSidebar,
  className = '',
}: Props) {
  const { t } = useI18n()

  return (
    <aside className={`flex min-h-0 flex-col border-r border-line-soft bg-ink-900/40 ${className}`}>
      <div className="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-3">
        <Link href="/" className="flex min-w-0 items-center gap-2.5" title="Agent RAG workspace">
          <img src="/logo.jpeg" alt="Agent RAG logo" className="h-8 w-8 rounded-lg object-cover ring-1 ring-line-soft" />
          <div className="min-w-0">
            <span className="block font-serif text-[16px] tracking-tight text-mist-100">
              Agent<span className="text-brass-400">RAG</span>
            </span>
            <span className="block text-[8.5px] font-medium uppercase tracking-[0.18em] text-mist-500">
              {t('appTagline')}
            </span>
          </div>
        </Link>
        <div className="flex items-center gap-1.5">
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-1.5 py-0.5 text-[10px] text-mist-400 md:hidden"
            >
              {t('close')}
            </button>
          ) : null}
          {onToggleSidebar ? (
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label={t('toggleSidebar')}
              title={t('toggleSidebar')}
              className="rounded-md border border-line p-1.5 text-mist-400 transition hover:border-brass-500/40 hover:text-brass-300"
            >
              <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden>
                <path d="M3 5h14M3 10h14M3 15h14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          ) : null}
        </div>
      </div>

      <div className="px-4 pt-4">
        <h2 className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-mist-500">{t('history')}</h2>
      </div>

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
    </aside>
  )
}
