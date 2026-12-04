'use client'

import { useState } from 'react'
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

  // Keep the last sale while the parent clears it, so the Modal can play its
  // exit animation instead of unmounting abruptly.
  const [lastSaleState, setLastSaleState] = useState(lastSale)
  if (lastSale && lastSale !== lastSaleState) {
    setLastSaleState(lastSale)
  }
  const shownSale = lastSale ?? lastSaleState

  if (!shownSale) return null

  return (
    <Modal
      isOpen={!!lastSale}
      onClose={onDismiss}
      title={
        <span className="text-2xl font-bold text-pp-fg">
          {shownSale.isReturn ? 'Return Complete!' : `${terms.saleCompleted}!`}
        </span>
      }
      size="sm"
    >
      <div className="text-center">
        <div className={`w-24 h-24 mx-auto mb-6 rounded-full flex items-center justify-center ${
          shownSale.isReturn ? 'bg-pp-danger-soft' : 'bg-pp-success-soft'
        }`}>
          <CheckCircle size={56} className={shownSale.isReturn ? 'text-pp-danger' : 'text-pp-success'} aria-hidden="true" />
        </div>
        <p className="text-pp-fg-muted mb-1">Invoice Number</p>
        <p className="text-xl font-bold text-pp-primary mb-6">{shownSale.invoiceNo}</p>
        <div className={`rounded-2xl p-5 mb-6 ${shownSale.isReturn ? 'bg-pp-danger-soft' : 'bg-pp-surface-2'}`}>
          <p className="text-sm text-pp-fg-muted mb-1">{shownSale.isReturn ? 'Refund Amount' : 'Total'}</p>
          <p className={`text-4xl font-bold ${shownSale.isReturn ? 'text-pp-danger' : 'text-pp-fg'}`}>
            {currencyCode} {displayMoney(shownSale.total, currencyCode)}
          </p>
        </div>
        <div className="space-y-3">
          {lastSaleId && (
            <Button
              type="button"
              variant="outline"
              onClick={() => onPrintReceipt(lastSaleId)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full py-3.5 border-2 border-pp-border text-pp-fg-soft rounded-2xl font-medium hover:bg-pp-surface-2 transition-colors flex items-center justify-center gap-2 bg-transparent text-pp-fg-soft shadow-none active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2"
            >
              <Printer size={18} aria-hidden="true" />
              Print Receipt
            </Button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            className={`min-h-[44px] w-full py-4 text-pp-primary-fg rounded-2xl font-bold text-lg shadow-pp-lg transition-all ${
              shownSale.isReturn
                ? 'bg-gradient-to-r from-pp-danger to-pp-danger hover:from-pp-danger hover:to-pp-danger active:from-pp-danger active:to-pp-danger'
                : 'bg-gradient-to-r from-pp-primary to-pp-primary hover:from-pp-primary-hover hover:to-pp-primary active:from-pp-primary-hover active:to-pp-primary-hover'
            }`}
          >
            {shownSale.isReturn ? 'Continue' : terms.newSale}
          </button>
        </div>
      </div>
    </Modal>
  )
}
