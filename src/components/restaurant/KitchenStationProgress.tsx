'use client'

import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress'
import { useLocale, useTranslations } from 'next-intl'
import type { OrderPreparationStatus, OrderStationProgress, StationProgressSummary } from '@/lib/pos/kitchen-station-progress'

const statusTones: Record<OrderPreparationStatus, string> = {
  pending: 'bg-pp-surface-2 text-pp-fg-soft',
  preparing: 'bg-pp-warning-soft text-pp-warning',
  ready: 'bg-pp-success-soft text-pp-success',
  served: 'bg-pp-info-soft text-pp-info',
  departed: 'bg-pp-surface-2 text-pp-fg-soft',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  unsent: 'bg-pp-surface-2 text-pp-fg-soft',
}

function statusTone(status: OrderPreparationStatus) {
  return statusTones[status] ?? 'bg-pp-surface-2 text-pp-fg-soft'
}

export function KitchenStationProgress({
  progress,
  orderNo,
  compact = false,
  statusState,
  className,
}: {
  progress?: OrderStationProgress | null
  orderNo?: string
  compact?: boolean
  statusState?: 'loading' | 'unavailable'
  className?: string
}) {
  const t = useTranslations('restaurant.stationProgress')
  const locale = useLocale()

  if (statusState === 'loading') {
    return <p role="status" className="text-xs text-pp-fg-muted">{t('loading')}</p>
  }
  if (statusState === 'unavailable') {
    return <p role="alert" className="text-xs text-pp-danger">{t('unavailable')}</p>
  }
  if (!progress) return null

  const statusLabels: Record<OrderPreparationStatus, string> = {
    unsent: t('status.unsent'),
    pending: t('status.pending'),
    preparing: t('status.preparing'),
    ready: t('status.ready'),
    served: t('status.served'),
    departed: t('status.departed'),
    cancelled: t('status.cancelled'),
  }
  const doneWork = progress.readyItems + progress.servedItems
  const totalWork = progress.submittedQuantity + progress.unsentQuantity
  const summaryLabel = progress.wholeOrderReady
    ? t('wholeOrderReady')
    : progress.partiallyReady
      ? t('partiallyReady')
      : statusLabels[progress.status]
  const summaryTone = progress.wholeOrderReady
    ? 'bg-pp-success-soft text-pp-success'
    : progress.partiallyReady
      ? 'bg-pp-warning-soft text-pp-warning'
      : statusTone(progress.status)
  const stationLabel = (station: StationProgressSummary) => station.stationId === null
    ? t('legacyStation')
    : locale === 'ar'
      ? (station.stationNameAr || station.stationName)
      : (station.stationName || station.stationNameAr)
  const stationBreakdown = (station: StationProgressSummary) => {
    const parts: string[] = []
    if (station.servedItems > 0) parts.push(t('stateCount', { count: station.servedItems, status: statusLabels.served }))
    if (station.readyItems > 0) parts.push(t('stateCount', { count: station.readyItems, status: statusLabels.ready }))
    if (station.preparingItems > 0) parts.push(t('stateCount', { count: station.preparingItems, status: statusLabels.preparing }))
    if (station.pendingItems > 0) parts.push(t('stateCount', { count: station.pendingItems, status: statusLabels.pending }))
    return parts
  }

  return (
    <div
      className={`min-w-0 max-w-full space-y-2 break-words rounded border border-pp-border bg-pp-surface-2 ${compact ? 'p-2' : 'p-2.5'} ${className ?? ''}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex min-w-0 max-w-full items-center break-words rounded px-2 py-0.5 text-xs font-semibold ${summaryTone}`}>
          {summaryLabel}
        </span>
        {totalWork > 0 && (
          <span className="text-xs tabular-nums text-pp-fg-muted">
            {t('itemCounts', { done: doneWork, total: totalWork })}
          </span>
        )}
      </div>
      {totalWork > 0 && (
        <Progress value={doneWork} max={Math.max(1, totalWork)} className="w-full space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-pp-fg-soft">
            <ProgressLabel className="min-w-0 break-words font-medium text-pp-fg">
              {orderNo ? t('orderLabel', { orderNo }) : t('label')}
            </ProgressLabel>
            <ProgressValue className="tabular-nums text-pp-fg-muted" />
          </div>
          <ProgressTrack className="h-2 w-full overflow-hidden rounded-full bg-pp-surface-3">
            <ProgressIndicator className="h-full rounded-full bg-pp-primary transition-all" />
          </ProgressTrack>
        </Progress>
      )}
      {progress.unsentQuantity > 0 && (
        <p className="text-xs font-medium text-pp-warning">
          {t('unsentNotice', { quantity: progress.unsentQuantity })}
        </p>
      )}
      {progress.stations.length > 0 && (
        <ul className="space-y-1">
          {progress.stations.map(station => {
            const breakdown = stationBreakdown(station)
            return (
              <li
                key={station.stationId ?? 'legacy'}
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <bdi className="min-w-0 break-words font-medium text-pp-fg">{stationLabel(station)}</bdi>
                <span className="flex shrink-0 flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center rounded px-1.5 py-0.5 font-medium ${statusTone(station.status)}`}>
                    {statusLabels[station.status]}
                  </span>
                  {station.totalItems > 0 && (
                    <span className="tabular-nums text-pp-fg-muted">
                      {t('stationCount', { count: station.totalItems })}
                    </span>
                  )}
                  {breakdown.length > 1 && (
                    <span className="tabular-nums text-pp-fg-soft">
                      {breakdown.join(' · ')}
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
