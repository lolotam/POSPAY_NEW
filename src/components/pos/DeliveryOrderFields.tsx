'use client'

import { Input } from '@ui-sdk/react/input'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { parseMoneyInput } from '@/lib/money'
import { createRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'

export type DeliveryOrderDraft = {
  deliveryAddress: string
  deliveryPhone: string
  deliveryFee: string
  deliveryNotes?: string
}

export function parseDeliveryFee(value: string, currency: string) {
  const fee = parseMoneyInput(value.trim() || '0', currency)
  return fee.ok && createRestaurantOrderSchema.shape.deliveryFee.safeParse(fee.value).success ? fee.value : null
}

export function DeliveryOrderFields({ value, invalidFee, disabled, hideFee = false, onChange }: {
  value: DeliveryOrderDraft
  invalidFee: boolean
  disabled?: boolean
  /** Governed delivery hides the manual fee: the tariff decides the charge. */
  hideFee?: boolean
  onChange: (value: DeliveryOrderDraft) => void
}) {
  const t = useTranslations('restaurant.orders.create')
  const tCart = useTranslations('pos.cart')
  const errorId = useId()
  const fields: (keyof DeliveryOrderDraft)[] = ['deliveryAddress', 'deliveryPhone']
  if (!hideFee) fields.push('deliveryFee')
  if (value.deliveryNotes !== undefined) fields.push('deliveryNotes')
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fields.map(field => (
        <label key={field} className={field === 'deliveryAddress' ? 'sm:col-span-2' : ''}>
          {field === 'deliveryNotes' ? tCart('deliveryNotes') : t(field)}
          <Input
            type={field === 'deliveryPhone' ? 'tel' : 'text'}
            inputMode={field === 'deliveryFee' ? 'decimal' : undefined}
            aria-invalid={field === 'deliveryFee' && invalidFee}
            aria-describedby={field === 'deliveryFee' && invalidFee ? errorId : undefined}
            maxLength={field === 'deliveryNotes' ? 1000 : field === 'deliveryAddress' ? 500 : 20}
            disabled={disabled}
            value={value[field] ?? ''}
            onChange={event => onChange({ ...value, [field]: event.currentTarget.value })}
            className="mt-1 block min-h-[44px] w-full rounded border border-pp-border bg-pp-surface px-3 text-start"
          />
        </label>
      ))}
      {invalidFee && !hideFee && <p id={errorId} role="alert" className="text-sm text-pp-danger sm:col-span-2">{t('invalidFee')}</p>}
      {!hideFee && <p className="text-sm text-pp-fg-muted sm:col-span-2">{t('feeSeparate')}</p>}
    </div>
  )
}
