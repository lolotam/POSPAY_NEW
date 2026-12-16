'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AlertTriangle, Package } from 'lucide-react'

export interface StockIssueItem {
  itemId: string // estimate item id
  partName: string
  inventoryItemId: string
  requiredQty: number
  availableStock: number
}

export interface ItemAdjustment {
  itemId: string
  action: 'convert' | 'skip' | 'partial'
  quantity?: number
}

interface StockAdjustmentModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (adjustments: ItemAdjustment[]) => void
  items: StockIssueItem[]
  processing?: boolean
}

type AdjustmentState = {
  [itemId: string]: {
    action: 'partial' | 'skip'
    quantity: number
  }
}

export function StockAdjustmentModal({
  isOpen,
  onClose,
  onConfirm,
  items,
  processing = false,
}: StockAdjustmentModalProps) {
  const t = useTranslations('inventory')
  const [adjustments, setAdjustments] = useState<AdjustmentState>({})

  // Initialize adjustments when modal opens
  useEffect(() => {
    if (isOpen && items.length > 0) {
      const initial: AdjustmentState = {}
      for (const item of items) {
        // Default to partial with available stock
        initial[item.itemId] = {
          action: item.availableStock > 0 ? 'partial' : 'skip',
          quantity: item.availableStock > 0 ? item.availableStock : 0,
        }
      }
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAdjustments(initial)
    }
  }, [isOpen, items])

  function handleActionChange(itemId: string, action: 'partial' | 'skip', availableStock: number) {
    setAdjustments(prev => ({
      ...prev,
      [itemId]: {
        action,
        quantity: action === 'partial' ? availableStock : 0,
      },
    }))
  }

  function handleQuantityChange(itemId: string, quantity: number, availableStock: number) {
    const validQty = Math.min(Math.max(0, quantity), availableStock)
    setAdjustments(prev => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        quantity: validQty,
        action: validQty > 0 ? 'partial' : 'skip',
      },
    }))
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    const result: ItemAdjustment[] = items.map(item => {
      const adj = adjustments[item.itemId]
      if (!adj || adj.action === 'skip' || adj.quantity === 0) {
        return { itemId: item.itemId, action: 'skip' as const }
      }
      return {
        itemId: item.itemId,
        action: 'partial' as const,
        quantity: adj.quantity,
      }
    })

    onConfirm(result)
  }

  // Count how many items will be converted (partial with qty > 0)
  const itemsToConvert = items.filter(item => {
    const adj = adjustments[item.itemId]
    return adj && adj.action === 'partial' && adj.quantity > 0
  }).length

  const itemsToSkip = items.length - itemsToConvert

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('stockAdjustmentModal.title')} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 p-4 bg-pp-warning-soft border border-pp-warning rounded">
          <AlertTriangle className="text-pp-warning shrink-0 mt-0.5" size={24} />
          <div>
            <p className="text-pp-warning font-semibold">{t('stockAdjustmentModal.insufficient')}</p>
            <p className="text-pp-warning text-sm mt-1">
              {t('stockAdjustmentModal.instructions')}
            </p>
          </div>
        </div>

        <div className="space-y-3 max-h-[400px] overflow-y-auto">
          {items.map(item => {
            const adj = adjustments[item.itemId] || { action: 'skip', quantity: 0 }
            const hasStock = item.availableStock > 0

            return (
              <div key={item.itemId} className="p-4 border rounded bg-pp-surface-2">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Package className="text-pp-fg-muted mt-1" size={20} />
                    <div>
                      <p className="font-medium">{item.partName}</p>
                      <p className="text-sm text-pp-fg-soft">
                        {t('stockAdjustmentModal.required')} <span className="font-medium text-pp-danger">{item.requiredQty}</span>
                        {' | '}
                        {t('stockAdjustmentModal.available')} <span className={`font-medium ${hasStock ? 'text-pp-success' : 'text-pp-danger'}`}>
                          {item.availableStock}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hasStock ? (
                      <>
                        <select
                          value={adj.action}
                          onChange={(e) => handleActionChange(item.itemId, e.target.value as 'partial' | 'skip', item.availableStock)}
                          className="min-h-[44px] xl:min-h-0 px-3 py-1.5 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
                        >
                          <option value="partial">{t('stockAdjustmentModal.partial')}</option>
                          <option value="skip">{t('stockAdjustmentModal.skip')}</option>
                        </select>

                        {adj.action === 'partial' && (
                          <Input
                            type="number"
                            min={1}
                            max={item.availableStock}
                            value={adj.quantity}
                            onChange={(e) => handleQuantityChange(item.itemId, parseInt(e.target.value) || 0, item.availableStock)}
                            className="h-auto min-h-[44px] xl:min-h-0 w-20 px-2 py-1.5 border-pp-border bg-pp-surface text-pp-fg rounded text-[16px] sm:text-[16px] md:text-sm text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
                          />
                        )}
                      </>
                    ) : (
                      <span className="px-3 py-1.5 bg-pp-danger-soft text-pp-danger text-sm rounded">
                        {t('stockAdjustmentModal.noStock')}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <div className="p-3 bg-pp-surface-2 rounded">
          <div className="flex justify-between text-sm">
            <span>{t('stockAdjustmentModal.convertCount')}</span>
            <span className="font-medium text-pp-success">{itemsToConvert}</span>
          </div>
          <div className="flex justify-between text-sm mt-1">
            <span>{t('stockAdjustmentModal.skipCount')}</span>
            <span className="font-medium text-pp-warning">{itemsToSkip}</span>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={processing}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 disabled:opacity-50 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {t('stockAdjustmentModal.cancel')}
          </Button>
          <Button
            type="submit"
            disabled={processing}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {processing ? t('stockAdjustmentModal.converting') : t('stockAdjustmentModal.continue')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
