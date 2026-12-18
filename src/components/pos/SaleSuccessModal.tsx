'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useId, useState } from 'react'
import { CheckCircle, Printer } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@ui-sdk/react/button'

interface SaleSuccessModalProps {
  lastSale: { invoiceNo: string; total: number; isReturn: boolean; refundAmount?: number; depositReturned?: number } | null
  lastSaleId: string | null
  onDismiss: () => void
  onPrintReceipt: (saleId: string, copy?: boolean) => unknown
  printingReceipt?: boolean
}

const SUCCESS_BUSINESS_TYPES = [
  'retail',
  'restaurant',
  'supermarket',
  'auto_service',
  'dealership',
] as const

export function SaleSuccessModal({ lastSale, lastSaleId, onDismiss, onPrintReceipt, printingReceipt }: SaleSuccessModalProps) {
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const company = useCompanyOptional()
  const t = useTranslations('posCheckout')

  // The business terms are translated at the render site; the shared English
  // terminology contract stays untouched for its other callers.
  const businessType = (SUCCESS_BUSINESS_TYPES as readonly string[]).includes(company?.businessType || '')
    ? company!.businessType
    : 'retail'

  // Keep the last sale while the parent clears it, so the Modal can play its
  // exit animation instead of unmounting abruptly.
  const [lastSaleState, setLastSaleState] = useState(lastSale)
  if (lastSale && lastSale !== lastSaleState) {
    setLastSaleState(lastSale)
  }
  const shownSale = lastSale ?? lastSaleState

  const description = useId()
  const [pending,setPending]=useState(false)
  const [failed,setFailed]=useState(false)
  const [printed,setPrinted]=useState<string>()
  async function requestReceipt(id:string){
    if(pending || printingReceipt)return
    setPending(true)
    setFailed(false)
    try {
      if(await onPrintReceipt(id,printed===id)===false)setFailed(true)
      else setPrinted(id)
    } catch {setFailed(true)}
    finally {setPending(false)}
  }

  if (!shownSale) return null

  return (
    <Modal
      isOpen={!!lastSale}
      onClose={onDismiss}
      title={
        <span className="text-2xl font-bold text-pp-fg">
          {shownSale.isReturn
            ? t('success.returnComplete')
            : `${t(`success.business.${businessType}.saleCompleted` as Parameters<typeof t>[0])}!`}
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
        <p className="text-pp-fg-muted mb-1">{t('success.invoiceNumber')}</p>
        <p className="text-xl font-bold text-pp-primary mb-6">
          <bdi dir="ltr">{shownSale.invoiceNo}</bdi>
        </p>
        <div className={`rounded-2xl p-5 mb-6 ${shownSale.isReturn ? 'bg-pp-danger-soft' : 'bg-pp-surface-2'}`}>
          <p className="text-sm text-pp-fg-muted mb-1">
            {shownSale.isReturn ? t('success.refundAmount') : t('success.total')}
          </p>
          <p className={`text-4xl font-bold ${shownSale.isReturn ? 'text-pp-danger' : 'text-pp-fg'}`}>
            {displayMoney(shownSale.isReturn ? (shownSale.refundAmount ?? shownSale.total) : shownSale.total,
              currencyCode, { symbol: true, locale: moneyLocale })}
          </p>
          {/* The share that went back to the deposit of the booking waits there
              for the choice of the staff: the cashier never pays it out of the
              drawer, so the receipt says where it went. */}
          {shownSale.isReturn && (shownSale.depositReturned ?? 0) > 0 && (
            <p className="text-sm text-pp-fg-muted mt-3">
              {t('success.depositReturned', {
                amount: displayMoney(shownSale.depositReturned ?? 0, currencyCode, { symbol: true, locale: moneyLocale }),
              })}
            </p>
          )}
        </div>
        <div className="space-y-3">
          {lastSaleId && (
            <Button
              type="button"
              aria-label={t('success.printReceipt')}
              aria-describedby={printed===lastSaleId ? description : undefined}
              disabled={pending || printingReceipt}
              onClick={() => void requestReceipt(lastSaleId)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full py-3.5 border-2 border-pp-border text-pp-fg-soft rounded-2xl font-medium hover:bg-pp-surface-2 transition-colors flex items-center justify-center gap-2 bg-transparent text-pp-fg-soft shadow-none active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2"
            >
              <Printer size={18} aria-hidden="true" />
              <span id={description}>{printed===lastSaleId ? t('printCopy.action') : t('success.printReceipt')}</span>
            </Button>
          )}
          {failed && <p role="alert">{t('posPage.failedToPrintReceipt')}</p>}
          <Button
            type="button"
            onClick={onDismiss}
            className={`min-h-[44px] w-full py-4 text-pp-primary-fg rounded-2xl font-bold text-lg shadow-pp-lg transition-all ${
              shownSale.isReturn
                ? 'bg-gradient-to-r from-pp-danger to-pp-danger hover:from-pp-danger hover:to-pp-danger active:from-pp-danger active:to-pp-danger'
                : 'bg-gradient-to-r from-pp-primary to-pp-primary hover:from-pp-primary-hover hover:to-pp-primary active:from-pp-primary-hover active:to-pp-primary-hover'
            }`}
          >
            {shownSale.isReturn
              ? t('success.continue')
              : t(`success.business.${businessType}.newSale` as Parameters<typeof t>[0])}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
