'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useMemo, useEffect } from 'react'
import { cashRoundSteps, compareMoney, getCurrencySymbol, moneyInputStep, roundUpToStep } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Search, ChevronDown, ChevronUp, Plus, CreditCard, Banknote, Building2, Ban, Download } from 'lucide-react'
import { usePaginatedData, useTerminology } from '@/hooks'
import { formatItemLabel } from '@/lib/utils/item-display'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Pagination } from '@/components/ui/pagination'
import { AlertModal } from '@/components/ui/alert-modal'
import { Modal } from '@/components/ui/modal'
import { FormInput } from '@/components/ui/form-elements'
import { CancellationReasonModal } from '@/components/modals'
import { useCurrency } from '@/hooks/useCurrency'
import { useFormatting } from '@/hooks/useFormatting'
import { PageLoading } from '@/components/ui/loading-spinner'
import { PaymentMethodCell } from '@/components/sales/PaymentMethodCell'

const paymentMethodLabels: Record<string, string> = {
  cash: 'Cash', card: 'Card', bank_transfer: 'Bank Transfer', credit: 'Credit', gift_card: 'Gift Card', online: 'Online', knet: 'KNET',
}

interface SaleItem {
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
  id: string
  invoiceNo: string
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
  salesOrderId?: string | null
  salesOrderNo?: string | null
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
  return sale.balanceDue !== undefined
    ? compareMoney(sale.balanceDue, '0', currency) > 0
    : dueOf(sale) > 0
}

