'use client'
import { adminLabel } from '@/app/sys-control/translations'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import {
  MessageSquare,
  Loader2,
  Search,
  Clock,
  CheckCircle,
  Archive,
  AlertTriangle,
  User,
} from 'lucide-react'
import { Input } from '@ui-sdk/react/input'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { cn } from '@/lib/utils'
import { useFormatting } from '@/hooks/useFormatting'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'

interface Conversation {
  id: string
  subject: string
  status: string
  priority: string
  category: string | null
  lastMessageAt: string | null
  lastMessagePreview: string | null
  unreadByAdmin: boolean
  createdAt: string
  account: {
    id: string
    email: string
    fullName: string | null
  }
}

const statusTones: Record<string, BadgeTone> = {
  open: 'success',
  closed: 'neutral',
  archived: 'neutral',
}

const priorityTones: Record<string, BadgeTone> = {
  low: 'neutral',
  normal: 'info',
  high: 'warning',
  urgent: 'danger',
}

export default function AdminMessagesPage() {
  const t = useTranslations('sysControl')
  // The formatting of the screen: every conversation of the list is
  // measured from the clock of the screen. The area of the platform has no
  // company, so the language of the screen decides the words.
  const formatting = useFormatting()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const referenceTime = useListReferenceTime(conversations)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [searchDebounced, setSearchDebounced] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setSearchDebounced(search), 300)
    return () => clearTimeout(timer)
  }, [search])

  const fetchConversations = useCallback(async () => {
    try {
      const params = new URLSearchParams({ pageSize: '50' })
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (priorityFilter !== 'all') params.set('priority', priorityFilter)
      if (searchDebounced) params.set('search', searchDebounced)

      const res = await fetch(`/api/sys-control/messages?${params}`)
      if (res.ok) {
        const data = await res.json()
        setConversations(data.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch conversations:', error)
    } finally {
      setLoading(false)
    }
  }, [statusFilter, priorityFilter, searchDebounced])

  useEffect(() => {
    fetchConversations()
    const interval = setInterval(fetchConversations, 30000)
    return () => clearInterval(interval)
  }, [fetchConversations])

  const unreadCount = conversations.filter(c => c.unreadByAdmin).length

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="flex items-center gap-[8px] text-pp-2xl font-semibold text-pp-fg">
          <MessageSquare aria-hidden="true" className="size-[24px]" />
          {t('messages')}
          {unreadCount > 0 && (
            <span className="ms-[8px] inline-flex size-[24px] items-center justify-center rounded-full bg-pp-danger text-pp-xs font-bold text-pp-surface">
              {formatting.formatCount(unreadCount)}
            </span>
          )}
        </h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">{t('manageUserSupportConversations')}</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-[16px]">
        <div className="relative w-full max-w-sm">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-[10px] top-1/2 size-[16px] -translate-y-1/2 text-pp-fg-muted"
          />
          <Input
            type="text"
            aria-label={t('searchConversations')}
            placeholder={t('searchConversationsLabel')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="!ps-[36px] pe-[12px] min-h-[44px]"
          />
        </div>
        <select
          aria-label={t('statusLabel')}
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg"
        >
          <option value="all">{t('allStatus')}</option>
          <option value="open">{t('open')}</option>
          <option value="closed">{t('closed')}</option>
          <option value="archived">{t('archived')}</option>
        </select>
        <select
          aria-label={t('priority')}
          value={priorityFilter}
          onChange={e => setPriorityFilter(e.target.value)}
          className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg"
        >
          <option value="all">{t('allPriority')}</option>
          <option value="urgent">{t('urgent')}</option>
          <option value="high">{t('high')}</option>
          <option value="normal">{t('normal')}</option>
          <option value="low">{t('low')}</option>
        </select>
      </div>

      {/* Table */}
      <Card className="overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center py-[48px]">
            <Loader2 aria-hidden="true" className="size-[32px] animate-spin text-pp-fg-muted" />
          </div>
        ) : conversations.length === 0 ? (
          <p className="px-[16px] py-[48px] text-center text-pp-sm text-pp-fg-muted">
            {t('noConversationsFound')}
          </p>
        ) : (
          <div role="region" aria-label={t('conversations')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
            <thead>
              <tr className="bg-pp-surface-2">
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('conversation')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('account')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('statusLabel')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('priority')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('lastMessage')}
                </th>
              </tr>
            </thead>
            <tbody>
              {conversations.map(conv => (
                <tr
                  key={conv.id}
                  className={cn(
                    'border-b border-pp-border transition-colors last:border-b-0 hover:bg-pp-surface-2',
                    conv.unreadByAdmin && 'bg-pp-info-soft/50',
                  )}
                >
                  <td className="px-[16px]">
                    <Link href={`/sys-control/messages/${conv.id}`} className="flex min-h-[44px] flex-col justify-center">
                      <span className="flex items-center gap-[8px]">
                        <span
                          className={cn(
                            'text-pp-xs md:text-pp-sm',
                            conv.unreadByAdmin ? 'font-bold text-pp-fg' : 'font-medium text-pp-fg-soft',
                          )}
                        >
                          {conv.subject}
                        </span>
                        {conv.unreadByAdmin && (
                          <span aria-hidden="true" className="size-[8px] shrink-0 rounded-full bg-pp-info" />
                        )}
                      </span>
                      {conv.lastMessagePreview && (
                        <span className="mt-[4px] block max-w-[300px] truncate text-pp-xs text-pp-fg-muted">
                          {conv.lastMessagePreview}
                        </span>
                      )}
                    </Link>
                  </td>
                  <td className="px-[16px]">
                    <span className="flex items-center gap-[8px]">
                      <span className="flex size-[32px] shrink-0 items-center justify-center rounded-full bg-pp-surface-2">
                        <User aria-hidden="true" className="size-[16px] text-pp-fg-muted" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-pp-xs font-medium text-pp-fg md:text-pp-sm">
                          {conv.account.fullName || t('user')}
                        </span>
                        <span className="block text-pp-xs text-pp-fg-muted">
                          <bdi dir="ltr">{conv.account.email}</bdi>
                        </span>
                      </span>
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <Badge tone={statusTones[conv.status] || 'neutral'}>
                      {conv.status === 'open' ? (
                        <Clock aria-hidden="true" className="size-[12px]" />
                      ) : conv.status === 'closed' ? (
                        <CheckCircle aria-hidden="true" className="size-[12px]" />
                      ) : (
                        <Archive aria-hidden="true" className="size-[12px]" />
                      )}
                      {adminLabel(t, conv.status)}
                    </Badge>
                  </td>
                  <td className="px-[16px]">
                    <Badge tone={priorityTones[conv.priority] || 'neutral'}>
                      {conv.priority === 'urgent' && (
                        <AlertTriangle aria-hidden="true" className="size-[12px]" />
                      )}
                      {adminLabel(t, conv.priority)}
                    </Badge>
                  </td>
                  <td className="px-[16px]">
                    <span className="whitespace-nowrap text-pp-xs text-pp-fg-muted md:text-pp-sm">
                      {formatting.formatRelativeTime(
                        conv.lastMessageAt ?? conv.createdAt,
                        referenceTime,
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
    </div>
  )
}
