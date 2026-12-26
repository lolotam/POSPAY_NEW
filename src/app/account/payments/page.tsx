'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useCallback, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import {
  Loader2,
  Plus,
  CheckCircle,
  Clock,
  XCircle,
  Building2,
  Banknote,
  Calendar,
  FileText,
  AlertCircle,
  Wallet,
  ArrowUpRight,
  CreditCard
} from 'lucide-react'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { Textarea } from '@ui-sdk/react/textarea'
import { PageSkeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/toast'

interface BankDetails {
  bankName: string
  accountNumber: string
  accountName: string
  branchName: string
  notes?: string
}

interface Subscription {
  id: string
  status: string
  tenant: {
    id: string
    name: string
    slug: string
  } | null
}

interface Payment {
  id: string
  amount: string
  currency: string
  bankReference: string | null
  depositDate: string
  notes: string | null
  status: 'pending' | 'approved' | 'rejected'
  reviewNotes: string | null
  periodMonths: number
  isWalletDeposit: boolean
  createdAt: string
  subscription: {
    tenant: {
      name: string
    } | null
  } | null
}

interface PlanInfo {
  priceYearly: string
  currency: string
}

interface PendingCompany {
  id: string
  name: string
  slug: string
  businessType: string
  status: string
  expiresAt: string
  billingCycle: string
}


function PaymentsContent() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('account')
  const tCommon = useTranslations('common')
  const searchParams = useSearchParams()
  const pendingCompanyId = searchParams.get('pendingCompany')

  const [payments, setPayments] = useState<Payment[]>([])
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [bankDetails, setBankDetails] = useState<BankDetails | null>(null)
  const [plan, setPlan] = useState<PlanInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(!!pendingCompanyId)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [payingByCard, setPayingByCard] = useState(false)
  const [depositType, setDepositType] = useState<'subscription' | 'pending_company'>(
    pendingCompanyId ? 'pending_company' : 'subscription'
  )
  const [pendingCompany, setPendingCompany] = useState<PendingCompany | null>(null)

  const [formData, setFormData] = useState({
    subscriptionId: '',
    amount: '',
    bankReference: '',
    depositDate: new Date().toISOString().split('T')[0],
    notes: '',
    periodMonths: 12,
  })

  const fetchPayments = useCallback(async () => {
    try {
      const res = await fetch('/api/account/payments')
      if (res.ok) {
        const data = await res.json()
        setPayments(data)
      }
    } catch (error) {
      console.error('Failed to fetch payments:', error)
    }
  }, [])

  const fetchSubscriptions = useCallback(async () => {
    try {
      const res = await fetch('/api/account/subscriptions')
      if (res.ok) {
        const data = await res.json()
        setSubscriptions(data)
      }
    } catch (error) {
      console.error('Failed to fetch subscriptions:', error)
    }
  }, [])

  const fetchBankDetails = useCallback(async () => {
    try {
      const res = await fetch('/api/account/bank-details')
      if (res.ok) {
        const data = await res.json()
        if (data.value) {
          setBankDetails(data.value)
        }
      }
    } catch (error) {
      console.error('Failed to fetch bank details:', error)
    }
  }, [])

  const fetchPlan = useCallback(async (): Promise<PlanInfo | null> => {
    try {
      const res = await fetch('/api/plan')
      if (res.ok) {
        const data = (await res.json()) as PlanInfo
        setPlan(data)
        return data
      }
    } catch (error) {
      console.error('Failed to fetch plan:', error)
    }
    return null
  }, [])

  const fetchPendingCompany = useCallback(async () => {
    if (!pendingCompanyId) return
    try {
      const [res, loadedPlan] = await Promise.all([
        fetch(`/api/account/pending-companies/${pendingCompanyId}`),
        plan ? Promise.resolve(plan) : fetchPlan(),
      ])
      if (res.ok) {
        const data = await res.json()
        setPendingCompany(data)

        setFormData(prev => ({
          ...prev,
          amount: loadedPlan?.priceYearly ?? '',
          periodMonths: 12,
        }))
      }
    } catch (error) {
      console.error('Failed to fetch pending company:', error)
    }
  }, [pendingCompanyId, plan, fetchPlan])

  useEffect(() => {
    Promise.all([fetchPayments(), fetchSubscriptions(), fetchBankDetails(), fetchPlan()]).finally(() => {
      setLoading(false)
    })
  }, [fetchPayments, fetchSubscriptions, fetchBankDetails, fetchPlan])

  useEffect(() => {
    if (pendingCompanyId && !loading) {
      fetchPendingCompany()
    }
  }, [pendingCompanyId, loading, fetchPendingCompany])

  /**
   * Starts a card payment for the yearly plan of a new business.
   *
   * The amount is never sent from here: the server prices the plan. The answer
   * carries the page of the payment provider, and the customer pays there.
   */
  const handlePayByCard = async () => {
    if (!pendingCompany) return

    setPayingByCard(true)
    setSubmitError(null)

    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pendingCompanyId: pendingCompany.id }),
      })

      const body = (await res.json().catch(() => ({}))) as {
        redirectUrl?: string
        error?: string
      }

      if (!res.ok || !body.redirectUrl) {
        setSubmitError(body.error || t('common.cardPaymentUnavailable'))
        return
      }

      window.location.href = body.redirectUrl
    } catch {
      setSubmitError(t('common.cardPaymentUnavailable'))
    } finally {
      setPayingByCard(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setSubmitError(null)

    try {
      let payload: Record<string, unknown>

      if (depositType === 'pending_company' && pendingCompany) {
        payload = {
          amount: formData.amount,
          bankReference: formData.bankReference,
          depositDate: formData.depositDate,
          notes: formData.notes,
          pendingCompanyId: pendingCompany.id,
          periodMonths: 12,
          isWalletDeposit: false,
        }
      } else {
        payload = {
          subscriptionId: formData.subscriptionId,
          amount: formData.amount,
          bankReference: formData.bankReference,
          depositDate: formData.depositDate,
          notes: formData.notes,
          periodMonths: 12,
          isWalletDeposit: false,
        }
      }

      const res = await fetch('/api/account/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (res.ok) {
        toast.success(t('payments.submitSuccess'))
        setShowForm(false)
        setFormData({
          subscriptionId: '',
          amount: '',
          bankReference: '',
          depositDate: new Date().toISOString().split('T')[0],
          notes: '',
          periodMonths: 12,
        })
        setDepositType('subscription')
        setPendingCompany(null)
        fetchPayments()
      } else {
        const data = await res.json().catch(() => ({})) as {
          error?: string
          code?: string
          expectedAmount?: string
          currency?: string
        }
        if (data.code === 'DEPOSIT_AMOUNT_MISMATCH' && data.expectedAmount) {
          const expectedCurrency = data.currency || PLATFORM_BILLING_CURRENCY
          const message = t('payments.amountMismatch', {
            amount: formatCurrencyWithSymbol(data.expectedAmount, expectedCurrency, moneyLocale),
          })
          setSubmitError(message)
          toast.error(message)
          void fetchPlan()
        } else {
          const message = data.error || t('payments.submitFailed')
          setSubmitError(message)
          toast.error(message)
        }
      }
    } catch (error) {
      console.error('Failed to submit payment:', error)
      setSubmitError(t('payments.submitFailed'))
      toast.error(t('payments.submitFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved':
        return (
          <Badge tone="success">
            <CheckCircle className="w-3.5 h-3.5" />
            {t('payments.status.approved')}
          </Badge>
        )
      case 'pending':
        return (
          <Badge tone="warning">
            <Clock className="w-3.5 h-3.5" />
            {t('payments.status.underReview')}
          </Badge>
        )
      case 'rejected':
        return (
          <Badge tone="danger">
            <XCircle className="w-3.5 h-3.5" />
            {t('payments.status.rejected')}
          </Badge>
        )
      default:
        return null
    }
  }

  if (loading) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('payments.title')}</h1>
          <p className="text-pp-sm text-pp-fg-muted mt-1">{t('payments.subtitle')}</p>
        </div>
        <PageSkeleton layout="list" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('payments.title')}</h1>
          <p className="text-pp-sm text-pp-fg-muted mt-1">
            {t('payments.subtitleHeader')}
          </p>
        </div>
        <Button
          type="button"
          data-variant="primary"
          className="h-auto min-h-[44px] xl:min-h-[36px] px-4"
          onClick={() => setShowForm(true)}
        >
          <Plus className="w-4 h-4" />
          {t('payments.submitPayment')}
        </Button>
      </div>

      {/* Bank Details Card */}
      <Card className="p-0 overflow-hidden">
        <div className="account-card-header">
          <div className="flex items-center gap-3">
            <span className="account-icon-box bg-pp-info-soft text-pp-info">
              <Banknote className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-pp-lg font-semibold text-pp-fg">{t('payments.bankTransferDetails')}</h2>
              <p className="text-pp-xs text-pp-fg-muted">{t('payments.transferHint')}</p>
            </div>
          </div>
        </div>
        <div className="p-5">
          {bankDetails ? (
            <>
              <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
                <div className="bg-pp-surface-2 border border-pp-border rounded-pp-md p-3.5">
                  <p className="text-pp-xs font-medium text-pp-fg-muted mb-1">{t('payments.bankName')}</p>
                  <p className="text-pp-md text-pp-fg font-semibold">{bankDetails.bankName}</p>
                </div>
                <div className="bg-pp-surface-2 border border-pp-border rounded-pp-md p-3.5">
                  <p className="text-pp-xs font-medium text-pp-fg-muted mb-1">{t('payments.accountNumber')}</p>
                  <p className="text-pp-md text-pp-fg font-mono font-semibold account-ledger-num"><bdi dir="ltr">{bankDetails.accountNumber}</bdi></p>
                </div>
                <div className="bg-pp-surface-2 border border-pp-border rounded-pp-md p-3.5">
                  <p className="text-pp-xs font-medium text-pp-fg-muted mb-1">{t('payments.accountName')}</p>
                  <p className="text-pp-md text-pp-fg font-semibold">{bankDetails.accountName}</p>
                </div>
                <div className="bg-pp-surface-2 border border-pp-border rounded-pp-md p-3.5">
                  <p className="text-pp-xs font-medium text-pp-fg-muted mb-1">{t('payments.branch')}</p>
                  <p className="text-pp-md text-pp-fg font-semibold">{bankDetails.branchName}</p>
                </div>
              </div>
              {bankDetails.notes && (
                <p className="text-pp-xs mt-4 text-pp-info bg-pp-info-soft p-3 rounded-pp-md">
                  {bankDetails.notes}
                </p>
              )}
            </>
          ) : (
            <div className="flex items-center gap-3 rounded-pp-md border border-pp-info/25 bg-pp-info-soft px-4 py-3.5 text-pp-sm text-pp-info">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p>{t('payments.bankNotConfigured')}</p>
            </div>
          )}
        </div>
      </Card>

      {/* Submit Payment Form */}
      {showForm && (
        <Card className="p-0 overflow-hidden">
          <div className="account-card-header flex items-center gap-3">
            <span className="account-icon-box bg-pp-success-soft text-pp-success">
              <CreditCard className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-pp-lg font-semibold text-pp-fg">{t('payments.submitDetailsTitle')}</h2>
              <p className="text-pp-sm text-pp-fg-muted">{t('payments.submitDetailsSubtitle')}</p>
            </div>
          </div>
          <div className="p-6">
            <form onSubmit={handleSubmit} className="space-y-6">
              {submitError && (
                <div role="alert" className="p-4 bg-pp-danger-soft border border-pp-danger/30 rounded-pp-md text-pp-sm text-pp-danger">
                  {submitError}
                </div>
              )}
              <fieldset className="min-w-0">
                <legend className="text-pp-sm font-medium text-pp-fg mb-3">
                  {t('payments.paymentType')}
                </legend>
                {pendingCompany && (
                  <div className="mb-4 p-4 bg-pp-info-soft border border-pp-info/30 text-pp-info rounded-pp-md">
                    <div className="flex items-center gap-2 mb-2">
                      <Building2 className="w-5 h-5 shrink-0" />
                      <span className="font-semibold">
                        {t('payments.newBusiness', { name: pendingCompany.name })}
                      </span>
                    </div>
                    <p className="text-pp-sm mb-2">
                      {t('payments.planStandard', { cycle: pendingCompany.billingCycle })}
                    </p>
                    <p className="text-pp-sm">
                      {t('payments.activateBusinessHint')}
                    </p>
                    <div className="mt-3">
                      <Button
                        type="button"
                        onClick={handlePayByCard}
                        pendingAnnouncement={t('common.startingPayment')}
                        disabled={payingByCard}
                        data-variant="primary"
                        className="h-auto min-h-[44px] xl:min-h-[36px] px-4"
                      >
                        <CreditCard className="size-4" aria-hidden="true" />
                        {payingByCard ? t('common.openingPaymentPage') : t('common.payByCard')}
                      </Button>
                    </div>
                  </div>
                )}
                {pendingCompany ? (
                  <Button
                    type="button"
                    data-variant="secondary"
                    onClick={() => setDepositType('pending_company')}
                    aria-pressed={depositType === 'pending_company'}
                    className="w-full h-auto min-h-[44px] xl:min-h-[36px] justify-start whitespace-normal gap-4 p-5 rounded-pp-md border-pp-border bg-pp-surface text-pp-fg aria-pressed:border-pp-info aria-pressed:bg-pp-info-soft"
                  >
                    <Building2 className="w-6 h-6 shrink-0 text-pp-info" />
                    <span className="text-start">
                      <span className="block font-semibold">{t('payments.paymentForCompany', { name: pendingCompany.name })}</span>
                      <span className="block text-pp-sm text-pp-fg-muted">{t('payments.standardAnnualPlan')}</span>
                    </span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    data-variant="secondary"
                    onClick={() => setDepositType('subscription')}
                    aria-pressed={depositType === 'subscription'}
                    className="w-full h-auto min-h-[44px] xl:min-h-[36px] justify-start whitespace-normal gap-4 p-5 rounded-pp-md border-pp-border bg-pp-surface text-pp-fg aria-pressed:border-pp-border-strong aria-pressed:bg-pp-surface-2"
                  >
                    <Building2 className="w-6 h-6 shrink-0" />
                    <span className="text-start">
                      <span className="block font-semibold">{t('payments.subscriptionPayment')}</span>
                      <span className="block text-pp-sm text-pp-fg-muted">{t('payments.payForSubscription')}</span>
                    </span>
                  </Button>
                )}
              </fieldset>

              <div className="grid gap-3 sm:gap-5 md:grid-cols-2">
                {depositType === 'subscription' && (
                  <>
                    <div>
                      <Label htmlFor="payment-subscription-select" className="block text-pp-sm font-medium text-pp-fg mb-2">
                        {t('payments.companySubscription')}
                      </Label>
                      <select
                        id="payment-subscription-select"
                        value={formData.subscriptionId}
                        onChange={(e) => {
                          setSubmitError(null)
                          setFormData({
                            ...formData,
                            subscriptionId: e.target.value,
                            amount: e.target.value && plan ? plan.priceYearly : '',
                            periodMonths: 12,
                          })
                        }}
                        required
                        className="account-input"
                      >
                        <option value="">{t('payments.selectSubscription')}</option>
                        {subscriptions.map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            {t('payments.optionCompanyStandard', {
                              name: sub.tenant?.name || t('payments.unknown'),
                            })}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <Label htmlFor="payment-period-months" className="block text-pp-sm font-medium text-pp-fg mb-2">
                        {t('payments.periodMonths')}
                      </Label>
                      <Input
                        id="payment-period-months"
                        type="text"
                        value={t('payments.twelveMonths')}
                        readOnly
                        className="account-input bg-pp-surface-2"
                      />
                    </div>
                  </>
                )}

                <div>
                  <Label htmlFor="payment-amount" className="block text-pp-sm font-medium text-pp-fg mb-2">
                    {t('payments.amount')}
                  </Label>
                  <Input
                    id="payment-amount"
                    type="number"
                    value={formData.amount}
                    onValueChange={(amount) => setFormData({ ...formData, amount })}
                    required
                    min="0"
                    step="0.001"
                    placeholder="0.000"
                    className="account-input"
                  />
                  {(depositType === 'subscription' || depositType === 'pending_company') && plan && (
                    <p className="text-pp-sm text-pp-fg-muted mt-2">
                      {t('payments.expectedAmount', {
                        amount: formatCurrencyWithSymbol(plan.priceYearly, plan.currency, moneyLocale),
                      })}
                    </p>
                  )}
                </div>

                <div>
                  <Label htmlFor="payment-bank-reference" className="block text-pp-sm font-medium text-pp-fg mb-2">
                    {t('payments.bankReference')}
                  </Label>
                  <Input
                    id="payment-bank-reference"
                    type="text"
                    value={formData.bankReference}
                    onValueChange={(bankReference) => setFormData({ ...formData, bankReference })}
                    placeholder={t('payments.bankReferencePlaceholder')}
                    className="account-input"
                  />
                </div>

                <div>
                  <Label htmlFor="payment-deposit-date" className="block text-pp-sm font-medium text-pp-fg mb-2">
                    {t('payments.depositDate')}
                  </Label>
                  <Input
                    id="payment-deposit-date"
                    type="date"
                    value={formData.depositDate}
                    onValueChange={(depositDate) => setFormData({ ...formData, depositDate })}
                    required
                    max={new Date().toISOString().split('T')[0]}
                    className="account-input"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="payment-notes" className="block text-pp-sm font-medium text-pp-fg mb-2">
                  {t('payments.notesOptional')}
                </Label>
                <Textarea
                  id="payment-notes"
                  value={formData.notes}
                  onValueChange={(notes) => setFormData({ ...formData, notes })}
                  rows={3}
                  placeholder={t('payments.notesPlaceholder')}
                  className="account-input resize-none"
                />
              </div>

              <div className="flex flex-wrap gap-3 justify-end pt-2">
                <Button
                  type="button"
                  data-variant="secondary"
                  onClick={() => {
                    setShowForm(false)
                    setDepositType('subscription')
                  }}
                  className="h-auto min-h-[44px] xl:min-h-[36px] px-5"
                >
                  {tCommon('cancel')}
                </Button>
                <Button
                  type="submit"
                  data-variant="primary"
                  disabled={submitting}
                  className="h-auto min-h-[44px] xl:min-h-[36px] px-6"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {t('payments.submitting')}
                    </>
                  ) : (
                    <>
                      <ArrowUpRight className="w-4 h-4 rtl:-scale-x-100" />
                      {t('payments.submitPayment')}
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>
        </Card>
      )}

      {/* Payment History — Ledger Pro compact rows */}
      <Card className="p-0 overflow-hidden">
        <div className="account-card-header">
          <div className="flex items-center gap-3">
            <span className="account-icon-box account-icon-box-accent">
              <FileText className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-pp-lg font-semibold text-pp-fg">{t('payments.historyTitle')}</h2>
              <p className="text-pp-xs text-pp-fg-muted">{t('payments.historyCount', { count: payments.length, countText: payments.length })}</p>
            </div>
          </div>
        </div>
        {payments.length === 0 ? (
          <div className="p-10 text-center">
            <div className="w-12 h-12 bg-pp-surface-2 rounded-pp-lg flex items-center justify-center mx-auto mb-3 text-pp-fg-muted">
              <FileText className="w-6 h-6" />
            </div>
            <p className="text-pp-sm text-pp-fg font-medium">{t('payments.noPayments')}</p>
            <p className="text-pp-xs text-pp-fg-muted mt-1">{t('payments.noPaymentsHint')}</p>
          </div>
        ) : (
          <div className="account-ledger-list">
            {payments.map((payment) => (
              <div
                key={payment.id}
                className="account-ledger-row flex items-start justify-between gap-3 flex-wrap"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className={`account-icon-box ${
                    payment.isWalletDeposit ? 'bg-pp-info-soft text-pp-info' : ''
                  }`}>
                    {payment.isWalletDeposit ? (
                      <Wallet className="w-4 h-4" />
                    ) : (
                      <Building2 className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="font-semibold text-pp-fg truncate">
                      {payment.isWalletDeposit
                        ? t('payments.walletCreditDeposit')
                        : payment.subscription?.tenant?.name || t('payments.unknownCompany')}
                    </p>
                    <p className="text-pp-xs text-pp-fg-muted">
                      {payment.isWalletDeposit
                        ? t('payments.addingFunds')
                        : t('payments.standardPeriod', {
                            count: payment.periodMonths,
                            countText: payment.periodMonths,
                          })}
                    </p>
                    <div className="flex items-center gap-3 mt-1.5 text-pp-xs text-pp-fg-muted flex-wrap">
                      <span className="flex items-center gap-1.5 account-ledger-num">
                        <Calendar className="w-3.5 h-3.5" />
                        {new Date(payment.depositDate).toLocaleDateString()}
                      </span>
                      {payment.bankReference && (
                        <Badge tone="neutral">
                          <span className="font-mono"><bdi dir="ltr">{payment.bankReference}</bdi></span>
                        </Badge>
                      )}
                    </div>
                    {payment.status === 'rejected' && payment.reviewNotes && (
                      <p className="text-pp-xs text-pp-danger mt-2 bg-pp-danger-soft px-3 py-1.5 rounded-pp-sm">
                        {t('payments.rejectionReason', { notes: payment.reviewNotes })}
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <p className="text-pp-md font-semibold text-pp-fg account-ledger-num">
                    {formatCurrencyWithSymbol(Number(payment.amount), payment.currency, moneyLocale)}
                  </p>
                  <div className="mt-1.5">
                    {getStatusBadge(payment.status)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

function PaymentsFallback() {
  const t = useTranslations('account')

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('payments.title')}</h1>
        <p className="text-pp-sm text-pp-fg-muted mt-1">{t('payments.subtitle')}</p>
      </div>
      <PageSkeleton layout="list" />
    </div>
  )
}

export default function PaymentsPage() {
  return (
    <Suspense fallback={<PaymentsFallback />}>
      <PaymentsContent />
    </Suspense>
  )
}
