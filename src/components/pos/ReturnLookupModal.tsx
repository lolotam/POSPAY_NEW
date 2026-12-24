'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { Search, Package, Loader2 } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { Modal } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { useCurrency } from '@/hooks/useCurrency'
import { useFormatting } from '@/hooks/useFormatting'
import { ReturnUnitSelector } from '@/components/uom/ReturnUnitSelector'
import { loadSaleReturnSourceLines } from '@/lib/pos/return-sources'
import type { SaleForReturn } from './types'
import type {
  ReturnPreviewData,
  ReturnPreviewRefusal,
  ReturnPreviewRequestPayload,
  ReturnSourceLine,
} from '@/lib/pos/return-cart'

interface ReturnLookupModalProps {
  isOpen: boolean
  onClose: () => void
  onLoadSaleForReturn: (sale: SaleForReturn) => void
  onManualReturnMode: () => void
  returnSearchQuery: string
  setReturnSearchQuery: (query: string) => void
  returnSearchResults: SaleForReturn[]
  searchingReturns: boolean
  onConfirmUnitReturn?: (args: {
    sale: SaleForReturn
    request: ReturnPreviewRequestPayload
    preview: ReturnPreviewData | null
    lines: ReturnSourceLine[]
  }) => Promise<ReturnPreviewRefusal | null | void> | ReturnPreviewRefusal | null | void
  fetchImpl?: typeof fetch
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
  onConfirmUnitReturn,
  fetchImpl,
}: ReturnLookupModalProps) {
  const t = useTranslations('pos')
  const locale = useLocale()
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  // Station 2.7d: the day of the sale is read in the zone of the screen, and
  // the amount of the sale keeps every digit of its column.
  const formatting = useFormatting()
  const [previewSale, setPreviewSale] = useState<SaleForReturn | null>(null)
  const [previewLines, setPreviewLines] = useState<ReturnSourceLine[]>([])
  const [previewCurrency, setPreviewCurrency] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState(false)
  const [previewExternalRefusal, setPreviewExternalRefusal] = useState<ReturnPreviewRefusal | null>(null)
  const [prevOpen, setPrevOpen] = useState(isOpen)
  const previewSeqRef = useRef(0)
  const previewControllerRef = useRef<AbortController | null>(null)

  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen)
    if (!isOpen) {
      setPreviewSale(null)
      setPreviewLines([])
      setPreviewCurrency('')
      setPreviewLoading(false)
      setPreviewError(false)
      setPreviewExternalRefusal(null)
    }
  }

  const loadPreviewForSale = async (sale: SaleForReturn) => {
    previewSeqRef.current += 1
    const seq = previewSeqRef.current
    previewControllerRef.current?.abort()
    const controller = new AbortController()
    previewControllerRef.current = controller
    setPreviewLoading(true)
    setPreviewError(false)
    setPreviewExternalRefusal(null)
    try {
      const result = await loadSaleReturnSourceLines({
        saleId: sale.id,
        locale,
        fetchImpl,
        signal: controller.signal,
      })
      if (seq !== previewSeqRef.current) return
      setPreviewLoading(false)
      if (!result.ok) {
        setPreviewError(true)
        return
      }
      setPreviewLines(result.lines)
      setPreviewCurrency(result.currency ?? '')
    } catch {
      if (seq !== previewSeqRef.current) return
      setPreviewLoading(false)
      setPreviewError(true)
    }
  }

  const handleOpenPreview = (sale: SaleForReturn) => {
    setPreviewSale(sale)
    setPreviewLines([])
    setPreviewCurrency('')
    setPreviewError(false)
    setPreviewExternalRefusal(null)
    void loadPreviewForSale(sale)
  }

  const handleBackToSearch = () => {
    previewSeqRef.current += 1
    previewControllerRef.current?.abort()
    previewControllerRef.current = null
    setPreviewSale(null)
    setPreviewLines([])
    setPreviewCurrency('')
    setPreviewLoading(false)
    setPreviewError(false)
    setPreviewExternalRefusal(null)
  }

  const handleRefreshPreview = async () => {
    if (!previewSale) return
    previewSeqRef.current += 1
    const seq = previewSeqRef.current
    previewControllerRef.current?.abort()
    const controller = new AbortController()
    previewControllerRef.current = controller
    try {
      const result = await loadSaleReturnSourceLines({
        saleId: previewSale.id,
        locale,
        fetchImpl,
        signal: controller.signal,
      })
      if (seq !== previewSeqRef.current) return
      if (!result.ok) {
        setPreviewExternalRefusal(result.refusal)
        return
      }
      setPreviewLines(result.lines)
      setPreviewCurrency(result.currency ?? '')
      setPreviewExternalRefusal(null)
    } catch {
      if (seq !== previewSeqRef.current) return
      setPreviewExternalRefusal({ status: 0, code: 'NETWORK_ERROR', stale: false })
    }
  }

  const handleConfirmUnitReturn = async ({
    request,
    preview,
  }: {
    request: ReturnPreviewRequestPayload
    preview: ReturnPreviewData | null
  }) => {
    if (!previewSale || !onConfirmUnitReturn) return null
    const outcome = await onConfirmUnitReturn({
      sale: previewSale,
      request,
      preview,
      lines: previewLines,
    })
    return outcome ?? null
  }

  useEffect(() => {
    if (isOpen) return
    previewSeqRef.current += 1
    previewControllerRef.current?.abort()
    previewControllerRef.current = null
  }, [isOpen])

  useEffect(() => {
    return () => {
      previewSeqRef.current += 1
      previewControllerRef.current?.abort()
      previewControllerRef.current = null
    }
  }, [])

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={<span className="text-lg font-bold text-pp-fg">{t('returnLookup.title')}</span>}
      size="lg"
    >
      {previewSale !== null ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              data-variant="secondary"
              data-testid="return-preview-back"
              onClick={handleBackToSearch}
              className="min-h-[44px] xl:min-h-0"
            >
              {t('returnLookup.backToSearch')}
            </Button>
            <Button
              type="button"
              data-variant="secondary"
              data-testid="return-preview-load-cart"
              onClick={() => onLoadSaleForReturn(previewSale)}
              className="min-h-[44px] xl:min-h-0"
            >
              {t('returnLookup.loadIntoCart')}
            </Button>
          </div>
          {previewLoading ? (
            <div
              data-testid="return-lookup-units-loading"
              role="status"
              className="flex items-center justify-center gap-2 py-8 text-sm text-pp-fg-muted"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t('returnLookup.loadingUnits')}
            </div>
          ) : previewError ? (
            <div
              data-testid="return-lookup-units-error"
              role="alert"
              className="space-y-3 py-6 text-center text-sm text-pp-fg-muted"
            >
              <p>{t('returnLookup.loadUnitsError')}</p>
              <Button
                type="button"
                data-variant="secondary"
                data-testid="return-lookup-units-retry"
                onClick={() => loadPreviewForSale(previewSale)}
                className="min-h-[44px] xl:min-h-0"
              >
                {t('returnLookup.retryLoadUnits')}
              </Button>
            </div>
          ) : (
            <ReturnUnitSelector
              kind="sale"
              documentId={previewSale.id}
              currency={previewCurrency || currencyCode}
              lines={previewLines}
              externalRefusal={previewExternalRefusal}
              fetchImpl={fetchImpl}
              onRefreshEntitlement={handleRefreshPreview}
              onConfirm={onConfirmUnitReturn ? handleConfirmUnitReturn : undefined}
            />
          )}
        </div>
      ) : (
        <>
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
                  <div key={sale.id} className="flex items-stretch gap-2">
                    <button
                      type="button"
                      data-testid="return-result" onClick={() => onLoadSaleForReturn(sale)}
                      className="min-h-[44px] flex-1 min-w-0 p-4 border-2 border-pp-border rounded-md hover:border-pp-danger hover:bg-pp-danger-soft text-start transition-colors"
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
                    <Button
                      type="button"
                      data-variant="secondary"
                      data-testid={`return-preview-units-${sale.id}`}
                      aria-label={t('returnLookup.previewUnitsAria', { invoiceNo: sale.invoiceNo })}
                      onClick={() => handleOpenPreview(sale)}
                      className="min-h-[44px] shrink-0 px-3 py-2 text-sm"
                    >
                      {t('returnLookup.previewUnits')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}
