'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { useAttendanceNavigation } from '@/components/attendance/navigation'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { NoShowAttention } from '@/components/appointments/NoShowAttention'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { useRealtimeData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { useMyScope } from '@/hooks/useMyScope'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { AlertTriangle, Clock } from 'lucide-react'
import { AIInsightsWidget } from '@/components/dashboard/AIInsightsWidget'

interface ExpiringItem {
  id: string
  name: string
  expiryDate: string
  sku: string | null
  currentStock: string
}

function ExpiringItemsWidget() {
  const t = useTranslations('workspace.dashboard.expiring')
  const [items, setItems] = useState<ExpiringItem[]>([])
  const [loading, setLoading] = useState(true)
  const params = useParams()
  const { context, formatCivilDate, formatCount, formatDayNumber } = useFormatting()
  const slug = params.slug as string

  const fetchExpiringItems = useCallback(async () => {
    try {
      const today = new Date()
      const sevenDaysLater = new Date(today)
      sevenDaysLater.setDate(today.getDate() + 7)
      const expiringBefore = sevenDaysLater.toISOString().split('T')[0]

      const res = await fetch(`/api/items?expiringBefore=${expiringBefore}&pageSize=10`)
      if (res.ok) {
        const result = await res.json()
        const data = result.data || result
        setItems(data)
      }
    } catch (error) {
      console.error('Error fetching expiring items:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchExpiringItems()
  }, [fetchExpiringItems])

  useRealtimeData(fetchExpiringItems, { entityType: 'item', refreshOnMount: false })

  const today = formatDayNumber(context.referenceTime)

  function getDaysLabel(days: number): string {
    if (days === 0) return t('today')
    const count = Math.abs(days)
    return t(days < 0 ? 'overdue' : 'remaining', { count, days: formatCount(count) })
  }

  if (loading) {
    return (
      <div className="bg-pp-surface rounded-pp-lg border border-pp-border p-4 min-w-0">
        <div className="flex items-center gap-2 mb-3">
          <AlertTriangle size={18} className="text-pp-warning" />
          <h3 className="font-semibold text-pp-fg">{t('title')}</h3>
        </div>
        <div className="text-sm text-pp-fg-muted">{t('loading')}</div>
      </div>
    )
  }

  return (
    <div className="bg-pp-surface rounded-pp-lg border border-pp-border p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle size={18} className="text-pp-warning shrink-0" />
          <h3 className="font-semibold text-pp-fg">{t('title')}</h3>
          {items.length > 0 && (
            <span className="text-xs bg-pp-warning-soft text-pp-warning px-1.5 py-0.5 rounded-full tabular-nums">
              {formatCount(items.length)}
            </span>
          )}
        </div>
        <a
          href={`/c/${slug}/items?filter=expiring`}
          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-pp-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring rounded-pp-sm"
        >
          {t('viewAll')}
        </a>
      </div>

      {items.length === 0 ? (
        <div className="text-center py-6">
          <Clock size={32} className="mx-auto text-pp-fg-muted mb-2" />
          <p className="text-sm text-pp-fg-muted">{t('empty')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map(item => {
            const expiresOn = formatDayNumber(item.expiryDate)
            const days = expiresOn === null || today === null ? null : expiresOn - today
            const isUrgent = days !== null && days < 3
            const colorClass = isUrgent
              ? 'text-pp-danger bg-pp-danger-soft'
              : 'text-pp-warning bg-pp-warning-soft'

            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 py-2 px-3 rounded-pp-md hover:bg-pp-surface-2 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-pp-fg wrap-anywhere">
                    {item.name}
                  </div>
                  {item.sku && (
                    <div className="text-xs text-pp-fg-muted wrap-anywhere">
                      <bdi dir="ltr">{item.sku}</bdi>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 sm:gap-3 ms-2 sm:ms-3 shrink-0">
                  <div className="text-xs text-pp-fg-muted tabular-nums">
                    <bdi>{formatCivilDate(item.expiryDate)}</bdi>
                  </div>
                  {days !== null && (
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${colorClass}`}>
                      {getDaysLabel(days)}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function DashboardPage() {
  const attendance = useTranslations('staff.attendance')
  const router = useRouter()
  const params = useParams()
  const { data: session } = useSession()
  const company = useCompanyOptional()
  const slug = params.slug as string
  const role = session?.user?.role
  const businessType = company?.businessType || session?.user?.businessType

  // The workspace blocks and the AI insights read company-only routes, so they
  // are mounted only once the person is known to be at company level: a
  // branch-limited person never starts a request the server refuses, and
  // nothing is mounted while the scope is still being read (station 1.9c, part
  // C, R-C3). The rest of the dashboard stays as it is.
  const { scope } = useMyScope({
    userId: session?.user?.id,
    tenantId: session?.user?.tenantId,
    tenantSlug: session?.user?.tenantSlug ?? slug,
  })
  const isCompany = scope?.mode === 'company'
  const {
    loading: permissionsLoading,
    stale: permissionsStale,
    hasPermission,
  } = useEffectivePermissions()
  const canViewNoShowAttention =
    !!scope &&
    !permissionsLoading &&
    !permissionsStale &&
    hasPermission('manageServiceAppointments')
  const nav = useTranslations('nav.labels')
  const [hrOpen, setHrOpen] = useState(false)
  const links = useAttendanceNavigation(company, !!scope && hrOpen)
  const hasDashboardAttendanceLink = Boolean(
    links?.personal ||
      links?.personalRoster ||
      links?.management ||
      links?.display ||
      links?.settings ||
      links?.correction ||
      links?.past,
  )
  const linkClass = 'inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-lg border px-4 font-medium'

  useEffect(() => {
    // Chef in restaurant -> redirect to kitchen display
    if (role === 'chef' && businessType === 'restaurant') {
      router.replace(`/c/${slug}/restaurant/kitchen`)
    }
  }, [router, slug, role, businessType])

  return (
    <div className="space-y-3 min-w-0">
      {scope && company?.userId && (
        <Collapsible open={hrOpen} onOpenChange={setHrOpen}>
          <CollapsibleTrigger className={linkClass}>
            <Clock size={18} aria-hidden />{nav('attendance')}
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="flex flex-wrap items-center gap-2 py-2" aria-live="polite">
              {links === undefined ? attendance('loading') : !links ? attendance('service') :
                !hasDashboardAttendanceLink && attendance('access')}
              {links?.personal && <Link className={linkClass} href={`/c/${slug}/attendance`}>{attendance('title')}</Link>}
              {(links?.personalRoster || links?.management) && <>
                <Link className={linkClass} href={`/c/${slug}/attendance/roster`}>{nav('shiftRoster')}</Link>
                <Link className={linkClass} href={`/c/${slug}/attendance/results`}>{nav('attendanceResults')}</Link>
              </>}
              {links?.display && <Link className={linkClass} href={`/c/${slug}/attendance/display`}>{nav('attendanceQr')}</Link>}
              {links?.settings && <Link className={linkClass} href={`/c/${slug}/attendance/settings`}>{nav('attendanceSettings')}</Link>}
              {links?.correction && <Link className={linkClass} href={`/c/${slug}/attendance/manager-correction`}>{nav('attendanceCorrection')}</Link>}
              {links?.past && <Link className={linkClass} href={`/c/${slug}/attendance/past-corrections`}>{nav('pastCorrections')}</Link>}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      )}
      {canViewNoShowAttention && (
        <ErrorBoundary>
          <NoShowAttention />
        </ErrorBoundary>
      )}
      {isCompany && (
        <ErrorBoundary>
          <WorkspaceRenderer workspaceKey="dashboard" />
        </ErrorBoundary>
      )}
      {(isCompany || businessType === 'supermarket') && (
        <div className={`grid grid-cols-1 gap-3 min-w-0 ${businessType === 'supermarket' ? 'lg:grid-cols-2' : ''}`}>
          {isCompany && <AIInsightsWidget />}
          {businessType === 'supermarket' && <ExpiringItemsWidget />}
        </div>
      )}
    </div>
  )
}
