'use client'

import Link from 'next/link'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useEffect, useState, useMemo, useRef } from 'react'
import {BillSplitPanel} from '@/components/pos/BillSplitPanel'
import {displayShare,type ReceiptShares,type ReceiptShareLine} from '@/components/pos/split-payment'
import { useTranslations } from 'next-intl'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { Button } from '@ui-sdk/react/button'
import { absMoney, addMoney, cashRoundSteps, compareMoney, moneyInputStep, roundMoney, roundUpToStep, subMoney } from '@/lib/money'
import { displayMoney, moneyNumber, moneyText } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { ChevronDown, ChevronUp, Plus, X, CreditCard, Banknote, Building2, Ban, Download, XCircle, CheckCircle, AlertTriangle, Info } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { FINAL_ATTEMPT_TIMEOUT_MS, STALE_REQUEST_RECOVERY_MS } from '@/hooks/usePaginatedData'
import { useFormatting } from '@/hooks/useFormatting'
import { formatItemLabel } from '@/lib/utils/item-display'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { Pagination } from '@/components/ui/pagination'
import { CancellationReasonModal } from '@/components/modals'
import { useCurrency } from '@/hooks/useCurrency'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { SalesDashboard } from '@/components/pos'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { isStaffProfileMissingRefusal } from '@/lib/pos/payment-refusal'
import { Input } from '@/components/ui/input'
import { PaymentMethodCell } from '@/components/sales/PaymentMethodCell'

type AlertVariant = 'error' | 'success' | 'warning' | 'info'

// The alert of the list (the refusal of a payment, the result of a void) is a
// dialog of ui-sdk: the icon and the button keep the colour of its kind.
const ALERT_ICONS = { error: XCircle, success: CheckCircle, warning: AlertTriangle, info: Info }
const ALERT_ICON_CLASSES = {
  error: 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400',
  success: 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400',
  warning: 'bg-yellow-100 text-yellow-600 dark:bg-yellow-900/30 dark:text-yellow-400',
  info: 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400',
}
const ALERT_BUTTON_CLASSES = {
  error: 'bg-red-600 hover:bg-red-700 focus:ring-red-500',
  success: 'bg-green-600 hover:bg-green-700 focus:ring-green-500',
  warning: 'bg-yellow-600 hover:bg-yellow-700 focus:ring-yellow-500',
  info: 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500',
}

function AlertIcon({ variant }: { variant: AlertVariant }) {
  const Icon = ALERT_ICONS[variant]
  return <Icon size={20} aria-hidden="true" />
}

interface SaleItem extends ReceiptShareLine {
  id: string
  quantity: string
  unitPrice: string
  total: string
  item: {
    name: string
    barcode?: string | null
    sku?: string | null
    oemPartNumber?: string | null
    pluCode?: string | null
  } | null
  itemName?: string
}

interface Payment {
  id: string
  amount: string
  method: string
  reference: string | null
  receivedBy: string | null
  createdAt: string
}

interface Sale {
  restaurantBillPartId?:string|null
  restaurantOrderType?: string | null
  restaurantPartNo?:number|null
  restaurantPartCount?:number|null
  restaurantOrderId?:string|null
  restaurantReceiptEvidence?:ReceiptShares|null
  id: string
  invoiceNo: string
  offlineReceiptNo?: string | null
  subtotal: string
  discountAmount: string
  taxAmount: string
  total: string
  // Station 1.9c.ii (R-B9): the header of the sale is the sum of every
  // branch, so a scoped person never receives it; the money of their own
  // branches takes its place.
  paidAmount?: string
  paidAmountInScope?: string
  // Station 1.9c.ii (review round 2) and station QA (shift prefill): the real
  // amount that is still due, as the server computed it: every payment row,
  // every allocation of a payment entry and every return that reduces the
  // debt. It travels as exact decimal text at the decimals of the currency.
  balanceDue?: string
  paymentMethod: string
  // Fix round 2 (R20): the methods the invoice really received, when the
  // server answered them. The header carries one method only, so a sale that
  // was paid with several tenders says only the first one.
  paymentMethods?: string[]
  status: string
  createdAt: string
  customer: {
    id: string
    name: string
    balance?: string
  } | null
  user: {
    fullName: string
  } | null
  items: SaleItem[]
  isReturn?: boolean
  returnAgainst?: string
  originalSale?: {
    id: string
    invoiceNo: string
  } | null
  returnStatus?: 'none' | 'partial' | 'full'
  linkedReturns?: {
    id: string
    invoiceNo: string
    total: string
  }[]
}

/**
 * A sale that has a return posted against it is not voided (station 3.4,
 * decision D5): the mistake is corrected with a return, not with a void. The
 * action is not offered, and the reason is told (QA-047).
 */
function hasActiveReturn(sale: Sale): boolean {
  return sale.returnStatus === 'partial' || sale.returnStatus === 'full'
}

// Station 1.9c.ii (R-B9): what a row shows as paid. A company person reads the
// header of the sale; a scoped person reads the money of their own branches.
function paidOf(sale: Sale): number {
  return parseFloat(sale.paidAmountInScope ?? sale.paidAmount ?? '0') || 0
}

function isScopedSale(sale: Sale): boolean {
  return sale.paidAmountInScope !== undefined
}

// Station 1.9c.ii (review round 2): what a row shows as still due. The server
// answers the real balance (a return that took the receivable down is not a
// payment), and a row that carries none keeps the figure of today.
function dueOf(sale: Sale): number {
  if (sale.balanceDue !== undefined) return parseFloat(sale.balanceDue) || 0
  return parseFloat(sale.total) - paidOf(sale)
}

/**
 * Whether the customer still owes something on this invoice.
 *
 * The amount is the authorised balance of the invoice when the server
 * answered one, and the figure of today otherwise: a partly paid invoice is
 * due whatever its status says, and a single fil is an amount that can be
 * collected.
 */
function hasBalanceDue(sale: Sale, currency: string): boolean {
  if (sale.status === 'void') return false
  return sale.balanceDue !== undefined
    ? compareMoney(sale.balanceDue, '0', currency) > 0
    : dueOf(sale) > 0
}

