'use client'

import { useCurrency } from '@/hooks/useCurrency'
import { moneyInputStep } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

interface DeliveryFormFieldsProps {
  address: string
  phone: string
  notes: string
  driverName: string
  driverPhone: string
  estimatedTime: string
  deliveryFee: string
  onChange: (field: string, value: string) => void
  showDriverFields?: boolean
}

const inputClass = "min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring"

export function DeliveryFormFields({
  address, phone, notes, driverName, driverPhone, estimatedTime, deliveryFee,
  onChange, showDriverFields = false,
}: DeliveryFormFieldsProps) {
  const { currency } = useCurrency()
  return (
    <div className="space-y-4 border-t border-pp-border pt-4 mt-4">
      <h4 className="text-sm font-semibold text-pp-fg-soft">Delivery Details</h4>

      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-1">Delivery Address *</label>
        <textarea
          value={address}
          onChange={e => onChange('deliveryAddress', e.target.value)}
          rows={2}
          className={inputClass}
          placeholder="Enter delivery address"
          required
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">Phone</label>
          <input
            value={phone}
            onChange={e => onChange('deliveryPhone', e.target.value)}
            placeholder="Contact phone"
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">Delivery Fee</label>
          <input
            type="number"
            min="0"
            step={moneyInputStep(currency)}
            value={deliveryFee}
            onChange={e => onChange('deliveryFee', e.target.value)}
            placeholder={moneyText(0, currency)}
            className={inputClass}
          />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-1">Delivery Notes</label>
        <input
          value={notes}
          onChange={e => onChange('deliveryNotes', e.target.value)}
          placeholder="Special instructions..."
          className={inputClass}
        />
      </div>

      {showDriverFields && (
        <>
          <h4 className="text-sm font-semibold text-pp-fg-soft mt-4">Driver Info</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Driver Name</label>
              <input
                value={driverName}
                onChange={e => onChange('driverName', e.target.value)}
                placeholder="Driver name"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Driver Phone</label>
              <input
                value={driverPhone}
                onChange={e => onChange('driverPhone', e.target.value)}
                placeholder="Driver phone"
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Estimated Delivery Time</label>
            <input
              type="datetime-local"
              value={estimatedTime}
              onChange={e => onChange('estimatedDeliveryTime', e.target.value)}
              className={inputClass}
            />
          </div>
        </>
      )}
    </div>
  )
}
