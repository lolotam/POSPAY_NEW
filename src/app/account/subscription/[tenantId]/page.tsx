'use client'

import { useState, useCallback, use } from 'react'
import { useRealtimeDataMultiple } from '@/hooks'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import Link from 'next/link'
import {
  ArrowLeft,
  Check,
  CreditCard,
  AlertTriangle,
  Loader2,
  Crown,
  HardDrive,
  Sparkles,
  X,
  Users,
  ShoppingCart,
  Wallet,
  Calendar,
  CheckCircle2,
} from 'lucide-react'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { Button } from '@ui-sdk/react/button'

interface Plan {
  id: string
  name: string
  displayName: string
  priceYearly: string
  currency: string
  fileStorageCapBytes: number
}

interface SubscriptionData {
  subscription: {
    id: string
    status: string
    currentPeriodStart: string | null
    currentPeriodEnd: string | null
    trialEndsAt: string | null
    cancelAtPeriodEnd: boolean
    billingCycle?: string | null
  }
  plan: Plan | null
  canManage: boolean
  usage?: {
    databaseBytes: number
    fileStorageBytes: number
  }
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  // The index stays inside the unit list, so a size beyond the terabyte still reads.
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1)
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
}

function formatDate(date: string): string {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

export default function SubscriptionPage({
  params,
}: {
  params: Promise<{ tenantId: string }>
}) {
  const { tenantId } = use(params)
  const [data, setData] = useState<SubscriptionData | null>(null)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [walletBalance, setWalletBalance] = useState<number>(0)
  const [walletCurrency, setWalletCurrency] = useState<string>(PLATFORM_BILLING_CURRENCY)
  const [payingByCard, setPayingByCard] = useState(false)
  const [cardError, setCardError] = useState('')

  const fetchSubscription = useCallback(async () => {
    try {
      const res = await fetch(`/api/account/subscriptions/${tenantId}`)
      if (res.ok) {
        const subData = await res.json()
        setData(subData)
      } else {
        setError('Unable to load subscription')
      }
    } catch {
      setError('Failed to load subscription')
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  const fetchWalletBalance = useCallback(async () => {
    try {
      const res = await fetch('/api/account/wallet')
      if (res.ok) {
        const walletData = await res.json()
        setWalletBalance(Number(walletData.balance || 0))
        setWalletCurrency(walletData.currency || PLATFORM_BILLING_CURRENCY)
      }
    } catch {
      // Non-critical, don't block UI
    }
  }, [])

  // Real-time updates via WebSocket
  useRealtimeDataMultiple([fetchSubscription, fetchWalletBalance], {
    entityType: ['account-subscription', 'account-wallet'],
  })

  /**
   * Starts a card payment for the yearly plan.
   *
   * The amount is never sent from here: the server prices the plan. The answer
   * carries the page of the payment provider, and the customer pays there.
   */
  const handlePayByCard = async () => {
    if (!data?.canManage || !data.subscription) return

    setPayingByCard(true)
    setCardError('')

    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscriptionId: data.subscription.id }),
      })

      const body = (await res.json().catch(() => ({}))) as {
        redirectUrl?: string
        error?: string
      }

      if (!res.ok || !body.redirectUrl) {
        setCardError(body.error || 'Card payment is not available right now.')
        return
      }

      window.location.href = body.redirectUrl
    } catch {
      setCardError('Card payment is not available right now.')
    } finally {
      setPayingByCard(false)
    }
  }

  const handleToggleCancellation = async () => {
    if (!data?.canManage) return

    setUpdating(true)
    setError('')
    setSuccess('')

    try {
      const res = await fetch(`/api/account/subscriptions/${tenantId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cancelAtPeriodEnd: !data.subscription.cancelAtPeriodEnd,
        }),
      })

      if (!res.ok) {
        const errData = await res.json()
        setError(errData.error || 'Failed to update subscription')
        return
      }

      setSuccess(
        !data.subscription.cancelAtPeriodEnd
          ? 'Your subscription will end at the close of the current period.'
          : 'Your subscription will keep running until you cancel it again.',
      )

      await fetchSubscription()
    } catch {
      setError('Failed to update subscription')
    } finally {
      setUpdating(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-gray-400 dark:text-gray-500" />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <div className="w-16 h-16 bg-red-100 dark:bg-red-900/30 rounded-2xl flex items-center justify-center mb-4">
          <X className="w-8 h-8 text-red-500 dark:text-red-400" />
        </div>
        <p className="text-gray-500 dark:text-gray-400">{error || 'Subscription not found'}</p>
        <Link
          href="/account"
          className="mt-4 text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 text-sm font-medium"
        >
          Back to Account
        </Link>
      </div>
    )
  }

  const { subscription, plan, canManage } = data
  const fileUsed = data.usage?.fileStorageBytes || 0
  const fileLimit = plan?.fileStorageCapBytes || 0
  const filePercent = fileLimit ? Math.min((fileUsed / fileLimit) * 100, 100) : 0

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href="/account"
          className="inline-flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </Link>
      </div>

      {/* Hero Section */}
      <div className="text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 bg-gradient-to-br from-blue-500 to-purple-600 rounded-2xl mb-4">
          <CreditCard className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Manage Subscription</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-2">View and manage your subscription</p>
      </div>

      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-2xl flex items-center gap-3">
          <div className="w-10 h-10 bg-red-100 dark:bg-red-900/50 rounded-md flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400" />
          </div>
          <p className="text-red-700 dark:text-red-400">{error}</p>
        </div>
      )}

      {success && (
        <div className="p-4 bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 rounded-2xl flex items-center gap-3">
          <div className="w-10 h-10 bg-green-100 dark:bg-green-900/50 rounded-md flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5 text-green-600 dark:text-green-400" />
          </div>
          <p className="text-green-700 dark:text-green-400">{success}</p>
        </div>
      )}

      {/* Wallet Balance Card */}
      {canManage && (
        <div className="bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-900/30 dark:to-teal-900/30 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-emerald-100 dark:bg-emerald-900/50 rounded-md flex items-center justify-center">
                <Wallet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <p className="text-sm text-emerald-700 dark:text-emerald-400">Wallet Balance</p>
                <p className="text-xl font-bold text-emerald-900 dark:text-emerald-100">{formatCurrencyWithSymbol(walletBalance, walletCurrency)}</p>
              </div>
            </div>
            <Link
              href="/account/wallet"
              className="text-sm font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
            >
              View Wallet
            </Link>
          </div>
        </div>
      )}

      {/* Current Plan Card with Storage Usage */}
      <div className="bg-gradient-to-br from-gray-900 to-gray-800 rounded-3xl p-8 text-white relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full -translate-y-32 translate-x-32" />
        <div className="absolute bottom-0 left-0 w-48 h-48 bg-white/5 rounded-full translate-y-24 -translate-x-24" />

        <div className="relative">
          <div className="flex items-start justify-between mb-6">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 bg-white/10 rounded-2xl flex items-center justify-center">
                <Crown className="w-7 h-7 text-yellow-400" />
              </div>
              <div>
                <p className="text-gray-400 text-sm">Current Plan</p>
                <h2 className="text-2xl font-bold">{plan?.displayName || 'Standard'}</h2>
              </div>
            </div>
            <span
              className={`px-4 py-2 text-sm font-medium rounded-md ${
                subscription.status === 'active'
                  ? 'bg-green-500/20 text-green-400'
                  : subscription.status === 'trial'
                  ? 'bg-green-500/20 text-green-400'
                  : subscription.status === 'past_due'
                  ? 'bg-red-500/20 text-red-400'
                  : subscription.status === 'locked'
                  ? 'bg-red-500/20 text-red-400'
                  : 'bg-gray-500/20 text-gray-400'
              }`}
            >
              {subscription.status === 'trial' ? 'Free Plan' : subscription.status === 'locked' ? 'Locked' : subscription.status.charAt(0).toUpperCase() + subscription.status.slice(1)}
            </span>
          </div>

          {plan && (
            <div className="flex items-baseline gap-2 mb-4">
              <span className="text-4xl font-bold">{formatCurrencyWithSymbol(Number(plan.priceYearly), plan.currency || PLATFORM_BILLING_CURRENCY)}</span>
              <span className="text-gray-400">/year</span>
            </div>
          )}

          {/* File Storage Usage */}
          <div className="bg-white/10 rounded-md p-4 mt-6">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-green-400" />
                <span className="text-sm text-gray-300">File Storage</span>
              </div>
              <span className="text-sm text-gray-400">
                {formatBytes(fileUsed)}{fileLimit ? ` / ${formatBytes(fileLimit)}` : ''}
              </span>
            </div>
            <div className="h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${filePercent >= 90 ? 'bg-red-500' : filePercent >= 80 ? 'bg-yellow-500' : 'bg-green-500'}`}
                style={{ width: fileLimit ? `${filePercent}%` : '0%' }}
              />
            </div>
          </div>

          {subscription.cancelAtPeriodEnd && (
            <div className="flex items-center gap-2 p-3 bg-red-500/20 rounded-md mt-4">
              <AlertTriangle className="w-5 h-5 text-red-400" />
              <p className="text-red-300 text-sm">Subscription will cancel at period end</p>
            </div>
          )}

          {subscription.currentPeriodEnd && (
            <p className="text-gray-400 text-sm mt-4">
              Current period ends: {formatDate(subscription.currentPeriodEnd)}
            </p>
          )}
        </div>
      </div>

      {/* Trial Notice */}
      {subscription.status === 'trial' && subscription.trialEndsAt && (
        <div className="bg-gradient-to-r from-blue-50 to-purple-50 dark:from-blue-900/30 dark:to-purple-900/30 border border-blue-200 dark:border-blue-800 rounded-2xl p-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900/50 rounded-md flex items-center justify-center">
              <Sparkles className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h3 className="font-semibold text-gray-900 dark:text-white">Free Plan Active</h3>
              <p className="text-gray-600 dark:text-gray-400 mt-1">
                Your free plan is active with full access to all features until {formatDate(subscription.trialEndsAt)}.
                Subscribe to the yearly plan to keep your company running.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Unlimited Badge */}
      <div className="flex justify-center">
        <div className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 rounded-full">
          <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span className="text-sm font-medium text-emerald-700 dark:text-emerald-400">Unlimited Users</span>
          <span className="text-emerald-300 dark:text-emerald-600 mx-1">|</span>
          <ShoppingCart className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span className="text-sm font-medium text-emerald-700 dark:text-emerald-400">Unlimited Transactions</span>
        </div>
      </div>

      {/* Subscribe / Renew */}
      {canManage && (
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2">Subscribe</h2>
          <p className="text-gray-500 dark:text-gray-400 mb-4">
            The yearly plan is paid per company per year and includes all the services of
            that company. Pay by card, or by bank deposit from the payments page.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              onClick={handlePayByCard}
              pendingAnnouncement="Starting the payment"
              disabled={payingByCard}
              data-variant="primary"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              <CreditCard className="size-4" aria-hidden="true" />
              {payingByCard ? 'Opening the payment page' : 'Pay by card'}
            </Button>
            <Link
              href="/account/payments"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <CreditCard className="size-4" aria-hidden="true" />
              Pay by Deposit
            </Link>
          </div>
          {cardError && (
            <p
              role="alert"
              className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300"
            >
              {cardError}
            </p>
          )}
        </div>
      )}

      {/* Cancellation */}
      {canManage && (
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2">Cancellation</h2>
          <p className="text-gray-500 dark:text-gray-400 mb-4">
            {subscription.cancelAtPeriodEnd
              ? 'Your subscription ends at the close of the current period. Cancel the cancellation to keep it running.'
              : 'You can end your subscription at the close of the current period. Your data is kept until then.'}
          </p>
          <button
            type="button"
            onClick={handleToggleCancellation}
            disabled={updating}
            className="inline-flex items-center gap-2 px-4 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 text-sm font-medium rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
          >
            {updating && <Loader2 className="w-4 h-4 animate-spin" />}
            {subscription.cancelAtPeriodEnd ? 'Keep My Subscription' : 'Cancel Subscription'}
          </button>
        </div>
      )}

      {/* What the plan includes */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6">
        <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-4">What the plan includes</h2>
        <ul className="space-y-3">
          <li className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
            <Check className="w-4 h-4 text-green-500" />
            All services included
          </li>
          <li className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
            <Check className="w-4 h-4 text-green-500" />
            Unlimited users &amp; sales
          </li>
          <li className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
            <Calendar className="w-4 h-4 text-blue-500" />
            One yearly billing period
          </li>
        </ul>
      </div>
    </div>
  )
}
