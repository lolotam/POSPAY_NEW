'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { FileText, AlertCircle } from 'lucide-react'

interface OrderItemForInvoice {
  id: string
  itemName: string
  displayName?: string
  quantity: number
  fulfilledQuantity: number
}

interface CostCenter {
  id: string
  name: string
}

interface CreateSalesInvoiceModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (data: {
    fulfilledQuantities: Record<string, number>
    notes: string
    costCenterId?: string
  }) => void
  processing?: boolean
  orderNo: string
  items: OrderItemForInvoice[]
  costCenters?: CostCenter[]
}

export function CreateSalesInvoiceModal({
  isOpen,
  onClose,
  onConfirm,
  processing = false,
  orderNo,
  items,
  costCenters = [],
}: CreateSalesInvoiceModalProps) {
  const t = useTranslations('sales')
  const [fulfilledQtys, setFulfilledQtys] = useState<Record<string, number>>({})
  const [notes, setNotes] = useState('')
  const [costCenterId, setCostCenterId] = useState('')

  const requireCostCenter = costCenters.length > 0

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      const defaults: Record<string, number> = {}
      items.forEach(item => {
        const remaining = item.quantity - item.fulfilledQuantity
        defaults[item.id] = Math.max(0, remaining)
      })
      queueMicrotask(() => {
        setFulfilledQtys(defaults)
        setNotes('')
        setCostCenterId('')
      })
    }
  }, [isOpen, items])

  function handleQtyChange(itemId: string, value: string) {
    const qty = parseFloat(value) || 0
    setFulfilledQtys(prev => ({ ...prev, [itemId]: qty }))
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    // Validate at least one item has qty > 0
    const hasItems = Object.values(fulfilledQtys).some(q => q > 0)
    if (!hasItems) return

    onConfirm({
      fulfilledQuantities: fulfilledQtys,
      notes,
      costCenterId: costCenterId || undefined,
    })
  }

  const hasValidQtys = Object.values(fulfilledQtys).some(q => q > 0)

  // Check for over-fulfillment
  const hasOverfill = items.some(item => {
    const remaining = item.quantity - item.fulfilledQuantity
    return (fulfilledQtys[item.id] || 0) > remaining
  })

  const canSubmit = hasValidQtys && !hasOverfill && (!requireCostCenter || costCenterId)

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('invoiceModal.title', { orderNo })} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Info banner */}
        <div className="flex items-start gap-3 p-4 bg-pp-info-soft border border-pp-primary rounded">
          <FileText className="text-pp-primary shrink-0 mt-0.5" size={24} />
          <div>
            <p className="text-pp-info font-semibold">{t('invoiceModal.heading')}</p>
            <p className="text-pp-primary text-sm mt-1">
              {t('invoiceModal.body')}
            </p>
          </div>
        </div>

        {/* Items table */}
        <div className="overflow-x-auto border border-pp-border rounded">
          <table className="w-full text-sm">
            <thead className="bg-pp-surface-2">
              <tr>
                <th className="text-start px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase">{t('invoiceModal.itemColumn')}</th>
                <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase w-24">{t('invoiceModal.orderedColumn')}</th>
                <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase w-24">{t('invoiceModal.fulfilledColumn')}</th>
                <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase w-24">{t('invoiceModal.remainingColumn')}</th>
                <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase w-28">{t('invoiceModal.fulfillQtyColumn')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {items.map(item => {
                const remaining = item.quantity - item.fulfilledQuantity
                const currentQty = fulfilledQtys[item.id] || 0
                const isOverfill = currentQty > remaining

                return (
                  <tr key={item.id} className="hover:bg-pp-surface-2">
                    <td className="px-4 py-2 font-medium text-pp-fg">{item.displayName || item.itemName}</td>
                    <td className="px-4 py-2 text-end text-pp-fg-soft">{item.quantity}</td>
                    <td className="px-4 py-2 text-end text-pp-fg-soft">{item.fulfilledQuantity}</td>
                    <td className="px-4 py-2 text-end font-medium text-pp-fg">{remaining}</td>
                    <td className="px-4 py-2 text-end">
                      {remaining > 0 ? (
                        <input
                          type="number"
                          value={currentQty}
                          onChange={(e) => handleQtyChange(item.id, e.target.value)}
                          className={`w-24 px-2 py-1 text-end border rounded text-sm focus:outline-none focus:ring-1 focus:ring-pp-ring ${
                            isOverfill ? 'border-pp-danger' : 'border-pp-border'
                          }`}
                          min="0"
                          max={remaining}
                          step="any"
                        />
                      ) : (
                        <span className="text-pp-success text-xs font-medium">{t('invoiceModal.fullyFulfilled')}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Cost Center */}
        {requireCostCenter && (
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('invoiceModal.costCenterRequired')} <span className="text-pp-danger">*</span>
            </label>
            <select
              value={costCenterId}
              onChange={(e) => setCostCenterId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-pp-border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              required
            >
              <option value="">{t('invoiceModal.selectCostCenter')}</option>
              {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
            </select>
          </div>
        )}

        {/* Notes */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            {t('invoiceModal.notesLabel')}
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-pp-border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
            rows={2}
            placeholder={t('invoiceModal.notesPlaceholder')}
          />
        </div>

        {/* Warnings */}
        {hasOverfill && (
          <div className="flex items-center gap-2 p-3 bg-pp-danger-soft border border-pp-danger rounded text-pp-danger">
            <AlertCircle size={18} />
            <span className="text-sm">{t('invoiceModal.overfillWarning')}</span>
          </div>
        )}

        {!hasValidQtys && (
          <div className="flex items-center gap-2 p-3 bg-pp-warning-soft border border-pp-warning rounded text-pp-warning">
            <AlertCircle size={18} />
            <span className="text-sm">{t('invoiceModal.noQtyWarning')}</span>
          </div>
        )}

        {/* Actions */}
        <div className="flex justify-end gap-2 pt-4 border-t">
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            className="px-4 py-2 border border-pp-border rounded hover:bg-pp-surface-2 disabled:opacity-50"
          >
            {t('invoiceModal.cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSubmit || processing}
            className="px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {processing ? (
              t('invoiceModal.creating')
            ) : (
              <>
                <FileText size={16} />
                {t('invoiceModal.createInvoice')}
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  )
}
