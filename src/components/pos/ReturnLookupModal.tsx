'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { Search, Package, Loader2 } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { Modal } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { useCurrency } from '@/hooks/useCurrency'
import { useFormatting } from '@/hooks/useFormatting'
import { useTranslations } from 'next-intl'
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
  const t = useTranslations('pos')
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  // Station 2.7d: the day of the sale is read in the zone of the screen, and
  // the amount of the sale keeps every digit of its column.
  const formatting = useFormatting()

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={<span className="text-lg font-bold text-pp-fg">{t('returnLookup.title')}</span>}
      size="lg"
    >
      <div className="grid grid-cols-2 gap-4 mb-6">
        <button
          type="button"
          onClick={onManualReturnMode}
          className="min-h-[44px] p-6 border-2 border-dashed border-pp-border rounded-2xl hover:border-pp-danger hover:bg-pp-danger-soft transition-colors text-center"
        >
          <span className="block w-full text-center">
            <Package size={40} className="mx-auto mb-3 text-pp-fg-muted" aria-hidden="true" />
            <span className="block font-semibold text-pp-fg">{t('returnLookup.manualEntry')}</span>
            <span className="block text-sm text-pp-fg-muted mt-1">{t('returnLookup.manualEntryHint')}</span>
          </span>
        </button>
        <div className="p-6 border-2 border-pp-danger bg-pp-danger-soft rounded-2xl text-center">
          <Search size={40} className="mx-auto mb-3 text-pp-danger" aria-hidden="true" />
          <div className="font-semibold text-pp-danger">{t('returnLookup.lookupInvoice')}</div>
          <div className="text-sm text-pp-fg-muted mt-1">{t('returnLookup.lookupInvoiceHint')}</div>
        </div>
      </div>

      <div className="mb-4">
        <div className="relative">
          <span className="absolute inset-y-0 start-0 ps-2.5 flex items-center pointer-events-none text-pp-fg-muted">
            <Search size={20} aria-hidden="true" />
          </span>
          <Input
            type="text"
            placeholder={t('returnLookup.searchPlaceholder')}
            data-testid="return-query" value={returnSearchQuery}
            onChange={(e) => setReturnSearchQuery(e.target.value)}
            size="lg"
            autoFocus
            className="min-h-[44px] xl:min-h-0 ps-8"
          />
        </div>
      </div>

      <div className="max-h-64 overflow-y-auto">
        {searchingReturns ? (
          <div className="text-center py-8">
            <Loader2 className="animate-spin mx-auto text-pp-danger" size={32} aria-hidden="true" />
            <p className="text-pp-fg-muted mt-2">{t('returnLookup.searching')}</p>
          </div>
        ) : returnSearchResults.length === 0 ? (
          <div className="text-center py-8 text-pp-fg-muted">
            {returnSearchQuery ? t('returnLookup.noSales') : t('returnLookup.enterInvoice')}
          </div>
        ) : (
          <div className="space-y-2">
            {returnSearchResults.map((sale) => (
              <button
                key={sale.id}
                type="button"
                data-testid="return-result" onClick={() => onLoadSaleForReturn(sale)}
                className="min-h-[44px] w-full p-4 border-2 border-pp-border rounded-md hover:border-pp-danger hover:bg-pp-danger-soft text-start transition-colors"
              >
                <span className="flex w-full justify-between items-start">
                  <span>
                    <span className="block font-bold text-pp-fg"><bdi dir="ltr">{sale.invoiceNo}</bdi>
                      {sale.restaurantPartNo && <> · {t('billSplit.part',{n:sale.restaurantPartNo})}</>}</span>
                    <span className="block text-sm text-pp-fg-muted">
                      {sale.customer?.name || t('returnLookup.walkIn')} &bull; {formatting.formatCivilDate(sale.createdAt)}
                    </span>
                  </span>
                  <span className="text-end">
                    <span className="block font-bold text-lg">{displayMoney(sale.total, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                    <span className="block text-xs text-pp-fg-muted">{t('returnLookup.itemCount', { count: sale.items?.length || 0, countText: String(sale.items?.length || 0) })}</span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
