'use client'

import { Clock, Play, X, ChevronDown, ChevronUp, Store } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useState } from 'react'
import { useTranslations } from 'next-intl'

interface Shift {
  id: string
  entryNumber: string
  openingTime: string
  status: string
  posProfile?: {
    id: string
    name: string
  }
  warehouse?: {
    id: string
    name: string
  }
  balances?: {
    paymentMethod: string
    openingAmount: string
  }[]
  calculatedTotals?: {
    totalSales: number
    totalReturns: number
    netSales: number
    totalTransactions: number
  }
}

interface ShiftStatusProps {
  shift: Shift | null
  hasOpenShift: boolean
  onOpenShift: () => void
  onCloseShift: () => void
  compact?: boolean
}

export function ShiftStatus({ shift, hasOpenShift, onOpenShift, onCloseShift, compact = false }: ShiftStatusProps) {
  const { currency } = useCurrency()
  const t = useTranslations('posCheckout')
  const [expanded, setExpanded] = useState(false)

  // The duration units are words in Arabic; the English text stays the same.
  const shiftDurationText = (openingTime: string) => {
    const { hours, minutes } = getShiftDurationParts(openingTime)
    if (hours > 0) {
      return t('shiftStatus.durationHoursMinutes', { hours: String(hours), minutes: String(minutes) })
    }
    return t('shiftStatus.durationMinutes', { minutes: String(minutes) })
  }

  // No shift required view
  if (!hasOpenShift && !shift) {
    return (
      <button
        onClick={onOpenShift}
        className="flex items-center gap-2 px-3 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
      >
        <Play size={16} />
        <span className="text-sm font-medium">{t('shiftStatus.openShift')}</span>
      </button>
    )
  }

  // Compact view for header/navbar
  if (compact) {
    return (
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2 px-3 py-1.5 bg-pp-success-soft text-pp-success rounded">
          <div className="w-2 h-2 bg-pp-success rounded-full animate-pulse" />
          <span className="text-sm font-medium">{shift?.entryNumber}</span>
        </div>
        <button
          onClick={onCloseShift}
          aria-label={t('shiftStatus.closeShift')}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
          title={t('shiftStatus.closeShift')}
        >
          <X size={16} />
        </button>
      </div>
    )
  }

  // Full status view
  return (
    <div className="bg-pp-surface border rounded overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between p-3 hover:bg-pp-surface-2 transition-colors"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded bg-pp-success-soft flex items-center justify-center">
            <Store size={20} className="text-pp-success" />
          </div>
          <div className="text-start">
            <div className="flex items-center gap-2">
              <span className="font-medium">{t('shiftStatus.activeShift')}</span>
              <div className="w-2 h-2 bg-pp-success rounded-full animate-pulse" />
            </div>
            <div className="text-sm text-pp-fg-muted">
              <bdi dir="ltr">{shift?.entryNumber}</bdi> • {shift?.posProfile?.name}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {shift?.calculatedTotals && (
            <div className="text-end me-2">
              <div className="text-sm font-medium text-pp-success">
                {displayMoney(shift.calculatedTotals.netSales, currency)}
              </div>
              <div className="text-xs text-pp-fg-muted">
                {t('shiftStatus.sales', {
                  count: shift.calculatedTotals.totalTransactions,
                  countText: String(shift.calculatedTotals.totalTransactions),
                })}
              </div>
            </div>
          )}
          {expanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
        </div>
      </button>

      {expanded && shift && (
        <div className="border-t p-4">
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <p className="text-xs text-pp-fg-muted">{t('shiftStatus.openedAt')}</p>
              <p className="text-sm font-medium">
                {new Date(shift.openingTime).toLocaleTimeString()}
              </p>
            </div>
            <div>
              <p className="text-xs text-pp-fg-muted">{t('shiftStatus.duration')}</p>
              <p className="text-sm font-medium flex items-center gap-1">
                <Clock size={14} />
                {shiftDurationText(shift.openingTime)}
              </p>
            </div>
            {shift.warehouse && (
              <div>
                <p className="text-xs text-pp-fg-muted">{t('shiftStatus.warehouse')}</p>
                <p className="text-sm font-medium">{shift.warehouse.name}</p>
              </div>
            )}
          </div>

          {shift.calculatedTotals && (
            <div className="bg-pp-surface-2 rounded p-3 mb-4">
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div>
                  <p className="text-xs text-pp-fg-muted">{t('shiftStatus.salesTotal')}</p>
                  <p className="font-medium text-pp-success">
                    {displayMoney(shift.calculatedTotals.totalSales, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-pp-fg-muted">{t('shiftStatus.returns')}</p>
                  <p className="font-medium text-pp-danger">
                    {displayMoney(shift.calculatedTotals.totalReturns, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-pp-fg-muted">{t('shiftStatus.net')}</p>
                  <p className="font-medium">
                    {displayMoney(shift.calculatedTotals.netSales, currency)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {shift.balances && shift.balances.length > 0 && (
            <div className="mb-4">
              <p className="text-xs text-pp-fg-muted mb-2">{t('shiftStatus.openingBalances')}</p>
              <div className="space-y-1">
                {shift.balances.map((balance, i) => (
                  <div key={i} className="flex justify-between text-sm">
                    <span className="text-pp-fg-soft capitalize">
                      {balance.paymentMethod.replace('_', ' ')}
                    </span>
                    <span className="font-medium">
                      {displayMoney(parseFloat(balance.openingAmount), currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button
            onClick={onCloseShift}
            className="w-full py-2 bg-pp-danger text-pp-primary-fg rounded hover:bg-pp-danger transition-colors text-sm font-medium"
          >
            {t('shiftStatus.closeShift')}
          </button>
        </div>
      )}
    </div>
  )
}

function getShiftDurationParts(openingTime: string): { hours: number; minutes: number } {
  const start = new Date(openingTime)
  const now = new Date()
  const diffMs = now.getTime() - start.getTime()

  const hours = Math.floor(diffMs / (1000 * 60 * 60))
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60))

  return { hours, minutes }
}
