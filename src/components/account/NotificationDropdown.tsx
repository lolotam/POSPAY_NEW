'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRealtimeData } from '@/hooks'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  Bell,
  Check,
  CheckCheck,
  AlertCircle,
  Info,
  CreditCard,
  Users,
  Shield,
  Loader2,
  ExternalLink,
} from 'lucide-react'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { useRelativeTime } from './relative-time'
import { isStaffReminderLink } from '@/lib/staff-documents/notification-copy'
import { STAFF_DOCUMENT_NOTIFICATION_TYPE } from '@/lib/staff-documents/types'

interface Notification {
  id: string
  type: string
  title: string
  message: string
  isRead: boolean
  link?: string
  createdAt: string
}

function writeBoundary(epoch: number, completion: number) {
  return `${epoch}:${completion}`
}

const notificationIcons: Record<string, typeof Bell> = {
  info: Info,
  warning: AlertCircle,
  success: Check,
  billing: CreditCard,
  team: Users,
  security: Shield,
}

const notificationColors: Record<string, { bg: string; icon: string }> = {
  info: { bg: 'bg-blue-100 dark:bg-blue-900/30', icon: 'text-blue-600 dark:text-blue-400' },
  warning: { bg: 'bg-amber-100 dark:bg-amber-900/30', icon: 'text-amber-600 dark:text-amber-400' },
  success: { bg: 'bg-green-100 dark:bg-green-900/30', icon: 'text-green-600 dark:text-green-400' },
  billing: { bg: 'bg-purple-100 dark:bg-purple-900/30', icon: 'text-purple-600 dark:text-purple-400' },
  team: { bg: 'bg-cyan-100 dark:bg-cyan-900/30', icon: 'text-cyan-600 dark:text-cyan-400' },
  security: { bg: 'bg-red-100 dark:bg-red-900/30', icon: 'text-red-600 dark:text-red-400' },
}

