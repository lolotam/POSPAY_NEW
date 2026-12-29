'use client'

import { useState, useCallback } from 'react'
import { Button } from '@ui-sdk/react/button'
import Link from 'next/link'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { touchTarget } from '@/components/attendance/presentation'
import { useRealtimeData } from '@/hooks'
import { useTranslations } from 'next-intl'
import {
  Bell,
  Check,
  CheckCheck,
  Trash2,
  AlertCircle,
  Info,
  CreditCard,
  Users,
  Shield,
  Loader2,
  Settings,
  Sparkles
} from 'lucide-react'

interface Notification {
  id: string
  type: 'info' | 'warning' | 'success' | 'billing' | 'team' | 'security' | 'payment' | 'subscription' | 'salon_leave_decision'
  title: string
  message: string
  isRead: boolean
  readAt: string | null
  createdAt: string
  link?: string
  metadata?: Record<string, unknown>
}

const notificationIcons: Record<string, typeof Bell> = {
  info: Info,
  warning: AlertCircle,
  success: Check,
  billing: CreditCard,
  team: Users,
  security: Shield,
}

const notificationColors: Record<string, string> = {
  info: 'bg-pp-info-soft text-pp-info',
  warning: 'bg-pp-warning-soft text-pp-warning',
  success: 'bg-pp-success-soft text-pp-success',
  billing: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  team: 'bg-pp-info-soft text-pp-info',
  security: 'bg-pp-danger-soft text-pp-danger',
}

const notificationButtonSize = `h-auto ${touchTarget}`

