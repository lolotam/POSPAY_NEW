'use client'

import { UtensilsCrossed, ShoppingBag, Truck, Car } from 'lucide-react'
import { RegisterChoice } from './RegisterChoice'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { RESTAURANT_ORDER_TYPES, type RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'

/** The order types of the restaurant, the list of the policy of the restaurant. */
export type OrderType = RestaurantOrderType

interface OrderTypeSelectorProps {
  value: OrderType
  onChange: (type: OrderType) => void
  disabled?: boolean
  /**
   * The order types the role of the person may take. The types outside this
   * list are shown, but closed, with the reason of the refusal.
   */
  allowedTypes?: readonly OrderType[]
  /** Why the order types outside the list are closed. */
  blockedReason?: string
}

export function OrderTypeSelector({ value, onChange, disabled, allowedTypes, blockedReason }: OrderTypeSelectorProps) {
  const t = useTranslations('pos')
  // The id of the reason is the id of this selector: two selectors on the
  // same screen never share it.
  const blockedReasonId = useId()
  // The label and the icon of every type of the policy: the list of the
  // types is the one of the policy, so a type that is added to the database
  // reaches the screen with its own label.
  const ORDER_TYPE_META: Record<OrderType, { label: string; icon: typeof UtensilsCrossed }> = {
    dine_in: { label: t('orderType.dineIn'), icon: UtensilsCrossed },
    takeaway: { label: t('orderType.takeaway'), icon: ShoppingBag },
    delivery: { label: t('orderType.delivery'), icon: Truck },
    drive_through: { label: t('orderType.driveThroughShort'), icon: Car },
  }
  const ORDER_TYPES: { value: OrderType; label: string; icon: typeof UtensilsCrossed }[] =
    RESTAURANT_ORDER_TYPES.map(value => ({ value, ...ORDER_TYPE_META[value] }))

  return (
    <div data-testid="order-type-selector" className="grid grid-cols-2 bg-pp-surface-2 rounded p-1 gap-1">
      {ORDER_TYPES.map(({ value: type, label, icon: Icon }) => {
        // A type the role of the person may not take is closed, and it says
        // why: a button that answers 403 is never left enabled.
        const blocked = !!allowedTypes && !allowedTypes.includes(type)
        const closed = disabled || blocked
        // The button keeps the floor of a finger on every screen (44px), and the
        // label wraps inside it instead of being cut.
        return (
        <RegisterChoice aria-pressed={value === type}
          key={type}
          onClick={() => onChange(type)}
          disabled={closed}
          title={blocked ? blockedReason : undefined}
          aria-describedby={blocked && blockedReason ? blockedReasonId : undefined}
          className={`min-h-[44px] min-w-0 h-auto whitespace-normal flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 py-2 px-1.5 md:px-3 rounded-md text-sm font-medium transition-all ${
            value === type
              ? 'bg-pp-surface text-pp-primary shadow-pp-sm'
              : 'text-pp-fg-muted hover:text-pp-fg-soft'
          } ${closed ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          <Icon size={14} className="shrink-0" />
          {/* The label of a type is never cut: it wraps, so the four types
              stay readable on a phone (round 9). */}
          <span className="min-w-0 whitespace-normal break-words text-center leading-tight">{label}</span>
        </RegisterChoice>
        )
      })}
      {allowedTypes && blockedReason && (
        <span id={blockedReasonId} className="sr-only">{blockedReason}</span>
      )}
    </div>
  )
}
