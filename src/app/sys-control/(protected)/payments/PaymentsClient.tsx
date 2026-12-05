'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  Check, X, Eye, Loader2, Clock, CheckCircle, XCircle, FileText, Zap, Building2, List,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { PageTabs, type PageTabItem } from '@/components/pospay/PageTabs'
import { Modal } from '@/components/ui/modal'
import { cn } from '@/lib/utils'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

interface Payment {
  id: string
  accountId: string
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
  /** The plan the deposit pays for: the pending company name, or "Standard". */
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


type Tab = 'bank_deposits' | 'payhere'

const PAYMENT_TABS: PageTabItem[] = [
  { value: 'bank_deposits', label: 'Bank Deposits', icon: Building2 },
  { value: 'payhere', label: 'PayHere Transactions', icon: Zap },
]

const PAYHERE_FILTER_TABS: PageTabItem[] = [
  { value: 'all', label: 'All', icon: List },
  { value: 'pending', label: 'Pending', icon: Clock },
  { value: 'success', label: 'Success', icon: CheckCircle },
  { value: 'failed', label: 'Failed', icon: XCircle },
  { value: 'cancelled', label: 'Cancelled', icon: X },
]

const tableHeadClass =
  'bg-pp-surface-2 px-4 py-2 text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs'
const tableCellClass = 'px-4 py-3 text-start text-pp-fg-soft'
const iconButtonClass = 'min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0'

export default function PaymentsPage() {
  const [activeTab, setActiveTab] = useState<Tab>('bank_deposits')
  const [payments, setPayments] = useState<Payment[]>([])
  const [payhereTransactions, setPayhereTransactions] = useState<PayhereTransaction[]>([])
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

  useEffect(() => {
    if (activeTab === 'bank_deposits') {
      fetchPayments()
    } else {
      fetchPayhereTransactions()
    }
  }, [activeTab, fetchPayments, fetchPayhereTransactions])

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
        alert(data.error || 'Failed to update payment')
      }
    } catch (error) {
      console.error('Failed to update payment:', error)
      alert('Failed to update payment')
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
            Pending
          </Badge>
        )
      case 'approved':
        return (
          <Badge tone="success">
            <CheckCircle className="size-[12px]" aria-hidden="true" />
            Approved
          </Badge>
        )
      case 'rejected':
        return (
          <Badge tone="danger">
            <XCircle className="size-[12px]" aria-hidden="true" />
            Rejected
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

  const getPhStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return (
          <Badge tone="warning">
            <Clock className="size-[12px]" aria-hidden="true" />
            Pending
          </Badge>
        )
      case 'success':
        return (
          <Badge tone="success">
            <CheckCircle className="size-[12px]" aria-hidden="true" />
            Success
          </Badge>
        )
      case 'failed':
        return (
          <Badge tone="danger">
            <XCircle className="size-[12px]" aria-hidden="true" />
            Failed
          </Badge>
        )
      case 'cancelled':
        return (
          <Badge tone="neutral">
            <X className="size-[12px]" aria-hidden="true" />
            Cancelled
          </Badge>
        )
      case 'refunded':
        return <Badge tone="info">Refunded</Badge>
      case 'charged_back':
        return <Badge tone="danger">Charged Back</Badge>
      default:
        return null
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-pp-2xl font-semibold text-pp-fg">Payments</h1>
          <p className="mt-1 text-pp-md text-pp-fg-muted">Review PayHere transactions and bank deposit payments</p>
        </div>
      </div>

      {/* Tabs */}
      <PageTabs
        tabs={PAYMENT_TABS}
        ariaLabel="Payment views"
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
                      {pendingCount} pending payment{pendingCount !== 1 ? 's' : ''} totaling{' '}
                      <strong>{formatCurrencyWithSymbol(pendingTotal, PLATFORM_BILLING_CURRENCY)}</strong>
                    </span>
                  </div>
                </Card>
              )}

              {/* Filters */}
              <div className="max-w-full overflow-x-auto">
                <SegmentedControl
                  aria-label="Payment status filter"
                  value={filter}
                  onValueChange={(next) => { if (next !== null) setFilter(next) }}
                >
                  <SegmentedControlIndicator />
                  <SegmentedControlItem value="pending" className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0">Pending</SegmentedControlItem>
                  <SegmentedControlItem value="approved" className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0">Approved</SegmentedControlItem>
                  <SegmentedControlItem value="rejected" className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0">Rejected</SegmentedControlItem>
                  <SegmentedControlItem value="all" className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0">All</SegmentedControlItem>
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
                    No {filter !== 'all' ? filter : ''} payments found
                  </div>
                ) : (
                  <div role="region" aria-label="Bank deposit payments" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={tableHeadClass}>User</th>
                        <th className={tableHeadClass}>Company</th>
                        <th className={cn(tableHeadClass, 'text-end')}>Amount</th>
                        <th className={cn(tableHeadClass, 'text-end')}>Expected</th>
                        <th className={cn(tableHeadClass, 'text-end')}>Current price</th>
                        <th className={cn(tableHeadClass, 'text-end')}>Period</th>
                        <th className={tableHeadClass}>Reference</th>
                        <th className={tableHeadClass}>Status</th>
                        <th className={cn(tableHeadClass, 'text-end')}>Actions</th>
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
                                <p className="text-pp-xs text-pp-fg-muted">{payment.planLabel}</p>
                              </div>
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              <p className="font-semibold text-pp-fg tabular-nums">
                                {formatCurrencyWithSymbol(Number(payment.amount), payment.currency)}
                              </p>
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              {expectedAmount !== null ? (
                                <div>
                                  <p className={cn('font-medium tabular-nums', amountMatches ? 'text-pp-success' : 'text-pp-danger')}>
                                    {formatCurrencyWithSymbol(expectedAmount, PLATFORM_BILLING_CURRENCY)}
                                  </p>
                                  {!amountMatches && <p className="text-pp-xs text-pp-danger">Mismatch</p>}
                                </div>
                              ) : (
                                <span className="text-pp-fg-muted">N/A</span>
                              )}
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              {payment.currentPrice ? (
                                <p className="font-medium tabular-nums text-pp-fg-soft">
                                  {formatCurrencyWithSymbol(payment.currentPrice, PLATFORM_BILLING_CURRENCY)}
                                </p>
                              ) : (
                                <span className="text-pp-fg-muted">N/A</span>
                              )}
                            </td>
                            <td className={cn(tableCellClass, 'text-end tabular-nums')}>
                              <p className="text-pp-fg-soft">{payment.periodMonths} month(s)</p>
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
                                  aria-label="View Details"
                                  title="View Details"
                                  className={cn(iconButtonClass, 'text-pp-fg-muted hover:text-pp-fg')}
                                  onClick={() => setViewingPayment(payment)}
                                >
                                  <FileText className="size-[16px]" aria-hidden="true" />
                                </Button>
                                {payment.receiptUrl && (
                                  <Button
                                    data-variant="ghost"
                                    aria-label="View Receipt"
                                    title="View Receipt"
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
                                      aria-label="Approve"
                                      title="Approve"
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
                                      aria-label="Reject"
                                      title="Reject"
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
                  title="Payment Details"
                  closeOnBackdrop
                  footer={
                    viewingPayment.status === 'pending' ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          data-variant="primary"
                          disabled={processing === viewingPayment.id}
                          className="min-h-[44px] flex-1 xl:min-h-0"
                          onClick={() => { void handleAction(viewingPayment.id, 'approve') }}
                        >
                          {processing === viewingPayment.id ? (
                            <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="size-[16px]" aria-hidden="true" />
                          )}
                          Approve
                        </Button>
                        <Button
                          data-variant="danger"
                          disabled={processing === viewingPayment.id}
                          className="min-h-[44px] flex-1 xl:min-h-0"
                          onClick={() => { void handleAction(viewingPayment.id, 'reject') }}
                        >
                          <X className="size-[16px]" aria-hidden="true" />
                          Reject
                        </Button>
                      </div>
                    ) : undefined
                  }
                >
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Customer</p>
                        <p className="font-medium text-pp-fg">{viewingPayment.account?.fullName}</p>
                        <p className="text-pp-sm text-pp-fg-muted">
                          <bdi dir="ltr">{viewingPayment.account?.email}</bdi>
                        </p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Company</p>
                        <p className="font-medium text-pp-fg">{viewingPayment.subscription?.tenant?.name || '-'}</p>
                        <p className="text-pp-sm text-pp-fg-muted">{viewingPayment.planLabel}</p>
                      </div>
                    </div>

                    <hr className="border-pp-border" />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Amount Paid</p>
                        <p className="text-pp-xl font-semibold text-pp-fg tabular-nums">
                          {formatCurrencyWithSymbol(Number(viewingPayment.amount), viewingPayment.currency)}
                        </p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Expected Amount</p>
                        <p className="text-pp-xl font-semibold text-pp-fg tabular-nums">
                          {viewingPayment.expectedAmount
                            ? formatCurrencyWithSymbol(viewingPayment.expectedAmount, PLATFORM_BILLING_CURRENCY)
                            : 'N/A'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Current price</p>
                        <p className="font-medium text-pp-fg tabular-nums">
                          {viewingPayment.currentPrice
                            ? formatCurrencyWithSymbol(viewingPayment.currentPrice, PLATFORM_BILLING_CURRENCY)
                            : 'N/A'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Period</p>
                        <p className="font-medium text-pp-fg">{viewingPayment.periodMonths} month(s)</p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Bank Reference</p>
                        <p className="font-mono font-medium text-pp-fg">
                          <bdi dir="ltr">{viewingPayment.bankReference || '-'}</bdi>
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Deposit Date</p>
                        <p className="font-medium text-pp-fg">{new Date(viewingPayment.depositDate).toLocaleDateString()}</p>
                      </div>
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Submitted</p>
                        <p className="font-medium text-pp-fg">{new Date(viewingPayment.createdAt).toLocaleDateString()}</p>
                      </div>
                    </div>

                    {viewingPayment.notes && (
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Customer Notes</p>
                        <p className="rounded-pp-md bg-pp-surface-2 p-3 text-pp-sm text-pp-fg">{viewingPayment.notes}</p>
                      </div>
                    )}

                    {viewingPayment.receiptUrl && (
                      <div>
                        <p className="mb-2 text-pp-sm text-pp-fg-muted">Receipt</p>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={viewingPayment.receiptUrl} alt="Payment Receipt" className="max-w-full rounded-pp-md border border-pp-border" />
                      </div>
                    )}

                    {viewingPayment.reviewNotes && (
                      <div>
                        <p className="text-pp-sm text-pp-fg-muted">Review Notes</p>
                        <p className="rounded-pp-md bg-pp-surface-2 p-3 text-pp-sm text-pp-fg">{viewingPayment.reviewNotes}</p>
                      </div>
                    )}

                    {viewingPayment.status === 'pending' && (
                      <div>
                        <label htmlFor="payment-review-notes" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                          Review Notes (optional)
                        </label>
                        <Textarea
                          id="payment-review-notes"
                          name="reviewNotes"
                          value={reviewNotes}
                          onChange={(e) => setReviewNotes(e.target.value)}
                          placeholder="Add notes about this payment..."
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
          payhere: (
            <div className="mt-3 space-y-6">
              {/* Filters */}
              <PageTabs
                tabs={PAYHERE_FILTER_TABS}
                ariaLabel="PayHere status filter"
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
                    No {phFilter !== 'all' ? phFilter : ''} PayHere transactions found
                  </div>
                ) : (
                  <div role="region" aria-label="PayHere transactions" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={tableHeadClass}>Order ID</th>
                        <th className={tableHeadClass}>User</th>
                        <th className={tableHeadClass}>Company</th>
                        <th className={cn(tableHeadClass, 'text-end')}>Amount</th>
                        <th className={tableHeadClass}>Method</th>
                        <th className={tableHeadClass}>Status</th>
                        <th className={tableHeadClass}>Date</th>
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
                                  PH: <bdi dir="ltr">{tx.payherePaymentId}</bdi>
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
                                <p className="text-pp-xs text-pp-fg-muted">Standard plan</p>
                              </div>
                            </td>
                            <td className={cn(tableCellClass, 'text-end')}>
                              <p className="font-semibold text-pp-fg tabular-nums">
                                {formatCurrencyWithSymbol(Number(tx.amount), tx.currency)}
                              </p>
                              {tx.billingCycle && (
                                <p className="text-pp-xs text-pp-fg-muted">{tx.billingCycle}</p>
                              )}
                            </td>
                            <td className={tableCellClass}>
                              <p className="text-pp-fg-soft">{tx.paymentMethod || '-'}</p>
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
                                  ? new Date(tx.paidAt).toLocaleDateString()
                                  : new Date(tx.createdAt).toLocaleDateString()
                                }
                              </p>
                              <p className="text-pp-xs text-pp-fg-muted">
                                {tx.paidAt
                                  ? new Date(tx.paidAt).toLocaleTimeString()
                                  : new Date(tx.createdAt).toLocaleTimeString()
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
