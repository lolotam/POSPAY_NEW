'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FileText, AlertCircle } from 'lucide-react'

interface CostCenter {
  id: string
  name: string
}

interface CreatePurchaseInvoiceModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (data: {
    supplierInvoiceNo: string
    supplierBillDate: string
    costCenterId?: string
  }) => void
  processing?: boolean
  orderNo: string
  costCenters?: CostCenter[]
}

export function CreatePurchaseInvoiceModal({
  isOpen,
  onClose,
  onConfirm,
  processing = false,
  orderNo,
  costCenters = [],
}: CreatePurchaseInvoiceModalProps) {
  const t = useTranslations('purchasing')
  const tCommon = useTranslations('common')

  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('')
  const [supplierBillDate, setSupplierBillDate] = useState('')
  const [costCenterId, setCostCenterId] = useState('')

  const requireCostCenter = costCenters.length > 0

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => {
        setSupplierInvoiceNo('')
        setSupplierBillDate(new Date().toISOString().split('T')[0]) // Default to today
        setCostCenterId('')
      })
    }
  }, [isOpen])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!isOpen) {
      return
    }

    if (!supplierInvoiceNo.trim()) {
      return
    }

    if (!supplierBillDate) {
      return
    }

    onConfirm({
      supplierInvoiceNo: supplierInvoiceNo.trim(),
      supplierBillDate,
      costCenterId: costCenterId || undefined,
    })
  }

  const canSubmit = supplierInvoiceNo.trim() && supplierBillDate && (!requireCostCenter || costCenterId)

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('createInvoice.title', { orderNo })} size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Info banner */}
        <div className="flex items-start gap-3 p-4 bg-pp-info-soft border border-pp-primary rounded">
          <FileText className="text-pp-primary shrink-0 mt-0.5" size={24} />
          <div>
            <p className="text-pp-info font-semibold">{t('createInvoice.heading')}</p>
            <p className="text-pp-primary text-sm mt-1">
              {t('createInvoice.body')}
            </p>
          </div>
        </div>

        {/* Supplier Invoice Details */}
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('createInvoice.supplierInvoiceNo')} <span className="text-pp-danger">*</span>
            </label>
            <Input
              type="text"
              value={supplierInvoiceNo}
              onChange={(e) => setSupplierInvoiceNo(e.target.value)}
              className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
              placeholder={t('createInvoice.supplierInvoiceNoPlaceholder')}
              autoFocus
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('createInvoice.billDate')} <span className="text-pp-danger">*</span>
            </label>
            <Input
              type="date"
              value={supplierBillDate}
              onChange={(e) => setSupplierBillDate(e.target.value)}
              className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
              required
            />
          </div>
          {requireCostCenter && (
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('createInvoice.costCenter')} <span className="text-pp-danger">*</span>
              </label>
              <select
                value={costCenterId}
                onChange={(e) => setCostCenterId(e.target.value)}
                className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 text-[16px] md:text-sm border border-pp-border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                required
              >
                <option value="">{t('createInvoice.selectCostCenter')}</option>
                {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
              </select>
            </div>
          )}
        </div>

        {/* Warning if validation fails */}
        {!canSubmit && (
          <div className="flex items-center gap-2 p-3 bg-pp-warning-soft border border-pp-warning rounded text-pp-warning">
            <AlertCircle size={18} />
            <span className="text-sm">
              {!supplierInvoiceNo.trim()
                ? t('createInvoice.supplierInvoiceNoRequired')
                : !supplierBillDate
                ? t('createInvoice.billDateRequired')
                : t('createInvoice.costCenterRequired')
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
              t('createInvoice.creating')
            ) : (
              <>
                <FileText size={16} />
                {t('createInvoice.createInvoice')}
              </>
            )}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
