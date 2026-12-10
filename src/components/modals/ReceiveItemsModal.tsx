'use client'

import { useState, useEffect, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Package, CheckCircle, AlertCircle, FileText } from 'lucide-react'

export interface ReceiveItemData {
  id: string          // purchaseOrderItem.id
  itemId: string | null
  itemName: string
  itemSku: string | null
  displayName?: string
  orderedQty: number
  receivedQty: number  // Already received (cumulative)
}

interface ReceivingItem {
  itemId: string      // purchaseOrderItem.id
  receivingNow: number
  notes: string
}

interface ReceiveItemsModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (data: {
    items: { itemId: string; receivedQuantity: number; notes?: string }[]
    updateStock: boolean
    notes: string
    supplierInvoiceNo: string
    supplierBillDate: string
  }) => void
  items: ReceiveItemData[]
  processing?: boolean
  orderNo: string
}

export function ReceiveItemsModal({
  isOpen,
  onClose,
  onConfirm,
  items,
  processing = false,
  orderNo,
}: ReceiveItemsModalProps) {
  const t = useTranslations('purchasing')
  const tCommon = useTranslations('common')

  const [receivingItems, setReceivingItems] = useState<ReceivingItem[]>([])
  const [updateStock, setUpdateStock] = useState(true)
  const [overallNotes, setOverallNotes] = useState('')
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('')
  const [supplierBillDate, setSupplierBillDate] = useState('')

  // Initialize receiving items when modal opens - intentional prop->state sync for modal pattern
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (isOpen && items.length > 0) {
      const initial: ReceivingItem[] = items.map(item => ({
        itemId: item.id,
        receivingNow: 0,
        notes: '',
      }))
      setReceivingItems(initial)
      setUpdateStock(true)
      setOverallNotes('')
      setSupplierInvoiceNo('')
      setSupplierBillDate(new Date().toISOString().split('T')[0]) // Default to today
    }
  }, [isOpen, items])
  /* eslint-enable react-hooks/set-state-in-effect */

  // Calculate totals and summary
  const summary = useMemo(() => {
    let totalOrdered = 0
    let totalPreviouslyReceived = 0
    let totalReceivingNow = 0

    items.forEach((item, index) => {
      totalOrdered += item.orderedQty
      totalPreviouslyReceived += item.receivedQty
      totalReceivingNow += receivingItems[index]?.receivingNow || 0
    })

    const totalAfterReceive = totalPreviouslyReceived + totalReceivingNow
    const percentComplete = totalOrdered > 0 ? Math.round((totalAfterReceive / totalOrdered) * 100) : 0
    const itemsWithQuantity = receivingItems.filter(r => r.receivingNow > 0).length

    return {
      totalOrdered,
      totalPreviouslyReceived,
      totalReceivingNow,
      totalAfterReceive,
      percentComplete,
      itemsWithQuantity,
    }
  }, [items, receivingItems])

  function handleQuantityChange(index: number, value: number) {
    const item = items[index]
    const maxReceivable = item.orderedQty - item.receivedQty
    const validValue = Math.min(Math.max(0, value), maxReceivable)

    setReceivingItems(prev => {
      const updated = [...prev]
      updated[index] = { ...updated[index], receivingNow: validValue }
      return updated
    })
  }

  function handleNotesChange(index: number, value: string) {
    setReceivingItems(prev => {
      const updated = [...prev]
      updated[index] = { ...updated[index], notes: value }
      return updated
    })
  }

  function handleReceiveAll() {
    setReceivingItems(prev => {
      return prev.map((ri, index) => {
        const item = items[index]
        const maxReceivable = item.orderedQty - item.receivedQty
        return { ...ri, receivingNow: maxReceivable }
      })
    })
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!isOpen) {
      return
    }

    // Filter items with quantity > 0
    const itemsToReceive = receivingItems
      .filter(ri => ri.receivingNow > 0)
      .map(ri => ({
        itemId: ri.itemId,
        receivedQuantity: ri.receivingNow,
        notes: ri.notes || undefined,
      }))

    if (itemsToReceive.length === 0) {
      return // No items to receive
    }

    if (!supplierInvoiceNo.trim()) {
      return // Supplier invoice no is required
    }

    if (!supplierBillDate) {
      return // Bill date is required
    }

    onConfirm({
      items: itemsToReceive,
      updateStock,
      notes: overallNotes,
      supplierInvoiceNo: supplierInvoiceNo.trim(),
      supplierBillDate,
    })
  }

  const canSubmit = summary.itemsWithQuantity > 0 && supplierInvoiceNo.trim() && supplierBillDate

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('receive.title', { orderNo })} size="xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Info banner */}
        <div className="flex items-start gap-3 p-4 bg-pp-info-soft border border-pp-primary rounded">
          <Package className="text-pp-primary shrink-0 mt-0.5" size={24} />
          <div>
            <p className="text-pp-info font-semibold">{t('receive.heading')}</p>
            <p className="text-pp-primary text-sm mt-1">
              {t('receive.body')}
            </p>
          </div>
        </div>

        {/* Items table */}
        <div className="border border-pp-border rounded overflow-hidden">
          <div className="max-h-[350px] overflow-auto">
            <table className="w-full text-[12px] md:text-sm">
              <thead className="sticky top-0 z-10 bg-pp-surface-2">
                <tr>
                  <th className="px-3 py-2 text-start font-medium text-pp-fg-soft text-[11px] md:text-xs whitespace-nowrap">{t('receive.columnItem')}</th>
                  <th className="px-3 py-2 text-end font-medium text-pp-fg-soft w-20 text-[11px] md:text-xs whitespace-nowrap">{t('receive.columnOrdered')}</th>
                  <th className="px-3 py-2 text-end font-medium text-pp-fg-soft w-24 text-[11px] md:text-xs whitespace-nowrap">{t('receive.columnReceived')}</th>
                  <th className="px-3 py-2 text-center font-medium text-pp-fg-soft w-28 text-[11px] md:text-xs whitespace-nowrap">{t('receive.columnReceiving')}</th>
                  <th className="px-3 py-2 text-end font-medium text-pp-fg-soft w-24 text-[11px] md:text-xs whitespace-nowrap">{t('receive.columnRemaining')}</th>
                  <th className="px-3 py-2 text-start font-medium text-pp-fg-soft w-32 text-[11px] md:text-xs whitespace-nowrap">{t('receive.columnNotes')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {items.map((item, index) => {
                  const receivingNow = receivingItems[index]?.receivingNow || 0
                  const remaining = item.orderedQty - item.receivedQty - receivingNow
                  const maxReceivable = item.orderedQty - item.receivedQty
                  const isFullyReceived = maxReceivable <= 0

                  return (
                    <tr key={item.id} className={isFullyReceived ? 'bg-pp-success-soft' : ''}>
                      <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                        <div className="font-medium text-pp-fg">{item.displayName || item.itemName}</div>
                      </td>
                      <td className="px-3 py-2 text-end text-pp-fg-soft text-[12px] md:text-sm whitespace-nowrap">
                        {item.orderedQty}
                      </td>
                      <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                        <span className={item.receivedQty > 0 ? 'text-pp-success font-medium' : 'text-pp-fg-muted'}>
                          {item.receivedQty}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center text-[12px] md:text-sm whitespace-nowrap">
                        {isFullyReceived ? (
                          <span className="inline-flex items-center gap-1 text-pp-success text-xs">
                            <CheckCircle size={14} />
                            {t('receive.complete')}
                          </span>
                        ) : (
                          <Input
                            type="number"
                            min={0}
                            max={maxReceivable}
                            value={receivingNow || ''}
                            onChange={(e) => handleQuantityChange(index, parseFloat(e.target.value) || 0)}
                            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-20 px-2 py-1 text-center text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary mx-auto"
                            placeholder="0"
                          />
                        )}
                      </td>
                      <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                        {isFullyReceived ? (
                          <span className="text-pp-success">0</span>
                        ) : (
                          <span className={remaining === 0 && receivingNow > 0 ? 'text-pp-success font-medium' : 'text-pp-fg-soft'}>
                            {remaining}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                        {!isFullyReceived && (
                          <Input
                            type="text"
                            value={receivingItems[index]?.notes || ''}
                            onChange={(e) => handleNotesChange(index, e.target.value)}
                            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full min-w-[100px] px-2 py-1 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                            placeholder={t('receive.notesPlaceholder')}
                          />
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Quick actions */}
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            onClick={handleReceiveAll}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 text-sm text-pp-primary hover:bg-pp-surface-2 hover:text-pp-primary hover:underline dark:hover:bg-pp-surface-2 dark:hover:text-pp-primary"
          >
            {t('receive.receiveAll')}
          </Button>
        </div>

        {/* Summary */}
        <div className="p-4 bg-pp-surface-2 rounded">
          <h4 className="text-sm font-medium text-pp-fg-soft mb-3">{t('receive.summaryTitle')}</h4>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
            <div>
              <span className="text-pp-fg-muted">{t('receive.totalOrdered')}</span>
              <p className="font-semibold text-pp-fg">{summary.totalOrdered}</p>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('receive.alreadyReceived')}</span>
              <p className="font-semibold text-pp-success">{summary.totalPreviouslyReceived}</p>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('receive.receivingNow')}</span>
              <p className="font-semibold text-pp-primary">{summary.totalReceivingNow}</p>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('receive.completion')}</span>
              <p className="font-semibold text-pp-fg">{summary.percentComplete}%</p>
            </div>
          </div>

          {/* Progress bar */}
          <div className="mt-3">
            <div className="w-full bg-pp-surface-3 rounded-full h-2.5">
              <div
                className="bg-pp-success h-2.5 rounded-full transition-all duration-300"
                style={{ width: `${Math.min(summary.percentComplete, 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Supplier Invoice Details */}
        <div className="p-4 bg-pp-info-soft rounded border border-pp-primary">
          <div className="flex items-center gap-2 mb-3">
            <FileText className="text-pp-primary" size={18} />
            <h4 className="text-sm font-medium text-pp-info">{t('receive.supplierInvoiceTitle')}</h4>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('receive.supplierInvoiceNo')} <span className="text-pp-danger">*</span>
              </label>
              <Input
                type="text"
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                placeholder={t('receive.supplierInvoiceNoPlaceholder')}
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('receive.billDate')} <span className="text-pp-danger">*</span>
              </label>
              <Input
                type="date"
                value={supplierBillDate}
                onChange={(e) => setSupplierBillDate(e.target.value)}
                className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                required
              />
            </div>
          </div>
        </div>

        {/* Options */}
        <div className="space-y-3">
          <label className="flex items-center gap-2 cursor-pointer min-h-[44px] xl:min-h-0">
            <input
              type="checkbox"
              checked={updateStock}
              onChange={(e) => setUpdateStock(e.target.checked)}
              className="w-4 h-4 text-pp-primary border-pp-border rounded focus:ring-pp-ring"
            />
            <span className="text-sm text-pp-fg-soft">
              {t('receive.updateStock')}
            </span>
          </label>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('receive.overallNotes')}
            </label>
            <textarea
              value={overallNotes}
              onChange={(e) => setOverallNotes(e.target.value)}
              className="w-full px-3 py-2 text-[16px] md:text-sm border border-pp-border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              rows={2}
              placeholder={t('receive.overallNotesPlaceholder')}
            />
          </div>
        </div>

        {/* Warning if validation fails */}
        {!canSubmit && (
          <div className="flex items-center gap-2 p-3 bg-pp-warning-soft border border-pp-warning rounded text-pp-warning">
            <AlertCircle size={18} />
            <span className="text-sm">
              {summary.itemsWithQuantity === 0
                ? t('receive.noItemsError')
                : !supplierInvoiceNo.trim()
                ? t('receive.supplierInvoiceNoRequired')
                : t('receive.billDateRequired')
              }
            </span>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-pp-border">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={processing}
            className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
          >
            {tCommon('cancel')}
          </Button>
          <Button
            type="submit"
            disabled={!canSubmit || processing || !isOpen}
            className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {processing ? (
              t('receive.processing')
            ) : (
              <>
                <CheckCircle size={16} />
                {t('receive.receiveItems', { count: summary.itemsWithQuantity, countText: String(summary.itemsWithQuantity) })}
              </>
            )}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
