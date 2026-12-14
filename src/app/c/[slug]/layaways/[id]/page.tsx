'use client'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect, use, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { compareMoney, compareMoneyExact, moneyInputStep, mulDivMoney, percentOf, subMoney } from '@/lib/money'
import { displayMoney, moneyText, toAmountText } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Calendar, CreditCard, User, Package, Receipt,
  Plus, CheckCircle, Ban, AlertTriangle, Banknote, Building2
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Modal } from '@/components/ui/modal'
import { AlertModal } from '@/components/ui/alert-modal'
import { CancellationReasonModal } from '@/components/modals'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks/useCurrency'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { isLayawayPaidInFull, layawayBalanceDue } from '@/lib/layaways/paid-in-full'

interface LayawayItem {
  id: string
  itemId: string | null
  itemName: string
  itemSku: string | null
  quantity: string
  unitPrice: string
  total: string
}

interface LayawayPayment {
  id: string
  amount: string
  paymentMethod: string
  reference: string | null
  receivedByName: string | null
  createdAt: string
}

interface LayawayDetail {
  id: string
  layawayNo: string
  customerId: string
  customerName: string | null
  customerPhone: string | null
  customerEmail: string | null
  subtotal: string
  taxAmount: string
  total: string
  depositAmount: string
  paidAmount: string
  balanceDue: string
  status: 'active' | 'fully_paid' | 'completed' | 'cancelled' | 'forfeited'
  dueDate: string | null
  notes: string | null
  cancellationReason: string | null
  cancelledAt: string | null
  createdBy: string | null
  createdByName: string | null
  createdAt: string
  updatedAt: string | null
  items: LayawayItem[]
  payments: LayawayPayment[]
}

const statusColors: Record<string, string> = {
  active: 'bg-pp-info-soft text-pp-info',
  fully_paid: 'bg-pp-accent-soft text-pp-accent',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  forfeited: 'bg-pp-warning-soft text-pp-warning',
}

