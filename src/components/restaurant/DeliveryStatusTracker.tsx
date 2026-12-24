'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useTranslations, useLocale } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { compareMoneyExact } from '@/lib/money'
import type { DeliveryTermsProjection } from '@/lib/pos/delivery/acceptance'

import { CheckCircle, Clock, MapPin, Phone, Truck, XCircle } from 'lucide-react'

const DELIVERY_STEPS = [
  { key: 'pending', icon: Clock },
  { key: 'dispatched', icon: Truck },
  { key: 'in_transit', icon: MapPin },
  { key: 'delivered', icon: CheckCircle },
] as const

interface DeliveryPresentation {
  deliveryTerms: DeliveryTermsProjection | null
  deliveryAddress: string | null
  deliveryPhone: string | null
  deliveryNotes: string | null
  deliveryFee: string | null
  driverName: string | null
  driverPhone: string | null
}

interface DeliveryStatusTrackerProps {
  status: string
  estimatedTime?: string | null
  actualTime?: string | null
  delivery?: DeliveryPresentation
  currency?: string
}

export function DeliveryStatusTracker({ status, estimatedTime, actualTime, delivery, currency }: DeliveryStatusTrackerProps) {
  const t = useTranslations('restaurant.deliveries')
  const tOrders = useTranslations('restaurant.orders')
  const formatting = useFormatting()
  const locale = useLocale()
  const moneyLocale = useMoneyLocale()
  const isFailed = status === 'failed'
  const currentIdx = DELIVERY_STEPS.findIndex(s => s.key === status)

  const terms = delivery?.deliveryTerms ?? null
  const isArabic = locale === 'ar' || locale.startsWith('ar-')
  const areaName = terms ? (isArabic ? terms.areaNameAr ?? terms.areaNameEn : terms.areaNameEn ?? terms.areaNameAr) : null
  const isOutside = terms !== null && terms.state === 'accepted' && (
    Boolean(terms.uncoveredDestination) || terms.exceptions.some(exception => exception.types.includes('OUT_OF_ZONE'))
  )
  const address = terms ? terms.address : delivery?.deliveryAddress ?? null
  const phone = terms ? terms.phone : delivery?.deliveryPhone ?? null
  const notes = terms ? terms.notes : delivery?.deliveryNotes ?? null
  const confirmedTerms = terms !== null && terms.state !== 'historical'
  const fee = terms ? terms.deliveryFee : delivery?.deliveryFee ?? null
  const feeIsConfirmedZero = confirmedTerms && fee !== null && compareMoneyExact(fee, '0') === 0
  const showFeeAmount = fee !== null && !feeIsConfirmedZero && (confirmedTerms || compareMoneyExact(fee, '0') > 0)
  const feeCurrency = (confirmedTerms ? terms?.currency : null) ?? currency ?? null
  const feeText = showFeeAmount && fee !== null && feeCurrency
    ? displayMoney(fee, feeCurrency, { symbol: true, locale: moneyLocale })
    : null
  const driverName = delivery?.driverName ?? null
  const driverPhone = delivery?.driverPhone ?? null
  const uncovered = isOutside ? terms?.uncoveredDestination ?? null : null
  const hasDeliveryDetails = Boolean(
    isOutside || areaName || address || phone || notes || feeIsConfirmedZero || feeText || driverName || driverPhone,
  )

  return (
    <div className="py-3">
      {isFailed ? (
        <div className="flex items-center gap-2 text-pp-danger bg-pp-danger-soft p-3 rounded">
          <XCircle size={20} />
          <span className="font-medium">{t('failed')}</span>
        </div>
      ) : (
        <div className="flex items-center gap-1 overflow-x-auto py-1">
          {DELIVERY_STEPS.map((step, idx) => {
            const StepIcon = step.icon
            const isCompleted = idx <= currentIdx
            const isCurrent = idx === currentIdx
            return (
              <div key={step.key} className="flex items-center flex-1 min-w-0">
                <div className="flex flex-col items-center flex-1">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
                    isCompleted ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-surface-2 text-pp-fg-muted'
                  } ${isCurrent ? 'ring-2 ring-pp-success ring-offset-2 ring-offset-pp-surface' : ''}`}>
                    <StepIcon size={16} />
                  </div>
                  <span className={`text-xs mt-1 text-center ${isCompleted ? 'text-pp-success font-medium' : 'text-pp-fg-muted'}`}>
                    {t(`status.${step.key}`)}
                  </span>
                </div>
                {idx < DELIVERY_STEPS.length - 1 && (
                  <div className={`h-0.5 flex-1 mx-1 ${idx < currentIdx ? 'bg-pp-success' : 'bg-pp-surface-3'}`} />
                )}
              </div>
            )
          })}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-4 text-xs text-pp-fg-muted">
        {estimatedTime && (
          <span>{t('eta', { time: formatting.formatWallTime(estimatedTime) })}</span>
        )}
        {actualTime && (
          <span>{t('actual', { time: formatting.formatWallTime(actualTime) })}</span>
        )}
      </div>
      {hasDeliveryDetails && (
        <div className="mt-3 space-y-1.5 text-sm text-pp-fg-soft">
          {isOutside ? (
            <div className="flex items-start gap-2 min-w-0">
              <MapPin aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
              <div className="min-w-0 break-words">
                <span className="block text-xs text-pp-fg-muted">{t('outsideDeliveryArea')}</span>
                {uncovered && <span className="block break-words">{uncovered}</span>}
              </div>
            </div>
          ) : areaName ? (
            <div className="flex items-start gap-2 min-w-0">
              <MapPin aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{areaName}</span>
            </div>
          ) : null}
          {address && (
            <div className="flex items-start gap-2 min-w-0">
              <MapPin aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
              <bdi className="min-w-0 break-words">{address}</bdi>
            </div>
          )}
          {phone && (
            <div className="flex items-center gap-2 min-w-0">
              <Phone aria-hidden="true" size={14} className="shrink-0" />
              <bdi dir="ltr" className="min-w-0 break-words">{phone}</bdi>
            </div>
          )}
          {notes && <p className="min-w-0 break-words">{notes}</p>}
          {feeIsConfirmedZero ? (
            <div className="font-medium text-pp-success">{t('freeDelivery')}</div>
          ) : feeText ? (
            <div className="tabular-nums">
              {tOrders('create.deliveryFee')}{' '}
              <bdi>{feeText}</bdi>
            </div>
          ) : null}
          {(driverName || driverPhone) && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              <Truck aria-hidden="true" size={14} className="shrink-0" />
              {driverName && <span className="min-w-0 break-words">{driverName}</span>}
              {driverPhone && <bdi dir="ltr" className="min-w-0 break-words">{driverPhone}</bdi>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