export default function SalesPage() {
  const t = useTranslations('sales')
  const ui = useTranslations('ui')
  const splitText=useTranslations('pos.billSplit')
  const { describe, describeNetwork } = useErrorDisplay()
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const router = useRouter()
  const company = useCompany()
  const { tenantSlug, businessType } = company
  // The business-type terms keep the English contract of
  // `src/lib/terminology.ts` and are translated at this render site.
  // The terms of the salon travel with the company context
  // (settings.salonTerms), so they win over the terms of the other business
  // types: the sidebar says "the visits" and the page says the same word.
  const sellingModuleTerm =
    company.terms?.sellingModule ??
    (businessType === 'restaurant' ? t('business.restaurant.sellingModule')
      : businessType === 'supermarket' ? t('business.supermarket.sellingModule')
        : businessType === 'auto_service' ? t('business.auto_service.sellingModule')
          : businessType === 'dealership' ? t('business.dealership.sellingModule')
            : t('business.retail.sellingModule'))
  const saleTerm =
    company.terms?.sale ??
    (businessType === 'restaurant' ? t('business.restaurant.sale')
      : businessType === 'supermarket' ? t('business.supermarket.sale')
        : businessType === 'auto_service' ? t('business.auto_service.sale')
          : businessType === 'dealership' ? t('business.dealership.sale')
            : t('business.retail.sale'))
  const newSaleTerm =
    company.terms?.newSale ??
    (businessType === 'restaurant' ? t('business.restaurant.newSale')
      : businessType === 'supermarket' ? t('business.supermarket.newSale')
        : businessType === 'auto_service' ? t('business.auto_service.newSale')
          : businessType === 'dealership' ? t('business.dealership.newSale')
            : t('business.retail.newSale'))
  const walkInCustomerTerm =
    company.terms?.walkInCustomer ??
    (businessType === 'restaurant' ? t('business.restaurant.walkInCustomer')
      : businessType === 'dealership' ? t('business.dealership.walkInCustomer')
        : t('business.retail.walkInCustomer'))
  const PAYMENT_DETAIL_TIMEOUT_MS =
  STALE_REQUEST_RECOVERY_MS * 2 + FINAL_ATTEMPT_TIMEOUT_MS

const paymentMethodLabels: Record<string, string> = {
    cash: t('paymentMethods.cash'),
    card: t('paymentMethods.card'),
    bank_transfer: t('paymentMethods.bankTransfer'),
    credit: t('paymentMethods.credit'),
    gift_card: t('paymentMethods.giftCard'),
    online: t('paymentMethods.online'),
    knet: t('paymentMethods.knet'),
  }
  // Station 2.7d: the dates of the list are read through the shared
  // formatting layer, so the pattern and the clock of the tenant and the
  // language of the screen decide the text.
  const formatting = useFormatting()
  const { showExportDialog, openExport, closeExport } = useExport()
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [paymentModal, setPaymentModal] = useState<{
    open: boolean
    sale: Sale | null
    payments: Payment[]
    totalPaid: string
    balanceDue: string
    // Station 1.9c.ii (R-B9): the figure of the modal is the money of the
    // branches of the person and not the money of the company.
    scopePartial: boolean
  }>({ open: false, sale: null, payments: [], totalPaid: '0', balanceDue: '0', scopePartial: false })
  const [paymentData, setPaymentData] = useState({
    amount: '',
    method: 'cash' as 'cash' | 'card' | 'bank_transfer',
    reference: '',
    creditAmount: '',
    overpaymentAction: 'return' as 'return' | 'credit',
  })
  const [customerCredit, setCustomerCredit] = useState<number>(0)
  const [processing, setProcessing] = useState(false)
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'completed'>('all')
  const [alertModal, setAlertModal] = useState<{ open: boolean; title: string; message: string; variant: 'error' | 'success' | 'warning' | 'info' }>({ open: false, title: '', message: '', variant: 'error' })
  const [showVoidModal, setShowVoidModal] = useState(false)
  const [voidingSaleId, setVoidingSaleId] = useState<string | null>(null)
  const [voidingSaleNo, setVoidingSaleNo] = useState<string>('')
  const [paymentRefresh, setPaymentRefresh] = useState<{ saleId: string; completed: boolean } | null>(null)
  const paymentDetailRequestIdRef = useRef(0)
  const paymentDetailControllerRef = useRef<AbortController | null>(null)
  const paymentDetailSaleIdRef = useRef<string | null>(null)
  const paymentDetailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Memoize additionalParams to prevent infinite re-renders
  const additionalParams = useMemo(() => {
    const params: Record<string, string> = {}
    if (statusFilter !== 'all') params.status = statusFilter
    return params
  }, [statusFilter])

  // Paginated sales with server-side search and status filter
  const {
    data: sales,
    pagination,
    loading,
    error: salesError,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: fetchSales,
  } = usePaginatedData<Sale>({
    endpoint: '/api/sales',
    entityType: 'sale',
    storageKey: 'sales-page-size',
    additionalParams,
  })

  // The count of the pending option is the total of the very query the list
  // runs when that filter is on: the same endpoint, the same status, the same
  // search and the same tenant and branch scope of the person. Counting the
  // rows of the current page is wrong as soon as the list has a second page.
  const pendingParams = useMemo(() => ({ status: 'pending' }), [])
  const {
    pagination: pendingPagination,
    setSearch: setPendingSearch,
    refresh: refreshPending,
  } = usePaginatedData<Sale>({
    endpoint: '/api/sales',
    entityType: 'sale',
    defaultPageSize: 1,
    additionalParams: pendingParams,
    // When the pending filter is on, the list itself IS the pending query: its
    // own total is the count, and a second request for the same rows would
    // only cost a round trip (fix round 1, P2-2).
    enabled: statusFilter !== 'pending',
  })
  useEffect(() => {
    setPendingSearch(search)
  }, [search, setPendingSearch])

  const stalePaymentSaleId =
    paymentRefresh?.completed && salesError ? paymentRefresh.saleId : null

  useEffect(() => {
    if (!paymentRefresh?.completed || salesError) return
    setPaymentRefresh(null)
  }, [paymentRefresh, salesError])

  function cancelPaymentDetailRead() {
    paymentDetailRequestIdRef.current += 1
    paymentDetailControllerRef.current?.abort()
    paymentDetailControllerRef.current = null
    paymentDetailSaleIdRef.current = null
    if (paymentDetailTimerRef.current !== null) {
      clearTimeout(paymentDetailTimerRef.current)
      paymentDetailTimerRef.current = null
    }
  }

  useEffect(() => {
    return () => {
      paymentDetailRequestIdRef.current += 1
      paymentDetailControllerRef.current?.abort()
      paymentDetailControllerRef.current = null
      paymentDetailSaleIdRef.current = null
      if (paymentDetailTimerRef.current !== null) {
        clearTimeout(paymentDetailTimerRef.current)
        paymentDetailTimerRef.current = null
      }
    }
  }, [])

  // The collection is dismissed from several places (the X, Cancel, Escape
  // and a press outside), so the state it leaves behind is written once.
  function closePaymentModal() {
    cancelPaymentDetailRead()
    setCustomerCredit(0)
    setPaymentModal({ open: false, sale: null, payments: [], totalPaid: '0', balanceDue: '0', scopePartial: false })
  }

  async function openPaymentModal(sale: Sale) {
    if (stalePaymentSaleId !== null || processing) return
    if (
      paymentDetailSaleIdRef.current === sale.id &&
      paymentDetailControllerRef.current &&
      !paymentDetailControllerRef.current.signal.aborted
    ) return
    cancelPaymentDetailRead()
    setCustomerCredit(0)
    const requestId = ++paymentDetailRequestIdRef.current
    const controller = new AbortController()
    paymentDetailControllerRef.current = controller
    paymentDetailSaleIdRef.current = sale.id
    const isCurrent = () =>
      paymentDetailRequestIdRef.current === requestId && !controller.signal.aborted
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    timeoutId = setTimeout(() => {
      timeoutId = null
      if (
        paymentDetailRequestIdRef.current !== requestId ||
        paymentDetailControllerRef.current !== controller
      ) return
      cancelPaymentDetailRead()
    }, PAYMENT_DETAIL_TIMEOUT_MS)
    paymentDetailTimerRef.current = timeoutId
    try {
      // Fetch payments for this sale
      const res = await fetch(`/api/sales/${sale.id}/payments`, { signal: controller.signal })
      if (!isCurrent()) return
      if (res.ok) {
        const data = await res.json()
        if (!isCurrent()) return
        setPaymentModal({
          open: true,
          sale,
          payments: data.payments,
          totalPaid: data.totalPaid,
          balanceDue: data.balanceDue,
          scopePartial: data?.scope?.partial === true,
        })
        setPaymentData({
          amount: data.balanceDue,
          method: 'cash',
          reference: '',
          creditAmount: '',
          overpaymentAction: 'return',
        })

        // Fetch customer credit if customer exists
        if (sale.customer?.id) {
          const creditRes = await fetch(`/api/customers/${sale.customer.id}/credit`, {
            signal: controller.signal,
          })
          if (!isCurrent()) return
          if (creditRes.ok) {
            const creditData = await creditRes.json()
            if (!isCurrent()) return
            setCustomerCredit(parseFloat(creditData.balance) || 0)
          }
        } else {
          setCustomerCredit(0)
        }
      }
    } catch (error) {
      if (isCurrent()) console.error('Error fetching payments:', error)
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId)
        if (paymentDetailTimerRef.current === timeoutId) {
          paymentDetailTimerRef.current = null
        }
      }
      if (paymentDetailControllerRef.current === controller) {
        paymentDetailControllerRef.current = null
        if (paymentDetailSaleIdRef.current === sale.id) {
          paymentDetailSaleIdRef.current = null
        }
      }
    }
  }

  async function addPayment() {
    if (!paymentModal.sale) return

    const creditUsed = parseFloat(paymentData.creditAmount) || 0
    const balanceDue = parseFloat(paymentModal.balanceDue)
    const remainingAfterCredit = Math.max(0, balanceDue - creditUsed)
    const cashAmount = parseFloat(paymentData.amount) || 0
    // For card/transfer, cap at remaining amount (no overpayment)
    const effectiveCashAmount = paymentData.method === 'cash' ? cashAmount : Math.min(cashAmount, remainingAfterCredit)

    if (effectiveCashAmount <= 0 && creditUsed <= 0) {
      setAlertModal({ open: true, title: t('salesList.paymentRequired'), message: t('salesList.enterPaymentAmount'), variant: 'warning' })
      return
    }

    cancelPaymentDetailRead()
    setProcessing(true)
    try {
      const res = await fetch(`/api/sales/${paymentModal.sale.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          amount: effectiveCashAmount,
          method: paymentData.method,
          reference: paymentData.reference || null,
          creditAmount: creditUsed,
          addOverpaymentToCredit: paymentData.method === 'cash' && paymentData.overpaymentAction === 'credit',
        }),
      })

      if (res.ok) {
        const paidSaleId = paymentModal.sale.id
        setPaymentRefresh({ saleId: paidSaleId, completed: false })
        // Refresh sales list
        await fetchSales()
        setPaymentRefresh(current =>
          current && current.saleId === paidSaleId && !current.completed
            ? { ...current, completed: true }
            : current
        )
        // The invoice left the pending list: the count of the filter is read again.
        refreshPending()
        closePaymentModal()
        setPaymentData({ amount: '', method: 'cash', reference: '', creditAmount: '', overpaymentAction: 'return' })
      } else {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        setAlertModal({
          open: true,
          title: t('salesList.paymentError'),
          // A 403 because the user has no staff profile in the company is not a
          // session that expired: the owner links the profile.
          message: isStaffProfileMissingRefusal(res.status, body)
            ? t('salesList.staffProfileMissing')
            : descriptor ? describe(descriptor) : t('salesList.failedToAddPayment'),
          variant: 'error',
        })
      }
    } catch (error) {
      console.error('Error adding payment:', error)
      setAlertModal({
        open: true,
        title: t('salesList.paymentError'),
        message: describeNetwork(),
        variant: 'error',
      })
    } finally {
      setProcessing(false)
    }
  }

  function useCredit() {
    const balanceDue = parseFloat(paymentModal.balanceDue)
    const creditToUse = Math.min(customerCredit, balanceDue)
    setPaymentData(prev => ({
      ...prev,
      creditAmount: String(creditToUse),
      amount: String(Math.max(0, balanceDue - creditToUse)),
    }))
  }

  async function handleVoidSale(reason: string) {
    if (!voidingSaleId) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/sales/${voidingSaleId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ voidReason: reason }),
      })
      if (res.ok) {
        const needsTable = (await res.json().catch(()=>null))?.warningCode === 'TABLE_REASSIGN_REQUIRED'
        setShowVoidModal(false)
        setVoidingSaleId(null)
        setAlertModal({ open: true, title: t('salesList.voidedTitle'), message: t(needsTable ? 'salesList.voidTableInUse' : 'salesList.voidedMessage', { invoiceNo: voidingSaleNo }), variant: 'success' })
        fetchSales()
        // The invoice left the pending list: the count of the filter is read again.
        refreshPending()
      } else {
        const data = await res.json().catch(() => null)
        // Station 3.4 (decision D5): a sale with an active return is never
        // voided: the mistake is fixed with another return. The answer of the
        // server says so, and the screen says it in the language of the user.
        const descriptor = resolveErrorDescriptor(data)
        const message = descriptor?.code === 'SALE_HAS_ACTIVE_RETURN'
          ? t('salesList.voidBlockedByReturn')
          : descriptor
            ? describe(descriptor)
            : t('salesList.failedToVoidSale')
        setAlertModal({ open: true, title: t('salesList.error'), message, variant: 'error' })
      }
    } catch {
      setAlertModal({ open: true, title: t('salesList.error'), message: describeNetwork(), variant: 'error' })
    } finally {
      setProcessing(false)
    }
  }

  // Date formatting now uses tenant settings via useDateFormat hook

  if (loading && sales.length === 0) {
    return <PageLoading text={t('salesList.loading')} />
  }

  // The count of the pending filter: the total of the list when that filter is
  // on (the list is the pending query then), the total of the pending query
  // otherwise.
  const pendingCount = statusFilter === 'pending' ? pagination.total : pendingPagination.total
  const hasFilters = statusFilter !== 'all'

  return (
    <>
    <ListPageLayout
      module={sellingModuleTerm}
      moduleHref="/selling"
      title={saleTerm}
      actionContent={
        <div className="flex items-center gap-2">
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2"
          >
            <Download size={16} />
            {t('salesList.export')}
          </button>
          <button
            onClick={() => router.push(`/c/${tenantSlug}/sales/new`)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {newSaleTerm}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={() => { fetchSales(); refreshPending() }}
      searchPlaceholder={t('salesList.searchPlaceholder')}
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'pending' | 'completed')}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="all">{t('salesList.allStatuses')}</option>
            <option value="pending">{t('salesList.pendingFilter')}{pendingCount > 0 ? ` (${pendingCount})` : ''}</option>
            <option value="completed">{t('salesList.completedFilter')}</option>
          </select>
          {hasFilters && (
            <button onClick={() => setStatusFilter('all')} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      {stalePaymentSaleId && (
        <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-pp-sm border border-pp-warning bg-pp-warning-soft px-4 py-3 text-sm text-pp-fg">
          <span>{t('salesList.paymentRefreshStale')}</span>
          <button
            type="button"
            onClick={() => { void fetchSales() }}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center justify-center rounded-pp-sm border border-pp-warning bg-pp-surface px-3 py-1.5 text-xs font-medium text-pp-fg hover:bg-pp-surface-2"
          >
            {t('salesList.retryListRefresh')}
          </button>
        </div>
      )}
      <SalesDashboard />
      <div className="bg-pp-surface rounded border flex-1 overflow-auto">
        {sales.length === 0 ? (
          <div className="p-8 text-center text-pp-fg-muted">
            {search ? t('salesList.noMatch') : t('salesList.empty')}
          </div>
        ) : (
          <div className="divide-y">
            {sales.map((sale) => (
              <div key={sale.id}>
                <div
                  className="p-4 hover:bg-pp-surface-2 cursor-pointer"
                  onClick={() => setExpandedId(expandedId === sale.id ? null : sale.id)}
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`font-medium ${sale.isReturn ? 'text-pp-danger' : 'text-pp-primary'}`}><bdi dir="ltr">{sale.invoiceNo}</bdi></span>
                        {sale.restaurantPartNo&&<bdi>{splitText('part',{n:sale.restaurantPartNo})}/{sale.restaurantPartCount}</bdi>}
                        {sale.offlineReceiptNo && (
                          <span className="break-all text-xs text-pp-fg-soft">
                            {t('offlineReferences.receipt')} <bdi dir="ltr">{sale.offlineReceiptNo}</bdi>
                          </span>
                        )}
                        {/* Return indicator for return invoices */}
                        {sale.isReturn && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-pp-danger-soft text-pp-danger">
                            {t('salesList.returnBadge')}
                          </span>
                        )}
                        {/* Return status for original sales */}
                        {!sale.isReturn && sale.returnStatus === 'full' && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-pp-accent-soft text-pp-accent">
                            {t('salesList.returnedBadge')}
                          </span>
                        )}
                        {!sale.isReturn && sale.returnStatus === 'partial' && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-pp-warning-soft text-pp-warning">
                            {t('salesList.partialReturnBadge')}
                          </span>
                        )}
                        {/* Payment status */}
                        {sale.status !== 'void' && (
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                            sale.status === 'completed'
                              ? 'bg-pp-success-soft text-pp-success'
                              : 'bg-pp-warning-soft text-pp-warning'
                          }`}>
                            {sale.status === 'completed' ? t('salesList.paidBadge') : t('salesList.pendingBadge')}
                          </span>
                        )}
                        {sale.status === 'void' && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                            {t('salesList.voidBadge')}
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-pp-fg-muted">
                        {sale.customer?.name || walkInCustomerTerm}
                        {sale.user?.fullName ? ` | ${sale.user.fullName}` : ''}
                      </div>
                      <div className="text-xs text-pp-fg-muted mt-1">
                        {formatting.formatDateTime(sale.createdAt)}
                      </div>
                      {/* Show linked original sale for returns */}
                      {sale.isReturn && sale.originalSale && (
                        <div className="text-xs text-pp-fg-muted mt-1">
                          {t('salesList.returnFor')} <Link className="inline-flex min-h-[44px] min-w-[44px] items-center font-medium text-pp-primary underline" onClick={event=>event.stopPropagation()}
                            href={'/c/'+tenantSlug+'/sales/'+sale.originalSale.id}><bdi>{sale.originalSale.invoiceNo}</bdi></Link>
                        </div>
                      )}
                      {/* Show linked returns for original sales */}
                      {!sale.isReturn && sale.linkedReturns && sale.linkedReturns.length > 0 && (
                        <div className="text-xs text-pp-fg-muted mt-1">
                          {t('salesList.returnsPrefix')} {sale.linkedReturns.map((r, idx) => (
                            <span key={r.id}>
                              {idx > 0 && ', '}
                              <Link className="inline-flex min-h-[44px] min-w-[44px] items-center font-medium text-pp-danger underline" onClick={event=>event.stopPropagation()}
                                href={'/c/'+tenantSlug+'/sales/'+r.id}><bdi>{r.invoiceNo}</bdi></Link>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="text-end flex items-center gap-3">
                      <div>
                        <div className={`font-bold text-lg ${sale.isReturn ? 'text-pp-danger' : ''}`}>
                          {sale.isReturn ? '-' : ''}{displayMoney(absMoney(sale.total, currencyCode), currencyCode, { symbol: true, locale: moneyLocale })}
                        </div>
                        {!sale.isReturn && hasBalanceDue(sale, currencyCode) && (
                          <div className="text-sm text-pp-warning font-medium">
                            {t('salesList.due')} {displayMoney(dueOf(sale), currencyCode, { symbol: true, locale: moneyLocale })}
                          </div>
                        )}
                        {sale.isReturn && (
                          <div className="text-xs text-pp-danger">{t('salesList.refund')}</div>
                        )}
                        {/* Fix round 2 (R20): the cell shows the methods the
                            invoice really received. A sale that was paid with
                            several tenders says "split", and the methods are
                            written under it. */}
                        <PaymentMethodCell
                          headerMethod={sale.paymentMethod}
                          methods={sale.paymentMethods}
                          labels={paymentMethodLabels}
                          splitLabel={t('paymentMethods.split')}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        {sale.restaurantBillPartId&&sale.restaurantOrderId&&sale.status!=='void'&&!sale.isReturn&&hasBalanceDue(sale,currencyCode)&&
                          <div onClick={event=>event.stopPropagation()}><BillSplitPanel invoiceId={sale.id} orderId={sale.restaurantOrderId} currency={currencyCode}/></div>}
                        {!sale.restaurantBillPartId && !sale.isReturn && sale.status !== 'void' && hasBalanceDue(sale, currencyCode) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              openPaymentModal(sale)
                            }}
                            disabled={stalePaymentSaleId !== null}
                            aria-label={t('salesList.addPaymentTo', { invoiceNo: sale.invoiceNo })}
                            className="px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm rounded hover:bg-pp-primary-hover flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Plus size={16} />
                            {t('salesList.addPayment')}
                          </button>
                        )}
                        {(!sale.restaurantBillPartId || sale.restaurantOrderType === 'delivery') && !sale.isReturn && sale.status !== 'void' && !hasActiveReturn(sale) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setVoidingSaleId(sale.id)
                              setVoidingSaleNo(sale.invoiceNo)
                              setShowVoidModal(true)
                            }}
                            aria-label={t('salesList.voidSale', { invoiceNo: sale.invoiceNo })}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-3 py-1.5 bg-pp-danger-soft text-pp-danger text-sm rounded hover:bg-pp-danger-soft flex items-center gap-1 border border-pp-danger"
                          >
                            <Ban size={14} />
                            {t('salesList.void')}
                          </button>
                        )}
                        {!sale.isReturn && sale.status !== 'void' && hasActiveReturn(sale) && (
                          <Tooltip toggleable>
                            {/* The void is blocked, but the reason has to reach
                                the user: a natively disabled button takes no
                                focus, so its tooltip never opens for the
                                keyboard. The button stays in the tab order
                                with aria-disabled and ignores its own presses,
                                so the row of the sale does not open either.
                                The tooltip is toggleable: a screen of touch
                                has no hover, so the tap of the finger opens
                                the reason and the second tap closes it
                                (fix round 2, P2-3). */}
                            <TooltipTrigger
                              aria-disabled="true"
                              aria-label={t('salesList.voidSale', { invoiceNo: sale.invoiceNo })}
                              onClick={(e) => {
                                // The press stops here, so the row of the sale
                                // does not open. The default is left alone:
                                // the ui-sdk tooltip reads the press of the
                                // finger, and a prevented press would never
                                // open the reason (fix round 2, P2-3).
                                e.stopPropagation()
                              }}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-3 py-1.5 bg-pp-danger-soft text-pp-danger text-sm rounded opacity-60 cursor-not-allowed flex items-center gap-1 border border-pp-danger"
                            >
                              <Ban size={14} />
                              {t('salesList.void')}
                            </TooltipTrigger>
                            <TooltipContent>{t('salesList.voidBlockedByReturnTitle')}</TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                      {expandedId === sale.id ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                    </div>
                  </div>
                </div>

                {expandedId === sale.id && (
                  <div className="px-4 pb-4 bg-pp-surface-2">
                    <table className="w-full text-sm">
                      <caption className="sr-only">{t('salesList.itemsCaption', { invoiceNo: sale.invoiceNo })}</caption>
                      <thead>
                        <tr className="text-pp-fg-muted">
                          <th scope="col" className="text-start py-2">{t('salesList.itemTable')}</th>
                          <th scope="col" className="text-end py-2">{t('salesList.qtyTable')}</th>
                          <th scope="col" className="text-end py-2">{t('salesList.priceTable')}</th>
                          <th scope="col" className="text-end py-2">{t('salesList.totalTable')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sale.items.map((item) => (
                          <tr key={item.id}>
                            <td className="py-1">{item.item ? formatItemLabel(item.item, businessType) : (item.itemName || t('salesList.unknownItem'))}</td>
                            <td className="text-end"><bdi>{displayShare(item,sale.restaurantReceiptEvidence)??formatting.formatQuantity(item.quantity, { maximumFractionDigits: 0 })}</bdi></td>
                            <td className="text-end">{displayMoney(item.unitPrice, currencyCode)}</td>
                            <td className="text-end">{displayMoney(item.total, currencyCode)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t">
                        <tr>
                          <td colSpan={3} className="py-2 text-end font-medium">{t('salesList.subtotalLabel')}</td>
                          <td className="text-end">{displayMoney(sale.subtotal, currencyCode)}</td>
                        </tr>
                        {compareMoney(sale.discountAmount, '0', currencyCode) > 0 && (
                          <tr>
                            <td colSpan={3} className="text-end text-pp-danger">{t('salesList.discountLabel')}</td>
                            <td className="text-end text-pp-danger">-{displayMoney(sale.discountAmount, currencyCode)}</td>
                          </tr>
                        )}
                        {compareMoney(sale.taxAmount, '0', currencyCode) > 0 && (
                          <tr>
                            <td colSpan={3} className="text-end">{t('salesList.taxLabel')}</td>
                            <td className="text-end">{displayMoney(sale.taxAmount, currencyCode)}</td>
                          </tr>
                        )}
                        <tr className="font-bold">
                          <td colSpan={3} className="py-2 text-end">{t('salesList.totalLabel')}</td>
                          <td className="text-end">{displayMoney(sale.total, currencyCode)}</td>
                        </tr>
                        <tr className="text-pp-success">
                          <td colSpan={3} className="text-end">{isScopedSale(sale) ? t('salesList.paidInYourBranches') : t('salesList.paidLabel')}</td>
                          <td className="text-end">{displayMoney(paidOf(sale), currencyCode)}</td>
                        </tr>
                        {!sale.isReturn && hasBalanceDue(sale, currencyCode) && (
                          <tr className="text-pp-warning font-medium">
                            <td colSpan={3} className="text-end">{t('salesList.balanceDueLabel')}</td>
                            <td className="text-end">{displayMoney(dueOf(sale), currencyCode)}</td>
                          </tr>
                        )}
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t px-4"
        />
      </div>
    </ListPageLayout>

    {/* Payment Modal */}
    {paymentModal.open && paymentModal.sale && (() => {
        // Station 2.7d: the money of the payment is computed by the money
        // module, at the decimals of the currency. The screen never adds or
        // subtracts amounts as floats, and it never shows a float product.
        const creditUsedText = moneyText(paymentData.creditAmount || 0, currencyCode)
        const balanceDueText = moneyText(paymentModal.balanceDue || 0, currencyCode)
        const afterCreditText = subMoney(balanceDueText, creditUsedText, currencyCode)
        const remainingAfterCreditText = compareMoney(afterCreditText, '0', currencyCode) > 0
          ? afterCreditText
          : roundMoney('0', currencyCode)
        // For card/transfer, cap at remaining amount (no overpayment allowed)
        const maxCardAmount = remainingAfterCreditText
        const cashAmountText = moneyText(paymentData.amount || 0, currencyCode)
        // For card/transfer, use capped amount
        const effectiveCashAmountText = paymentData.method === 'cash'
          ? cashAmountText
          : compareMoney(cashAmountText, maxCardAmount, currencyCode) > 0
            ? maxCardAmount
            : cashAmountText
        const totalPaymentText = addMoney(effectiveCashAmountText, creditUsedText, currencyCode)
        const overpaymentText = paymentData.method === 'cash'
          && compareMoney(subMoney(totalPaymentText, balanceDueText, currencyCode), '0', currencyCode) > 0
          ? subMoney(totalPaymentText, balanceDueText, currencyCode)
          : roundMoney('0', currencyCode)
        const remainingAfterPaymentText = compareMoney(subMoney(balanceDueText, totalPaymentText, currencyCode), '0', currencyCode) > 0
          ? subMoney(balanceDueText, totalPaymentText, currencyCode)
          : roundMoney('0', currencyCode)

        // The limits of the inputs are numbers, and they are the numbers of
        // the exact amounts above.
        const creditUsed = moneyNumber(creditUsedText, currencyCode)
        const remainingAfterCredit = moneyNumber(remainingAfterCreditText, currencyCode)
        const effectiveCashAmount = moneyNumber(effectiveCashAmountText, currencyCode)
        const totalPayment = moneyNumber(totalPaymentText, currencyCode)
        const overpayment = moneyNumber(overpaymentText, currencyCode)
        const remainingAfterPayment = moneyNumber(remainingAfterPaymentText, currencyCode)

        // The collection is a dialog of ui-sdk, like every other dialog of
        // this screen (fix round 2, browser QA): it has a role, it takes the
        // focus when it opens and it answers Escape. A payment in flight is
        // never dismissed: the close is cancelled INSIDE ui-sdk, so the dialog
        // really stays on screen instead of leaving under the request.
        return (
          <Dialog
            open
            modal
            onOpenChange={(nextOpen, details) => {
              if (nextOpen) return
              // The back gesture of a phone never dismisses the collection.
              if (details.reason === 'swipe' || details.reason === 'back') {
                details.cancel()
                return
              }
              if (processing) {
                details.cancel()
                return
              }
              closePaymentModal()
            }}
          >
            <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)] transition-opacity" />
            <DialogContent className="fixed inset-0 z-50 m-auto h-fit max-h-[90dvh] w-[calc(100%-2rem)] max-w-md gap-0 overflow-y-auto rounded border-0 bg-pp-surface p-0 text-pp-fg shadow-pp-lg">
              <div className="flex justify-between items-center p-4 border-b sticky top-0 bg-pp-surface">
                <DialogTitle className="m-0 text-lg font-semibold text-pp-fg">{t('salesList.addPaymentTitle')}</DialogTitle>
                <DialogClose
                  aria-label={ui('dialog.closeDialog')}
                  disabled={processing}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded border-0 bg-transparent p-1 text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:cursor-not-allowed disabled:opacity-50 xl:min-h-8 xl:min-w-8"
                >
                  <X size={20} />
                </DialogClose>
              </div>
              <div className="p-4 space-y-4">
                {/* Sale Info */}
                <div className="bg-pp-surface-2 rounded p-3">
                  <div className="flex justify-between text-sm">
                    <span>{t('salesList.invoiceLabel')}</span>
                    <span className="font-medium">{paymentModal.sale.invoiceNo}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>{t('salesList.customerLabel')}</span>
                    <span className="font-medium">{paymentModal.sale.customer?.name || walkInCustomerTerm}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>{t('salesList.totalPaidLabel')}</span>
                    <span className="font-medium">{displayMoney(paymentModal.sale.total, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>{paymentModal.scopePartial ? t('salesList.paidInYourBranches') : t('salesList.paidLabel')}</span>
                    <span className="text-pp-success font-medium">{displayMoney(paymentModal.totalPaid, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                  <div className="flex justify-between text-lg font-bold mt-2 pt-2 border-t">
                    <span>{t('salesList.balanceDueLabel')}</span>
                    <span className="text-pp-warning">{displayMoney(balanceDueText, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                </div>

                {/* Payment History */}
                {paymentModal.payments.length > 0 && (
                  <div>
                    <h3 className="text-sm font-medium text-pp-fg-soft mb-2">{t('salesList.paymentHistory')}</h3>
                    <div className="bg-pp-surface-2 rounded divide-y">
                      {paymentModal.payments.map((payment) => (
                        <div key={payment.id} className="p-3 flex justify-between items-center">
                          <div>
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                              payment.method === 'cash' ? 'bg-pp-success-soft text-pp-success' :
                              payment.method === 'credit' ? 'bg-pp-accent-soft text-pp-accent' :
                              'bg-pp-info-soft text-pp-primary'
                            }`}>
                              {paymentMethodLabels[payment.method] || payment.method}
                            </span>
                            <span className="text-xs text-pp-fg-muted ms-2">
                              {formatting.formatDateTime(payment.createdAt)}
                            </span>
                          </div>
                          <span className="font-medium">{displayMoney(parseFloat(payment.amount), currencyCode, { symbol: true, locale: moneyLocale })}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Customer Credit */}
                {paymentModal.sale.customer && customerCredit > 0 && (
                  <div className="bg-pp-success-soft border border-pp-success rounded p-3">
                    <div className="flex justify-between items-center">
                      <div>
                        <div className="text-sm font-medium text-pp-success">{t('salesList.customerCreditAvailable')}</div>
                        <div className="text-lg font-bold text-pp-success">{displayMoney(customerCredit, currencyCode, { symbol: true, locale: moneyLocale })}</div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <button
                          onClick={useCredit}
                          className="min-h-[44px] min-w-[44px] px-3 py-1 text-xs bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success xl:min-h-0 xl:min-w-0"
                        >
                          {t('salesList.useCredit')}
                        </button>
                        {creditUsed > 0 && (
                          <button
                            onClick={() => setPaymentData(prev => ({ ...prev, creditAmount: '', amount: paymentModal.balanceDue }))}
                            className="min-h-[44px] min-w-[44px] px-3 py-1 text-xs bg-pp-surface-3 text-pp-fg-soft rounded hover:bg-pp-surface-3 xl:min-h-0 xl:min-w-0"
                          >
                            {t('salesList.clear')}
                          </button>
                        )}
                      </div>
                    </div>
                    {creditUsed > 0 && (
                      <div className="mt-2 pt-2 border-t border-pp-success">
                        <label className="block text-sm font-medium text-pp-success mb-1">{t('salesList.creditAmountToUse')}</label>
                        <Input
                          type="number"
                          step={moneyInputStep(currencyCode)}
                          min="0"
                          max={customerCredit}
                          value={paymentData.creditAmount}
                          onChange={(e) => {
                            const val = Math.min(parseFloat(e.target.value) || 0, customerCredit)
                            setPaymentData(prev => ({ ...prev, creditAmount: val > 0 ? String(val) : '' }))
                          }}
                          className="w-full px-3 py-2 border border-pp-success rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Payment Method */}
                <div>
                  <label className="block text-sm font-medium mb-2">{t('salesList.paymentMethod')}</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentData(prev => ({ ...prev, method: 'cash' }))}
                      className={`min-h-[44px] min-w-[44px] flex flex-col items-center gap-1 p-3 rounded border-2 transition-colors xl:min-h-0 xl:min-w-0 ${
                        paymentData.method === 'cash'
                          ? 'border-pp-success bg-pp-success-soft text-pp-success'
                          : 'border-pp-border hover:border-pp-border'
                      }`}
                    >
                      <Banknote size={24} />
                      <span className="text-sm font-medium">{t('paymentMethods.cash')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        // Cap amount when switching to card
                        const currentAmount = parseFloat(paymentData.amount) || 0
                        setPaymentData(prev => ({
                          ...prev,
                          method: 'card',
                          amount: currentAmount > remainingAfterCredit ? String(remainingAfterCredit) : prev.amount,
                        }))
                      }}
                      className={`min-h-[44px] min-w-[44px] flex flex-col items-center gap-1 p-3 rounded border-2 transition-colors xl:min-h-0 xl:min-w-0 ${
                        paymentData.method === 'card'
                          ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                          : 'border-pp-border hover:border-pp-border'
                      }`}
                    >
                      <CreditCard size={24} />
                      <span className="text-sm font-medium">{t('paymentMethods.card')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        // Cap amount when switching to transfer
                        const currentAmount = parseFloat(paymentData.amount) || 0
                        setPaymentData(prev => ({
                          ...prev,
                          method: 'bank_transfer',
                          amount: currentAmount > remainingAfterCredit ? String(remainingAfterCredit) : prev.amount,
                        }))
                      }}
                      className={`min-h-[44px] min-w-[44px] flex flex-col items-center gap-1 p-3 rounded border-2 transition-colors xl:min-h-0 xl:min-w-0 ${
                        paymentData.method === 'bank_transfer'
                          ? 'border-pp-accent bg-pp-accent-soft text-pp-accent'
                          : 'border-pp-border hover:border-pp-border'
                      }`}
                    >
                      <Building2 size={24} />
                      <span className="text-sm font-medium">{t('paymentMethods.transfer')}</span>
                    </button>
                  </div>
                </div>

                {/* Amount */}
                <div>
                  <label className="block text-sm font-medium mb-1">
                    {t('salesList.amountLabel', { method: paymentData.method === 'cash' ? t('paymentMethods.cash') : paymentData.method === 'card' ? t('paymentMethods.card') : t('paymentMethods.transfer') })}
                    {paymentData.method !== 'cash' && <span className="text-pp-fg-muted font-normal"> {t('salesList.maxAmount', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(remainingAfterCreditText, currencyCode) })}</span>}
                  </label>
                  <Input
                    type="number"
                    value={paymentData.amount}
                    max={paymentData.method !== 'cash' ? remainingAfterCredit : undefined}
                    onChange={(e) => {
                      let val = e.target.value
                      // For card/transfer, cap at remaining amount
                      if (paymentData.method !== 'cash' && parseFloat(val) > remainingAfterCredit) {
                        val = String(remainingAfterCredit)
                      }
                      setPaymentData(prev => ({ ...prev, amount: val }))
                    }}
                    className="w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring text-lg"
                    step={moneyInputStep(currencyCode)}
                  />
                  <div className="flex gap-2 mt-2">
                    <button
                      type="button"
                      onClick={() => setPaymentData(prev => ({ ...prev, amount: String(remainingAfterCredit) }))}
                      className="min-h-[44px] min-w-[44px] px-3 py-1 text-sm bg-pp-surface-2 rounded hover:bg-pp-surface-3 xl:min-h-0 xl:min-w-0"
                    >
                      {t('salesList.exact')}
                    </button>
                    {paymentData.method === 'cash' && cashRoundSteps(currencyCode).map((step) => (
                      <button
                        key={step}
                        type="button"
                        onClick={() => setPaymentData(prev => ({ ...prev, amount: roundUpToStep(remainingAfterCredit, step, currencyCode) }))}
                        className="min-h-[44px] min-w-[44px] px-3 py-1 text-sm bg-pp-surface-2 rounded hover:bg-pp-surface-3 xl:min-h-0 xl:min-w-0"
                      >
                        {t('salesList.roundUpTo', { amount: `${step} ${getCurrencySymbol(currencyCode, moneyLocale)}` })}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPaymentData(prev => ({ ...prev, amount: '0' }))}
                      className="min-h-[44px] min-w-[44px] px-3 py-1 text-sm bg-pp-surface-2 rounded hover:bg-pp-surface-3 xl:min-h-0 xl:min-w-0"
                    >
                      {t('salesList.zero')}
                    </button>
                  </div>
                </div>

                {/* Reference */}
                {paymentData.method !== 'cash' && (
                  <div>
                    <label className="block text-sm font-medium mb-1">
                      {paymentData.method === 'card' ? t('salesList.referenceLast4') : t('salesList.referenceTransaction')}
                    </label>
                    <Input
                      type="text"
                      value={paymentData.reference}
                      onChange={(e) => setPaymentData(prev => ({ ...prev, reference: e.target.value }))}
                      placeholder={paymentData.method === 'card' ? t('salesList.referencePlaceholderCard') : t('salesList.referencePlaceholderTransaction')}
                      className="w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                    />
                  </div>
                )}

                {/* Payment Summary */}
                <div className="bg-pp-surface-2 rounded p-3 space-y-1">
                  <div className="text-sm font-medium text-pp-fg-soft mb-2">{t('salesList.paymentSummary')}</div>
                  {creditUsed > 0 && (
                    <div className="flex justify-between text-sm">
                      <span>{t('salesList.creditUsed')}</span>
                      <span className="text-pp-success">{displayMoney(creditUsed, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                    </div>
                  )}
                  {effectiveCashAmount > 0 && (
                    <div className="flex justify-between text-sm">
                      <span>{paymentData.method === 'cash' ? t('paymentMethods.cash') : paymentData.method === 'card' ? t('paymentMethods.card') : t('paymentMethods.transfer')}:</span>
                      <span>{displayMoney(effectiveCashAmountText, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-medium border-t pt-1 mt-1">
                    <span>{t('salesList.totalPayment')}</span>
                    <span>{displayMoney(totalPaymentText, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                </div>

                {/* Overpayment handling (cash only) */}
                {overpayment > 0 && paymentData.method === 'cash' && (
                  <div className="bg-pp-info-soft border border-pp-primary rounded p-3">
                    <div className="text-sm text-pp-info mb-2">
                      {t('salesList.overpayment')} <strong>{displayMoney(overpaymentText, currencyCode, { symbol: true, locale: moneyLocale })}</strong>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentData(prev => ({ ...prev, overpaymentAction: 'return' }))}
                        className={`min-h-[44px] min-w-[44px] flex-1 py-2 px-3 rounded text-sm font-medium transition-colors xl:min-h-0 xl:min-w-0 ${
                          paymentData.overpaymentAction === 'return'
                            ? 'bg-pp-primary text-pp-primary-fg'
                            : 'bg-pp-surface border border-pp-primary text-pp-primary hover:bg-pp-info-soft'
                        }`}
                      >
                        {t('salesList.returnAsChange')}
                      </button>
                      {paymentModal.sale.customer && (
                        <button
                          type="button"
                          onClick={() => setPaymentData(prev => ({ ...prev, overpaymentAction: 'credit' }))}
                          className={`min-h-[44px] min-w-[44px] flex-1 py-2 px-3 rounded text-sm font-medium transition-colors xl:min-h-0 xl:min-w-0 ${
                            paymentData.overpaymentAction === 'credit'
                              ? 'bg-pp-success text-pp-primary-fg'
                              : 'bg-pp-surface border border-pp-success text-pp-success hover:bg-pp-success-soft'
                          }`}
                        >
                          {t('salesList.addToCredit')}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Remaining balance warning */}
                {remainingAfterPayment > 0 && totalPayment > 0 && (
                  <div className="bg-pp-warning-soft border border-pp-warning rounded p-3 text-sm">
                    <span className="text-pp-warning">
                      {t('salesList.remainingBalance')} <strong>{displayMoney(remainingAfterPaymentText, currencyCode, { symbol: true, locale: moneyLocale })}</strong>
                    </span>
                  </div>
                )}
              </div>
              <div className="flex gap-2 p-4 border-t bg-pp-surface-2 sticky bottom-0">
                <button
                  onClick={closePaymentModal}
                  disabled={processing}
                  className="min-h-[44px] min-w-[44px] flex-1 px-4 py-2 border rounded hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed xl:min-h-0 xl:min-w-0"
                >
                  {t('common.cancel')}
                </button>
                <button
                  onClick={addPayment}
                  disabled={processing || totalPayment <= 0}
                  className={`min-h-[44px] min-w-[44px] flex-1 px-4 py-3 text-pp-primary-fg rounded font-medium disabled:opacity-50 xl:min-h-0 xl:min-w-0 ${
                    remainingAfterPayment > 0 ? 'bg-pp-warning hover:bg-pp-warning' : 'bg-pp-success hover:bg-pp-success'
                  }`}
                >
                  {processing ? t('common.processing') : t('salesList.addPaymentSubmit', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(totalPaymentText, currencyCode) })}
                </button>
              </div>
            </DialogContent>
          </Dialog>
        )
      })()}

    <Dialog
      open={alertModal.open}
      modal
      onOpenChange={(open) => { if (!open) setAlertModal({ ...alertModal, open: false }) }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)] transition-opacity" />
      <DialogContent className="fixed inset-0 z-50 m-auto h-fit w-[calc(100%-2rem)] max-w-md gap-0 rounded border-0 bg-pp-surface p-0 text-pp-fg shadow-xl">
        <div className="flex items-center justify-between border-b border-pp-border px-4 py-3">
          <DialogTitle className="m-0 text-base font-semibold text-pp-fg">{alertModal.title}</DialogTitle>
          <DialogClose
            aria-label={ui('dialog.closeDialog')}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded border-0 bg-transparent p-1 text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg"
          >
            <X size={18} aria-hidden="true" />
          </DialogClose>
        </div>
        <div className="flex items-start gap-3 px-4 py-3">
          <div className={`shrink-0 rounded-full p-2 ${ALERT_ICON_CLASSES[alertModal.variant]}`}>
            <AlertIcon variant={alertModal.variant} />
          </div>
          <DialogDescription className="m-0 flex-1 pt-0.5 text-sm text-pp-fg-soft">
            {alertModal.message}
          </DialogDescription>
        </div>
        <div className="flex justify-end gap-2 rounded-b border-t border-pp-border bg-pp-surface-2 px-4 py-3">
          <Button
            type="button"
            onClick={() => setAlertModal({ ...alertModal, open: false })}
            // The colour of the text is WHITE, never the foreground of the
            // primary token (fix round 2, P3-5): the background of every
            // variant is a fixed colour (bg-red-600, bg-green-600, bg-yellow-600,
            // bg-blue-600) that does not follow the theme, while
            // `--pp-primary-fg` flips to the dark navy #111b2e in dark mode.
            // The caption of the OK button then sat on red at about 3.4:1.
            // eslint-disable-next-line custom-rules/no-raw-palette -- fixed colour: white on a background that does not follow the theme
            className={`h-auto min-h-[44px] min-w-[44px] rounded border-0 px-3 py-1.5 text-sm text-white transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 ${ALERT_BUTTON_CLASSES[alertModal.variant]}`}
          >
            {ui('dialog.ok')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <CancellationReasonModal
      isOpen={showVoidModal}
      onClose={() => {
        setShowVoidModal(false)
        setVoidingSaleId(null)
      }}
      onConfirm={handleVoidSale}
      title={t('salesList.voidSaleTitle')}
      itemName={t('salesList.voidSaleItem', { invoiceNo: voidingSaleNo })}
      processing={processing}
      documentType="sales_invoice"
      salesInvoiceCaptions
    />

    <ExportDialog
      isOpen={showExportDialog}
      onClose={closeExport}
      entity="sales"
      currentFilters={{ search, status: statusFilter !== 'all' ? statusFilter : '' }}
    />
    </>
  )
}
