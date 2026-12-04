'use client'

import { CheckCircle, Printer } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { useTerminology } from '@/hooks/useTerminology'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'

interface SaleSuccessModalProps {
  lastSale: { invoiceNo: string; total: number; isReturn: boolean } | null
  lastSaleId: string | null
  onDismiss: () => void
  onPrintReceipt: (saleId: string) => void
  printingReceipt?: boolean
}

export function SaleSuccessModal({ lastSale, lastSaleId, onDismiss, onPrintReceipt }: SaleSuccessModalProps) {
  const terms = useTerminology()
  const { currency: currencyCode } = useCurrency()
  if (!lastSale) return null

  return (
    <Modal
      isOpen={!!lastSale}
      onClose={onDismiss}
      title={
        <span className="text-2xl font-bold text-pp-fg">
          {lastSale.isReturn ? 'Return Complete!' : `${terms.saleCompleted}!`}
        </span>
      }
      size="sm"
    >
      <div className="text-center">
        <div className={`w-24 h-24 mx-auto mb-6 rounded-full flex items-center justify-center ${
          lastSale.isReturn ? 'bg-pp-danger-soft' : 'bg-pp-success-soft'
        }`}>
          <CheckCircle size={56} className={lastSale.isReturn ? 'text-pp-danger' : 'text-pp-success'} aria-hidden="true" />
        </div>
        <p className="text-pp-fg-muted mb-1">Invoice Number</p>
        <p className="text-xl font-bold text-pp-primary mb-6">{lastSale.invoiceNo}</p>
        <div className={`rounded-2xl p-5 mb-6 ${lastSale.isReturn ? 'bg-pp-danger-soft' : 'bg-pp-surface-2'}`}>
          <p className="text-sm text-pp-fg-muted mb-1">{lastSale.isReturn ? 'Refund Amount' : 'Total'}</p>
          <p className={`text-4xl font-bold ${lastSale.isReturn ? 'text-pp-danger' : 'text-pp-fg'}`}>
            {currencyCode} {displayMoney(lastSale.total, currencyCode)}
          </p>
        </div>
        <div className="space-y-3">
          {lastSaleId && (
            <Button
              type="button"
              variant="outline"
              onClick={() => onPrintReceipt(lastSaleId)}
              className="min-h-[44px] xl:min-h-0 w-full py-3.5 border-2 border-pp-border text-pp-fg-soft rounded-2xl font-medium hover:bg-pp-surface-2 transition-colors flex items-center justify-center gap-2"
            >
              <Printer size={18} aria-hidden="true" />
              Print Receipt
            </Button>
          )}
          <Button
            type="button"
            variant="default"
            onClick={onDismiss}
            className={`min-h-[44px] xl:min-h-0 w-full py-4 text-pp-primary-fg rounded-2xl font-bold text-lg shadow-pp-lg transition-all ${
              lastSale.isReturn
                ? 'bg-gradient-to-r from-pp-danger to-pp-danger hover:from-pp-danger hover:to-pp-danger'
                : 'bg-gradient-to-r from-pp-primary to-pp-primary hover:from-pp-primary-hover hover:to-pp-primary'
            }`}
          >
            {lastSale.isReturn ? 'Continue' : terms.newSale}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
