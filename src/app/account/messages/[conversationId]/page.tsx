'use client'

import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { Badge } from '@/components/pospay/Badge'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRealtimeData } from '@/hooks'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'
import {
  ArrowLeft,
  Send,
  Loader2,
  Clock,
  CheckCircle,
  Lock,
  Unlock,
  User,
  Headphones,
} from 'lucide-react'

interface Message {
  id: string
  senderType: string
  senderName: string | null
  content: string
  isSystemMessage: boolean
  createdAt: string
}

interface Conversation {
  id: string
  subject: string
  status: string
  priority: string
  category: string | null
  createdAt: string
}

export default function ConversationPage() {
  const t = useTranslations('account')
  const tCommon = useTranslations('common')
  const [messages, setMessages] = useState<Message[]>([])
  const referenceTime = useListReferenceTime(messages)
  // The formatting of the screen: the instant of a message is read in the
  // effective zone, and every message is measured from the clock of the
  // screen.
  const formatting = useFormatting()

  /**
   * The time of a message.
   *
   * The time of the day for a message of today, the day of the week for a
   * message of the week, and the day and the time for an older one.
   */
  const formatTime = useCallback(
    (date: string): string => {
      const reference = referenceTime ?? formatting.context.referenceTime
      const diff = reference.getTime() - new Date(date).getTime()

      if (diff < 86_400_000) return formatting.formatWallTime(date)
      if (diff < 604_800_000) {
        return `${formatting.formatWeekday(date, { style: 'short' })} ${formatting.formatWallTime(date)}`
      }
      return formatting.formatDateTime(date)
    },
    [formatting, referenceTime],
  )
  const params = useParams()
  const router = useRouter()
  const conversationId = params.conversationId as string
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [loading, setLoading] = useState(true)
  const [newMessage, setNewMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [toggling, setToggling] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const fetchConversation = useCallback(async () => {
    try {
      const res = await fetch(`/api/account/messages/${conversationId}`)
      if (res.ok) {
        const data = await res.json()
        setConversation(data.conversation)
        setMessages(data.messages)
      } else {
        router.push('/account/messages')
      }
    } catch {
      router.push('/account/messages')
    } finally {
      setLoading(false)
    }
  }, [conversationId, router])

  // Real-time updates via WebSocket
  useRealtimeData(fetchConversation, { entityType: 'account-message' })

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newMessage.trim() || sending) return

    setSending(true)
    try {
      const res = await fetch(`/api/account/messages/${conversationId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: newMessage }),
      })

      if (res.ok) {
        const msg = await res.json()
        setMessages(prev => [...prev, msg])
        setNewMessage('')
      }
    } catch {
      alert(t('messages.conversation.sendFailed'))
    } finally {
      setSending(false)
    }
  }

  const toggleConversation = async () => {
    if (!conversation) return
    setToggling(true)
    try {
      const action = conversation.status === 'closed' ? 'reopen' : 'close'
      const res = await fetch(`/api/account/messages/${conversationId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (res.ok) {
        setConversation(prev => prev ? { ...prev, status: action === 'close' ? 'closed' : 'open' } : prev)
      }
    } catch {
      alert(t('messages.thread.updateFailed'))
    } finally {
      setToggling(false)
    }
  }

  // The status and the category arrive as codes; the caption is translated,
  // and an unknown code keeps its raw value.
  const statusLabels: Record<string, string> = {
    open: t('messages.status.open'),
    closed: t('messages.status.closed'),
    archived: t('messages.status.archived'),
  }
  const categoryLabels: Record<string, string> = {
    general: t('messages.conversation.categories.general'),
    billing: t('messages.conversation.categories.billing'),
    technical: t('messages.conversation.categories.technical'),
    account: t('messages.conversation.categories.account'),
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  if (!conversation) return null

  return (
    <div className="flex h-[calc(100dvh-9rem)] min-h-80 min-w-0 flex-col rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-pp-border p-3 sm:px-4">
        <div className="flex items-center gap-3 min-w-0">
          <Button
            render={<Link href="/account/messages" />}
            aria-label={t('messages.thread.back')}
            data-variant="ghost"
            className="h-auto w-auto min-h-[44px] min-w-[44px] shrink-0 p-2 xl:min-h-[36px] xl:min-w-[36px]"
          >
            <ArrowLeft className="size-5 rtl:-scale-x-100" />
          </Button>
          <div className="min-w-0">
            <h1 className="text-pp-lg font-semibold text-pp-fg wrap-anywhere">{conversation.subject}</h1>
            <div className="flex flex-wrap items-center gap-2 text-pp-xs text-pp-fg-muted">
              <Badge tone={conversation.status === 'open' ? 'success' : 'neutral'}>
                {conversation.status === 'open' ? <Clock className="w-3 h-3" /> : <CheckCircle className="w-3 h-3" />}
                {statusLabels[conversation.status] ?? conversation.status}
              </Badge>
              {conversation.category && <span className="capitalize">| {categoryLabels[conversation.category] ?? conversation.category}</span>}
            </div>
          </div>
        </div>
        <Button
          onClick={toggleConversation}
          disabled={toggling}
          data-variant="secondary"
          pendingAnnouncement=""
          className="h-auto min-h-[44px] xl:min-h-[36px]"
        >
          {toggling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : conversation.status === 'closed' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          {conversation.status === 'closed' ? t('messages.thread.reopen') : tCommon('close')}
        </Button>
      </div>

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-pp-paper p-3 sm:p-4">
        {messages.map(msg => (
          <div
            key={msg.id}
            className={`flex ${msg.senderType === 'account' ? 'justify-end' : 'justify-start'}`}
          >
            <div className={`min-w-0 max-w-[90%] sm:max-w-[75%] ${msg.senderType === 'account' ? 'order-2' : ''}`}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-pp-xs text-pp-fg-muted wrap-anywhere">
                <div className={`size-6 shrink-0 rounded-full flex items-center justify-center ${
                  msg.senderType === 'account'
                    ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                    : 'bg-pp-info-soft text-pp-info'
                }`}>
                  {msg.senderType === 'account'
                    ? <User className="size-3.5" />
                    : <Headphones className="size-3.5" />
                  }
                </div>
                <span>
                  {msg.senderName || (msg.senderType === 'admin' ? t('messages.thread.support') : t('messages.thread.you'))}
                </span>
                <span className="account-ledger-num">
                  {formatTime(msg.createdAt)}
                </span>
              </div>
              <div className={`rounded-pp-md border border-pp-border px-3 py-2.5 ${
                msg.senderType === 'account'
                  ? 'bg-pp-accent-soft text-pp-fg'
                  : 'bg-pp-surface text-pp-fg'
              }`}>
                <p className="text-pp-sm whitespace-pre-wrap wrap-anywhere">{msg.content}</p>
              </div>
            </div>
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Message Input */}
      {conversation.status !== 'closed' ? (
        <form onSubmit={sendMessage} className="shrink-0 border-t border-pp-border p-3 sm:p-4">
          <div className="flex items-end gap-3">
            <Textarea
              value={newMessage}
              onValueChange={setNewMessage}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  sendMessage(e)
                }
              }}
              placeholder={t('messages.thread.placeholder')}
              aria-label={t('messages.thread.placeholder')}
              rows={1}
              className="account-input min-w-0 flex-1 resize-none"
            />
            <Button
              type="submit"
              data-variant="primary"
              disabled={sending || !newMessage.trim()}
              aria-label={t('messages.conversation.send')}
              className="h-auto w-auto min-h-[44px] min-w-[44px] shrink-0 p-2 xl:min-h-[38px] xl:min-w-[38px]"
            >
              {sending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
            </Button>
          </div>
        </form>
      ) : (
        <div className="shrink-0 border-t border-pp-border p-4 text-center text-pp-sm text-pp-fg-muted">
          {t('messages.thread.closedNotice')}
        </div>
      )}
    </div>
  )
}
