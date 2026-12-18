'use client'
import { adminError, adminLabel, adminLabelOrText } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import {
  Check, X, Eye, Loader2, Clock, CheckCircle, XCircle, FileText, Zap, Building2, List,
  CreditCard, ChevronDown, ChevronLeft, ChevronRight,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { PageTabs, type PageTabItem } from '@/components/pospay/PageTabs'
import { Modal } from '@/components/ui/modal'
import { cn } from '@/lib/utils'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

interface Payment {
  id: string
  accountId: string
  pendingCompanyId: string | null
  amount: string
  currency: string
  bankReference: string | null
  depositDate: string
  receiptUrl: string | null
  notes: string | null
  status: 'pending' | 'approved' | 'rejected'
  periodMonths: number
  reviewNotes: string | null
  createdAt: string
  account: {
    id: string
    email: string
    fullName: string
  } | null
  subscription: {
    id: string
    tenantId: string
    status: string
    tenant?: {
      name: string
      slug: string
    }
  } | null
  /** The yearly plan price in effect when the deposit was submitted, in the platform currency. */
  expectedAmount: string | null
  /** Whether the deposit amount equals one of the amounts accepted at submission, exactly at 3 decimals. */
  amountMatches: boolean | null
  /** The pending company name, or the platform label for a standard plan or wallet top-up. */
  planLabel: string
  /** The yearly plan price today, in the platform currency. */
  currentPrice: string | null
}

interface PayhereTransaction {
  id: string
  orderId: string
  payherePaymentId: string | null
  amount: string
  currency: string
  status: 'pending' | 'success' | 'failed' | 'cancelled' | 'refunded' | 'charged_back'
  paymentMethod: string | null
  description: string | null
  periodMonths: number | null
  billingCycle: string | null
  statusMessage: string | null
  paidAt: string | null
  createdAt: string
  account: {
    id: string
    email: string
    fullName: string
  } | null
  subscription: {
    id: string
    tenant: { name: string; slug: string } | null
  } | null
}

/**
 * A card payment of the platform.
 *
 * The row carries the columns the screen shows and nothing else: the trail of
 * the provider stays in the database.
 */
interface GatewayTransaction {
  id: string
  provider: string
  status: string
  orderRef: string
  providerRef: string | null
  amount: string
  currency: string
  createdAt: string
  succeededAt: string | null
  reviewRequired: boolean
  reviewReason: string | null
  reviewFlaggedAt: string | null
  activationBlocked: boolean
  activationBlockedReason: string | null
  activationBlockedAt: string | null
  accountId: string | null
  accountName: string | null
  accountEmail: string | null
  subscriptionId: string | null
  tenantName: string | null
  tenantSlug: string | null
  pendingCompanyId: string | null
  pendingCompanyName: string | null
}

type Tab = 'bank_deposits' | 'gateway' | 'payhere'

/** The statuses of the card payments, as the filter offers them. */

/** The rows of one page of the card payments. */
const GATEWAY_PAGE_SIZE = 25

const tableHeadClass =
  'bg-pp-surface-2 px-4 py-2 text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs'
const tableCellClass = 'px-4 py-3 text-start text-pp-fg-soft'
const iconButtonClass = 'min-h-[44px] min-w-[44px]'

export default function PaymentsPage() {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()

  function depositPlanLabel(payment: Payment): string {
    if (payment.pendingCompanyId) return payment.planLabel
    if (payment.planLabel === 'Standard') return t('standard')
    if (payment.planLabel === 'Wallet top-up') return t('walletTopUp')
    return payment.planLabel
  }

  const PAYMENT_TABS: PageTabItem[] = [
    { value: 'bank_deposits', label: t('bankDeposits'), icon: Building2 },
    { value: 'gateway', label: t('gatewayPayments'), icon: CreditCard },
    { value: 'payhere', label: t('payhereLegacy'), icon: Zap },
  ]

  const GATEWAY_STATUS_OPTIONS = [
    { value: 'all', label: t('allStatuses') },
    { value: 'pending', label: t('pending') },
    { value: 'success', label: t('success') },
    { value: 'failed', label: t('failed') },
    { value: 'cancelled', label: t('cancelled') },
    { value: 'duplicate', label: t('duplicate') },
    { value: 'refunded', label: t('refunded') },
    { value: 'charged_back', label: t('chargedBack') },
    { value: 'needs_review', label: t('needsReview') },
  ]

  const GATEWAY_PROVIDER_OPTIONS = [
    { value: 'all', label: t('allProviders') },
    { value: 'myfatoorah', label: t('myfatoorah') },
    { value: 'tap', label: t('tap') },
    { value: 'upayments', label: t('upayments') },
  ]

  const PAYHERE_FILTER_TABS: PageTabItem[] = [
    { value: 'all', label: t('all'), icon: List },
    { value: 'pending', label: t('pending'), icon: Clock },
    { value: 'success', label: t('success'), icon: CheckCircle },
    { value: 'failed', label: t('failed'), icon: XCircle },
    { value: 'cancelled', label: t('cancelled'), icon: X },
  ]
  const [activeTab, setActiveTab] = useState<Tab>('bank_deposits')
  const [payments, setPayments] = useState<Payment[]>([])
  const [payhereTransactions, setPayhereTransactions] = useState<PayhereTransaction[]>([])
  const [gatewayTransactions, setGatewayTransactions] = useState<GatewayTransaction[]>([])
  const [gatewayTotal, setGatewayTotal] = useState(0)
  const [gatewayPage, setGatewayPage] = useState(1)
  const gatewayPageSize = GATEWAY_PAGE_SIZE
  const [gatewayStatus, setGatewayStatus] = useState('all')
  const [gatewayProvider, setGatewayProvider] = useState('all')
  const [gatewayReviewOnly, setGatewayReviewOnly] = useState(false)
  const [gatewayLoading, setGatewayLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending')
  const [phFilter, setPhFilter] = useState<'all' | 'pending' | 'success' | 'failed' | 'cancelled'>('all')
  const [processing, setProcessing] = useState<string | null>(null)
  const [viewingPayment, setViewingPayment] = useState<Payment | null>(null)
  const [reviewNotes, setReviewNotes] = useState('')

  const fetchPayments = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/sys-control/payments?status=${filter}`)
      if (res.ok) {
        const data = await res.json()
        setPayments(data)
      }
    } catch (error) {
      console.error('Failed to fetch payments:', error)
    } finally {
      setLoading(false)
    }
  }, [filter])

  const fetchPayhereTransactions = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/sys-control/payhere-transactions?status=${phFilter}`)
      if (res.ok) {
        const data = await res.json()
        setPayhereTransactions(data)
      }
    } catch (error) {
      console.error('Failed to fetch PayHere transactions:', error)
    } finally {
      setLoading(false)
    }
  }, [phFilter])

  const fetchGatewayTransactions = useCallback(async () => {
    setGatewayLoading(true)
    try {
      const params = new URLSearchParams({
        status: gatewayStatus,
        provider: gatewayProvider,
        page: String(gatewayPage),
        pageSize: String(gatewayPageSize),
      })
      if (gatewayReviewOnly) params.set('review', 'true')
      const res = await fetch(`/api/sys-control/gateway-transactions?${params.toString()}`)
      if (res.ok) {
        const data = await res.json()
        setGatewayTransactions(data.rows ?? [])
        setGatewayTotal(data.total ?? 0)
      }
    } catch (error) {
      console.error('Failed to fetch gateway transactions:', error)
    } finally {
      setGatewayLoading(false)
    }
  }, [gatewayStatus, gatewayProvider, gatewayReviewOnly, gatewayPage, gatewayPageSize])

  useEffect(() => {
    if (activeTab === 'bank_deposits') {
      fetchPayments()
    } else if (activeTab === 'gateway') {
      void fetchGatewayTransactions()
    } else {
      fetchPayhereTransactions()
    }
  }, [activeTab, fetchPayments, fetchPayhereTransactions, fetchGatewayTransactions])

  // A filter that changes the rows starts again at the first page.
  const changeGatewayFilter = (change: () => void) => {
    change()
    setGatewayPage(1)
  }

  const handleAction = async (paymentId: string, action: 'approve' | 'reject') => {
    setProcessing(paymentId)
    try {
      const res = await fetch(`/api/sys-control/payments/${paymentId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: action === 'approve' ? 'approved' : 'rejected',
          reviewNotes,
        }),
      })

      if (res.ok) {
        fetchPayments()
        setReviewNotes('')
        setViewingPayment(null)
      } else {
        const data = await res.json()
        alert(adminError(t, data, 'failedToUpdatePayment'))
      }
    } catch (error) {
      console.error('Failed to update payment:', error)
      alert(t('failedToUpdatePayment'))
    } finally {
      setProcessing(null)
    }
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return (
          <Badge tone="warning">
            <Clock className="size-[12px]" aria-hidden="true" />
            {t('pending')}
          </Badge>
        )
      case 'approved':
        return (
          <Badge tone="success">
            <CheckCircle className="size-[12px]" aria-hidden="true" />
            {t('approved')}
          </Badge>
        )
      case 'rejected':
        return (
          <Badge tone="danger">
            <XCircle className="size-[12px]" aria-hidden="true" />
            {t('rejected')}
          </Badge>
        )
      default:
        return null
    }
  }

  // Quick stats
  const pendingCount = payments.filter(p => p.status === 'pending').length
  const pendingTotal = payments
    .filter(p => p.status === 'pending')
    .reduce((sum, p) => sum + Number(p.amount), 0)

  /**
   * The status of a card payment, as the screen shows it.
   *
   * A payment that waits for a person is not a failure: the money arrived and
   * nobody applied it yet.
   */
  const getGatewayStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return (
          <Badge tone="warning">
            <Clock className="size-[12px]" aria-hidden="true" />
            {t('pending')}
          </Badge>
        )
      case 'success':
        return (
          <Badge tone="success">
            <CheckCircle className="size-[12px]" aria-hidden="true" />
            {t('success')}
          </Badge>
        )
      case 'failed':
        return (
          <Badge tone="danger">
            <XCircle className="size-[12px]" aria-hidden="true" />
            {t('failed')}
          </Badge>
        )
      case 'cancelled':
        return (
          <Badge tone="neutral">
            <X className="size-[12px]" aria-hidden="true" />
            {t('cancelled')}
          </Badge>
        )
      case 'duplicate':
        return <Badge tone="info">{t('duplicate')}</Badge>
      case 'refunded':
        return <Badge tone="info">{t('refunded')}</Badge>
      case 'charged_back':
        return <Badge tone="danger">{t('chargedBack')}</Badge>
      case 'needs_review':
        return <Badge tone="warning">{t('needsReview')}</Badge>
      default:
        return null
    }
  }

  const getPhStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return (
          <Badge tone="warning">
            <Clock className="size-[12px]" aria-hidden="true" />
            {t('pending')}
          </Badge>
        )
      case 'success':
        return (
          <Badge tone="success">
            <CheckCircle className="size-[12px]" aria-hidden="true" />
            {t('success')}
          </Badge>
        )
      case 'failed':
        return (
          <Badge tone="danger">
            <XCircle className="size-[12px]" aria-hidden="true" />
            {t('failed')}
          </Badge>
        )
      case 'cancelled':
        return (
          <Badge tone="neutral">
            <X className="size-[12px]" aria-hidden="true" />
            {t('cancelled')}
          </Badge>
        )
      case 'refunded':
        return <Badge tone="info">{t('refunded')}</Badge>
      case 'charged_back':
        return <Badge tone="danger">{t('chargedBackLabel')}</Badge>
      default:
        return null
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-pp-2xl font-semibold text-pp-fg">{t('payments')}</h1>
          <p className="mt-1 text-pp-md text-pp-fg-muted">{t('reviewCardTransactionsAndBankDepositPayments')}</p>
        </div>
      </div>

      {/* Tabs */}
      <PageTabs
        tabs={PAYMENT_TABS}
        ariaLabel={t('paymentViews')}
        className="flex-wrap"
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as Tab)}
        panels={{
          bank_deposits: (
            <div className="mt-3 space-y-6">
              {/* Quick Stats */}
              {filter === 'pending' && pendingCount > 0 && (
                <Card className="flex flex-wrap items-center justify-between gap-3 bg-pp-warning-soft px-4 py-3">
                  <div className="flex items-center gap-3">
                    <Clock className="size-[20px] text-pp-warning" aria-hidden="true" />
                    <span className="text-pp-sm font-medium text-pp-fg">
                      {t('pendingPaymentsTotal', {
                        count: pendingCount,
                        number: formatting.formatCount(pendingCount),
                        amount: formatting.formatMoney(pendingTotal, { currency: PLATFORM_BILLING_CURRENCY, symbol: true }),
                      })}
                    </span>
                  </div>
                </Card>
              )}

              {/* Filters */}
              <div className="max-w-full overflow-x-auto">
                <SegmentedControl
                  aria-label={t('paymentStatusFilter')}
                  value={filter}
                  onValueChange={(next) => { if (next !== null) setFilter(next) }}
                >
                  <SegmentedControlIndicator />
                  <SegmentedControlItem value="pending" className="min-h-[44px] min-w-[44px]">{t('pending')}</SegmentedControlItem>
                  <SegmentedControlItem value="approved" className="min-h-[44px] min-w-[44px]">{t('approved')}</SegmentedControlItem>
                  <SegmentedControlItem value="rejected" className="min-h-[44px] min-w-[44px]">{t('rejected')}</SegmentedControlItem>
                  <SegmentedControlItem value="all" className="min-h-[44px] min-w-[44px]">{t('all')}</SegmentedControlItem>
                </SegmentedControl>
              </div>

              {/* Bank Deposits Table */}
              <Card className="overflow-hidden p-0">
                {loading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="size-[32px] animate-spin text-pp-fg-muted" aria-hidden="true" />
                  </div>
                ) : payments.length === 0 ? (
                  <div className="py-12 text-center text-pp-md text-pp-fg-muted">
                    {t('depositEmpty')}
                  </div>
                ) : (
                  <div role="region" aria-label={t('bankDepositPayments')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={tableHeadClass}>{t('user')}</th>
                        <th className={tableHeadClass}>{t('company')}</th>
                        <th className={cn(tableHeadClass, 'text-end')}>{t('amount')}</th>
                        <th className={cn(tableHeadClass, 'text-end')}>{t('expected')}</th>
                        <th className={cn(tableHeadClass, 'text-end')}>{t('currentPrice')}</th>
                        <th className={cn(tableHeadClass, 'text-end')}>{t('period')}</th>
                        <th className={tableHeadClass}>{t('reference')}</th>
                        <th className={tableHeadClass}>{t('statusLabel')}</th>
                        <th className={cn(tableHeadClass, 'text-end')}>{t('actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pp-border">
                      {payments.map((payment) => {
                        const expectedAmount = payment.expectedAmount
                        const amountMatches = payment.amountMatches

                        return (
                          <tr key={payment.id} className="transition-colors hover:bg-pp-surface-2">
                            <td className={tableCellClass}>
                              <div>
                                <p className="font-medium text-pp-fg">{payment.account?.fullName}</p>
                                <p className="text-pp-xs text-pp-fg-muted">
                                  <bdi dir="ltr">{payment.account?.email}</bdi>
                                </p>
                              </div>
                            </td>
                            <td className={tableCellClass}>
                              <div>
                                <p className="text-pp-fg">{payment.subscription?.tenant?.name || '-'}</p>
                                <p className="text-pp-xs text-pp-fg-muted">{depositPlanLabel(payment)}</p>
                              </div>
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              <p className="font-semibold text-pp-fg tabular-nums">
                                {formatting.formatMoney(Number(payment.amount), { currency: payment.currency, symbol: true })}
                              </p>
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              {expectedAmount !== null ? (
                                <div>
                                  <p className={cn('font-medium tabular-nums', amountMatches ? 'text-pp-success' : 'text-pp-danger')}>
                                    {formatting.formatMoney(expectedAmount, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })}
                                  </p>
                                  {!amountMatches && <p className="text-pp-xs text-pp-danger">{t('mismatch')}</p>}
                                </div>
                              ) : (
                                <span className="text-pp-fg-muted">{t('notApplicable')}</span>
                              )}
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              {payment.currentPrice ? (
                                <p className="font-medium tabular-nums text-pp-fg-soft">
                                  {formatting.formatMoney(payment.currentPrice, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })}
                                </p>
                              ) : (
                                <span className="text-pp-fg-muted">{t('notApplicable')}</span>
                              )}
                            </td>
                            <td className={cn(tableCellClass, 'text-end tabular-nums')}>
                              <p className="text-pp-fg-soft">{t('monthsCount', { count: payment.periodMonths, number: formatting.formatCount(payment.periodMonths) })}</p>
                            </td>
                            <td className={tableCellClass}>
                              <p className="font-mono text-pp-fg-soft">
                                <bdi dir="ltr">{payment.bankReference || '-'}</bdi>
                              </p>
                            </td>
                            <td className={tableCellClass}>{getStatusBadge(payment.status)}</td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              <div className="flex items-center justify-end gap-[8px]">
                                <Button
                                  data-variant="ghost"
                                  aria-label={t('viewDetails')}
                                  title={t('viewDetails')}
                                  className={cn(iconButtonClass, 'text-pp-fg-muted hover:text-pp-fg')}
                                  onClick={() => setViewingPayment(payment)}
                                >
                                  <FileText className="size-[16px]" aria-hidden="true" />
                                </Button>
                                {payment.receiptUrl && (
                                  <Button
                                    data-variant="ghost"
                                    aria-label={t('viewReceipt')}
                                    title={t('viewReceipt')}
                                    className={cn(iconButtonClass, 'text-pp-fg-muted hover:text-pp-fg')}
                                    onClick={() => window.open(payment.receiptUrl!, '_blank')}
                                  >
                                    <Eye className="size-[16px]" aria-hidden="true" />
                                  </Button>
                                )}
                                {payment.status === 'pending' && (
                                  <>
                                    <Button
                                      data-variant="ghost"
                                      aria-label={t('approve')}
                                      title={t('approve')}
                                      disabled={processing === payment.id}
                                      className={cn(iconButtonClass, 'text-pp-success hover:bg-pp-success-soft')}
                                      onClick={() => { void handleAction(payment.id, 'approve') }}
                                    >
                                      {processing === payment.id ? (
                                        <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Check className="size-[16px]" aria-hidden="true" />
                                      )}
                                    </Button>
                                    <Button
                                      data-variant="ghost"
                                      aria-label={t('reject')}
                                      title={t('reject')}
                                      disabled={processing === payment.id}
                                      className={cn(iconButtonClass, 'text-pp-danger hover:bg-pp-danger-soft')}
                                      onClick={() => { void handleAction(payment.id, 'reject') }}
                                    >
                                      <X className="size-[16px]" aria-hidden="true" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  </div>
                )}
              </Card>

              {/* Payment Detail Modal */}
              {viewingPayment && (
                <Modal
                  isOpen
                  onClose={() => setViewingPayment(null)}
                  title={t('paymentDetails')}
                  closeOnBackdrop
                  footer={
                    viewingPayment.status === 'pending' ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          data-variant="primary"
                          disabled={processing === viewingPayment.id}
                          className="min-h-[44px] flex-1"
                          onClick={() => { void handleAction(viewingPayment.id, 'approve') }}
                        >
                          {processing === viewingPayment.id ? (
                            <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="size-[16px]" aria-hidden="true" />
                          )}
                          {t('approve')}
                        </Button>
                        <Button
                          data-variant="danger"
                          disabled={processing === viewingPayment.id}
                          className="min-h-[44px] flex-1"
                          onClick={() => { void handleAction(viewingPayment.id, 'reject') }}
                        >
                          <X className="size-[16px]" aria-hidden="true" />
                          {t('reject')}
                        </Button>
                      </div>
                    ) : undefined
                  }
                >
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('customer')}</p>
                        <p className="font-medium text-pp-fg">{viewingPayment.account?.fullName}</p>
                        <p className="text-pp-sm text-pp-fg-muted">
                          <bdi dir="ltr">{viewingPayment.account?.email}</bdi>
                        </p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('company')}</p>
                        <p className="font-medium text-pp-fg">{viewingPayment.subscription?.tenant?.name || '-'}</p>
                        <p className="text-pp-sm text-pp-fg-muted">{depositPlanLabel(viewingPayment)}</p>
                      </div>
                    </div>

                    <hr className="border-pp-border" />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('amountPaid')}</p>
                        <p className="text-pp-xl font-semibold text-pp-fg tabular-nums">
                          {formatting.formatMoney(Number(viewingPayment.amount), { currency: viewingPayment.currency, symbol: true })}
                        </p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('expectedAmount')}</p>
                        <p className="text-pp-xl font-semibold text-pp-fg tabular-nums">
                          {viewingPayment.expectedAmount
                            ? formatting.formatMoney(viewingPayment.expectedAmount, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })
                            : t('notApplicable')}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('currentPrice')}</p>
                        <p className="font-medium text-pp-fg tabular-nums">
                          {viewingPayment.currentPrice
                            ? formatting.formatMoney(viewingPayment.currentPrice, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })
                            : t('notApplicable')}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('period')}</p>
                        <p className="font-medium text-pp-fg">{t('monthsCount', { count: viewingPayment.periodMonths, number: formatting.formatCount(viewingPayment.periodMonths) })}</p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('bankReference')}</p>
                        <p className="font-mono font-medium text-pp-fg">
                          <bdi dir="ltr">{viewingPayment.bankReference || '-'}</bdi>
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('depositDate')}</p>
                        <p className="font-medium text-pp-fg">{formatting.formatCivilDate(viewingPayment.depositDate)}</p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('submitted')}</p>
                        <p className="font-medium text-pp-fg">{formatting.formatCivilDate(viewingPayment.createdAt)}</p>
                      </div>
                    </div>

                    {viewingPayment.notes && (
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('customerNotes')}</p>
                        <p className="rounded-pp-md bg-pp-surface-2 p-3 text-pp-sm text-pp-fg">{viewingPayment.notes}</p>
                      </div>
                    )}

                    {viewingPayment.receiptUrl && (
                      <div>
                        <p className="mb-2 text-pp-sm text-pp-fg-muted">{t('receipt')}</p>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={viewingPayment.receiptUrl} alt={t('paymentReceipt')} className="max-w-full rounded-pp-md border border-pp-border" />
                      </div>
                    )}

                    {viewingPayment.reviewNotes && (
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">{t('reviewNotes')}</p>
                        <p className="rounded-pp-md bg-pp-surface-2 p-3 text-pp-sm text-pp-fg">{viewingPayment.reviewNotes}</p>
                      </div>
                    )}

                    {viewingPayment.status === 'pending' && (
                      <div>
                        <label htmlFor="payment-review-notes" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                          {t('reviewNotesOptional')}
                        </label>
                        <Textarea
                          id="payment-review-notes"
                          name="reviewNotes"
                          value={reviewNotes}
                          onChange={(e) => setReviewNotes(e.target.value)}
                          placeholder={t('addNotesAboutThisPayment')}
                          rows={3}
                        />
                      </div>
                    )}

                    {viewingPayment.status !== 'pending' && (
                      <div className="flex justify-center pt-2">{getStatusBadge(viewingPayment.status)}</div>
                    )}
                  </div>
                </Modal>
              )}
            </div>
          ),
          gateway: (
            <div className="mt-3 space-y-6">
              {/* Filters */}
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[180px] flex-1 sm:max-w-[240px]">
                  <label htmlFor="gateway-status" className="mb-1 block text-pp-xs text-pp-fg-muted">
                    {t('statusLabel')}
                  </label>
                  <Select
                    items={GATEWAY_STATUS_OPTIONS}
                    value={gatewayStatus}
                    onValueChange={(next) =>
                      changeGatewayFilter(() => setGatewayStatus(next ?? 'all'))
                    }
                  >
                    <SelectTrigger
                      id="gateway-status"
                      className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-pp-md border border-pp-border bg-pp-surface px-3 py-2 text-sm text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
                    >
                      <SelectValue placeholder={t('allStatuses')} />
                      <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent className="z-50 min-w-[12rem] overflow-hidden rounded-pp-md border border-pp-border bg-pp-surface p-1 shadow-lg">
                      {GATEWAY_STATUS_OPTIONS.map((option) => (
                        <SelectItem
                          key={option.value}
                          value={option.value}
                          label={option.label}
                          className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-pp-md px-2 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2"
                        >
                          <span className="flex-1 truncate">{option.label}</span>
                          <SelectItemIndicator className="text-pp-accent">
                            <Check className="size-4" aria-hidden="true" />
                          </SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-[180px] flex-1 sm:max-w-[240px]">
                  <label htmlFor="gateway-provider" className="mb-1 block text-pp-xs text-pp-fg-muted">
                    {t('provider')}
                  </label>
                  <Select
                    items={GATEWAY_PROVIDER_OPTIONS}
                    value={gatewayProvider}
                    onValueChange={(next) =>
                      changeGatewayFilter(() => setGatewayProvider(next ?? 'all'))
                    }
                  >
                    <SelectTrigger
                      id="gateway-provider"
                      className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-pp-md border border-pp-border bg-pp-surface px-3 py-2 text-sm text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
                    >
                      <SelectValue placeholder={t('allProviders')} />
                      <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent className="z-50 min-w-[12rem] overflow-hidden rounded-pp-md border border-pp-border bg-pp-surface p-1 shadow-lg">
                      {GATEWAY_PROVIDER_OPTIONS.map((option) => (
                        <SelectItem
                          key={option.value}
                          value={option.value}
                          label={option.label}
                          className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-pp-md px-2 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2"
                        >
                          <span className="flex-1 truncate">{option.label}</span>
                          <SelectItemIndicator className="text-pp-accent">
                            <Check className="size-4" aria-hidden="true" />
                          </SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <label className="flex min-h-[44px] cursor-pointer items-center gap-2 pb-1">
                  <Switch
                    checked={gatewayReviewOnly}
                    onCheckedChange={(next) => changeGatewayFilter(() => setGatewayReviewOnly(next))}
                    className="min-h-[44px] min-w-[44px] shrink-0"
                  >
                    <SwitchThumb />
                  </Switch>
                  <span className="text-pp-sm text-pp-fg-soft">{t('waitingForAPerson')}</span>
                </label>
              </div>

              {/* Gateway Payments Table */}
              <Card className="overflow-hidden p-0">
                {gatewayLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="size-[32px] animate-spin text-pp-fg-muted" aria-hidden="true" />
                  </div>
                ) : gatewayTransactions.length === 0 ? (
                  <div className="py-12 text-center text-pp-md text-pp-fg-muted">
                    {t('noCardPaymentsFound')}
                  </div>
                ) : (
                  <div role="region" aria-label={t('gatewayPaymentsLabel')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
                  <table className="w-full min-w-[920px] text-xs md:text-sm">
                    <thead>
                      <tr>
                        <th className={tableHeadClass}>{t('createdLabel')}</th>
                        <th className={tableHeadClass}>{t('account')}</th>
                        <th className={tableHeadClass}>{t('company')}</th>
                        <th className={tableHeadClass}>{t('provider')}</th>
                        <th className={tableHeadClass}>{t('order')}</th>
                        <th className={cn(tableHeadClass, 'text-end')}>{t('amount')}</th>
                        <th className={tableHeadClass}>{t('statusLabel')}</th>
                        <th className={tableHeadClass}>{t('review')}</th>
                        <th className={tableHeadClass}>{t('activation')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pp-border">
                      {gatewayTransactions.map((tx) => (
                        <tr key={tx.id} className="transition-colors hover:bg-pp-surface-2">
                          <td className={tableCellClass}>
                            <p className="text-pp-fg-soft">
                              {formatting.formatCivilDate(tx.createdAt)}
                            </p>
                            <p className="text-pp-xs text-pp-fg-muted">
                              {formatting.formatWallTime(tx.createdAt)}
                            </p>
                          </td>
                          <td className={tableCellClass}>
                            <p className="font-medium text-pp-fg">{tx.accountName || '-'}</p>
                            <p className="text-pp-xs text-pp-fg-muted">
                              <bdi dir="ltr">{tx.accountEmail || ''}</bdi>
                            </p>
                          </td>
                          <td className={tableCellClass}>
                            <p className="text-pp-fg">
                              {tx.tenantName || tx.pendingCompanyName || '-'}
                            </p>
                            <p className="text-pp-xs text-pp-fg-muted">
                              {tx.pendingCompanyName ? t('newCompany') : t('standardPlan')}
                            </p>
                          </td>
                          <td className={tableCellClass}>
                            <p className="text-pp-fg-soft">{adminLabel(t, tx.provider)}</p>
                          </td>
                          <td className={tableCellClass}>
                            <p className="font-mono text-pp-fg">
                              <bdi dir="ltr">{tx.orderRef}</bdi>
                            </p>
                            {tx.providerRef && (
                              <p className="text-pp-xs text-pp-fg-muted">
                                <bdi dir="ltr">{tx.providerRef}</bdi>
                              </p>
                            )}
                          </td>
                          <td className={cn(tableCellClass, 'text-end')}>
                            <p className="font-semibold text-pp-fg tabular-nums">
                              {formatting.formatMoney(Number(tx.amount), { currency: tx.currency, symbol: true })}
                            </p>
                          </td>
                          <td className={tableCellClass}>{getGatewayStatusBadge(tx.status)}</td>
                          <td className={tableCellClass}>
                            {tx.reviewRequired ? (
                              <>
                                <Badge tone="warning">{t('review')}</Badge>
                                {tx.reviewReason && (
                                  <p className="mt-1 text-pp-xs text-pp-fg-muted">{tx.reviewReason}</p>
                                )}
                              </>
                            ) : tx.status === 'needs_review' ? (
                              <>
                                <Badge tone="warning">{t('needsReview')}</Badge>
                                {tx.reviewReason && (
                                  <p className="mt-1 text-pp-xs text-pp-fg-muted">{tx.reviewReason}</p>
                                )}
                              </>
                            ) : (
                              <span className="text-pp-xs text-pp-fg-muted">-</span>
                            )}
                          </td>
                          <td className={tableCellClass}>
                            {tx.activationBlocked ? (
                              <>
                                <Badge tone="danger">{t('blocked')}</Badge>
                                {tx.activationBlockedReason && (
                                  <p className="mt-1 text-pp-xs text-pp-fg-muted">
                                    {adminLabelOrText(t, tx.activationBlockedReason)}
                                  </p>
                                )}
                              </>
                            ) : (
                              <span className="text-pp-xs text-pp-fg-muted">-</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </Card>

              {/* Pages */}
              {gatewayTotal > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-pp-fg-soft tabular-nums">
                    <bdi dir="ltr">
                      {formatting.formatCount((gatewayPage - 1) * gatewayPageSize + 1)}-
                      {formatting.formatCount(Math.min(gatewayPage * gatewayPageSize, gatewayTotal))} /{' '}
                      {formatting.formatCount(gatewayTotal)}
                    </bdi>
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      data-variant="secondary"
                      onClick={() => setGatewayPage((page) => Math.max(1, page - 1))}
                      disabled={gatewayPage <= 1}
                      className="min-h-[44px]"
                    >
                      <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
                      <span>{t('previous')}</span>
                    </Button>
                    <Button
                      type="button"
                      data-variant="secondary"
                      onClick={() => setGatewayPage((page) => page + 1)}
                      disabled={gatewayPage * gatewayPageSize >= gatewayTotal}
                      className="min-h-[44px]"
                    >
                      <span>{t('next')}</span>
                      <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ),
          payhere: (
            <div className="mt-3 space-y-6">
              {/* Filters */}
              <PageTabs
                tabs={PAYHERE_FILTER_TABS}
                ariaLabel={t('payhereStatusFilter')}
                className="flex-wrap"
                value={phFilter}
                onValueChange={(value) => setPhFilter(value as 'all' | 'pending' | 'success' | 'failed' | 'cancelled')}
              />

              {/* PayHere Transactions Table */}
              <Card className="overflow-hidden p-0">
                {loading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="size-[32px] animate-spin text-pp-fg-muted" aria-hidden="true" />
                  </div>
                ) : payhereTransactions.length === 0 ? (
                  <div className="py-12 text-center text-pp-md text-pp-fg-muted">
                    {t('payhereEmpty')}
                  </div>
                ) : (
                  <div role="region" aria-label={t('payhereTransactions')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={tableHeadClass}>{t('orderId')}</th>
                        <th className={tableHeadClass}>{t('user')}</th>
                        <th className={tableHeadClass}>{t('company')}</th>
                        <th className={cn(tableHeadClass, 'text-end')}>{t('amount')}</th>
                        <th className={tableHeadClass}>{t('method')}</th>
                        <th className={tableHeadClass}>{t('statusLabel')}</th>
                        <th className={tableHeadClass}>{t('date')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pp-border">
                      {payhereTransactions.map((tx) => {
                        const sub = Array.isArray(tx.subscription) ? tx.subscription[0] : tx.subscription
                        const account = Array.isArray(tx.account) ? tx.account[0] : tx.account
                        const tenant = sub?.tenant ? (Array.isArray(sub.tenant) ? sub.tenant[0] : sub.tenant) : null

                        return (
                          <tr key={tx.id} className="transition-colors hover:bg-pp-surface-2">
                            <td className={tableCellClass}>
                              <p className="font-mono text-pp-fg"><bdi dir="ltr">{tx.orderId}</bdi></p>
                              {tx.payherePaymentId && (
                                <p className="text-pp-xs text-pp-fg-muted">
                                  {t('ph')} <bdi dir="ltr">{tx.payherePaymentId}</bdi>
                                </p>
                              )}
                            </td>
                            <td className={tableCellClass}>
                              <div>
                                <p className="font-medium text-pp-fg">{account?.fullName || '-'}</p>
                                <p className="text-pp-xs text-pp-fg-muted">
                                  <bdi dir="ltr">{account?.email || ''}</bdi>
                                </p>
                              </div>
                            </td>
                            <td className={tableCellClass}>
                              <div>
                                <p className="text-pp-fg">{tenant?.name || '-'}</p>
                                <p className="text-pp-xs text-pp-fg-muted">{t('standardPlan')}</p>
                              </div>
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              <p className="font-semibold text-pp-fg tabular-nums">
                                {formatting.formatMoney(Number(tx.amount), { currency: tx.currency, symbol: true })}
                              </p>
                              {tx.billingCycle && (
                                <p className="text-pp-xs text-pp-fg-muted">{adminLabelOrText(t, tx.billingCycle)}</p>
                              )}
                            </td>
                            <td className={tableCellClass}>
                              <p className="text-pp-fg-soft">{tx.paymentMethod ? adminLabelOrText(t, tx.paymentMethod) : '—'}</p>
                            </td>
                            <td className={tableCellClass}>
                              {getPhStatusBadge(tx.status)}
                              {tx.statusMessage && (
                                <p className="mt-1 text-pp-xs text-pp-fg-muted">{tx.statusMessage}</p>
                              )}
                            </td>
                            <td className={tableCellClass}>
                              <p className="text-pp-fg-soft">
                                {tx.paidAt
                                  ? formatting.formatCivilDate(tx.paidAt)
                                  : formatting.formatCivilDate(tx.createdAt)
                                }
                              </p>
                              <p className="text-pp-xs text-pp-fg-muted">
                                {tx.paidAt
                                  ? formatting.formatWallTime(tx.paidAt)
                                  : formatting.formatWallTime(tx.createdAt)
                                }
                              </p>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  </div>
                )}
              </Card>
            </div>
          ),
        }}
      />
    </div>
  )
}