export default function NotificationsPage() {
  const t = useTranslations('account')
  const tCommon = useTranslations('common')
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'unread'>('all')

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch('/api/account/notifications')
      if (res.ok) {
        const data = await res.json()
        setNotifications(data.notifications || [])
      }
    } catch (error) {
      console.error('Failed to fetch notifications:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  // Real-time updates via WebSocket
  useRealtimeData(fetchNotifications, { entityType: 'account-notification' })

  const displayNotifications = notifications

  const filteredNotifications =
    filter === 'all' ? displayNotifications : displayNotifications.filter((n) => !n.isRead)

  const unreadCount = displayNotifications.filter((n) => !n.isRead).length

  const markAsRead = async (id: string) => {
    try {
      const res = await fetch('/api/account/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationIds: [id] }),
      })
      if (res.ok) {
        setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)))
      }
    } catch (error) {
      console.error('Failed to mark as read:', error)
    }
  }

  const markAllAsRead = async () => {
    try {
      const res = await fetch('/api/account/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markAllRead: true }),
      })
      if (res.ok) {
        setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })))
      }
    } catch (error) {
      console.error('Failed to mark all as read:', error)
    }
  }

  const deleteNotification = async (id: string) => {
    try {
      const res = await fetch(`/api/account/notifications?id=${id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        setNotifications((prev) => prev.filter((n) => n.id !== id))
      }
    } catch (error) {
      console.error('Failed to delete notification:', error)
    }
  }

  const formatDate = (date: string) => {
    const d = new Date(date)
    const now = new Date()
    const diff = now.getTime() - d.getTime()

    if (diff < 60000) return t('notifications.list.time.justNow')
    if (diff < 3600000) {
      const minutes = Math.floor(diff / 60000)
      return t('notifications.list.time.minutesAgo', { count: minutes, countText: String(minutes) })
    }
    if (diff < 86400000) {
      const hours = Math.floor(diff / 3600000)
      return t('notifications.list.time.hoursAgo', { count: hours, countText: String(hours) })
    }
    if (diff < 604800000) {
      const days = Math.floor(diff / 86400000)
      return t('notifications.list.time.daysAgo', { count: days, countText: String(days) })
    }

    return d.toLocaleDateString()
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('notifications.title')}</h1>
            {unreadCount > 0 && (
              <Badge tone="accent" className="account-ledger-num">{unreadCount}</Badge>
            )}
          </div>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">
            {unreadCount > 0
              ? t('notifications.list.unreadSummary', { count: unreadCount, countText: String(unreadCount) })
              : t('notifications.list.allCaughtUp')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 && (
            <Button
              onClick={markAllAsRead}
              data-variant="secondary"
              pendingAnnouncement=""
              className={notificationButtonSize}
            >
              <CheckCheck className="w-4 h-4" />
              {t('notifications.list.markAllAsRead')}
            </Button>
          )}
          <Button className={notificationButtonSize} data-variant="ghost">
            <Settings className="w-4 h-4" />
            {t('header.settings')}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => setFilter('all')}
          aria-pressed={filter === 'all'}
          data-variant={filter === 'all' ? 'primary' : 'secondary'}
          className={notificationButtonSize}
        >
          {t('notifications.list.filters.all')}
        </Button>
        <Button
          onClick={() => setFilter('unread')}
          aria-pressed={filter === 'unread'}
          data-variant={filter === 'unread' ? 'primary' : 'secondary'}
          className={notificationButtonSize}
        >
          {t('notifications.list.filters.unread')} {unreadCount > 0 && `(${unreadCount})`}
        </Button>
      </div>

      {/* Notifications List */}
      <Card className="p-0">
        <div className="account-card-header justify-start">
          <span className="account-icon-box account-icon-box-accent"><Bell className="size-5" /></span>
          <div>
            <h2 className="text-pp-lg font-semibold">{t('notifications.list.allTitle')}</h2>
            <p className="text-pp-sm text-pp-fg-muted">
              {t('notifications.list.count', { count: filteredNotifications.length, countText: String(filteredNotifications.length) })}
            </p>
          </div>
        </div>
        {filteredNotifications.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <span className="account-icon-box mb-3"><Sparkles className="size-5" /></span>
            <p className="font-medium text-pp-fg">
              {filter === 'unread' ? t('notifications.list.emptyUnread') : t('notifications.empty')}
            </p>
            <p className="mt-1 text-pp-sm text-pp-fg-muted">
              {filter === 'unread' ? t('notifications.list.caughtUp') : t('notifications.list.emptyHint')}
            </p>
          </div>
        ) : (
          <div className="account-ledger-list">
            {filteredNotifications.map((notification) => {
              const Icon = notificationIcons[notification.type] || Bell
              const colors = notificationColors[notification.type] ?? ''

              return (
                <div
                  key={notification.id}
                  className={`account-ledger-row flex items-start gap-3 last:rounded-b-pp-lg ${!notification.isRead ? 'bg-pp-info-soft' : ''}`}
                >
                  <div className={`account-icon-box ${colors}`}>
                    <Icon className="size-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className={`min-w-0 wrap-anywhere ${!notification.isRead ? 'font-semibold text-pp-fg' : 'font-medium text-pp-fg-soft'}`}>
                            {notification.type === 'salon_leave_decision' && notification.link &&
                              /^\/c\/[a-z0-9-]+\/leave$/i.test(notification.link)
                              ? <Link className={`inline-flex items-center underline ${notificationButtonSize}`} href={notification.link}>
                                {notification.title}
                              </Link> : notification.title}
                          </p>
                          {!notification.isRead && (
                            <span className="size-2 shrink-0 rounded-full bg-pp-info" aria-hidden="true" />
                          )}
                        </div>
                        <p className="mt-1 text-pp-sm text-pp-fg-muted wrap-anywhere">{notification.message}</p>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="text-pp-xs text-pp-fg-muted account-ledger-num">{formatDate(notification.createdAt)}</span>
                        <div className="flex items-center">
                          {!notification.isRead && (
                            <Button
                              onClick={() => markAsRead(notification.id)}
                              data-variant="ghost"
                              pendingAnnouncement=""
                              className={`${notificationButtonSize} w-auto p-2`}
                              title={t('notifications.list.markAsReadTitle')}
                              aria-label={t('notifications.list.markAsReadTitle')}
                            >
                              <Check className="w-4 h-4" />
                            </Button>
                          )}
                          <Button
                            onClick={() => deleteNotification(notification.id)}
                            data-variant="ghost"
                            pendingAnnouncement=""
                            className={`${notificationButtonSize} w-auto p-2 text-pp-danger hover:bg-pp-danger-soft`}
                            title={tCommon('delete')}
                            aria-label={tCommon('delete')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </div>
  )
}
