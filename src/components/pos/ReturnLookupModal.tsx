'use client'

import { Search, X, Package, Loader2 } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { FormInput } from '@/components/ui/form-elements'
import { useCurrency } from '@/hooks/useCurrency'
import type { SaleForReturn } from './types'

interface ReturnLookupModalProps {
  isOpen: boolean
  onClose: () => void
  onLoadSaleForReturn: (sale: SaleForReturn) => void
  onManualReturnMode: () => void
  returnSearchQuery: string
  setReturnSearchQuery: (query: string) => void
  returnSearchResults: SaleForReturn[]
  searchingReturns: boolean
}

export function ReturnLookupModal({
  isOpen,
  onClose,
  onLoadSaleForReturn,
  onManualReturnMode,
  returnSearchQuery,
  setReturnSearchQuery,
  returnSearchResults,
  searchingReturns,
}: ReturnLookupModalProps) {
  const { currency: currencyCode } = useCurrency()
  if (!isOpen) return null

  return (
    <div className="fixed inset-0 bg-[var(--pp-overlay)] backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-pp-surface rounded-3xl shadow-pp-lg w-full max-w-2xl overflow-hidden">
        <div className="px-6 py-5 border-b flex items-center justify-between">
          <h2 className="text-lg font-bold text-pp-fg">Process Return</h2>
          <button
            onClick={onClose}
            className="p-2 hover:bg-pp-surface-2 rounded-md"
          >
            <X size={20} />
          </button>
        </div>
        <div className="p-6">
          <div className="grid grid-cols-2 gap-4 mb-6">
            <button
              onClick={onManualReturnMode}
              className="p-6 border-2 border-dashed border-pp-border rounded-2xl hover:border-pp-danger hover:bg-pp-danger-soft transition-colors text-center"
            >
              <Package size={40} className="mx-auto mb-3 text-pp-fg-muted" />
              <div className="font-semibold text-pp-fg">Manual Entry</div>
              <div className="text-sm text-pp-fg-muted mt-1">Add return items manually</div>
            </button>
            <div className="p-6 border-2 border-pp-danger bg-pp-danger-soft rounded-2xl text-center">
              <Search size={40} className="mx-auto mb-3 text-pp-danger" />
              <div className="font-semibold text-pp-danger">Lookup Invoice</div>
              <div className="text-sm text-pp-fg-muted mt-1">Search existing invoice</div>
            </div>
          </div>

          <div className="mb-4">
            <FormInput
              type="text"
              placeholder="Search by invoice number or customer..."
              value={returnSearchQuery}
              onChange={(e) => setReturnSearchQuery(e.target.value)}
              leftIcon={<Search size={20} />}
              inputSize="lg"
              autoFocus
            />
          </div>

          <div className="max-h-64 overflow-y-auto">
            {searchingReturns ? (
              <div className="text-center py-8">
                <Loader2 className="animate-spin mx-auto text-pp-danger" size={32} />
                <p className="text-pp-fg-muted mt-2">Searching...</p>
              </div>
            ) : returnSearchResults.length === 0 ? (
              <div className="text-center py-8 text-pp-fg-muted">
                {returnSearchQuery ? 'No sales found' : 'Enter invoice number to search'}
              </div>
            ) : (
              <div className="space-y-2">
                {returnSearchResults.map((sale) => (
                  <button
                    key={sale.id}
                    onClick={() => onLoadSaleForReturn(sale)}
                    className="w-full p-4 border-2 border-pp-border rounded-md hover:border-pp-danger hover:bg-pp-danger-soft text-start transition-colors"
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="font-bold text-pp-fg">{sale.invoiceNo}</div>
                        <div className="text-sm text-pp-fg-muted">
                          {sale.customer?.name || 'Walk-in'} &bull; {new Date(sale.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                      <div className="text-end">
                        <div className="font-bold text-lg">{currencyCode} {displayMoney(parseFloat(sale.total), currencyCode)}</div>
                        <div className="text-xs text-pp-fg-muted">{sale.items?.length || 0} items</div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
