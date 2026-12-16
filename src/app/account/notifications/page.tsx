'use client'

import { useState, useCallback } from 'react'
import { Button } from '@ui-sdk/react/button'
import Link from 'next/link'
import { button, touchTarget } from '@/components/attendance/presentation'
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

const notificationColors: Record<string, { bg: string; icon: string; border: string }> = {
  info: { bg: 'bg-blue-100 dark:bg-blue-900/30', icon: 'text-blue-600 dark:text-blue-400', border: 'border-blue-200 dark:border-blue-700' },
  warning: { bg: 'bg-amber-100 dark:bg-amber-900/30', icon: 'text-amber-600 dark:text-amber-400', border: 'border-amber-200 dark:border-amber-700' },
  success: { bg: 'bg-green-100 dark:bg-green-900/30', icon: 'text-green-600 dark:text-green-400', border: 'border-green-200 dark:border-green-700' },
  billing: { bg: 'bg-purple-100 dark:bg-purple-900/30', icon: 'text-purple-600 dark:text-purple-400', border: 'border-purple-200 dark:border-purple-700' },
  team: { bg: 'bg-cyan-100 dark:bg-cyan-900/30', icon: 'text-cyan-600 dark:text-cyan-400', border: 'border-cyan-200 dark:border-cyan-700' },
  security: { bg: 'bg-red-100 dark:bg-red-900/30', icon: 'text-red-600 dark:text-red-400', border: 'border-red-200 dark:border-red-700' },
}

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
        <Loader2 className="w-8 h-8 animate-spin text-gray-400 dark:text-gray-500" />
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('notifications.title')}</h1>
            {unreadCount > 0 && (
              <span className="inline-flex items-center justify-center w-6 h-6 text-xs font-bold text-white bg-blue-500 rounded-full">
                {unreadCount}
              </span>
            )}
          </div>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            {unreadCount > 0
              ? t('notifications.list.unreadSummary', { count: unreadCount, countText: String(unreadCount) })
              : t('notifications.list.allCaughtUp')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {unreadCount > 0 && (
            <Button
              onClick={markAllAsRead}
              className={button + " inline-flex items-center gap-2 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"}
            >
              <CheckCheck className="w-4 h-4" />
              {t('notifications.list.markAllAsRead')}
            </Button>
          )}
          <Button className={button + " inline-flex items-center gap-2 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"}>
            <Settings className="w-4 h-4" />
            {t('header.settings')}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => setFilter('all')}
          className={`${button} text-sm font-medium rounded-md transition-all ${
            filter === 'all'
              ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900 shadow-lg'
              : 'bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700'
          }`}
        >
          {t('notifications.list.filters.all')}
        </Button>
        <Button
          onClick={() => setFilter('unread')}
          className={`${button} text-sm font-medium rounded-md transition-all ${
            filter === 'unread'
              ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900 shadow-lg'
              : 'bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700'
          }`}
        >
          {t('notifications.list.filters.unread')} {unreadCount > 0 && `(${unreadCount})`}
        </Button>
      </div>

      {/* Notifications List */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/30 rounded-md flex items-center justify-center">
            <Bell className="w-5 h-5 text-purple-600 dark:text-purple-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('notifications.list.allTitle')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('notifications.list.count', { count: filteredNotifications.length, countText: String(filteredNotifications.length) })}
            </p>
          </div>
        </div>
        {filteredNotifications.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-16 h-16 bg-gradient-to-br from-gray-100 to-gray-200 dark:from-gray-700 dark:to-gray-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Sparkles className="w-8 h-8 text-gray-400 dark:text-gray-500" />
            </div>
            <p className="text-gray-500 dark:text-gray-400 font-medium">
              {filter === 'unread' ? t('notifications.list.emptyUnread') : t('notifications.empty')}
            </p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">
              {filter === 'unread' ? t('notifications.list.caughtUp') : t('notifications.list.emptyHint')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {filteredNotifications.map((notification) => {
              const Icon = notificationIcons[notification.type] || Bell
              const colors = notificationColors[notification.type] || { bg: 'bg-gray-100 dark:bg-gray-700', icon: 'text-gray-600 dark:text-gray-400', border: 'border-gray-200 dark:border-gray-700' }

              return (
                <div
                  key={notification.id}
                  className={`px-6 py-5 flex items-start gap-4 transition-colors ${
                    !notification.isRead ? 'bg-blue-50/50 dark:bg-blue-900/20' : 'hover:bg-gray-50 dark:hover:bg-gray-700'
                  }`}
                >
                  <div className={`w-12 h-12 rounded-md flex items-center justify-center flex-shrink-0 ${colors.bg}`}>
                    <Icon className={`w-6 h-6 ${colors.icon}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className={`font-medium ${!notification.isRead ? 'text-gray-900 dark:text-white' : 'text-gray-700 dark:text-gray-300'}`}>
                            {notification.type === 'salon_leave_decision' && notification.link &&
                              /^\/c\/[a-z0-9-]+\/leave$/i.test(notification.link)
                              ? <Link className={touchTarget + ' inline-flex items-center underline'} href={notification.link}>
                                {notification.title}
                              </Link> : notification.title}
                          </p>
                          {!notification.isRead && (
                            <span className="w-2 h-2 bg-blue-500 rounded-full flex-shrink-0"></span>
                          )}
                        </div>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{notification.message}</p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="text-sm text-gray-400 dark:text-gray-500">{formatDate(notification.createdAt)}</span>
                        <div className="flex items-center">
                          {!notification.isRead && (
                            <Button
                              onClick={() => markAsRead(notification.id)}
                              className={touchTarget + " p-2 inline-flex items-center justify-center text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"}
                              title={t('notifications.list.markAsReadTitle')}
                              aria-label={t('notifications.list.markAsReadTitle')}
                            >
                              <Check className="w-4 h-4" />
                            </Button>
                          )}
                          <Button
                            onClick={() => deleteNotification(notification.id)}
                            className={touchTarget + " p-2 inline-flex items-center justify-center text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 rounded transition-colors"}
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
      </div>
    </div>
  )
}
