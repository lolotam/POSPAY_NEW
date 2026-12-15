'use client'

import { UtensilsCrossed, ShoppingBag, Truck } from 'lucide-react'
import { RegisterChoice } from './RegisterChoice'
import { useTranslations } from 'next-intl'

type OrderType = 'dine_in' | 'takeaway' | 'delivery'

interface OrderTypeSelectorProps {
  value: OrderType
  onChange: (type: OrderType) => void
  disabled?: boolean
}

export function OrderTypeSelector({ value, onChange, disabled }: OrderTypeSelectorProps) {
  const t = useTranslations('pos')
  const ORDER_TYPES: { value: OrderType; label: string; icon: typeof UtensilsCrossed }[] = [
    { value: 'dine_in', label: t('orderType.dineIn'), icon: UtensilsCrossed },
    { value: 'takeaway', label: t('orderType.takeaway'), icon: ShoppingBag },
    { value: 'delivery', label: t('orderType.delivery'), icon: Truck },
  ]

  return (
    <div className="flex bg-pp-surface-2 rounded p-1 gap-1">
      {ORDER_TYPES.map(({ value: type, label, icon: Icon }) => (
        <RegisterChoice aria-pressed={value === type}
          key={type}
          onClick={() => onChange(type)}
          disabled={disabled}
          className={`flex-1 min-w-0 min-h-[44px] xl:min-h-0 flex items-center justify-center gap-1.5 py-2 px-2 md:px-3 rounded-md text-sm font-medium transition-all ${
            value === type
              ? 'bg-pp-surface text-pp-primary shadow-pp-sm'
              : 'text-pp-fg-muted hover:text-pp-fg-soft'
          } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          <Icon size={14} className="shrink-0" />
          <span className="truncate">{label}</span>
        </RegisterChoice>
      ))}
    </div>
  )
}
