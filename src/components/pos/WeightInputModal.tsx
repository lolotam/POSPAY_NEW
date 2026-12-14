'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useRef } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { computeWeightedLinePrice } from '@/lib/pos/cart-money'
import { Scale } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useCurrency } from '@/hooks/useCurrency'
import { useTranslations } from 'next-intl'
import type { Item } from './types'

interface WeightInputModalProps {
  isOpen: boolean
  item: Item | null
  onClose: () => void
  onConfirm: (weight: number) => void
}

export function WeightInputModal({ isOpen, item, onClose, onConfirm }: WeightInputModalProps) {
  const t = useTranslations('pos')
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const [weight, setWeight] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  // Keep the last item while the parent clears it, so the Modal can play its
  // exit animation instead of unmounting abruptly.
  const [lastItem, setLastItem] = useState(item)
  if (item && item !== lastItem) {
    setLastItem(item)
  }
  const shownItem = item ?? lastItem

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWeight('')
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [isOpen])

  if (!shownItem) return null

  const unitPrice = parseFloat(shownItem.sellingPrice)
  const weightNum = parseFloat(weight) || 0
  // Station 2.7d: the line of a weighed item is priced by the shared
  // `computeWeightedLinePrice`, the helper the route of the sale prices it
  // with, so the screen and the route price the weight the same way.
  const total = computeWeightedLinePrice(shownItem.sellingPrice, weightNum, currencyCode)
  const unit = t('common.kg')

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (weightNum <= 0) return
    onConfirm(weightNum)
  }

  return (
    <Modal
      isOpen={isOpen && !!item}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <Scale size={20} className="text-pp-primary" aria-hidden="true" />
          <span className="font-bold text-lg">{t('weight.title')}</span>
        </span>
      }
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Item info */}
        <div className="bg-pp-surface-2 rounded-md p-3">
          <p className="font-semibold text-pp-fg">{shownItem.name}</p>
          <p className="text-sm text-pp-fg-muted mt-1">
            {displayMoney(unitPrice, currencyCode, { symbol: true, locale: moneyLocale })} / {unit}
          </p>
        </div>

        {/* Weight input */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            {t('weight.label', { unit })}
          </label>
          <Input
            ref={inputRef}
            type="number"
            step="0.001"
            min="0.001"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            placeholder="0.000"
            size="lg"
            autoFocus
            className="min-h-[44px] xl:min-h-0"
          />
        </div>

        {/* Calculated total */}
        {weightNum > 0 && (
          <div className="flex justify-between items-center bg-pp-info-soft rounded-md p-3">
            <span className="text-sm text-pp-fg-soft">
              {weightNum.toFixed(3)} {unit} x {displayMoney(unitPrice, currencyCode, { symbol: true, locale: moneyLocale })}
            </span>
            <span className="text-lg font-bold text-pp-primary">
              {displayMoney(total, currencyCode, { symbol: true, locale: moneyLocale })}
            </span>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:min-h-0 flex-1 py-3 bg-pp-surface-2 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 transition-colors border-0 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:hover:bg-pp-surface-3"
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={weightNum <= 0}
            className="h-auto min-h-[44px] xl:min-h-0 flex-1 py-3 bg-pp-primary text-pp-primary-fg rounded-md font-bold hover:bg-pp-primary-hover transition-colors disabled:opacity-50 active:bg-pp-primary-hover"
          >
            {t('common.addToCart')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
