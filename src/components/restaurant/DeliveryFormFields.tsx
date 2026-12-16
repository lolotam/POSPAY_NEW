'use client'

import { useId } from 'react'
import { useTranslations } from 'next-intl'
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
  const id = useId()
  const t = useTranslations('restaurant.deliveryForm')
  const deliveries = useTranslations('restaurant.deliveries')
  const { currency } = useCurrency()
  return (
    <div className="space-y-4 border-t border-pp-border pt-4 mt-4">
      <h4 className="text-sm font-semibold text-pp-fg-soft">{t('title')}</h4>

      <div>
        <label htmlFor={`${id}-address`} className="block text-sm font-medium text-pp-fg-soft mb-1">{t('address')}</label>
        <textarea
          id={`${id}-address`}
          onInvalid={e => e.currentTarget.setCustomValidity(t('addressRequired'))}
          onInput={e => e.currentTarget.setCustomValidity('')}
          value={address}
          onChange={e => onChange('deliveryAddress', e.target.value)}
          rows={2}
          className={inputClass}
          placeholder={t('addressPlaceholder')}
          required
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${id}-phone`} className="block text-sm font-medium text-pp-fg-soft mb-1">{t('phone')}</label>
          <input
            id={`${id}-phone`}
            value={phone}
            onChange={e => onChange('deliveryPhone', e.target.value)}
            placeholder={t('phonePlaceholder')}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor={`${id}-fee`} className="block text-sm font-medium text-pp-fg-soft mb-1">{t('fee')}</label>
          <input
            id={`${id}-fee`}
            onInvalid={e => e.currentTarget.setCustomValidity(t('invalidFee'))}
            onInput={e => e.currentTarget.setCustomValidity('')}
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
        <label htmlFor={`${id}-notes`} className="block text-sm font-medium text-pp-fg-soft mb-1">{t('notes')}</label>
        <input
          id={`${id}-notes`}
          value={notes}
          onChange={e => onChange('deliveryNotes', e.target.value)}
          placeholder={t('notesPlaceholder')}
          className={inputClass}
        />
      </div>

      {showDriverFields && (
        <>
          <h4 className="text-sm font-semibold text-pp-fg-soft mt-4">{t('driverInfo')}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${id}-driverName`} className="block text-sm font-medium text-pp-fg-soft mb-1">{deliveries('driverName')}</label>
              <input
                id={`${id}-driverName`}
                value={driverName}
                onChange={e => onChange('driverName', e.target.value)}
                placeholder={t('driverNamePlaceholder')}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor={`${id}-driverPhone`} className="block text-sm font-medium text-pp-fg-soft mb-1">{deliveries('driverPhone')}</label>
              <input
                id={`${id}-driverPhone`}
                value={driverPhone}
                onChange={e => onChange('driverPhone', e.target.value)}
                placeholder={t('driverPhonePlaceholder')}
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label htmlFor={`${id}-time`} className="block text-sm font-medium text-pp-fg-soft mb-1">{deliveries('estimatedDeliveryTime')}</label>
            <input
              id={`${id}-time`}
              onInvalid={e => e.currentTarget.setCustomValidity(t('invalidTime'))}
              onInput={e => e.currentTarget.setCustomValidity('')}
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
