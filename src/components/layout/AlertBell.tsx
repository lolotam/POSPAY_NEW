'use client'

import { useState, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Bell, AlertTriangle, Sparkles, AlertCircle, Lightbulb, X, ExternalLink } from 'lucide-react'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { useRealtimeData, type RealtimeRefreshContext } from '@/hooks'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { usePanelAlign } from '@/lib/ui/use-panel-align'
import { sharedRead } from '@/lib/client/shared-read'
import { cn } from '@/lib/utils'
import Link from 'next/link'

interface AIAlert {
  id: string
  type: 'anomaly' | 'insight' | 'error' | 'suggestion'
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  message: string
  entityType: string | null
  entityId: string | null
  metadata: Record<string, unknown> | null
  readAt: string | null
  dismissedAt: string | null
  createdAt: string
}

const typeConfig = {
  anomaly: { icon: AlertTriangle, color: 'text-amber-500' },
  insight: { icon: Sparkles, color: 'text-purple-500' },
  error: { icon: AlertCircle, color: 'text-red-500' },
  suggestion: { icon: Lightbulb, color: 'text-blue-500' },
}

const severityColors = {
  low: 'border-s-gray-300',
  medium: 'border-s-amber-400',
  high: 'border-s-orange-500',
  critical: 'border-s-red-500',
}

interface AlertBellProps {
  /** Extra classes for the trigger, so a shell can size it. */
  className?: string
  /**
   * The alignment of the panel. The legacy panel hugs the physical right, and
   * the shell panel follows the reading direction.
   */
  variant?: 'legacy' | 'shell'
  /**
   * Where the panel opens. A trigger near the bottom of the screen opens it
   * upward, into the space that is free.
   */
  panelSide?: 'down' | 'up'
  /** Extra classes for the panel, so a shell can size it. */
  panelClassName?: string
  /** Controlled open state, so a shell can close open panels before a modal. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChangeComplete?: (open: boolean) => void
  /** The translated name of the bell; English by default. */
  label?: string
}

function isPlainLeftClick(event: React.MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  )
}