function LayawayDetailPageInner({ params }: { params: Promise<{ id: string }> }) {
  const t = useTranslations('sales')
  // The refusal of the server is shown in the language of the cashier: the
  // code of the outcome is read through the shared error mapping, and the
  // sentence of the server is only the fallback.
  const errorDisplay = useErrorDisplay()
  const { id } = use(params)
  const router = useRouter()
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const { tenantSlug } = useCompany()
  // Station 2.7d: the dates of the layaway are read through the shared
  // formatting layer, and the share of the payment is computed by the money
  // module.
  const formatting = useFormatting()
  const paymentMethodLabels: Record<string, string> = {
    cash: t('paymentMethods.cash'),
    card: t('paymentMethods.card'),
    bank_transfer: t('paymentMethods.bankTransfer'),
    credit: t('paymentMethods.credit'),
    gift_card: t('paymentMethods.giftCard'),
    knet: t('paymentMethods.knet'),
  }
  const statusLabels: Record<string, string> = {
    active: t('statuses.active'),
    fully_paid: t('statuses.fullyPaid'),
    completed: t('statuses.completed'),
    cancelled: t('statuses.cancelled'),
    forfeited: t('statuses.forfeited'),
  }

  const [layaway, setLayaway] = useState<LayawayDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)

  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [showForfeitModal, setShowForfeitModal] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [alertModal, setAlertModal] = useState<{
    open: boolean
    title: string
    message: string
    variant: 'error' | 'success' | 'warning' | 'info'
  }>({ open: false, title: '', message: '', variant: 'info' })

  /** The sentence of a refusal, in the language of the cashier. */
  function errorMessage(body: unknown, fallback: string): string {
    const descriptor = resolveErrorDescriptor(body)
    if (descriptor) return errorDisplay.describe(descriptor)
    const legacy = (body as { error?: string } | null)?.error
    return legacy || fallback
  }

  const [paymentData, setPaymentData] = useState({
    amount: '',
    method: 'cash' as 'cash' | 'card' | 'bank_transfer',
    reference: '',
  })

  const [forfeitData, setForfeitData] = useState({
    refundPercentage: 0,
    refundToCredit: true,
    reason: '',
  })

  const fetchLayaway = useCallback(async () => {
    try {
      const res = await fetch(`/api/layaways/${id}`)
      if (res.ok) {
        const data = await res.json()
        setLayaway(data)
      } else if (res.status === 404) {
        router.push(`/c/${tenantSlug}/layaways`)
      }
    } catch (error) {
      console.error('Error fetching layaway:', error)
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug])

  useEffect(() => {
    fetchLayaway()
  }, [fetchLayaway])

  useRealtimeData(fetchLayaway, { entityType: 'layaway' })

  async function handleAddPayment() {
    if (!layaway || !paymentData.amount) return

    const amount = parseFloat(paymentData.amount)
    if (amount <= 0) {
      setAlertModal({ open: true, title: t('layawayDetail.invalidAmount'), message: t('layawayDetail.enterValidAmount'), variant: 'warning' })
      return
    }

    const balanceDue = parseFloat(layawayBalanceDue(layaway.total, layaway.paidAmount, currencyCode))
    if (amount > balanceDue + 0.01) {
      setAlertModal({ open: true, title: t('layawayDetail.amountExceedsBalance'), message: t('layawayDetail.exceedsBalanceMessage', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(balanceDue, currencyCode) }), variant: 'warning' })
      return
    }

    setProcessing(true)
    try {
      const res = await fetch(`/api/layaways/${id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, paymentMethod: paymentData.method, reference: paymentData.reference || null }),
      })

      if (res.ok) {
        const data = await res.json()
        setShowPaymentModal(false)
        setPaymentData({ amount: '', method: 'cash', reference: '' })
        setAlertModal({
          open: true, title: t('layawayDetail.paymentAdded'),
          message: data.autoCompleted
            ? t('layawayDetail.paymentRecordedComplete')
            : t('layawayDetail.paymentRecorded', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(amount, currencyCode) }),
          variant: 'success',
        })
        fetchLayaway()
      } else {
        const error = await res.json()
        setAlertModal({ open: true, title: t('layawayDetail.paymentFailed'), message: errorMessage(error, t('layawayDetail.failedToAddPayment')), variant: 'error' })
      }
    } catch (error) {
      console.error('Error adding payment:', error)
      setAlertModal({ open: true, title: t('layawayDetail.error'), message: t('layawayDetail.paymentError'), variant: 'error' })
    } finally {
      setProcessing(false)
    }
  }

  async function handleComplete() {
    if (!layaway) return
    const res = await fetch(`/api/layaways/${id}/complete`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
    if (res.ok) {
      const data = await res.json()
      setAlertModal({ open: true, title: t('layawayDetail.layawayCompleted'), message: t('layawayDetail.completedMessage', { invoiceNo: data.sale.invoiceNo }), variant: 'success' })
      fetchLayaway()
    } else {
      const error = await res.json()
      setAlertModal({ open: true, title: t('layawayDetail.completionFailed'), message: errorMessage(error, t('layawayDetail.failedToComplete')), variant: 'error' })
    }
  }

  async function handleForfeit() {
    if (!layaway) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/layaways/${id}/forfeit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refundPercentage: forfeitData.refundPercentage, refundToCredit: forfeitData.refundToCredit, reason: forfeitData.reason || null }),
      })
      if (res.ok) {
        const data = await res.json()
        setShowForfeitModal(false)
        setForfeitData({ refundPercentage: 0, refundToCredit: true, reason: '' })
        setAlertModal({
          open: true,
          title: t('layawayDetail.layawayForfeited'),
          message: t('layawayDetail.forfeitedMessage', {
            refund: data.summary.refundProcessed
              ? t('layawayDetail.refundProcessed', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: data.summary.refundAmount })
              : t('layawayDetail.noRefundProcessed'),
          }),
          variant: 'success',
        })
        fetchLayaway()
      } else {
        const error = await res.json()
        setAlertModal({ open: true, title: t('layawayDetail.forfeitFailed'), message: errorMessage(error, t('layawayDetail.failedToForfeit')), variant: 'error' })
      }
    } catch (error) {
      console.error('Error forfeiting layaway:', error)
      setAlertModal({ open: true, title: t('layawayDetail.error'), message: t('layawayDetail.forfeitureError'), variant: 'error' })
    } finally {
      setProcessing(false)
    }
  }

  async function handleCancel(reason: string) {
    if (!layaway) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/layaways/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason, expectedUpdatedAt: layaway.updatedAt }),
      })
      if (res.ok) {
        setShowCancelModal(false)
        setAlertModal({ open: true, title: t('layawayDetail.layawayCancelled'), message: t('layawayDetail.cancelledMessage'), variant: 'success' })
        fetchLayaway()
      } else {
        const error = await res.json()
        setAlertModal({ open: true, title: t('layawayDetail.cancellationFailed'), message: errorMessage(error, t('layawayDetail.failedToCancel')), variant: 'error' })
      }
    } catch (error) {
      console.error('Error cancelling layaway:', error)
      setAlertModal({ open: true, title: t('layawayDetail.error'), message: t('layawayDetail.cancellationError'), variant: 'error' })
    } finally {
      setProcessing(false)
    }
  }

  // Date formatting now uses tenant settings via useDateFormat hook

  function isOverdue() {
    if (!layaway?.dueDate || layaway.status !== 'active') return false
    return new Date(layaway.dueDate) < new Date()
  }

  if (loading) return <PageLoading text={t('layawayDetail.loading')} />

  if (!layaway) {
    return (
      <div className="text-center py-8">
        <p className="text-pp-fg-muted">{t('layawayDetail.notFound')}</p>
        <Link href={`/c/${tenantSlug}/layaways`} className="text-pp-primary hover:underline mt-2 inline-block">{t('layawayDetail.backToLayaways')}</Link>
      </div>
    )
  }

  const balanceDue = parseFloat(layawayBalanceDue(layaway.total, layaway.paidAmount, currencyCode))
  // Station QA (fix round 1, item 1): the layaway is paid in full when the
  // amount paid covers the whole total. The rule is the one rule of the
  // layaways, and it is exact: no tolerance of a cent.
  const isFullyPaid = isLayawayPaidInFull(layaway.total, layaway.paidAmount, currencyCode)
  const paidAmount = parseFloat(layaway.paidAmount)
  const paymentProgress = compareMoneyExact(layaway.total, '0') === 0
    ? (isFullyPaid ? '100' : '0')
    : mulDivMoney(layaway.paidAmount, '100', layaway.total, currencyCode)

  // Station 2.7d: the share the customer gets and the share the store keeps
  // are money of the shared money module, the same functions the route of the
  // forfeiture uses (`src/app/api/layaways/[id]/forfeit/route.ts`): the paid
  // amount times the share, rounded once at the decimals of the currency, and
  // what is left of the paid amount.
  const forfeitRefundText = percentOf(
    toAmountText(paidAmount),
    String(forfeitData.refundPercentage),
    currencyCode,
  )
  const forfeitForfeitedText = subMoney(
    toAmountText(paidAmount),
    forfeitRefundText,
    currencyCode,
  )

  return (
    <div>
      <div className="flex items-center gap-4 mb-6">
        <Link href={`/c/${tenantSlug}/layaways`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 inline-flex items-center justify-center p-2 hover:bg-pp-surface-2 rounded-pp-sm" aria-label={t('layawayDetail.backAria')}>
          <ArrowLeft size={20} className="text-pp-fg-soft rtl:-scale-x-100" aria-hidden="true" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-pp-fg"><bdi dir="ltr">{layaway.layawayNo}</bdi></h1>
            <span className={`px-3 py-1 text-sm font-medium rounded-full ${statusColors[layaway.status]}`}>{statusLabels[layaway.status]}</span>
            {isOverdue() && <span className="px-3 py-1 text-sm font-medium rounded-full bg-pp-danger-soft text-pp-danger">{t('layawayDetail.overdue')}</span>}
          </div>
          <p className="text-sm text-pp-fg-muted mt-1">
            {t('layawayDetail.createdAt', { date: formatting.formatDateTime(layaway.createdAt) })}{layaway.createdByName && ` ${t('layawayDetail.createdBy', { name: layaway.createdByName })}`}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-pp-surface rounded-pp-sm border border-pp-border p-4">
            <h2 className="text-lg font-semibold mb-3 flex items-center gap-2 text-pp-fg"><User size={20} className="text-pp-fg-muted" /> {t('layawayDetail.customerSection')}</h2>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div><span className="text-pp-fg-muted">{t('layawayDetail.nameLabel')}</span><p className="font-medium text-pp-fg">{layaway.customerName || t('common.unknown')}</p></div>
              {layaway.customerPhone && <div><span className="text-pp-fg-muted">{t('layawayDetail.phoneLabel')}</span><p className="font-medium text-pp-fg"><bdi dir="ltr">{layaway.customerPhone}</bdi></p></div>}
              {layaway.customerEmail && <div><span className="text-pp-fg-muted">{t('layawayDetail.emailLabel')}</span><p className="font-medium text-pp-fg"><bdi dir="ltr">{layaway.customerEmail}</bdi></p></div>}
              {layaway.dueDate && <div><span className="text-pp-fg-muted">{t('layawayDetail.dueDateLabel')}</span><p className={`font-medium ${isOverdue() ? 'text-pp-danger' : 'text-pp-fg'}`}>{formatting.formatCivilDate(layaway.dueDate)}{isOverdue() && ` ${t('layawayDetail.overdue')}`}</p></div>}
            </div>
          </div>

          <div className="bg-pp-surface rounded-pp-sm border border-pp-border">
            <div className="p-4 border-b border-pp-border">
              <h2 className="text-lg font-semibold flex items-center gap-2 text-pp-fg"><Package size={20} className="text-pp-fg-muted" /> {t('layawayDetail.itemsTitle', { countText: String(layaway.items.length) })}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] md:text-[13px]">
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th className="px-4 py-2 text-start text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('common.item')}</th>
                    <th className="px-4 py-2 text-end text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('common.qty')}</th>
                    <th className="px-4 py-2 text-end text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('common.price')}</th>
                    <th className="px-4 py-2 text-end text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('common.total')}</th>
                  </tr>
                </thead>
                <tbody>
                  {layaway.items.map((item) => (
                    <tr key={item.id} className="border-t border-pp-border">
                      <td className="px-4 py-3"><p className="font-medium text-pp-fg">{item.itemName}</p>{item.itemSku && <p className="text-xs text-pp-fg-muted"><bdi dir="ltr">{item.itemSku}</bdi></p>}</td>
                      <td className="px-4 py-3 text-end text-pp-fg">{formatting.formatQuantity(item.quantity, { maximumFractionDigits: 0 })}</td>
                      <td className="px-4 py-3 text-end text-pp-fg">{displayMoney(item.unitPrice, currencyCode, { symbol: true, locale: moneyLocale })}</td>
                      <td className="px-4 py-3 text-end font-medium text-pp-fg">{displayMoney(item.total, currencyCode, { symbol: true, locale: moneyLocale })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-pp-surface rounded-pp-sm border border-pp-border">
            <div className="p-4 border-b border-pp-border">
              <h2 className="text-lg font-semibold flex items-center gap-2 text-pp-fg"><Receipt size={20} className="text-pp-fg-muted" /> {t('layawayDetail.paymentsTitle', { countText: String(layaway.payments.length) })}</h2>
            </div>
            {layaway.payments.length === 0 ? (
              <div className="p-4 text-center text-pp-fg-muted">{t('layawayDetail.noPayments')}</div>
            ) : (
              <div className="divide-y divide-pp-border">
                {layaway.payments.map((payment) => (
                  <div key={payment.id} className="p-4 flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 text-xs font-medium rounded-pp-sm ${payment.paymentMethod === 'cash' ? 'bg-pp-success-soft text-pp-success' : payment.paymentMethod === 'card' ? 'bg-pp-info-soft text-pp-info' : 'bg-pp-accent-soft text-pp-accent-soft-fg'}`}>{paymentMethodLabels[payment.paymentMethod] || payment.paymentMethod}</span>
                        {payment.reference && <span className="text-sm text-pp-fg-muted">{payment.reference}</span>}
                      </div>
                      <p className="text-xs text-pp-fg-muted mt-1">{formatting.formatDateTime(payment.createdAt)}{payment.receivedByName && ` - ${payment.receivedByName}`}</p>
                    </div>
                    <span className="font-medium text-pp-success">+ {displayMoney(payment.amount, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {(layaway.notes || layaway.cancellationReason) && (
            <div className="bg-pp-surface rounded-pp-sm border border-pp-border p-4">
              {layaway.notes && <div className="mb-4"><h3 className="font-medium text-pp-fg-soft mb-1">{t('layawayDetail.notesSection')}</h3><p className="text-pp-fg-soft">{layaway.notes}</p></div>}
              {layaway.cancellationReason && (
                <div className="border-s-4 border-pp-danger ps-3">
                  <h3 className="font-medium text-pp-danger mb-1">{layaway.status === 'forfeited' ? t('layawayDetail.forfeitReason') : t('layawayDetail.cancellationReason')}</h3>
                  <p className="text-pp-fg-soft">{layaway.cancellationReason}</p>
                  {layaway.cancelledAt && <p className="text-xs text-pp-fg-muted mt-1">{formatting.formatDateTime(layaway.cancelledAt)}</p>}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="space-y-6">
          <div className="bg-pp-surface rounded-pp-sm border border-pp-border p-4">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2 text-pp-fg"><CreditCard size={20} className="text-pp-fg-muted" /> {t('layawayDetail.summary')}</h2>
            <div className="space-y-3">
              <div className="flex justify-between text-sm"><span className="text-pp-fg-muted">{t('layawayDetail.subtotalLabel')}</span><span className="text-pp-fg">{displayMoney(layaway.subtotal, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>
              {compareMoney(layaway.taxAmount, '0', currencyCode) > 0 && <div className="flex justify-between text-sm"><span className="text-pp-fg-muted">{t('layawayDetail.taxLabel')}</span><span className="text-pp-fg">{displayMoney(layaway.taxAmount, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>}
              <div className="flex justify-between text-lg font-bold border-t border-pp-border pt-3"><span className="text-pp-fg">{t('layawayDetail.totalLabel')}</span><span className="text-pp-fg">{displayMoney(layaway.total, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>
              <div className="flex justify-between text-sm"><span className="text-pp-fg-muted">{t('layawayDetail.depositLabel')}</span><span className="text-pp-fg">{displayMoney(layaway.depositAmount, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>
              <div className="flex justify-between text-sm text-pp-success"><span>{t('layawayDetail.totalPaidLabel')}</span><span>{displayMoney(paidAmount, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>
              <div className="flex justify-between text-lg font-bold border-t border-pp-border pt-3">
                <span className={balanceDue > 0 ? 'text-pp-warning' : 'text-pp-success'}>{t('layawayDetail.balanceDueLabel')}</span>
                <span className={balanceDue > 0 ? 'text-pp-warning' : 'text-pp-success'}>{displayMoney(balanceDue, currencyCode, { symbol: true, locale: moneyLocale })}</span>
              </div>
            </div>
            <div className="mt-4">
              <div className="flex justify-between text-xs text-pp-fg-muted mb-1"><span>{t('layawayDetail.paymentProgress')}</span><span>{formatting.formatQuantity(paymentProgress, { maximumFractionDigits: 0 })}%</span></div>
              <div className="w-full bg-pp-surface-3 rounded-full h-2">
                <div className="bg-pp-success h-2 rounded-full transition-all" style={{ width: `${Math.min(100, Number(formatting.formatQuantity(paymentProgress, { maximumFractionDigits: 2 })))}%` }} />
              </div>
            </div>
          </div>

          {layaway.dueDate && (
            <div className={`rounded-pp-sm border p-4 ${isOverdue() ? 'bg-pp-danger-soft border-pp-danger' : 'bg-pp-surface border-pp-border'}`}>
              <div className="flex items-center gap-2">
                <Calendar size={20} className={isOverdue() ? 'text-pp-danger' : 'text-pp-fg-muted'} />
                <div>
                  <p className="text-sm text-pp-fg-muted">{t('layawayDetail.dueDate')}</p>
                  <p className={`font-medium ${isOverdue() ? 'text-pp-danger' : 'text-pp-fg'}`}>{formatting.formatCivilDate(layaway.dueDate)}{isOverdue() && ` ${t('layawayDetail.overdue')}`}</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add Payment Modal */}
      <Modal isOpen={showPaymentModal} onClose={() => { setShowPaymentModal(false); setPaymentData({ amount: '', method: 'cash', reference: '' }) }} title={t('layawayDetail.addPaymentTitle')} size="md">
        <div className="space-y-4">
          <div className="bg-pp-surface-2 rounded-pp-sm p-3">
            <div className="flex justify-between text-sm"><span className="text-pp-fg-muted">{t('layawayDetail.balanceDueLabel')}</span><span className="font-medium text-pp-warning">{displayMoney(balanceDue, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-2 text-pp-fg">{t('layawayDetail.paymentMethod')}</label>
            <div className="grid grid-cols-3 gap-2">
              {(['cash', 'card', 'bank_transfer'] as const).map((method) => (
                <button key={method} type="button" onClick={() => setPaymentData(prev => ({ ...prev, method }))}
                  className={`flex flex-col items-center gap-1 p-3 rounded-pp-sm border-2 transition-colors ${paymentData.method === method ? (method === 'cash' ? 'border-pp-success bg-pp-success-soft text-pp-success' : method === 'card' ? 'border-pp-info bg-pp-info-soft text-pp-info' : 'border-pp-accent bg-pp-accent-soft text-pp-accent-soft-fg') : 'border-pp-border hover:border-pp-border-strong'}`}>
                  {method === 'cash' ? <Banknote size={24} /> : method === 'card' ? <CreditCard size={24} /> : <Building2 size={24} />}
                  <span className="text-sm font-medium">{method === 'bank_transfer' ? t('paymentMethods.transfer') : method === 'cash' ? t('paymentMethods.cash') : t('paymentMethods.card')}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1 text-pp-fg">{t('layawayDetail.amountLabel')}</label>
            <input type="number" step={moneyInputStep(currencyCode)} value={paymentData.amount} onChange={(e) => setPaymentData(prev => ({ ...prev, amount: e.target.value }))} className="w-full px-3 py-2 border border-pp-border rounded-pp-sm focus:outline-none focus:ring-2 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg text-lg" placeholder={moneyText(0, currencyCode)} />
            <div className="flex gap-2 mt-2">
              <button type="button" onClick={() => setPaymentData(prev => ({ ...prev, amount: displayMoney(balanceDue, currencyCode) }))} className="px-3 py-1 text-sm bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3">{t('layawayDetail.fullBalance')}</button>
            </div>
          </div>
          {paymentData.method !== 'cash' && (
            <div>
              <label className="block text-sm font-medium mb-1 text-pp-fg">{t('layawayDetail.referenceLabel')}</label>
              <input type="text" value={paymentData.reference} onChange={(e) => setPaymentData(prev => ({ ...prev, reference: e.target.value }))} className="w-full px-3 py-2 border border-pp-border rounded-pp-sm focus:outline-none focus:ring-2 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg" placeholder={paymentData.method === 'card' ? t('layawayDetail.last4Digits') : t('layawayDetail.transactionId')} />
            </div>
          )}
        </div>
        <div className="flex gap-2 mt-6">
          <button onClick={() => { setShowPaymentModal(false); setPaymentData({ amount: '', method: 'cash', reference: '' }) }} disabled={processing} className="flex-1 px-4 py-2 border border-pp-border rounded-pp-sm hover:bg-pp-surface-2 text-pp-fg">{t('layawayDetail.cancel')}</button>
          <button onClick={handleAddPayment} disabled={processing || !paymentData.amount} className="flex-1 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded-pp-sm hover:bg-pp-primary-hover disabled:opacity-50">{processing ? t('common.processing') : t('layawayDetail.addPayment')}</button>
        </div>
      </Modal>

      <Modal isOpen={showForfeitModal} onClose={() => { setShowForfeitModal(false); setForfeitData({ refundPercentage: 0, refundToCredit: true, reason: '' }) }} title={t('layawayDetail.forfeitTitle')} size="md">
        <div className="space-y-4">
          <div className="bg-pp-warning-soft border border-pp-warning rounded-pp-sm p-3">
            <p className="text-sm text-pp-warning">{t('layawayDetail.forfeitHint', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(paidAmount, currencyCode) })}</p>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1 text-pp-fg">{t('layawayDetail.refundPercentage')}</label>
            <div className="flex items-center gap-2">
              <input type="range" min="0" max="100" value={forfeitData.refundPercentage} onChange={(e) => setForfeitData(prev => ({ ...prev, refundPercentage: parseInt(e.target.value) }))} className="flex-1" />
              <span className="w-16 text-end font-medium text-pp-fg">{forfeitData.refundPercentage}%</span>
            </div>
            <div className="flex justify-between text-sm mt-2"><span className="text-pp-fg-muted">{t('layawayDetail.refundAmount')}</span><span className="font-medium text-pp-success">{displayMoney(forfeitRefundText, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>
            <div className="flex justify-between text-sm"><span className="text-pp-fg-muted">{t('layawayDetail.forfeitedAmount')}</span><span className="font-medium text-pp-warning">{displayMoney(forfeitForfeitedText, currencyCode, { symbol: true, locale: moneyLocale })}</span></div>
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" id="refundToCredit" checked={forfeitData.refundToCredit} onChange={(e) => setForfeitData(prev => ({ ...prev, refundToCredit: e.target.checked }))} className="rounded-pp-sm border-pp-border" />
            <label htmlFor="refundToCredit" className="text-sm text-pp-fg">{t('layawayDetail.refundToCredit')}</label>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1 text-pp-fg">{t('layawayDetail.reasonOptional')}</label>
            <textarea value={forfeitData.reason} onChange={(e) => setForfeitData(prev => ({ ...prev, reason: e.target.value }))} className="w-full px-3 py-2 border border-pp-border rounded-pp-sm focus:outline-none focus:ring-2 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg" rows={3} placeholder={t('layawayDetail.forfeitReasonPlaceholder')} />
          </div>
        </div>
        <div className="flex gap-2 mt-6">
          <button onClick={() => { setShowForfeitModal(false); setForfeitData({ refundPercentage: 0, refundToCredit: true, reason: '' }) }} disabled={processing} className="flex-1 px-4 py-2 border border-pp-border rounded-pp-sm hover:bg-pp-surface-2 text-pp-fg">{t('layawayDetail.cancel')}</button>
          <button onClick={handleForfeit} disabled={processing} className="flex-1 px-4 py-2 bg-pp-warning text-pp-primary-fg rounded-pp-sm hover:opacity-90 disabled:opacity-50">{processing ? t('common.processing') : t('layawayDetail.forfeitSubmit')}</button>
        </div>
      </Modal>

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        // A layaway that is paid in full is not finished yet: the customer can
        // still take the goods (Complete) or walk away (Cancel). Cancelling a
        // paid layaway pays the money back to the credit of the customer, never
        // to the drawer of the shift.
        if (layaway.status === 'active' || layaway.status === 'fully_paid') {
          a.push({
            key: 'cancel',
            label: t('layawayDetail.cancel'),
            icon: <Ban className="w-4 h-4" />,
            variant: 'danger',
            position: 'left',
            onClick: () => setShowCancelModal(true),
          })
        }
        // Only an open layaway that is not paid in full can be forfeited:
        // the customer of a fully paid layaway has paid everything, so there
        // is nothing for the store to keep. The rule reads the amounts of the
        // row, so an old row that still says `active` is treated like a paid
        // layaway.
        if (layaway.status === 'active' && !isFullyPaid) {
          a.push({
            key: 'forfeit',
            label: t('layawayDetail.forfeit'),
            icon: <AlertTriangle className="w-4 h-4" />,
            variant: 'warning',
            position: 'left',
            onClick: () => setShowForfeitModal(true),
          })
        }
        // Station QA (fix round 3, P1-1): a layaway that is still open takes a
        // payment, and so does a layaway whose row says `fully_paid` while
        // the customer still owes money: the row can be stale, the amounts
        // are the truth. A layaway that is paid in full owes nothing.
        if (layaway.status === 'active' || (layaway.status === 'fully_paid' && balanceDue > 0)) {
          a.push({
            key: 'payment',
            label: t('layawayDetail.addPayment'),
            icon: <Plus className="w-4 h-4" />,
            variant: 'primary',
            onClick: () => { setPaymentData(prev => ({ ...prev, amount: moneyText(balanceDue, currencyCode) })); setShowPaymentModal(true) },
          })
        }
        // Station QA (fix round 3, P1-1): the layaway is completed when the
        // customer has paid the whole total. The rule is the one rule of the
        // layaways, and it is exact: a row that says `fully_paid` while the
        // customer still owes money is not completed, the server refuses it.
        if (isFullyPaid) {
          a.push({
            key: 'complete',
            label: t('layawayDetail.complete'),
            icon: <CheckCircle className="w-4 h-4" />,
            variant: 'success',
            onClick: handleComplete,
            confirmation: {
              title: t('layawayDetail.completeTitle'),
              message: t('layawayDetail.completeMessage', { layawayNo: layaway.layawayNo }),
              variant: 'success',
              confirmText: t('layawayDetail.completeConfirmText'),
            },
          })
        }
        return a
      })()} />

      <DocumentCommentsAndActivity
        documentType="layaway"
        documentId={id}
        entityType="layaway"
      />

      {/* The layaway is not an order of the restaurant: it asks for the
          reasons of a sales order, but it keeps the text of the tenant and
          never the captions of the restaurant. */}
      <CancellationReasonModal isOpen={showCancelModal} onClose={() => setShowCancelModal(false)} onConfirm={handleCancel} title={t('layawayDetail.cancelLayawayTitle')} itemName={t('layawayDetail.cancelLayawayItem', { layawayNo: layaway.layawayNo })} processing={processing} documentType="sales_order" />
      <AlertModal isOpen={alertModal.open} onClose={() => setAlertModal(prev => ({ ...prev, open: false }))} title={alertModal.title} message={alertModal.message} variant={alertModal.variant} />
    </div>
  )
}

export default function LayawayDetailPage(props: Parameters<typeof LayawayDetailPageInner>[0]) {
  return (
    <CompanyScopeGuard>
      <LayawayDetailPageInner {...props} />
    </CompanyScopeGuard>
  )
}
