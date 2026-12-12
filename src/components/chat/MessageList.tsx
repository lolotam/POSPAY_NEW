'use client'

import { useRef, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { ChatMessage } from '@/lib/stores/chat-store'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useFormatting } from '@/hooks/useFormatting'

function getInitials(name: string) {
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
}

function shouldShowDateLabel(messages: ChatMessage[], index: number) {
  if (index === 0) return true
  const current = new Date(messages[index].createdAt).toDateString()
  const previous = new Date(messages[index - 1].createdAt).toDateString()
  return current !== previous
}

interface MessageListProps {
  messages: ChatMessage[]
  currentUserId: string
  loading?: boolean
  hasMore?: boolean
  onLoadMore?: () => void
}

export function MessageList({
  messages,
  currentUserId,
  loading = false,
  hasMore = false,
  onLoadMore,
}: MessageListProps) {
  const t = useTranslations('ui')
  // The formatting of the screen: the instant of a message is read in the
  // effective zone, and every message of the list is measured from the
  // clock of the screen.
  const formatting = useFormatting()

  /**
   * The time of a message: the time of the day, in the clock of the tenant.
   */
  const formatTime = (date: string) => formatting.formatWallTime(date)

  /**
   * The day of a message: today, yesterday, or the day itself.
   *
   * The day of a message is the day it falls on in the effective zone, so
   * the separator of the list and the moment of the message never disagree.
   */
  const formatDateLabel = (date: string) => {
    const day = formatting.formatDayNumber(date)
    const today = formatting.formatDayNumber(formatting.context.referenceTime)
    if (day === null || today === null) return ''
    if (day === today) return t('chat.today')
    if (day === today - 1) return t('chat.yesterday')
    return formatting.formatCivilDate(date, { style: 'long' })
  }
  const bottomRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const prevMessageCountRef = useRef(messages.length)

  // Auto-scroll to bottom on new messages (but not when loading older ones)
  useEffect(() => {
    if (messages.length > prevMessageCountRef.current) {
      const lastMsg = messages[messages.length - 1]
      // Only auto-scroll if the new message is at the end (not prepended)
      if (lastMsg && new Date(lastMsg.createdAt).getTime() > Date.now() - 5000) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
      }
    }
    prevMessageCountRef.current = messages.length
  }, [messages])

  // Scroll to bottom on initial load
  useEffect(() => {
    if (messages.length > 0 && !loading) {
      bottomRef.current?.scrollIntoView()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (messages.length === 0 && !loading) {
    return (
      <div className="flex-1 flex items-center justify-center text-pp-fg-muted text-sm">
        No messages yet. Say hello!
      </div>
    )
  }

  return (
    <div ref={containerRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-1">
      {/* Load more button */}
      {hasMore && (
        <div className="text-center py-2">
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={onLoadMore}
            disabled={loading}
            className="h-auto min-h-[44px] xl:min-h-0 text-xs"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin inline" /> : 'Load older messages'}
          </Button>
        </div>
      )}

      {messages.map((msg, index) => {
        const isOwn = msg.senderId === currentUserId
        const isSystem = msg.messageType === 'system'
        const showDate = shouldShowDateLabel(messages, index)

        // Show sender name if different from previous message sender
        const showSender = !isOwn && !isSystem && (
          index === 0 ||
          messages[index - 1].senderId !== msg.senderId ||
          messages[index - 1].messageType === 'system' ||
          shouldShowDateLabel(messages, index)
        )

        return (
          <div key={msg.id}>
            {/* Date label */}
            {showDate && (
              <div className="flex items-center justify-center py-2">
                <span className="px-3 py-0.5 bg-pp-surface-3 text-pp-fg-muted text-[11px] font-medium rounded-full">
                  {formatDateLabel(msg.createdAt)}
                </span>
              </div>
            )}

            {/* System message */}
            {isSystem ? (
              <div className="text-center py-1">
                <span className="text-[11px] text-pp-fg-muted italic">
                  {msg.content}
                </span>
              </div>
            ) : (
              <div className={`flex ${isOwn ? 'justify-end' : 'justify-start'} ${showSender ? 'mt-3' : 'mt-0.5'}`}>
                <div className={`max-w-[75%] ${isOwn ? 'items-end' : 'items-start'}`}>
                  {/* Sender name */}
                  {showSender && (
                    <div className="flex items-center gap-1.5 mb-0.5 px-1">
                      <div className="w-5 h-5 rounded-full bg-pp-surface-3 flex items-center justify-center">
                        <span className="text-[9px] font-medium text-pp-fg-soft">
                          {getInitials(msg.senderName)}
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-pp-fg-muted">
                        {msg.senderName.split(' ')[0]}
                      </span>
                    </div>
                  )}

                  {/* Message bubble */}
                  <div className={`group relative rounded-2xl px-3 py-2 ${
                    isOwn
                      ? 'bg-pp-primary text-pp-primary-fg rounded-ee-md'
                      : 'bg-pp-surface-2 text-pp-fg rounded-es-md'
                  }`}>
                    {msg.isDeleted ? (
                      <p className="text-xs italic opacity-60">Message deleted</p>
                    ) : (
                      <p className="text-sm whitespace-pre-wrap break-words">{msg.content}</p>
                    )}
                    <span className={`text-[10px] float-end ms-2 mt-1 ${
                      isOwn ? 'text-pp-primary-fg/75' : 'text-pp-fg-muted'
                    }`}>
                      {msg.isEdited && <span className="me-1">edited</span>}
                      {formatTime(msg.createdAt)}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )
      })}
      <div ref={bottomRef} />
    </div>
  )
}
