'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { useTranslations } from 'next-intl'

import { CheckCircle, Clock, MapPin, Truck, XCircle } from 'lucide-react'

const DELIVERY_STEPS = [
  { key: 'pending', icon: Clock },
  { key: 'dispatched', icon: Truck },
  { key: 'in_transit', icon: MapPin },
  { key: 'delivered', icon: CheckCircle },
] as const

interface DeliveryStatusTrackerProps {
  status: string
  estimatedTime?: string | null
  actualTime?: string | null
}

export function DeliveryStatusTracker({ status, estimatedTime, actualTime }: DeliveryStatusTrackerProps) {
  const t = useTranslations('restaurant.deliveries')
  const formatting = useFormatting()
  const isFailed = status === 'failed'
  const currentIdx = DELIVERY_STEPS.findIndex(s => s.key === status)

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
    </div>
  )
}