export function AlertBell({
  className = '',
  variant = 'legacy',
  panelSide = 'down',
  panelClassName = '',
  open: controlledOpen,
  onOpenChange,
  onOpenChangeComplete,
  label,
}: AlertBellProps) {
  const t = useTranslations('layout')
  const resolvedLabel = label ?? t('alertBell.title')
  const { tenantSlug, userId, tenantId } = useCompany()
  const router = useRouter()
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : internalOpen
  const pendingHrefRef = useRef<string | null>(null)
  const align = usePanelAlign(variant, 'right', 'start')
  const [alerts, setAlerts] = useState<AIAlert[]>([])
  const [unreadCount, setUnreadCount] = useState(0)

  // The bell is mounted more than once in the shell, and every bell reads
  // the same alerts: the shared read asks the server once for all of them.
  const fetchAlerts = useCallback(async (context?: RealtimeRefreshContext) => {
    const result = await sharedRead<AIAlert[] | { data?: AIAlert[]; unreadCount?: number }>(
      { userId, tenantId },
      '/api/ai/alerts?all=true&unread=false',
      { fresh: context?.fresh, since: context?.since },
    )
    if (!result.ok || !result.data) return

    const body = result.data
    const alertList = (Array.isArray(body) ? body : body.data || [])
      // Filter out system audit findings from the bell
      .filter((a: AIAlert) => !a.metadata || !a.metadata.auditId)
    setAlerts(alertList.slice(0, 10))
    // Count unread
    const unread = alertList.filter((a: AIAlert) => !a.readAt).length
    const reported = Array.isArray(body) ? undefined : body.unreadCount
    setUnreadCount(typeof reported === 'number' ? Math.min(reported, alertList.length) : unread)
  }, [userId, tenantId])

  useRealtimeData(fetchAlerts, { entityType: 'ai-alert' })

  const markAsRead = useCallback(async (id: string) => {
    try {
      await fetch('/api/ai/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'read' }),
      })
      setAlerts(prev => prev.map(a => a.id === id ? { ...a, readAt: new Date().toISOString() } : a))
      setUnreadCount(prev => Math.max(0, prev - 1))
    } catch {
      // Silently fail
    }
  }, [])

  const dismissAlert = useCallback(async (id: string) => {
    try {
      await fetch('/api/ai/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'dismiss' }),
      })
      setAlerts(prev => prev.filter(a => a.id !== id))
      setUnreadCount(prev => Math.max(0, prev - 1))
    } catch {
      // Silently fail
    }
  }, [])

  // The popover owns the dismissal now: an outside press and Escape close it.
  const handleOpenChange = useCallback((next: boolean) => {
    if (!isControlled) setInternalOpen(next)
    onOpenChange?.(next)
    // Opening the bell marks every unread alert as read.
    if (!next || unreadCount === 0) return
    alerts.filter(a => !a.readAt).forEach(a => markAsRead(a.id))
  }, [alerts, isControlled, markAsRead, onOpenChange, unreadCount])

  const handleOpenChangeComplete = useCallback((next: boolean) => {
    if (!next && pendingHrefRef.current) {
      const href = pendingHrefRef.current
      pendingHrefRef.current = null
      router.push(href)
    }
    onOpenChangeComplete?.(next)
  }, [onOpenChangeComplete, router])

  const handleLinkClick = useCallback((event: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!isPlainLeftClick(event)) {
      handleOpenChange(false)
      return
    }
    event.preventDefault()
    if (isOpen) {
      pendingHrefRef.current = href
      handleOpenChange(false)
    } else {
      router.push(href)
    }
  }, [handleOpenChange, isOpen, router])

  function formatRelative(dateStr: string): string {
    const d = new Date(dateStr)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    const mins = Math.floor(diff / 60000)
    if (mins < 1) return t('alertBell.justNow')
    if (mins < 60) return t('alertBell.minutesAgo', { count: mins })
    const hours = Math.floor(mins / 60)
    if (hours < 24) return t('alertBell.hoursAgo', { count: hours })
    const days = Math.floor(hours / 24)
    return t('alertBell.daysAgo', { count: days })
  }

  function getEntityLink(alert: AIAlert): string | null {
    if (!alert.entityType || !alert.entityId) return null
    const base = `/c/${tenantSlug}`
    switch (alert.entityType) {
      case 'sale': return `${base}/sales/${alert.entityId}`
      case 'work_order': return `${base}/work-orders/${alert.entityId}`
      case 'item': return `${base}/items`
      case 'stock_movement': return `${base}/stock-movements`
      case 'refund': return `${base}/sales/${alert.entityId}`
      case 'purchase': return `${base}/purchases/${alert.entityId}`
      case 'price_change': return `${base}/items`
      default: return null
    }
  }

  return (
    <Popover
      open={isOpen}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={handleOpenChangeComplete}
    >
      <PopoverTrigger
        className={cn(
          'p-1.5 rounded-md transition-colors relative h-auto border-0 bg-transparent',
          className,
        )}
        style={{ color: 'var(--sidebar-text-muted)' }}
        onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--sidebar-hover-bg)'}
        onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
        title={resolvedLabel}
        aria-label={resolvedLabel}
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -end-0.5 w-4 h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </PopoverTrigger>

      <PopoverContent
        // The legacy panel opened downward at the physical right. The shell
        // panel follows the reading direction and opens into the free space
        // of the screen.
        side={panelSide === 'up' ? 'top' : 'bottom'}
        align={align}
        sideOffset={4}
        className={cn(
          'w-80 sm:w-96 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded shadow-lg max-h-[min(480px,var(--available-height))] flex flex-col p-0 gap-0 max-w-[var(--available-width)] overflow-hidden',
          panelClassName,
        )}
      >
        <div className="px-3 py-2.5 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Sparkles size={14} className="text-purple-500" />
            <PopoverTitle
              render={<span />}
              className="text-sm font-medium text-gray-900 dark:text-white"
            >
              {t('alertBell.title')}
            </PopoverTitle>
          </div>
          <Link
            href={`/c/${tenantSlug}/settings/ai-logs`}
            onClick={(e) => handleLinkClick(e, `/c/${tenantSlug}/settings/ai-logs`)}
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
          >
            {t('alertBell.viewAllLogs')}
          </Link>
        </div>

        <div className="flex-1 overflow-y-auto">
          {alerts.length === 0 ? (
            <div className="p-6 text-center text-sm text-gray-400">
              {t('alertBell.empty')}
            </div>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-700">
              {alerts.map(alert => {
                const config = typeConfig[alert.type]
                const TypeIcon = config.icon
                const link = getEntityLink(alert)

                return (
                  <div
                    key={alert.id}
                    className={`px-3 py-2.5 border-s-2 ${severityColors[alert.severity]} ${!alert.readAt ? 'bg-blue-50/50 dark:bg-blue-900/10' : ''}`}
                  >
                    <div className="flex items-start gap-2">
                      <TypeIcon size={15} className={`mt-0.5 flex-shrink-0 ${config.color}`} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900 dark:text-white leading-snug">
                          {alert.title}
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs text-gray-400">{formatRelative(alert.createdAt)}</span>
                          {link && (
                            <Link
                              href={link}
                              onClick={(e) => handleLinkClick(e, link)}
                              className="text-xs text-blue-500 hover:underline flex items-center gap-0.5"
                            >
                              {t('alertBell.view')} <ExternalLink size={10} />
                            </Link>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => dismissAlert(alert.id)}
                        aria-label={t('alertBell.dismiss')}
                        className="p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
