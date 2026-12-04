'use client'

import { useState, useEffect, useRef } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { X, Scale } from 'lucide-react'
import { FormInput } from '@/components/ui/form-elements'
import { useCurrency } from '@/hooks/useCurrency'
import type { Item } from './types'

interface WeightInputModalProps {
  isOpen: boolean
  item: Item | null
  onClose: () => void
  onConfirm: (weight: number) => void
}

export function WeightInputModal({ isOpen, item, onClose, onConfirm }: WeightInputModalProps) {
  const { currency: currencyCode } = useCurrency()
  const [weight, setWeight] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWeight('')
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [isOpen])

  if (!isOpen || !item) return null

  const unitPrice = parseFloat(item.sellingPrice)
  const weightNum = parseFloat(weight) || 0
  const total = weightNum * unitPrice
  const unit = 'kg'

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (weightNum <= 0) return
    onConfirm(weightNum)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--pp-overlay)]">
      <div className="bg-pp-surface rounded-2xl shadow-pp-lg w-full max-w-sm mx-4">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div className="flex items-center gap-2">
            <Scale size={20} className="text-pp-primary" />
            <h3 className="font-bold text-lg">Enter Weight</h3>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-pp-surface-2 rounded">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Item info */}
          <div className="bg-pp-surface-2 rounded-md p-3">
            <p className="font-semibold text-pp-fg">{item.name}</p>
            <p className="text-sm text-pp-fg-muted mt-1">
              {currencyCode} {displayMoney(unitPrice, currencyCode)} / {unit}
            </p>
          </div>

          {/* Weight input */}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Weight ({unit})
            </label>
            <FormInput
              ref={inputRef}
              type="number"
              step="0.001"
              min="0.001"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              placeholder="0.000"
              inputSize="lg"
              autoFocus
            />
          </div>

          {/* Calculated total */}
          {weightNum > 0 && (
            <div className="flex justify-between items-center bg-pp-info-soft rounded-md p-3">
              <span className="text-sm text-pp-fg-soft">
                {weightNum.toFixed(3)} {unit} x {currencyCode} {displayMoney(unitPrice, currencyCode)}
              </span>
              <span className="text-lg font-bold text-pp-primary">
                {currencyCode} {displayMoney(total, currencyCode)}
              </span>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 bg-pp-surface-2 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={weightNum <= 0}
              className="flex-1 py-3 bg-pp-primary text-pp-primary-fg rounded-md font-bold hover:bg-pp-primary-hover transition-colors disabled:opacity-50"
            >
              Add to Cart
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