export default function SalesPage() {
  // Station 2.7d: the dates of the list are read through the shared
  // formatting layer, so the pattern and the clock of the tenant and the
  // language of the screen decide the text.
  const formatting = useFormatting()
  const t = useTerminology()
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const { tenantSlug, businessType } = useCompany()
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
  // Issue #101: Void sale with reason
  const [showVoidModal, setShowVoidModal] = useState(false)
  const [voidingSaleId, setVoidingSaleId] = useState<string | null>(null)
  const [voidingSaleNo, setVoidingSaleNo] = useState<string>('')
  const [paymentRefresh, setPaymentRefresh] = useState<{ saleId: string; completed: boolean } | null>(null)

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

  const stalePaymentSaleId =
    paymentRefresh?.completed && salesError ? paymentRefresh.saleId : null

  useEffect(() => {
    if (!paymentRefresh?.completed || salesError) return
    setPaymentRefresh(null)
  }, [paymentRefresh, salesError])

  // Issue #101: Void sale handler
  async function handleVoidSale(reason: string) {
    if (!voidingSaleId) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/sales/${voidingSaleId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voidReason: reason }),
      })
      if (res.ok) {
        setShowVoidModal(false)
        setVoidingSaleId(null)
        setAlertModal({ open: true, title: 'Sale Voided', message: `Sale ${voidingSaleNo} has been voided successfully.`, variant: 'success' })
        fetchSales()
      } else {
        const data = await res.json()
        // Station 3.4 (decision D5): a sale with an active return is never
        // voided: the mistake is fixed with another return. This page has no
        // translation provider, so the answer is written here in English.
        const message = data.code === 'SALE_HAS_ACTIVE_RETURN'
          ? 'This sale has an active return and cannot be voided. Make a return instead to correct it.'
          : (data.error || 'Failed to void sale')
        setAlertModal({ open: true, title: 'Error', message, variant: 'error' })
      }
    } catch {
      setAlertModal({ open: true, title: 'Error', message: 'Failed to void sale', variant: 'error' })
    } finally {
      setProcessing(false)
    }
  }

  async function openPaymentModal(sale: Sale) {
    if (stalePaymentSaleId !== null) return
    try {
      // Fetch payments for this sale
      const res = await fetch(`/api/sales/${sale.id}/payments`)
      if (res.ok) {
        const data = await res.json()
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
          const creditRes = await fetch(`/api/customers/${sale.customer.id}/credit`)
          if (creditRes.ok) {
            const creditData = await creditRes.json()
            setCustomerCredit(parseFloat(creditData.balance) || 0)
          }
        } else {
          setCustomerCredit(0)
        }
      }
    } catch (error) {
      console.error('Error fetching payments:', error)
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
      setAlertModal({ open: true, title: 'Payment Required', message: 'Please enter a payment amount', variant: 'warning' })
      return
    }

    setProcessing(true)
    try {
      const res = await fetch(`/api/sales/${paymentModal.sale.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
        setPaymentModal({ open: false, sale: null, payments: [], totalPaid: '0', balanceDue: '0', scopePartial: false })
        setPaymentData({ amount: '', method: 'cash', reference: '', creditAmount: '', overpaymentAction: 'return' })
      } else {
        const error = await res.json()
        setAlertModal({ open: true, title: 'Payment Error', message: error.error || 'Failed to add payment', variant: 'error' })
      }
    } catch (error) {
      console.error('Error adding payment:', error)
      setAlertModal({ open: true, title: 'Payment Error', message: 'Failed to add payment', variant: 'error' })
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


  if (loading && sales.length === 0) {
    return <PageLoading text="Loading sales..." />
  }

  const pendingCount = sales.filter(s => s.status === 'pending').length

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">{t.sales} History</h1>
        <div className="flex items-center gap-3">
          {pendingCount > 0 && (
            <span className="bg-orange-100 text-orange-700 px-3 py-1 rounded-full text-sm font-medium">
              {pendingCount} pending payment{pendingCount > 1 ? 's' : ''}
            </span>
          )}
          <button
            onClick={openExport}
            className="flex items-center gap-1.5 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded hover:bg-gray-50 dark:hover:bg-gray-700"
          >
            <Download size={16} />
            Export
          </button>
          <Link
            href={tenantSlug ? `/c/${tenantSlug}/sales/new` : '/sales/new'}
            className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 flex items-center gap-1.5"
          >
            <Plus size={16} />
            New Sales Invoice
          </Link>
        </div>
      </div>

      {stalePaymentSaleId && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-yellow-300 bg-yellow-50 px-4 py-3 text-sm text-yellow-900">
          <span>Payment was recorded, but the sales list could not refresh and may be stale. Retry the list before adding another payment.</span>
          <button
            type="button"
            onClick={() => { void fetchSales() }}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center justify-center rounded border border-yellow-400 bg-white px-3 py-1.5 text-xs font-medium text-yellow-900 hover:bg-yellow-100"
          >
            Retry list refresh
          </button>
        </div>
      )}

      <div className="mb-4 flex gap-4">
        <div className="flex-1">
          <FormInput
            type="text"
            placeholder="Search by invoice number or customer..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            leftIcon={<Search size={16} />}
            inputSize="md"
          />
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1 rounded text-sm font-medium transition ${
              statusFilter === 'all' ? 'bg-white shadow text-gray-900' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            All
          </button>
          <button
            onClick={() => setStatusFilter('pending')}
            className={`px-3 py-1 rounded text-sm font-medium transition ${
              statusFilter === 'pending' ? 'bg-orange-500 text-white shadow' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Pending
          </button>
          <button
            onClick={() => setStatusFilter('completed')}
            className={`px-3 py-1 rounded text-sm font-medium transition ${
              statusFilter === 'completed' ? 'bg-green-500 text-white shadow' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Completed
          </button>
        </div>
      </div>

      <div className="bg-white rounded border list-container-xl">
        {sales.length === 0 ? (
          <div className="p-8 text-center text-gray-500">
            {search ? 'No sales match your search' : 'No sales yet'}
          </div>
        ) : (
          <div className="divide-y">
            {sales.map((sale) => (
              <div key={sale.id}>
                <div
                  className="p-4 hover:bg-gray-50 cursor-pointer"
                  onClick={() => setExpandedId(expandedId === sale.id ? null : sale.id)}
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`font-medium ${sale.isReturn ? 'text-red-600' : 'text-blue-600'}`}>{sale.invoiceNo}</span>
                        {/* Return indicator for return invoices */}
                        {sale.isReturn && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">
                            Return
                          </span>
                        )}
                        {/* Return status for original sales */}
                        {!sale.isReturn && sale.returnStatus === 'full' && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-700">
                            Returned
                          </span>
                        )}
                        {!sale.isReturn && sale.returnStatus === 'partial' && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-700">
                            Partial Return
                          </span>
                        )}
                        {/* Payment status */}
                        {sale.status !== 'void' && (
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                            sale.status === 'completed'
                              ? 'bg-green-100 text-green-700'
                              : sale.status === 'partial'
                                ? 'bg-yellow-100 text-yellow-700'
                                : 'bg-orange-100 text-orange-700'
                          }`}>
                            {sale.status === 'completed' ? 'Paid' : sale.status === 'partial' ? 'Partial' : 'Pending'}
                          </span>
                        )}
                        {sale.status === 'void' && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700">
                            Void
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-gray-500">
                        {sale.customer?.name || 'Walk-in Customer'}
                        {sale.user?.fullName ? ` | ${sale.user.fullName}` : ''}
                      </div>
                      <div className="text-xs text-gray-400 mt-1 flex items-center gap-2">
                        <span>{formatting.formatDateTime(sale.createdAt)}</span>
                        {sale.salesOrderNo ? (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-xs font-medium">
                            {sale.salesOrderNo}
                          </span>
                        ) : !sale.isReturn ? (
                          <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 text-xs">
                            POS
                          </span>
                        ) : null}
                      </div>
                      {/* Show linked original sale for returns */}
                      {sale.isReturn && sale.originalSale && (
                        <div className="text-xs text-gray-500 mt-1">
                          Return for: <span className="font-medium text-blue-600">{sale.originalSale.invoiceNo}</span>
                        </div>
                      )}
                      {/* Show linked returns for original sales */}
                      {!sale.isReturn && sale.linkedReturns && sale.linkedReturns.length > 0 && (
                        <div className="text-xs text-gray-500 mt-1">
                          Returns: {sale.linkedReturns.map((r, idx) => (
                            <span key={r.id}>
                              {idx > 0 && ', '}
                              <span className="font-medium text-red-600">{r.invoiceNo}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="text-right flex items-center gap-3">
                      <div>
                        <div className={`font-bold text-lg ${sale.isReturn ? 'text-red-600' : ''}`}>
                          {sale.isReturn ? '-' : ''}{displayMoney(Math.abs(parseFloat(sale.total)), currencyCode, { symbol: true, locale: moneyLocale })}
                        </div>
                        {!sale.isReturn && hasBalanceDue(sale, currencyCode) && (
                          <div className="text-sm text-orange-600 font-medium">
                            Due: {displayMoney(dueOf(sale), currencyCode, { symbol: true, locale: moneyLocale })}
                          </div>
                        )}
                        {sale.isReturn && (
                          <div className="text-xs text-red-500">Refund</div>
                        )}
                        {/* Fix round 2 (R20): the cell shows the methods the
                            invoice really received. A sale that was paid with
                            several tenders says "split", and the methods are
                            written under it. */}
                        <PaymentMethodCell
                          headerMethod={sale.paymentMethod}
                          methods={sale.paymentMethods}
                          labels={paymentMethodLabels}
                          splitLabel="Split"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        {!sale.isReturn && sale.status !== 'void' && hasBalanceDue(sale, currencyCode) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              openPaymentModal(sale)
                            }}
                            disabled={stalePaymentSaleId !== null}
                            aria-label={`Add payment to sale ${sale.invoiceNo}`}
                            className="px-3 py-1.5 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Plus size={16} />
                            Add Payment
                          </button>
                        )}
                        {!sale.isReturn && sale.status !== 'void' && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setVoidingSaleId(sale.id)
                              setVoidingSaleNo(sale.invoiceNo)
                              setShowVoidModal(true)
                            }}
                            aria-label={`Void sale ${sale.invoiceNo}`}
                            className="px-3 py-1.5 bg-red-50 text-red-600 text-sm rounded hover:bg-red-100 flex items-center gap-1 border border-red-200"
                          >
                            <Ban size={14} />
                            Void
                          </button>
                        )}
                      </div>
                      {expandedId === sale.id ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                    </div>
                  </div>
                </div>

                {expandedId === sale.id && (
                  <div className="px-4 pb-4 bg-gray-50">
                    <table className="w-full text-sm">
                      <caption className="sr-only">Items in sale {sale.invoiceNo}</caption>
                      <thead>
                        <tr className="text-gray-500">
                          <th scope="col" className="text-left py-2">Item</th>
                          <th scope="col" className="text-right py-2">Qty</th>
                          <th scope="col" className="text-right py-2">Price</th>
                          <th scope="col" className="text-right py-2">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sale.items.map((item) => (
                          <tr key={item.id}>
                            <td className="py-1">{item.item ? formatItemLabel(item.item, businessType) : (item.itemName || 'Unknown Item')}</td>
                            <td className="text-right">{formatting.formatQuantity(item.quantity, { maximumFractionDigits: 0 })}</td>
                            <td className="text-right">{displayMoney(item.unitPrice, currencyCode)}</td>
                            <td className="text-right">{displayMoney(item.total, currencyCode)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t">
                        <tr>
                          <td colSpan={3} className="py-2 text-right font-medium">Subtotal:</td>
                          <td className="text-right">{displayMoney(sale.subtotal, currencyCode)}</td>
                        </tr>
                        {compareMoney(sale.discountAmount, '0', currencyCode) > 0 && (
                          <tr>
                            <td colSpan={3} className="text-right text-red-600">Discount:</td>
                            <td className="text-right text-red-600">-{displayMoney(sale.discountAmount, currencyCode)}</td>
                          </tr>
                        )}
                        {compareMoney(sale.taxAmount, '0', currencyCode) > 0 && (
                          <tr>
                            <td colSpan={3} className="text-right">Tax:</td>
                            <td className="text-right">{displayMoney(sale.taxAmount, currencyCode)}</td>
                          </tr>
                        )}
                        <tr className="font-bold">
                          <td colSpan={3} className="py-2 text-right">Total:</td>
                          <td className="text-right">{displayMoney(sale.total, currencyCode)}</td>
                        </tr>
                        <tr className="text-green-600">
                          <td colSpan={3} className="text-right">{isScopedSale(sale) ? 'Paid in your branches:' : 'Paid:'}</td>
                          <td className="text-right">{displayMoney(paidOf(sale), currencyCode)}</td>
                        </tr>
                        {!sale.isReturn && hasBalanceDue(sale, currencyCode) && (
                          <tr className="text-orange-600 font-medium">
                            <td colSpan={3} className="text-right">Balance Due:</td>
                            <td className="text-right">{displayMoney(dueOf(sale), currencyCode)}</td>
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

      {/* Payment Modal */}
      {paymentModal.open && paymentModal.sale && (() => {
        const creditUsed = parseFloat(paymentData.creditAmount) || 0
        const balanceDue = parseFloat(paymentModal.balanceDue)
        const remainingAfterCredit = Math.max(0, balanceDue - creditUsed)
        // For card/transfer, cap at remaining amount (no overpayment allowed)
        const maxCardAmount = remainingAfterCredit
        const cashAmount = parseFloat(paymentData.amount) || 0
        // For card/transfer, use capped amount
        const effectiveCashAmount = paymentData.method === 'cash' ? cashAmount : Math.min(cashAmount, maxCardAmount)
        const totalPayment = effectiveCashAmount + creditUsed
        const overpayment = paymentData.method === 'cash' ? Math.max(0, totalPayment - balanceDue) : 0
        const remainingAfterPayment = Math.max(0, balanceDue - totalPayment)

        return (
          <Modal
            isOpen={true}
            onClose={() => setPaymentModal({ open: false, sale: null, payments: [], totalPaid: '0', balanceDue: '0', scopePartial: false })}
            title="Add Payment"
            size="md"
          >
            <div className="space-y-4 max-h-[60vh] overflow-y-auto">
                {/* Sale Info */}
                <div className="bg-gray-50 rounded p-3">
                  <div className="flex justify-between text-sm">
                    <span>Invoice:</span>
                    <span className="font-medium">{paymentModal.sale.invoiceNo}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Customer:</span>
                    <span className="font-medium">{paymentModal.sale.customer?.name || 'Walk-in Customer'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Total:</span>
                    <span className="font-medium">{displayMoney(parseFloat(paymentModal.sale.total), currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>{paymentModal.scopePartial ? 'Paid in your branches:' : 'Paid:'}</span>
                    <span className="text-green-600 font-medium">{displayMoney(parseFloat(paymentModal.totalPaid), currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                  <div className="flex justify-between text-lg font-bold mt-2 pt-2 border-t">
                    <span>Balance Due:</span>
                    <span className="text-orange-600">{displayMoney(balanceDue, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                </div>

                {/* Payment History */}
                {paymentModal.payments.length > 0 && (
                  <div>
                    <h3 className="text-sm font-medium text-gray-600 mb-2">Payment History</h3>
                    <div className="bg-gray-50 rounded divide-y">
                      {paymentModal.payments.map((payment) => (
                        <div key={payment.id} className="p-3 flex justify-between items-center">
                          <div>
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                              payment.method === 'cash' ? 'bg-green-100 text-green-700' :
                              payment.method === 'credit' ? 'bg-purple-100 text-purple-700' :
                              'bg-blue-100 text-blue-700'
                            }`}>
                              {paymentMethodLabels[payment.method] || payment.method}
                            </span>
                            <span className="text-xs text-gray-500 ml-2">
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
                  <div className="bg-green-50 border border-green-200 rounded p-3">
                    <div className="flex justify-between items-center">
                      <div>
                        <div className="text-sm font-medium text-green-800">Customer Credit Available</div>
                        <div className="text-lg font-bold text-green-700">{displayMoney(customerCredit, currencyCode, { symbol: true, locale: moneyLocale })}</div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <button
                          onClick={useCredit}
                          className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700"
                        >
                          Use Credit
                        </button>
                        {creditUsed > 0 && (
                          <button
                            onClick={() => setPaymentData(prev => ({ ...prev, creditAmount: '', amount: paymentModal.balanceDue }))}
                            className="px-3 py-1 text-xs bg-gray-200 text-gray-700 rounded hover:bg-gray-300"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                    {creditUsed > 0 && (
                      <div className="mt-2 pt-2 border-t border-green-200">
                        <label className="block text-sm font-medium text-green-800 mb-1">Credit Amount to Use</label>
                        <FormInput
                          type="number"
                          step={moneyInputStep(currencyCode)}
                          min="0"
                          max={customerCredit}
                          value={paymentData.creditAmount}
                          onChange={(e) => {
                            const val = Math.min(parseFloat(e.target.value) || 0, customerCredit)
                            setPaymentData(prev => ({ ...prev, creditAmount: val > 0 ? String(val) : '' }))
                          }}
                          inputSize="md"
                          className="border-green-300 focus:ring-green-500"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Payment Method */}
                <div>
                  <label className="block text-sm font-medium mb-2">Payment Method</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentData(prev => ({ ...prev, method: 'cash' }))}
                      className={`flex flex-col items-center gap-1 p-3 rounded border-2 transition-colors ${
                        paymentData.method === 'cash'
                          ? 'border-green-500 bg-green-50 text-green-700'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <Banknote size={24} />
                      <span className="text-sm font-medium">Cash</span>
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
                      className={`flex flex-col items-center gap-1 p-3 rounded border-2 transition-colors ${
                        paymentData.method === 'card'
                          ? 'border-blue-500 bg-blue-50 text-blue-700'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <CreditCard size={24} />
                      <span className="text-sm font-medium">Card</span>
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
                      className={`flex flex-col items-center gap-1 p-3 rounded border-2 transition-colors ${
                        paymentData.method === 'bank_transfer'
                          ? 'border-purple-500 bg-purple-50 text-purple-700'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <Building2 size={24} />
                      <span className="text-sm font-medium">Transfer</span>
                    </button>
                  </div>
                </div>

                {/* Amount */}
                <div>
                  <label className="block text-sm font-medium mb-1">
                    {paymentData.method === 'cash' ? 'Cash' : paymentData.method === 'card' ? 'Card' : 'Transfer'} Amount
                    {paymentData.method !== 'cash' && <span className="text-gray-500 font-normal"> (max: {displayMoney(remainingAfterCredit, currencyCode, { symbol: true, locale: moneyLocale })})</span>}
                  </label>
                  <FormInput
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
                    inputSize="lg"
                    step={moneyInputStep(currencyCode)}
                  />
                  <div className="flex gap-2 mt-2">
                    <button
                      type="button"
                      onClick={() => setPaymentData(prev => ({ ...prev, amount: String(remainingAfterCredit) }))}
                      className="px-3 py-1 text-sm bg-gray-100 rounded hover:bg-gray-200"
                    >
                      Exact
                    </button>
                    {paymentData.method === 'cash' && cashRoundSteps(currencyCode).map((step) => (
                      <button
                        key={step}
                        type="button"
                        onClick={() => setPaymentData(prev => ({ ...prev, amount: roundUpToStep(remainingAfterCredit, step, currencyCode) }))}
                        className="px-3 py-1 text-sm bg-gray-100 rounded hover:bg-gray-200"
                      >
                        Round to {step} {getCurrencySymbol(currencyCode, moneyLocale)}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPaymentData(prev => ({ ...prev, amount: '0' }))}
                      className="px-3 py-1 text-sm bg-gray-100 rounded hover:bg-gray-200"
                    >
                      Zero
                    </button>
                  </div>
                </div>

                {/* Reference */}
                {paymentData.method !== 'cash' && (
                  <div>
                    <label className="block text-sm font-medium mb-1">
                      Reference {paymentData.method === 'card' ? '(Last 4 digits)' : '(Transaction ID)'}
                    </label>
                    <FormInput
                      type="text"
                      value={paymentData.reference}
                      onChange={(e) => setPaymentData(prev => ({ ...prev, reference: e.target.value }))}
                      placeholder={paymentData.method === 'card' ? 'XXXX' : 'Transaction reference'}
                      inputSize="md"
                    />
                  </div>
                )}

                {/* Payment Summary */}
                <div className="bg-gray-50 rounded p-3 space-y-1">
                  <div className="text-sm font-medium text-gray-600 mb-2">Payment Summary</div>
                  {creditUsed > 0 && (
                    <div className="flex justify-between text-sm">
                      <span>Credit Used:</span>
                      <span className="text-green-600">{displayMoney(creditUsed, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                    </div>
                  )}
                  {effectiveCashAmount > 0 && (
                    <div className="flex justify-between text-sm">
                      <span>{paymentData.method === 'cash' ? 'Cash' : paymentData.method === 'card' ? 'Card' : 'Transfer'}:</span>
                      <span>{displayMoney(effectiveCashAmount, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-medium border-t pt-1 mt-1">
                    <span>Total Payment:</span>
                    <span>{displayMoney(totalPayment, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                </div>

                {/* Overpayment handling (cash only) */}
                {overpayment > 0 && paymentData.method === 'cash' && (
                  <div className="bg-blue-50 border border-blue-200 rounded p-3">
                    <div className="text-sm text-blue-800 mb-2">
                      Overpayment: <strong>{displayMoney(overpayment, currencyCode, { symbol: true, locale: moneyLocale })}</strong>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentData(prev => ({ ...prev, overpaymentAction: 'return' }))}
                        className={`flex-1 py-2 px-3 rounded text-sm font-medium transition-colors ${
                          paymentData.overpaymentAction === 'return'
                            ? 'bg-blue-600 text-white'
                            : 'bg-white border border-blue-300 text-blue-700 hover:bg-blue-50'
                        }`}
                      >
                        Return as Change
                      </button>
                      {paymentModal.sale.customer && (
                        <button
                          type="button"
                          onClick={() => setPaymentData(prev => ({ ...prev, overpaymentAction: 'credit' }))}
                          className={`flex-1 py-2 px-3 rounded text-sm font-medium transition-colors ${
                            paymentData.overpaymentAction === 'credit'
                              ? 'bg-green-600 text-white'
                              : 'bg-white border border-green-300 text-green-700 hover:bg-green-50'
                          }`}
                        >
                          Add to Credit
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Remaining balance warning */}
                {remainingAfterPayment > 0 && totalPayment > 0 && (
                  <div className="bg-yellow-50 border border-yellow-200 rounded p-3 text-sm">
                    <span className="text-yellow-800">
                      Remaining balance after payment: <strong>{displayMoney(remainingAfterPayment, currencyCode, { symbol: true, locale: moneyLocale })}</strong>
                    </span>
                  </div>
                )}
            </div>
            <div className="flex gap-2 pt-4 mt-4 border-t dark:border-gray-700">
              <button
                onClick={() => setPaymentModal({ open: false, sale: null, payments: [], totalPaid: '0', balanceDue: '0', scopePartial: false })}
                disabled={processing}
                className="flex-1 px-4 py-2 border dark:border-gray-700 rounded hover:bg-gray-100 dark:hover:bg-gray-800 dark:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Cancel
              </button>
              <button
                onClick={addPayment}
                disabled={processing || totalPayment <= 0}
                className={`flex-1 px-4 py-3 text-white rounded font-medium disabled:opacity-50 ${
                  remainingAfterPayment > 0 ? 'bg-orange-600 hover:bg-orange-700' : 'bg-green-600 hover:bg-green-700'
                }`}
              >
                {processing ? 'Processing...' : `Add Payment - ${displayMoney(totalPayment, currencyCode, { symbol: true, locale: moneyLocale })}`}
              </button>
            </div>
          </Modal>
        )
      })()}

      <AlertModal
        isOpen={alertModal.open}
        onClose={() => setAlertModal({ ...alertModal, open: false })}
        title={alertModal.title}
        message={alertModal.message}
        variant={alertModal.variant}
      />

      {/* Issue #101: Void sale with reason */}
      <CancellationReasonModal
        isOpen={showVoidModal}
        onClose={() => {
          setShowVoidModal(false)
          setVoidingSaleId(null)
        }}
        onConfirm={handleVoidSale}
        title="Void Sale"
        itemName={`Sale ${voidingSaleNo}`}
        processing={processing}
        documentType="sales_invoice"
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="sales"
        currentFilters={{ search, status: statusFilter !== 'all' ? statusFilter : '' }}
      />
    </div>
  )
}
