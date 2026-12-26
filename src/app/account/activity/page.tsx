'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import {
  Activity,
  Building2,
  CreditCard,
  Wallet,
  LogIn,
  LogOut,
  Settings,
  Shield,
  Calendar,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { PageSkeleton } from '@/components/ui/skeleton'

interface ActivityItem {
  id: string
  type: string
  action: string
  description: string
  companyName: string | null
  createdAt: string
  metadata?: Record<string, unknown>
}

const activityIcons: Record<string, typeof Activity> = {
  login: LogIn,
  logout: LogOut,
  site_created: Building2,
  site_updated: Settings,
  payment: CreditCard,
  wallet: Wallet,
  security: Shield,
}

const activityColors: Record<string, { bg: string; icon: string }> = {
  login: { bg: 'bg-pp-info-soft', icon: 'text-pp-info' },
  logout: { bg: 'bg-pp-surface-2', icon: 'text-pp-fg-soft' },
  site_created: { bg: 'bg-pp-success-soft', icon: 'text-pp-success' },
  site_updated: { bg: 'bg-pp-warning-soft', icon: 'text-pp-warning' },
  payment: { bg: 'bg-pp-accent-soft', icon: 'text-pp-accent-soft-fg' },
  wallet: { bg: 'bg-pp-success-soft', icon: 'text-pp-success' },
  security: { bg: 'bg-pp-danger-soft', icon: 'text-pp-danger' },
}

/**
 * The filters of the log. The id is the value the API filters by; the key is
 * the caption of the chip.
 */
const filters: { id: string; key: string }[] = [
  { id: 'all', key: 'all' },
  { id: 'login', key: 'logins' },
  { id: 'site_created', key: 'sites' },
  { id: 'payment', key: 'payments' },
  { id: 'wallet', key: 'wallet' },
  { id: 'security', key: 'security' },
  { id: 'site_updated', key: 'settings' },
]

const PAGE_SIZE = 20

export default function ActivityPage() {
  const t = useTranslations('account')
  const tUi = useTranslations('ui')
  const [activities, setActivities] = useState<ActivityItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [page, setPage] = useState(0)

  const fetchActivity = useCallback(async () => {
    try {
      setLoading(true)
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      })
      if (filter !== 'all') {
        params.set('type', filter)
      }
      const res = await fetch(`/api/account/activity?${params}`)
      if (res.ok) {
        const data = await res.json()
        setActivities(data.activities || [])
        setTotal(data.total || 0)
      }
    } catch (error) {
      console.error('Failed to fetch activity:', error)
    } finally {
      setLoading(false)
    }
  }, [page, filter])

  useEffect(() => {
    fetchActivity()
  }, [fetchActivity])

  // Reset to first page when filter changes
  useEffect(() => {
    setPage(0)
  }, [filter])

  const totalPages = Math.ceil(total / PAGE_SIZE)

  /** The moment of an entry; the wording around it is translated. */
  const formatDate = (date: string): string => {
    const d = new Date(date)
    const now = new Date()
    const diff = now.getTime() - d.getTime()

    if (diff < 60000) return t('common.time.justNow')
    if (diff < 3600000) {
      const minutes = Math.floor(diff / 60000)
      return t('common.time.minutesAgo', { count: minutes, countText: String(minutes) })
    }
    if (diff < 86400000) {
      const hours = Math.floor(diff / 3600000)
      return t('common.time.hoursAgo', { count: hours, countText: String(hours) })
    }
    if (diff < 604800000) {
      const days = Math.floor(diff / 86400000)
      return t('common.time.daysAgo', { count: days, countText: String(days) })
    }

    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    })
  }

  if (loading && activities.length === 0) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('activity.title')}</h1>
          <p className="text-pp-sm text-pp-fg-muted mt-1">{t('activity.subtitle')}</p>
        </div>
        <PageSkeleton layout="list" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('activity.title')}</h1>
        <p className="text-pp-sm text-pp-fg-muted mt-1">{t('activity.subtitle')}</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('activity.filtersLabel')}>
        {filters.map((f) => (
          <Button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            aria-pressed={filter === f.id}
            data-variant={filter === f.id ? 'primary' : 'secondary'}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-[34px] xl:min-w-0 px-3.5"
          >
            {t(`activity.filters.${f.key}` as Parameters<typeof t.has>[0])}
          </Button>
        ))}
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="account-card-header">
          <div className="flex items-center gap-3">
            <span className="account-icon-box account-icon-box-accent">
              <Activity className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-pp-lg font-semibold text-pp-fg">{t('activity.recentTitle')}</h2>
              <p className="text-pp-xs text-pp-fg-muted account-ledger-num">
                {t('activity.eventCount', { count: total, countText: String(total) })}
              </p>
            </div>
          </div>
        </div>

        {activities.length === 0 ? (
          <div className="p-10 text-center">
            <div className="w-12 h-12 bg-pp-surface-2 rounded-pp-lg flex items-center justify-center mx-auto mb-3 text-pp-fg-muted">
              <Activity className="w-6 h-6" />
            </div>
            <p className="text-pp-sm text-pp-fg font-medium">{t('activity.emptyTitle')}</p>
            <p className="text-pp-xs text-pp-fg-muted mt-1">
              {filter !== 'all' ? t('activity.emptyFilteredHint') : t('activity.emptyHint')}
            </p>
          </div>
        ) : (
          <div className="account-ledger-list">
            {activities.map((activity) => {
              const Icon = activityIcons[activity.type] || Activity
              const colors = activityColors[activity.type] || {
                bg: 'bg-pp-surface-2',
                icon: 'text-pp-fg-soft',
              }

              return (
                <div
                  key={activity.id}
                  className="account-ledger-row flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={`w-8 h-8 rounded-pp-md flex items-center justify-center flex-shrink-0 ${colors.bg}`}
                    >
                      <Icon className={`w-4 h-4 ${colors.icon}`} />
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium text-pp-fg break-words leading-snug">{activity.action}</p>
                      <p className="text-pp-xs text-pp-fg-muted break-words leading-relaxed mt-0.5">
                        {activity.description}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 flex-wrap ps-11 sm:ps-0">
                    {activity.companyName && (
                      <Badge tone="neutral">
                        <Building2 className="w-3 h-3" />
                        {activity.companyName}
                      </Badge>
                    )}
                    <div className="flex items-center gap-1.5 text-pp-xs text-pp-fg-muted account-ledger-num">
                      <Calendar className="w-3.5 h-3.5" />
                      {formatDate(activity.createdAt)}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="px-5 py-3 border-t border-pp-border flex items-center justify-between gap-3">
            <p className="text-pp-xs text-pp-fg-muted account-ledger-num">
              {t('activity.pageOf', { page: page + 1, totalPages })}
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                data-variant="secondary"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                aria-label={tUi('pagination.previousPage')}
                className="h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[34px] xl:min-w-[34px] p-2"
              >
                <ChevronLeft className="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                data-variant="secondary"
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                disabled={page >= totalPages - 1}
                aria-label={tUi('pagination.nextPage')}
                className="h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[34px] xl:min-w-[34px] p-2"
              >
                <ChevronRight className="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
