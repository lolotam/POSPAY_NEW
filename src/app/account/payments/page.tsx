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
import { Button } from '@ui-sdk/react/button'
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
          <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 rounded-full">
            <CheckCircle className="w-3.5 h-3.5" />
            {t('payments.status.approved')}
          </span>
        )
      case 'pending':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 rounded-full">
            <Clock className="w-3.5 h-3.5" />
            {t('payments.status.underReview')}
          </span>
        )
      case 'rejected':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 rounded-full">
            <XCircle className="w-3.5 h-3.5" />
            {t('payments.status.rejected')}
          </span>
        )
      default:
        return null
    }
  }

  if (loading) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('payments.title')}</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">{t('payments.subtitle')}</p>
        </div>
        <PageSkeleton layout="list" />
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('payments.title')}</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            {t('payments.subtitleHeader')}
          </p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] xl:min-h-0 px-5 py-2.5 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-md hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors font-medium"
        >
          <Plus className="w-4 h-4" />
          {t('payments.submitPayment')}
        </button>
      </div>

      {/* Bank Details Card */}
      <div className="bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-blue-900/20 dark:to-indigo-900/20 rounded-2xl border border-blue-200 dark:border-blue-800 overflow-hidden">
        <div className="px-6 py-4 border-b border-blue-200 dark:border-blue-800 flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/40 rounded-md flex items-center justify-center">
            <Banknote className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-blue-900 dark:text-blue-100">{t('payments.bankTransferDetails')}</h2>
            <p className="text-sm text-blue-700 dark:text-blue-300">{t('payments.transferHint')}</p>
          </div>
        </div>
        <div className="p-6">
          {bankDetails ? (
            <>
              <div className="grid gap-4 sm:gap-6 md:grid-cols-2">
                <div className="bg-white/60 dark:bg-gray-800/60 rounded-md p-4">
                  <p className="text-sm font-medium text-blue-600 dark:text-blue-400 mb-1">{t('payments.bankName')}</p>
                  <p className="text-lg text-blue-900 dark:text-blue-100 font-semibold">{bankDetails.bankName}</p>
                </div>
                <div className="bg-white/60 dark:bg-gray-800/60 rounded-md p-4">
                  <p className="text-sm font-medium text-blue-600 dark:text-blue-400 mb-1">{t('payments.accountNumber')}</p>
                  <p className="text-lg text-blue-900 dark:text-blue-100 font-mono font-semibold"><bdi dir="ltr">{bankDetails.accountNumber}</bdi></p>
                </div>
                <div className="bg-white/60 dark:bg-gray-800/60 rounded-md p-4">
                  <p className="text-sm font-medium text-blue-600 dark:text-blue-400 mb-1">{t('payments.accountName')}</p>
                  <p className="text-lg text-blue-900 dark:text-blue-100 font-semibold">{bankDetails.accountName}</p>
                </div>
                <div className="bg-white/60 dark:bg-gray-800/60 rounded-md p-4">
                  <p className="text-sm font-medium text-blue-600 dark:text-blue-400 mb-1">{t('payments.branch')}</p>
                  <p className="text-lg text-blue-900 dark:text-blue-100 font-semibold">{bankDetails.branchName}</p>
                </div>
              </div>
              {bankDetails.notes && (
                <p className="text-sm mt-4 text-blue-700 dark:text-blue-300 bg-blue-100/50 dark:bg-blue-900/30 p-3 rounded-md">
                  {bankDetails.notes}
                </p>
              )}
            </>
          ) : (
            <div className="text-center py-6 text-blue-700 dark:text-blue-300">
              <AlertCircle className="w-8 h-8 mx-auto mb-2 text-blue-400 dark:text-blue-500" />
              <p>{t('payments.bankNotConfigured')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Submit Payment Form */}
      {showForm && (
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
            <div className="w-10 h-10 bg-green-100 dark:bg-green-900/30 rounded-md flex items-center justify-center">
              <CreditCard className="w-5 h-5 text-green-600 dark:text-green-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('payments.submitDetailsTitle')}</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('payments.submitDetailsSubtitle')}</p>
            </div>
          </div>
          <div className="p-6">
            <form onSubmit={handleSubmit} className="space-y-6">
              {submitError && (
                <div role="alert" className="p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-md text-sm text-red-700 dark:text-red-300">
                  {submitError}
                </div>
              )}
              {/* Deposit Type Selection */}
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
                  {t('payments.paymentType')}
                </label>
                {pendingCompany && (
                  <div className="mb-4 p-4 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 rounded-md">
                    <div className="flex items-center gap-2 mb-2">
                      <Building2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                      <span className="font-semibold text-blue-900 dark:text-blue-100">
                        {t('payments.newBusiness', { name: pendingCompany.name })}
                      </span>
                    </div>
                    <p className="text-sm text-blue-700 dark:text-blue-300 mb-2">
                      {t('payments.planStandard', { cycle: pendingCompany.billingCycle })}
                    </p>
                    <p className="text-sm text-blue-600 dark:text-blue-400">
                      {t('payments.activateBusinessHint')}
                    </p>
                    <div className="mt-3">
                      <Button
                        onClick={handlePayByCard}
                        pendingAnnouncement={t('common.startingPayment')}
                        disabled={payingByCard}
                        data-variant="primary"
                        className="inline-flex min-h-[44px] xl:min-h-0 items-center justify-center gap-2 rounded-md bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
                      >
                        <CreditCard className="size-4" aria-hidden="true" />
                        {payingByCard ? t('common.openingPaymentPage') : t('common.payByCard')}
                      </Button>
                    </div>
                  </div>
                )}
                <div className="grid gap-4 grid-cols-1">
                  {pendingCompany ? (
                    <button
                      type="button"
                      onClick={() => setDepositType('pending_company')}
                      className={`flex items-center gap-4 p-5 rounded-md border-2 transition-all ${
                        depositType === 'pending_company'
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-900/30'
                          : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500'
                      }`}
                    >
                      <Building2 className={`w-6 h-6 ${depositType === 'pending_company' ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500'}`} />
                      <div className="text-start">
                        <p className="font-semibold text-gray-900 dark:text-white">
                          {t('payments.paymentForCompany', { name: pendingCompany.name })}
                        </p>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                          {t('payments.standardAnnualPlan')}
                        </p>
                      </div>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setDepositType('subscription')}
                        className={`flex items-center gap-4 p-5 rounded-md border-2 transition-all ${
                          depositType === 'subscription'
                            ? 'border-gray-900 dark:border-gray-100 bg-gray-50 dark:bg-gray-700'
                            : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500'
                        }`}
                      >
                        <Building2 className={`w-6 h-6 ${depositType === 'subscription' ? 'text-gray-900 dark:text-white' : 'text-gray-400 dark:text-gray-500'}`} />
                        <div className="text-start">
                          <p className="font-semibold text-gray-900 dark:text-white">{t('payments.subscriptionPayment')}</p>
                          <p className="text-sm text-gray-500 dark:text-gray-400">{t('payments.payForSubscription')}</p>
                        </div>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:gap-5 md:grid-cols-2">
                {depositType === 'subscription' && (
                  <>
                    <div>
                      <label htmlFor="payment-subscription-select" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        {t('payments.companySubscription')}
                      </label>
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
                        className="w-full px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 focus:border-gray-900 dark:focus:border-gray-100 bg-white dark:bg-gray-700 dark:text-white"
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
                      <label htmlFor="payment-period-months" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        {t('payments.periodMonths')}
                      </label>
                      <input
                        id="payment-period-months"
                        type="text"
                        value={t('payments.twelveMonths')}
                        readOnly
                        className="w-full px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md bg-gray-50 dark:bg-gray-700/60 text-gray-700 dark:text-gray-300"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t('payments.amount')}
                  </label>
                  <input
                    type="number"
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                    required
                    min="0"
                    step="0.001"
                    placeholder="0.000"
                    className="w-full px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 focus:border-gray-900 dark:focus:border-gray-100 dark:bg-gray-700 dark:text-white"
                  />
                  {(depositType === 'subscription' || depositType === 'pending_company') && plan && (
                    <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
                      {t('payments.expectedAmount', {
                        amount: formatCurrencyWithSymbol(plan.priceYearly, plan.currency, moneyLocale),
                      })}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t('payments.bankReference')}
                  </label>
                  <input
                    type="text"
                    value={formData.bankReference}
                    onChange={(e) => setFormData({ ...formData, bankReference: e.target.value })}
                    placeholder={t('payments.bankReferencePlaceholder')}
                    className="w-full px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 focus:border-gray-900 dark:focus:border-gray-100 dark:bg-gray-700 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t('payments.depositDate')}
                  </label>
                  <input
                    type="date"
                    value={formData.depositDate}
                    onChange={(e) => setFormData({ ...formData, depositDate: e.target.value })}
                    required
                    max={new Date().toISOString().split('T')[0]}
                    className="w-full px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 focus:border-gray-900 dark:focus:border-gray-100 dark:bg-gray-700 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {t('payments.notesOptional')}
                </label>
                <textarea
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  rows={3}
                  placeholder={t('payments.notesPlaceholder')}
                  className="w-full px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 focus:border-gray-900 dark:focus:border-gray-100 dark:bg-gray-700 dark:text-white resize-none"
                />
              </div>

              <div className="flex gap-3 justify-end pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false)
                    setDepositType('subscription')
                  }}
                  className="inline-flex items-center justify-center min-h-[44px] xl:min-h-0 px-5 py-2.5 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors font-medium"
                >
                  {tCommon('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] xl:min-h-0 px-6 py-2.5 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-md hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors disabled:opacity-50 font-medium"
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
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Payment History */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/30 rounded-md flex items-center justify-center">
            <FileText className="w-5 h-5 text-purple-600 dark:text-purple-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('payments.historyTitle')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('payments.historyCount', { count: payments.length, countText: payments.length })}</p>
          </div>
        </div>
        {payments.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-16 h-16 bg-gray-100 dark:bg-gray-700 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <FileText className="w-8 h-8 text-gray-300 dark:text-gray-500" />
            </div>
            <p className="text-gray-500 dark:text-gray-400 font-medium">{t('payments.noPayments')}</p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">{t('payments.noPaymentsHint')}</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {payments.map((payment) => (
              <div
                key={payment.id}
                className="px-6 py-5 flex items-start justify-between hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                <div className="flex items-start gap-4">
                  <div className={`w-12 h-12 rounded-md flex items-center justify-center ${
                    payment.isWalletDeposit ? 'bg-blue-100 dark:bg-blue-900/30' : 'bg-gray-100 dark:bg-gray-700'
                  }`}>
                    {payment.isWalletDeposit ? (
                      <Wallet className="w-6 h-6 text-blue-600 dark:text-blue-400" />
                    ) : (
                      <Building2 className="w-6 h-6 text-gray-500 dark:text-gray-400" />
                    )}
                  </div>
                  <div>
                    <p className="font-medium text-gray-900 dark:text-white">
                      {payment.isWalletDeposit
                        ? t('payments.walletCreditDeposit')
                        : payment.subscription?.tenant?.name || t('payments.unknownCompany')}
                    </p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                      {payment.isWalletDeposit
                        ? t('payments.addingFunds')
                        : t('payments.standardPeriod', {
                            count: payment.periodMonths,
                            countText: payment.periodMonths,
                          })}
                    </p>
                    <div className="flex items-center gap-4 mt-2 text-sm text-gray-500 dark:text-gray-400">
                      <span className="flex items-center gap-1.5">
                        <Calendar className="w-4 h-4" />
                        {new Date(payment.depositDate).toLocaleDateString()}
                      </span>
                      {payment.bankReference && (
                        <span className="font-mono text-xs bg-gray-100 dark:bg-gray-700 dark:text-gray-300 px-2.5 py-1 rounded">
                          <bdi dir="ltr">{payment.bankReference}</bdi>
                        </span>
                      )}
                    </div>
                    {payment.status === 'rejected' && payment.reviewNotes && (
                      <p className="text-sm text-red-600 dark:text-red-400 mt-2 bg-red-50 dark:bg-red-900/30 px-3 py-2 rounded">
                        {t('payments.rejectionReason', { notes: payment.reviewNotes })}
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-end">
                  <p className="text-lg font-semibold text-gray-900 dark:text-white">
                    {formatCurrencyWithSymbol(Number(payment.amount), payment.currency, moneyLocale)}
                  </p>
                  <div className="mt-2">
                    {getStatusBadge(payment.status)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function PaymentsFallback() {
  const t = useTranslations('account')

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('payments.title')}</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">{t('payments.subtitle')}</p>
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
