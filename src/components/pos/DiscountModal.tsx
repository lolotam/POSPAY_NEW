'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { useState, useEffect } from 'react'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { Percent, DollarSign, Trash2 } from 'lucide-react'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslations } from 'next-intl'

interface DiscountModalProps {
  isOpen: boolean
  onClose: () => void
  onApply: (discount: { type: 'percentage' | 'fixed'; value: number; reason: string }) => void
  onRemove: () => void
  currentDiscount: { type: 'percentage' | 'fixed'; value: number; reason: string }
  subtotal: number
  maxDiscountPercent: number
  allowDiscount: boolean
}

export function DiscountModal({
  isOpen,
  onClose,
  onApply,
  onRemove,
  currentDiscount,
  subtotal,
  maxDiscountPercent,
  allowDiscount,
}: DiscountModalProps) {
  const t = useTranslations('pos')
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const [type, setType] = useState<'percentage' | 'fixed'>(currentDiscount.type)
  const [value, setValue] = useState(currentDiscount.value > 0 ? String(currentDiscount.value) : '')
  const [reason, setReason] = useState(currentDiscount.reason)
  const [error, setError] = useState('')

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setType(currentDiscount.type)
      setValue(currentDiscount.value > 0 ? String(currentDiscount.value) : '')
      setReason(currentDiscount.reason)
      setError('')
    }
  }, [isOpen, currentDiscount])

  const numericValue = parseFloat(value) || 0
  // Only the ordinary lines of the cart are a discount base: a gift-card-only
  // cart (subtotal 0) cannot carry a discount and the controls stay disabled.
  const canDiscount = allowDiscount && subtotal > 0

  const calculatedAmount = type === 'percentage'
    ? (subtotal * numericValue) / 100
    : numericValue

  function validate(): boolean {
    if (numericValue <= 0) {
      setError(t('discount.errors.valueRequired'))
      return false
    }
    if (!reason.trim()) {
      setError(t('discount.errors.reasonRequired'))
      return false
    }
    if (type === 'percentage' && numericValue > maxDiscountPercent) {
      setError(t('discount.errors.maxPercent', { maxPercent: String(maxDiscountPercent) }))
      return false
    }
    if (type === 'percentage' && numericValue > 100) {
      setError(t('discount.errors.percentOver100'))
      return false
    }
    if (type === 'fixed' && (subtotal <= 0 || numericValue > subtotal)) {
      setError(t('discount.errors.exceedsSubtotal'))
      return false
    }
    // Also check fixed amount against max percentage
    if (type === 'fixed' && subtotal > 0) {
      const effectivePercent = (numericValue / subtotal) * 100
      if (effectivePercent > maxDiscountPercent) {
        setError(t('discount.errors.exceedsMax', { maxPercent: String(maxDiscountPercent) }))
        return false
      }
    }
    return true
  }

  function handleApply() {
    setError('')
    if (!validate()) return
    onApply({ type, value: numericValue, reason: reason.trim() })
    onClose()
  }

  function handleRemove() {
    onRemove()
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={<span className="text-lg font-bold">{t('discount.title')}</span>}
      size="sm"
      footer={
        <div className="flex gap-3">
          {currentDiscount.value > 0 && (
            <button
              type="button"
              onClick={handleRemove}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2.5 border-2 border-pp-danger bg-transparent text-pp-danger rounded-md font-medium hover:bg-pp-danger-soft"
            >
              <Trash2 size={16} aria-hidden="true" />
              {t('common.remove')}
            </button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:min-h-0 flex-1 py-2.5 border-2 border-pp-border bg-transparent text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-2 bg-transparent text-pp-fg-soft shadow-none active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2"
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={handleApply}
            disabled={!canDiscount || numericValue <= 0}
            className="h-auto min-h-[44px] xl:min-h-0 flex-1 py-2.5 bg-pp-primary text-pp-primary-fg rounded-md font-bold hover:bg-pp-primary-hover disabled:opacity-50 active:bg-pp-primary-hover"
          >
            {t('common.apply')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!allowDiscount && (
          <div className="bg-pp-warning-soft border border-pp-warning rounded-md p-3 text-sm text-pp-warning">
            {t('discount.disabled')}
          </div>
        )}

        {/* Discount Type Toggle */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-2">{t('discount.type')}</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => { setType('percentage'); setValue(''); setError('') }}
              disabled={!canDiscount}
              className={`min-h-[44px] flex items-center justify-center gap-2 py-3 rounded-md border-2 font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                type === 'percentage'
                  ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                  : 'border-pp-border bg-pp-surface text-pp-fg-soft hover:border-pp-border'
              }`}
            >
              <Percent size={18} aria-hidden="true" />
              {t('discount.percentage')}
            </button>
            <button
              type="button"
              onClick={() => { setType('fixed'); setValue(''); setError('') }}
              disabled={!canDiscount}
              className={`min-h-[44px] flex items-center justify-center gap-2 py-3 rounded-md border-2 font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                type === 'fixed'
                  ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                  : 'border-pp-border bg-pp-surface text-pp-fg-soft hover:border-pp-border'
              }`}
            >
              <DollarSign size={18} aria-hidden="true" />
              {t('discount.fixedAmount')}
            </button>
          </div>
        </div>

        {/* Discount Value */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-2">
            {type === 'percentage'
              ? t('discount.percentLabel', { maxPercent: String(maxDiscountPercent) })
              : t('discount.amount')}
          </label>
          <div className="relative">
            <Input
              type="number"
              step={type === 'percentage' ? '0.1' : '0.01'}
              min="0"
              max={type === 'percentage' ? maxDiscountPercent : subtotal}
              value={value}
              onChange={(e) => { setValue(e.target.value); setError('') }}
              disabled={!canDiscount}
              placeholder={type === 'percentage' ? '0' : moneyText(0, currencyCode)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-4 py-3 text-lg sm:text-lg font-bold border-2 border-pp-border bg-pp-surface text-pp-fg rounded-md focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary placeholder:text-pp-fg-muted disabled:opacity-50"
            />
            <span className="absolute end-4 top-1/2 -translate-y-1/2 text-pp-fg-muted font-medium">
              {type === 'percentage' ? '%' : getCurrencySymbol(currencyCode, moneyLocale)}
            </span>
          </div>
        </div>

        {/* Calculated Amount Preview */}
        {numericValue > 0 && (
          <div className="bg-pp-info-soft border border-pp-primary rounded-md p-3 text-center">
            <p className="text-sm text-pp-primary">{t('discount.amount')}</p>
            <p className="text-xl font-bold text-pp-primary">
              {displayMoney(calculatedAmount, currencyCode, { symbol: true, locale: moneyLocale })}
            </p>
            {type === 'percentage' && (
              <p className="text-xs text-pp-primary mt-1">
                {t('discount.percentPreview', { value: String(numericValue), currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(subtotal, currencyCode, { locale: moneyLocale }) })}
              </p>
            )}
          </div>
        )}

        {/* Reason */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-2">{t('discount.reason')}</label>
          <Input
            type="text"
            value={reason}
            onChange={(e) => { setReason(e.target.value); setError('') }}
            disabled={!canDiscount}
            placeholder={t('discount.reasonPlaceholder')}
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-4 py-2.5 border-2 border-pp-border bg-pp-surface text-pp-fg rounded-md focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary placeholder:text-pp-fg-muted disabled:opacity-50"
          />
        </div>

        {/* Error */}
        {error && (
          <p className="text-sm text-pp-danger font-medium">{error}</p>
        )}
      </div>
    </Modal>
  )
}
