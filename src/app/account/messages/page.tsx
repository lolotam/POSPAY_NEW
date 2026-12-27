'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import {
  MessageSquare,
  Plus,
  Loader2,
  Clock,
  CheckCircle,
  Archive,
  AlertCircle,
} from 'lucide-react'
import { NewConversationModal } from '@/components/account/NewConversationModal'
import { useRelativeTime } from '@/components/account/relative-time'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'

interface Conversation {
  id: string
  subject: string
  status: string
  priority: string
  category: string | null
  lastMessageAt: string | null
  lastMessagePreview: string | null
  unreadByAccount: boolean
  createdAt: string
}

const statusIcons: Record<string, typeof Clock> = {
  open: Clock,
  closed: CheckCircle,
  archived: Archive,
}

const priorityColors: Record<string, string> = {
  low: 'text-pp-fg-muted',
  normal: 'text-pp-info',
  high: 'text-pp-warning',
  urgent: 'text-pp-danger',
}

export default function MessagesPage() {
  const t = useTranslations('account')
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'open' | 'closed'>('all')
  const [showNewModal, setShowNewModal] = useState(false)

  const fetchConversations = useCallback(async () => {
    try {
      const params = new URLSearchParams({ pageSize: '50' })
      if (filter !== 'all') params.set('status', filter)
      const res = await fetch(`/api/account/messages?${params}`)
      if (res.ok) {
        const data = await res.json()
        setConversations(data.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch conversations:', error)
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    fetchConversations()
  }, [fetchConversations])

  const unreadCount = conversations.filter(c => c.unreadByAccount).length

  // The relative time of a conversation is read through the shared layer:
  // the ladder is the one the account always used, and every row of the
  // list is measured from the clock of the screen.
  const formatRelativeTime = useRelativeTime()
  const referenceTime = useListReferenceTime(conversations)

  // The status, the category and the priority arrive as codes; the caption is
  // translated, and an unknown code keeps its raw value.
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
  const priorityLabels: Record<string, string> = {
    low: t('messages.conversation.priorities.low'),
    normal: t('messages.conversation.priorities.normal'),
    high: t('messages.conversation.priorities.high'),
    urgent: t('messages.conversation.priorities.urgent'),
  }
  const filterLabels: Record<'all' | 'open' | 'closed', string> = {
    all: t('messages.list.filters.all'),
    open: t('messages.list.filters.open'),
    closed: t('messages.list.filters.closed'),
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('messages.title')}</h1>
            {unreadCount > 0 && (
              <Badge tone="accent" className="account-ledger-num">{unreadCount}</Badge>
            )}
          </div>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">
            {t('messages.list.subtitle')}
          </p>
        </div>
        <Button
          onClick={() => setShowNewModal(true)}
          data-variant="primary"
          className="h-auto min-h-[44px] xl:min-h-[36px]"
        >
          <Plus className="w-4 h-4" />
          {t('messages.newMessage')}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        {(['all', 'open', 'closed'] as const).map((status) => (
          <Button
            key={status}
            onClick={() => setFilter(status)}
            aria-pressed={filter === status}
            data-variant={filter === status ? 'primary' : 'secondary'}
            className="h-auto min-h-[44px] xl:min-h-[36px]"
          >
            {filterLabels[status]}
          </Button>
        ))}
      </div>

      {/* Conversations List */}
      <Card className="p-0">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <MessageSquare className="mx-auto mb-3 size-8 text-pp-fg-muted" />
            <p className="font-medium text-pp-fg">{t('messages.list.emptyTitle')}</p>
            <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('messages.list.emptyHint')}</p>
          </div>
        ) : (
          <div className="account-ledger-list">
            {conversations.map(conv => {
              const StatusIcon = statusIcons[conv.status] || AlertCircle
              return (
                <Link
                  key={conv.id}
                  href={`/account/messages/${conv.id}`}
                  className={`account-card-link account-ledger-row block first:rounded-t-pp-lg last:rounded-b-pp-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pp-ring ${
                    conv.unreadByAccount ? 'bg-pp-info-soft' : ''
                  }`}
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className={`text-pp-sm wrap-anywhere ${conv.unreadByAccount ? 'font-semibold text-pp-fg' : 'font-medium text-pp-fg-soft'}`}>
                          {conv.subject}
                        </p>
                        {conv.unreadByAccount && (
                          <span className="size-2 shrink-0 rounded-full bg-pp-info" aria-hidden="true" />
                        )}
                      </div>
                      {conv.lastMessagePreview && (
                        <p className="mt-1 truncate text-pp-xs text-pp-fg-muted">
                          {conv.lastMessagePreview}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Badge tone={conv.status === 'open' ? 'success' : 'neutral'}>
                          <StatusIcon className="w-3 h-3" />
                          {statusLabels[conv.status] ?? conv.status}
                        </Badge>
                        {conv.category && (
                          <span className="text-pp-xs text-pp-fg-muted capitalize">{categoryLabels[conv.category] ?? conv.category}</span>
                        )}
                        {conv.priority !== 'normal' && (
                          <span className={`text-xs font-medium capitalize ${priorityColors[conv.priority] || ''}`}>
                            {priorityLabels[conv.priority] ?? conv.priority}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="text-pp-xs text-pp-fg-muted account-ledger-num">
                      {formatRelativeTime(conv.lastMessageAt || conv.createdAt, referenceTime)}
                    </span>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </Card>

      <NewConversationModal
        isOpen={showNewModal}
        onClose={() => setShowNewModal(false)}
        onCreated={() => {
          setShowNewModal(false)
          fetchConversations()
        }}
      />
    </div>
  )
}