export function NotificationDropdown() {
  const router = useRouter()
  const t = useTranslations('account')
  const tCommon = useTranslations('common')
  const relativeTime = useRelativeTime()
  const [isOpen, setIsOpen] = useState(false)
  const [notifications, setNotifications] = useState<Notification[]>([])
  // Every row shares the screen clock until the list loads (station 2.7).
  const now = useListReferenceTime(notifications)
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [markAllPending, setMarkAllPending] = useState(false)
  const [singleReadInFlight, setSingleReadInFlight] = useState(0)
  const requestIdRef = useRef(0)
  const requestInFlightRef = useRef(false)
  const readWritesRef = useRef<Map<string, Promise<boolean>>>(new Map())
  const confirmedReadIdsRef = useRef<Set<string>>(new Set())
  const notificationsRef = useRef<Notification[]>([])
  const activeWritesRef = useRef(0)
  const writeEpochRef = useRef(0)
  const writeCompletionSeqRef = useRef(0)
  const readOrderSeqRef = useRef(0)
  const acceptedBadgeReadOrderRef = useRef(0)
  const reconciledBoundaryRef = useRef<string | null>(null)
  const correctiveBoundaryRef = useRef<string | null>(null)
  const pendingListRecoveryBoundaryRef = useRef<string | null>(null)
  const countRequestsInFlightRef = useRef(0)
  const refreshCountAfterWritesRef = useRef(false)
  const authoritativeCountInFlightRef = useRef(false)
  const listOverlappedBulkRef = useRef(false)
  const isOpenRef = useRef(false)
  const markingAllRef = useRef(false)
  const navigatingRef = useRef(false)
  const sessionRef = useRef(0)
  const selectionSeqRef = useRef(0)
  const contentRef = useRef<HTMLDivElement>(null)
  const markAllRef = useRef<HTMLButtonElement>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    notificationsRef.current = notifications
  }, [notifications])

  useEffect(() => {
    isOpenRef.current = isOpen
  }, [isOpen])

  function rememberConfirmedRead(id: string) {
    const ids = confirmedReadIdsRef.current
    ids.add(id)
    while (ids.size > 100) {
      const oldest = ids.values().next().value
      if (oldest === undefined) break
      ids.delete(oldest)
    }
  }

  // A response that starts and ends within one write epoch and completion
  // sequence is a valid snapshot, even while earlier writes are still pending.
  // Its value stays provisional until the bounded corrective count after the
  // pending writes settle.
  const acceptBadgeObservation = useCallback(
    (readOrder: number, unreadCount: number, epochAtStart: number, completionAtStart: number) => {
      if (writeEpochRef.current !== epochAtStart || writeCompletionSeqRef.current !== completionAtStart) return
      if (readOrder <= acceptedBadgeReadOrderRef.current) return
      acceptedBadgeReadOrderRef.current = readOrder
      reconciledBoundaryRef.current = writeBoundary(epochAtStart, completionAtStart)
      if (unreadCount <= 0 && markAllRef.current && document.activeElement === markAllRef.current) {
        contentRef.current?.focus()
      }
      setUnreadCount(unreadCount)
    },
    []
  )

  // Poll unread count every 30s
  const fetchUnreadCount = useCallback(async () => {
    if (!mountedRef.current) return
    const readOrder = ++readOrderSeqRef.current
    const epochAtStart = writeEpochRef.current
    const completionAtStart = writeCompletionSeqRef.current
    const writesAtStart = activeWritesRef.current
    if (writesAtStart > 0) refreshCountAfterWritesRef.current = true
    countRequestsInFlightRef.current += 1
    try {
      const res = await fetch('/api/account/notifications/count')
      if (!mountedRef.current || !res.ok) return
      const data = await res.json()
      if (!mountedRef.current) return
      if (typeof data?.unreadCount !== 'number') return
      if (activeWritesRef.current > 0) refreshCountAfterWritesRef.current = true
      acceptBadgeObservation(readOrder, data.unreadCount, epochAtStart, completionAtStart)
    } catch {
      // Silently fail
    } finally {
      countRequestsInFlightRef.current = Math.max(0, countRequestsInFlightRef.current - 1)
    }
  }, [acceptBadgeObservation])

  const scheduleCountRefresh = useCallback(() => {
    if (!mountedRef.current || activeWritesRef.current > 0 || !refreshCountAfterWritesRef.current || authoritativeCountInFlightRef.current) return
    authoritativeCountInFlightRef.current = true
    const run = async () => {
      try {
        while (mountedRef.current && activeWritesRef.current === 0 && refreshCountAfterWritesRef.current) {
          refreshCountAfterWritesRef.current = false
          const attemptBoundary = writeBoundary(writeEpochRef.current, writeCompletionSeqRef.current)
          correctiveBoundaryRef.current = attemptBoundary
          await fetchUnreadCount()
          correctiveBoundaryRef.current = null
          if (reconciledBoundaryRef.current === attemptBoundary) {
            if (pendingListRecoveryBoundaryRef.current === attemptBoundary) {
              pendingListRecoveryBoundaryRef.current = null
            }
          } else if (pendingListRecoveryBoundaryRef.current === attemptBoundary) {
            pendingListRecoveryBoundaryRef.current = null
            if (
              mountedRef.current &&
              activeWritesRef.current === 0 &&
              writeBoundary(writeEpochRef.current, writeCompletionSeqRef.current) === attemptBoundary
            ) {
              refreshCountAfterWritesRef.current = true
            }
          }
        }
      } finally {
        correctiveBoundaryRef.current = null
        authoritativeCountInFlightRef.current = false
      }
    }
    void run()
  }, [fetchUnreadCount])

  function beginWrite() {
    writeEpochRef.current += 1
    activeWritesRef.current += 1
    if (countRequestsInFlightRef.current > 0) refreshCountAfterWritesRef.current = true
    return acceptedBadgeReadOrderRef.current
  }

  function endWrite() {
    writeCompletionSeqRef.current += 1
    activeWritesRef.current = Math.max(0, activeWritesRef.current - 1)
    if (activeWritesRef.current === 0) scheduleCountRefresh()
  }

  // Real-time unread count via WebSocket
  useRealtimeData(fetchUnreadCount, { entityType: 'account-notification' })

  const fetchNotifications = useCallback(async () => {
    if (requestInFlightRef.current) return
    requestInFlightRef.current = true
    if (markingAllRef.current) listOverlappedBulkRef.current = true
    const requestId = ++requestIdRef.current
    const readOrder = ++readOrderSeqRef.current
    const epochAtStart = writeEpochRef.current
    const completionAtStart = writeCompletionSeqRef.current
    const writesAtStart = activeWritesRef.current
    const content = contentRef.current
    const active = document.activeElement
    if (
      content &&
      active instanceof HTMLElement &&
      active !== content &&
      content.contains(active) &&
      active.closest('[data-notification-list]')
    ) {
      content.focus()
    }
    setLoading(true)
    setLoadFailed(false)
    try {
      const res = await fetch('/api/account/notifications?limit=10')
      if (!res.ok) throw new Error('load-failed')
      const data = await res.json()
      if (requestId !== requestIdRef.current) return
      const nextNotifications: Notification[] = (data.notifications || []).map((notification: Notification) => (
        confirmedReadIdsRef.current.has(notification.id)
          ? { ...notification, isRead: true }
          : notification
      ))
      setNotifications(nextNotifications)
      const overlapped =
        writesAtStart > 0 ||
        activeWritesRef.current > 0 ||
        epochAtStart !== writeEpochRef.current ||
        completionAtStart !== writeCompletionSeqRef.current
      if (overlapped) {
        const boundary = writeBoundary(writeEpochRef.current, writeCompletionSeqRef.current)
        if (activeWritesRef.current > 0) {
          refreshCountAfterWritesRef.current = true
          scheduleCountRefresh()
        } else if (reconciledBoundaryRef.current !== boundary) {
          if (correctiveBoundaryRef.current === boundary) {
            pendingListRecoveryBoundaryRef.current = boundary
          } else {
            refreshCountAfterWritesRef.current = true
            scheduleCountRefresh()
          }
        }
      }
      if (typeof data?.unreadCount === 'number') {
        acceptBadgeObservation(readOrder, data.unreadCount, epochAtStart, completionAtStart)
      }
    } catch {
      if (requestId === requestIdRef.current) setLoadFailed(true)
    } finally {
      if (requestId === requestIdRef.current) {
        requestInFlightRef.current = false
        setLoading(false)
      }
    }
  }, [scheduleCountRefresh, acceptBadgeObservation])

  useEffect(() => {
    if (!isOpen) return
    navigatingRef.current = false
    fetchNotifications()
    return () => {
      isOpenRef.current = false
      sessionRef.current += 1
      requestIdRef.current += 1
      requestInFlightRef.current = false
    }
  }, [isOpen, fetchNotifications])

  const handleOpenChange = useCallback((open: boolean) => {
    sessionRef.current += 1
    if (open) navigatingRef.current = false
    setIsOpen(open)
  }, [])

  const markAsRead = (id: string): Promise<boolean> => {
    if (confirmedReadIdsRef.current.has(id)) return Promise.resolve(true)
    const existing = readWritesRef.current.get(id)
    if (existing) return existing
    if (markingAllRef.current) return Promise.resolve(false)
    const acceptedBadgeOrderAtWriteStart = beginWrite()
    setSingleReadInFlight(count => count + 1)
    const write = (async () => {
      try {
        const res = await fetch('/api/account/notifications', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notificationIds: [id] }),
        })
        if (!res.ok) return false
        rememberConfirmedRead(id)
        setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n))
        if (acceptedBadgeReadOrderRef.current === acceptedBadgeOrderAtWriteStart) {
          setUnreadCount(prev => Math.max(0, prev - 1))
        }
        return true
      } catch {
        // Silently fail
        return false
      } finally {
        readWritesRef.current.delete(id)
        setSingleReadInFlight(count => Math.max(0, count - 1))
        endWrite()
      }
    })()
    readWritesRef.current.set(id, write)
    return write
  }

  const markAllAsRead = async () => {
    if (markingAllRef.current || readWritesRef.current.size > 0 || singleReadInFlight > 0 || unreadCount <= 0) return
    if (markAllRef.current && document.activeElement === markAllRef.current) {
      contentRef.current?.focus()
    }
    const scopeIds = new Set(notificationsRef.current.map(notification => notification.id))
    listOverlappedBulkRef.current = requestInFlightRef.current
    markingAllRef.current = true
    setMarkAllPending(true)
    const acceptedBadgeOrderAtWriteStart = beginWrite()
    let refreshListAfterBulk = false
    try {
      const res = await fetch('/api/account/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markAllRead: true }),
      })
      if (!res.ok) return
      refreshListAfterBulk = listOverlappedBulkRef.current && isOpenRef.current
      listOverlappedBulkRef.current = false
      scopeIds.forEach(rememberConfirmedRead)
      setNotifications(prev => prev.map(notification => (
        scopeIds.has(notification.id) ? { ...notification, isRead: true } : notification
      )))
      if (acceptedBadgeReadOrderRef.current === acceptedBadgeOrderAtWriteStart) {
        setUnreadCount(0)
      }
    } catch {
      // Silently fail
    } finally {
      listOverlappedBulkRef.current = false
      markingAllRef.current = false
      setMarkAllPending(false)
      endWrite()
      if (refreshListAfterBulk) {
        requestIdRef.current += 1
        requestInFlightRef.current = false
        void fetchNotifications()
      }
    }
  }

  const handleNotificationClick = async (notification: Notification) => {
    const session = sessionRef.current
    const selectionId = ++selectionSeqRef.current
    if (!notification.isRead && !confirmedReadIdsRef.current.has(notification.id) && !markingAllRef.current) {
      await markAsRead(notification.id)
    }
    if (selectionId !== selectionSeqRef.current || session !== sessionRef.current) return
    if (!notification.link || !notification.link.startsWith('/')) return
    // A reminder of the staff file carries ONE approved destination: the
    // protected entry of the file of the company. Any other link is
    // refused, so a record that was tampered with opens nothing.
    if (
      notification.type === STAFF_DOCUMENT_NOTIFICATION_TYPE &&
      !isStaffReminderLink(notification.link)
    ) {
      return
    }
    if (navigatingRef.current) return
    navigatingRef.current = true
    setIsOpen(false)
    router.push(notification.link)
  }

  const handleViewAll = () => {
    if (navigatingRef.current) return
    navigatingRef.current = true
    setIsOpen(false)
    router.push('/account/notifications')
  }

  const handleRetry = () => {
    contentRef.current?.focus()
    void fetchNotifications()
  }

  const markAllDisabled = markAllPending || singleReadInFlight > 0

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        type="button"
        aria-label={t('notifications.title')}
        className="relative flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 h-auto w-auto gap-0 border-0 bg-transparent p-2 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -end-0.5 min-w-[18px] h-[18px] flex items-center justify-center px-1 text-[10px] font-bold text-white bg-red-500 rounded-full">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </PopoverTrigger>

      <PopoverContent
        ref={contentRef}
        side="bottom"
        align="end"
        sideOffset={8}
        collisionPadding={16}
        className="w-[min(24rem,calc(100vw-2rem))] max-w-[var(--available-width)] max-h-[min(32rem,var(--available-height))] bg-white dark:bg-gray-800 rounded-md shadow-xl border border-gray-200 dark:border-gray-700 z-50 p-0 gap-0 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700 shrink-0">
          <PopoverTitle render={<h3 />} className="font-semibold text-gray-900 dark:text-white">
            {t('notifications.title')}
          </PopoverTitle>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                ref={markAllRef}
                type="button"
                onClick={markAllAsRead}
                disabled={markAllDisabled}
                aria-busy={markAllPending || undefined}
                aria-disabled={markAllDisabled || undefined}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                {t('notifications.markAllRead')}
              </button>
            )}
          </div>
        </div>

        {/* Notification List */}
        <div className="min-h-0 flex-1 overflow-y-auto" data-notification-list>
          {loading ? (
            <div className="flex items-center justify-center py-8" role="status">
              <Loader2 className="w-5 h-5 animate-spin text-gray-400 dark:text-gray-500" aria-hidden="true" />
              <span className="sr-only">{tCommon('loading')}</span>
            </div>
          ) : loadFailed ? (
            <div className="py-10 px-4 text-center" role="alert">
              <AlertCircle className="w-8 h-8 text-red-400 dark:text-red-500 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm text-gray-500 dark:text-gray-400">{tCommon('errorCaptureProvider.unexpected')}</p>
              <button
                type="button"
                onClick={handleRetry}
                className="mt-3 inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-3 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
              >
                {tCommon('errorCaptureProvider.retry')}
              </button>
            </div>
          ) : notifications.length === 0 ? (
            <div className="py-10 text-center">
              <Bell className="w-8 h-8 text-gray-300 dark:text-gray-600 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('notifications.empty')}</p>
            </div>
          ) : (
            <div>
              {notifications.map(notification => {
                const Icon = notificationIcons[notification.type] || Bell
                const colors = notificationColors[notification.type] || { bg: 'bg-gray-100 dark:bg-gray-700', icon: 'text-gray-600 dark:text-gray-400' }

                return (
                  <button
                    key={notification.id}
                    type="button"
                    onClick={() => handleNotificationClick(notification)}
                    className={`w-full text-start px-4 py-3 flex items-start gap-3 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors ${
                      !notification.isRead ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                    }`}
                  >
                    <div className={`w-8 h-8 rounded flex items-center justify-center flex-shrink-0 ${colors.bg}`}>
                      <Icon className={`w-4 h-4 ${colors.icon}`} aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className={`text-sm truncate ${!notification.isRead ? 'font-semibold text-gray-900 dark:text-white' : 'font-medium text-gray-700 dark:text-gray-300'}`}>
                          {notification.title}
                        </p>
                        {!notification.isRead && (
                          <span className="w-2 h-2 bg-blue-500 rounded-full flex-shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-gray-600! dark:text-gray-300! mt-0.5 line-clamp-2">
                        {notification.message}
                      </p>
                      <p className="text-[11px] text-gray-600! dark:text-gray-300! mt-1">
                        {relativeTime(notification.createdAt, now)}
                      </p>
                    </div>
                    {notification.link && (
                      <ExternalLink className="w-3.5 h-3.5 text-gray-300 dark:text-gray-600 flex-shrink-0 mt-1 rtl:-scale-x-100" aria-hidden="true" />
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-gray-200 dark:border-gray-700 px-4 py-2.5 shrink-0">
          <button
            type="button"
            onClick={handleViewAll}
            className="w-full inline-flex items-center justify-center min-h-[44px] xl:min-h-0 text-center text-sm text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 font-medium"
          >
            {t('notifications.viewAll')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
