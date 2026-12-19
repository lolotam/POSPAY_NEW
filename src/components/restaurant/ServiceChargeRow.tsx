'use client'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { compareMoney } from '@/lib/money'
import { formatServicePercentage, servicePercentageLabel } from '@/lib/pos/restaurant-service-charge'
import { displayMoney } from '@/lib/utils/money-values'

/** The accepted service evidence an order projection may carry (station 5.2). */
export interface ServiceChargeOrderLike {
  orderType?: string | null
  servicePolicyRevision?: number | string | null
  serviceRateBps?: number | null
  serviceBase?: string | null
  serviceAmount?: string | null
  serviceCurrency?: string | null
  serviceRemovedAt?: string | null
  serviceRemovedAmount?: string | null
  serviceRemovalId?: string | null
}

export interface ServiceChargeView {
  visible: boolean
  available: boolean
  eligible: boolean
  removed: boolean
  amount: string
  removedAmount: string | null
  rateBps: number | null
  percentage: string | null
  currency: string
}

/**
 * Derives the shared display evidence of an order. Legacy orders without a
 * complete snapshot stay hidden; ineligible order types never show a charge.
 */
export function serviceChargeView(
  order: ServiceChargeOrderLike | null | undefined,
  fallbackCurrency: string,
): ServiceChargeView {
  const available = !!order && order.servicePolicyRevision != null && order.serviceRateBps != null &&
    order.serviceBase != null && order.serviceAmount != null && order.serviceCurrency != null
  if (!available || !order) {
    return {
      visible: false, available: false, eligible: false, removed: false,
      amount: '0', removedAmount: null, rateBps: null, percentage: null, currency: fallbackCurrency,
    }
  }
  const currency = order.serviceCurrency || fallbackCurrency
  const removed = order.serviceRemovedAt != null && order.serviceRemovalId != null
  const rateBps = order.serviceRateBps ?? 0
  const amount = order.serviceAmount || '0'
  const eligible = order.orderType === 'dine_in'
  const removedAmount = removed ? order.serviceRemovedAmount ?? null : null
  const visible = eligible && (compareMoney(amount, '0', currency) > 0 ||
    (removed && !!removedAmount && compareMoney(removedAmount, '0', currency) > 0) || rateBps > 0)
  return {
    visible, available: true, eligible, removed, amount, removedAmount, rateBps,
    percentage: formatServicePercentage(rateBps), currency,
  }
}

/**
 * One consistent service row for the POS cart, payment preview, running bills,
 * order detail and settlement dialogs. The charge is never an independent
 * payment: the row only explains the payable total.
 */
export function ServiceChargeRow({
  view,
  className = '',
}: {
  view: ServiceChargeView | null | undefined
  className?: string
}) {
  const t = useTranslations('restaurant')
  const moneyLocale = useMoneyLocale()
  if (!view?.visible) return null
  const label = view.removed ? t('serviceCharge.removed') : t('serviceCharge.label')
  const amount = view.removed ? view.removedAmount : view.amount
  const rate = view.percentage !== null && view.rateBps !== null && view.rateBps > 0
    ? servicePercentageLabel(view.rateBps)
    : null
  return (
    <div data-testid="service-charge-row" className={`flex items-center justify-between gap-2 ${className}`}>
      <span className="min-w-0 truncate">
        {label}
        {!view.removed && rate !== null && (
          <span className="text-pp-fg-muted"> <bdi dir="ltr">({rate}%)</bdi></span>
        )}
      </span>
      <span data-testid="service-charge-amount" className="shrink-0 tabular-nums">
        {amount ? displayMoney(amount, view.currency, { symbol: true, locale: moneyLocale }) : '—'}
      </span>
    </div>
  )
}
