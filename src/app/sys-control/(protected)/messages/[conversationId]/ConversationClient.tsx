'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft,
  Send,
  Loader2,
  User,
  Headphones,
  Clock,
  CheckCircle,
  Lock,
  Unlock,
  Archive,
  Mail,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { Card } from '@/components/pospay/Card'
import { cn } from '@/lib/utils'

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

interface Account {
  id: string
  email: string
  fullName: string | null
}

function formatTime(date: string) {
  const d = new Date(date)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 86400000) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export default function AdminConversationPage() {
  const params = useParams()
  const router = useRouter()
  const conversationId = params.conversationId as string
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [account, setAccount] = useState<Account | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(true)
  const [newMessage, setNewMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [priority, setPriority] = useState('normal')
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const fetchConversation = useCallback(async () => {
    try {
      const res = await fetch(`/api/sys-control/messages/${conversationId}`)
      if (res.ok) {
        const data = await res.json()
        setConversation(data.conversation)
        setAccount(data.account)
        setMessages(data.messages)
        setPriority(data.conversation.priority)
      } else {
        router.push('/sys-control/messages')
      }
    } catch {
      router.push('/sys-control/messages')
    } finally {
      setLoading(false)
    }
  }, [conversationId, router])

  useEffect(() => {
    fetchConversation()
    const interval = setInterval(fetchConversation, 15000)
    return () => clearInterval(interval)
  }, [fetchConversation])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newMessage.trim() || sending) return

    setSending(true)
    try {
      const res = await fetch(`/api/sys-control/messages/${conversationId}`, {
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
      alert('Failed to send reply')
    } finally {
      setSending(false)
    }
  }

  const updateConversation = async (action: string) => {
    try {
      await fetch(`/api/sys-control/messages/${conversationId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      fetchConversation()
    } catch {
      alert('Failed to update conversation')
    }
  }

  const updatePriority = async (newPriority: string) => {
    setPriority(newPriority)
    try {
      await fetch(`/api/sys-control/messages/${conversationId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority: newPriority }),
      })
    } catch {
      alert('Failed to update priority')
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-[96px]">
        <Loader2 aria-hidden="true" className="size-[32px] animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  if (!conversation) return null

  return (
    <div className="grid grid-cols-1 gap-[24px] xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
      {/* Main Chat Area */}
      <div className="flex h-[calc(100dvh-12rem)] min-h-[420px] min-w-0 flex-col overflow-hidden rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-[12px] border-b border-pp-border px-[16px] py-[12px]">
          <div className="flex min-w-0 items-center gap-[12px]">
            <Link
              href="/sys-control/messages"
              aria-label="Back to messages"
              className="flex size-[44px] shrink-0 items-center justify-center rounded-pp-md transition-colors hover:bg-pp-surface-2 xl:size-[36px]"
            >
              <ArrowLeft aria-hidden="true" className="size-[20px] text-pp-fg-muted rtl:-scale-x-100" />
            </Link>
            <div className="min-w-0">
              <h2 className="break-words text-pp-lg font-semibold text-pp-fg">{conversation.subject}</h2>
              <div className="flex min-w-0 items-center gap-[8px] text-pp-xs text-pp-fg-muted">
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-[4px]',
                    conversation.status === 'open' ? 'text-pp-success' : 'text-pp-fg-muted',
                  )}
                >
                  {conversation.status === 'open' ? (
                    <Clock aria-hidden="true" className="size-[12px]" />
                  ) : (
                    <CheckCircle aria-hidden="true" className="size-[12px]" />
                  )}
                  {conversation.status}
                </span>
                {conversation.category && (
                  <span className="min-w-0 truncate capitalize">| {conversation.category}</span>
                )}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-[8px]">
            {conversation.status === 'open' && (
              <Button
                data-variant="secondary"
                data-size="sm"
                className="min-h-[44px] xl:min-h-0"
                onClick={() => { void updateConversation('close') }}
              >
                <Lock aria-hidden="true" className="size-[14px]" />
                Close
              </Button>
            )}
            {conversation.status === 'closed' && (
              <>
                <Button
                  data-variant="primary"
                  data-size="sm"
                  className="min-h-[44px] xl:min-h-0"
                  onClick={() => { void updateConversation('reopen') }}
                >
                  <Unlock aria-hidden="true" className="size-[14px]" />
                  Reopen
                </Button>
                <Button
                  data-variant="secondary"
                  data-size="sm"
                  className="min-h-[44px] xl:min-h-0"
                  onClick={() => { void updateConversation('archive') }}
                >
                  <Archive aria-hidden="true" className="size-[14px]" />
                  Archive
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Messages */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-pp-bg p-[16px]">
          <div className="space-y-[16px]">
            {messages.map(msg => (
              <div
                key={msg.id}
                className={cn('flex', msg.senderType === 'admin' ? 'justify-end' : 'justify-start')}
              >
                <div className="max-w-[75%] min-w-0">
                  <div className="mb-[4px] flex items-center gap-[8px]">
                    <span
                      className={cn(
                        'flex size-[24px] shrink-0 items-center justify-center rounded-full',
                        msg.senderType === 'admin' ? 'bg-pp-accent-soft' : 'bg-pp-surface-3',
                      )}
                    >
                      {msg.senderType === 'admin' ? (
                        <Headphones aria-hidden="true" className="size-[14px] text-pp-accent-soft-fg" />
                      ) : (
                        <User aria-hidden="true" className="size-[14px] text-pp-fg-muted" />
                      )}
                    </span>
                    <span className="text-pp-xs text-pp-fg-muted">
                      {msg.senderName || (msg.senderType === 'admin' ? 'Support' : 'User')}
                    </span>
                    <span className="text-pp-2xs text-pp-fg-muted">{formatTime(msg.createdAt)}</span>
                  </div>
                  <div
                    className={cn(
                      'rounded-pp-md px-[16px] py-[10px]',
                      msg.senderType === 'admin'
                        ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                        : 'bg-pp-surface-2 text-pp-fg',
                    )}
                  >
                    <p className="whitespace-pre-wrap text-pp-sm">{msg.content}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div ref={messagesEndRef} />
        </div>

        {/* Reply */}
        <form onSubmit={sendReply} className="border-t border-pp-border bg-pp-surface p-[16px]">
          <div className="flex items-end gap-[12px]">
            <Textarea
              aria-label="Type your reply..."
              value={newMessage}
              onChange={e => setNewMessage(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  sendReply(e)
                }
              }}
              placeholder="Type your reply..."
              rows={1}
              className="min-h-[44px] min-w-0 flex-1 resize-none"
            />
            <Button
              type="submit"
              data-variant="primary"
              aria-label="Send reply"
              className="min-h-[44px] min-w-[44px] shrink-0 xl:min-h-0 xl:min-w-0"
              disabled={sending || !newMessage.trim()}
            >
              {sending ? (
                <Loader2 aria-hidden="true" className="size-[20px] animate-spin" />
              ) : (
                <Send aria-hidden="true" className="size-[20px]" />
              )}
            </Button>
          </div>
        </form>
      </div>

      {/* Sidebar */}
      <div className="min-w-0 space-y-[16px]">
        {/* Account Info */}
        {account && (
          <Card>
            <h3 className="mb-[12px] text-pp-sm font-semibold text-pp-fg">Account</h3>
            <div className="space-y-[8px]">
              <div className="flex items-center gap-[8px]">
                <User aria-hidden="true" className="size-[16px] text-pp-fg-muted" />
                <span className="text-pp-sm text-pp-fg">{account.fullName || 'User'}</span>
              </div>
              <div className="flex items-center gap-[8px]">
                <Mail aria-hidden="true" className="size-[16px] shrink-0 text-pp-fg-muted" />
                <span className="min-w-0 break-all text-pp-sm text-pp-fg-soft">
                  <bdi dir="ltr">{account.email}</bdi>
                </span>
              </div>
            </div>
          </Card>
        )}

        {/* Conversation Details */}
        <Card>
          <h3 className="mb-[12px] text-pp-sm font-semibold text-pp-fg">Details</h3>
          <div className="space-y-[12px]">
            <div>
              <label
                htmlFor="conversation-priority"
                className="mb-[4px] block text-pp-xs text-pp-fg-muted"
              >
                Priority
              </label>
              <select
                id="conversation-priority"
                value={priority}
                onChange={e => updatePriority(e.target.value)}
                className="min-h-[44px] w-full rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg xl:min-h-0"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <div>
              <span className="mb-[4px] block text-pp-xs text-pp-fg-muted">Category</span>
              <p className="text-pp-sm capitalize text-pp-fg">{conversation.category || 'General'}</p>
            </div>
            <div>
              <span className="mb-[4px] block text-pp-xs text-pp-fg-muted">Created</span>
              <p className="text-pp-sm text-pp-fg">{new Date(conversation.createdAt).toLocaleString()}</p>
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
