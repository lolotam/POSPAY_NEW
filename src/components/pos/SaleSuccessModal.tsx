'use client'

import { CheckCircle, Printer } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { useTerminology } from '@/hooks/useTerminology'
import { useCurrency } from '@/hooks/useCurrency'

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
    <div className="fixed inset-0 bg-[var(--pp-overlay)] backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-pp-surface rounded-3xl w-full max-w-sm p-8 text-center shadow-pp-lg">
        <div className={`w-24 h-24 mx-auto mb-6 rounded-full flex items-center justify-center ${
          lastSale.isReturn ? 'bg-pp-danger-soft' : 'bg-pp-success-soft'
        }`}>
          <CheckCircle size={56} className={lastSale.isReturn ? 'text-pp-danger' : 'text-pp-success'} />
        </div>
        <h2 className="text-2xl font-bold text-pp-fg mb-2">
          {lastSale.isReturn ? 'Return Complete!' : `${terms.saleCompleted}!`}
        </h2>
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
            <button
              onClick={() => onPrintReceipt(lastSaleId)}
              className="w-full py-3.5 border-2 border-pp-border text-pp-fg-soft rounded-2xl font-medium hover:bg-pp-surface-2 transition-colors flex items-center justify-center gap-2"
            >
              <Printer size={18} />
              Print Receipt
            </button>
          )}
          <button
            onClick={onDismiss}
            className={`w-full py-4 text-pp-primary-fg rounded-2xl font-bold text-lg shadow-pp-lg transition-all ${
              lastSale.isReturn
                ? 'bg-gradient-to-r from-pp-danger to-pp-danger hover:from-pp-danger hover:to-pp-danger'
                : 'bg-gradient-to-r from-pp-primary to-pp-primary hover:from-pp-primary-hover hover:to-pp-primary'
            }`}
          >
            {lastSale.isReturn ? 'Continue' : terms.newSale}
          </button>
        </div>
      </div>
    </div>
  )
}
