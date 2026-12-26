'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useCallback, use } from 'react'
import { useRealtimeDataMultiple } from '@/hooks'
import { useTranslations } from 'next-intl'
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
import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter'
import { Badge } from '@/components/pospay/Badge'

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
  const moneyLocale = useMoneyLocale()
  const { tenantId } = use(params)
  const t = useTranslations('account')

  // Display captions for the subscription status codes. An unknown code keeps its raw value.
  const subscriptionStatusLabels: Record<string, string> = {
    active: t('subscription.status.active'),
    past_due: t('subscription.status.past_due'),
    cancelled: t('subscription.status.cancelled'),
    suspended: t('subscription.status.suspended'),
  }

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
        setError(t('subscription.loadFailed'))
      }
    } catch {
      setError(t('subscription.loadFailedRetry'))
    } finally {
      setLoading(false)
    }
  }, [tenantId, t])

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
        setCardError(body.error || t('common.cardPaymentUnavailable'))
        return
      }

      window.location.href = body.redirectUrl
    } catch {
      setCardError(t('common.cardPaymentUnavailable'))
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
        setError(errData.error || t('subscription.updateFailed'))
        return
      }

      setSuccess(
        !data.subscription.cancelAtPeriodEnd
          ? t('subscription.cancelScheduled')
          : t('subscription.cancelUndone'),
      )

      await fetchSubscription()
    } catch {
      setError(t('subscription.updateFailed'))
    } finally {
      setUpdating(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <div className="account-icon-box mb-3 bg-pp-danger-soft text-pp-danger">
          <X className="size-5" />
        </div>
        <p className="text-pp-fg-muted wrap-anywhere">{error || t('subscription.notFound')}</p>
        <Link
          href="/account"
          className="mt-4 inline-flex min-h-[44px] items-center text-pp-sm font-medium text-pp-accent-soft-fg xl:min-h-[36px]"
        >
          {t('subscription.backToAccount')}
        </Link>
      </div>
    )
  }

  const { subscription, plan, canManage } = data
  const fileUsed = data.usage?.fileStorageBytes || 0
  const fileLimit = plan?.fileStorageCapBytes || 0
  const filePercent = fileLimit ? Math.min((fileUsed / fileLimit) * 100, 100) : 0

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href="/account"
          className="inline-flex min-h-[44px] items-center gap-1 text-pp-sm text-pp-fg-soft hover:text-pp-fg xl:min-h-[36px]"
        >
          <ArrowLeft className="w-4 h-4 rtl:-scale-x-100" />
          {t('common.back')}
        </Link>
      </div>

      {/* Hero Section */}
      <div className="flex items-start gap-3">
        <span className="account-icon-box account-icon-box-accent"><CreditCard className="size-5" /></span>
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('sites.manageSubscription')}</h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('subscription.subtitle')}</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-3 rounded-pp-md bg-pp-danger-soft p-3 text-pp-danger">
          <AlertTriangle className="size-5 shrink-0" />
          <p className="min-w-0 wrap-anywhere">{error}</p>
        </div>
      )}

      {success && (
        <div role="status" className="flex items-center gap-3 rounded-pp-md bg-pp-success-soft p-3 text-pp-success">
          <CheckCircle2 className="size-5 shrink-0" />
          <p className="min-w-0 wrap-anywhere">{success}</p>
        </div>
      )}

      {/* Wallet Balance Card */}
      {canManage && (
        <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 items-center gap-3">
              <div className="account-icon-box account-icon-box-accent">
                <Wallet className="size-5" />
              </div>
              <div>
                <p className="text-pp-sm text-pp-fg-muted">{t('overview.walletBalance')}</p>
                <p className="text-pp-xl font-semibold account-ledger-num wrap-anywhere"><bdi>{formatCurrencyWithSymbol(walletBalance, walletCurrency, moneyLocale)}</bdi></p>
              </div>
            </div>
            <Link
              href="/account/wallet"
              className="inline-flex min-h-[44px] items-center text-pp-sm font-medium text-pp-accent-soft-fg xl:min-h-[36px]"
            >
              {t('subscription.viewWallet')}
            </Link>
          </div>
        </div>
      )}

      {/* Current Plan Card with Storage Usage */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="account-icon-box account-icon-box-accent">
              <Crown className="size-5" />
            </div>
            <div>
              <p className="text-pp-sm text-pp-fg-muted">{t('subscription.currentPlan')}</p>
              <h2 className="text-pp-xl font-semibold wrap-anywhere">{plan?.displayName || t('common.standard')}</h2>
            </div>
          </div>
          <Badge
            tone={
              subscription.status === 'active' || subscription.status === 'trial'
                ? 'success'
                : subscription.status === 'past_due' || subscription.status === 'locked' ? 'danger' : 'neutral'
            }
            dot
          >
            {subscription.status === 'trial'
              ? t('overview.freePlan')
              : subscription.status === 'locked'
              ? t('common.subscriptionStatus.locked')
              : subscriptionStatusLabels[subscription.status] ??
                subscription.status.charAt(0).toUpperCase() + subscription.status.slice(1)}
          </Badge>
        </div>

        {plan && (
          <div className="mb-4 flex flex-wrap items-baseline gap-2">
            <bdi className="text-pp-3xl font-semibold account-ledger-num wrap-anywhere">
              {formatCurrencyWithSymbol(Number(plan.priceYearly), plan.currency || PLATFORM_BILLING_CURRENCY, moneyLocale)}
            </bdi>
            <span className="text-pp-sm text-pp-fg-muted">{t('common.perYearCompact')}</span>
          </div>
        )}

        {/* File Storage Usage */}
        <div className="mt-4 rounded-pp-md bg-pp-surface-2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex items-center gap-2">
              <HardDrive className="size-4 text-pp-info" />
              <span className="text-pp-sm text-pp-fg-soft">{t('overview.fileStorage')}</span>
            </div>
            <bdi className="text-pp-sm text-pp-fg-soft account-ledger-num">
              {formatBytes(fileUsed)}{fileLimit ? ` / ${formatBytes(fileLimit)}` : ''}
            </bdi>
          </div>
          {fileLimit > 0 && (
            <Meter value={filePercent} aria-label={t('overview.fileStorage')} getValueLabel={() => `${formatBytes(fileUsed)} / ${formatBytes(fileLimit)}`} className="mt-2 min-w-0">
              <MeterTrack className="h-1.5 overflow-hidden rounded-full bg-pp-surface-3">
                <MeterIndicator className={`h-full rounded-full ${filePercent >= 90 ? 'bg-pp-danger' : filePercent >= 80 ? 'bg-pp-warning' : 'bg-pp-success'}`} />
              </MeterTrack>
            </Meter>
          )}
        </div>

        {subscription.cancelAtPeriodEnd && (
          <div className="mt-4 flex items-center gap-2 rounded-pp-md bg-pp-danger-soft p-3 text-pp-danger">
            <AlertTriangle className="size-5 shrink-0" />
            <p className="text-pp-sm">{t('subscription.cancelAtPeriodEnd')}</p>
          </div>
        )}

        {subscription.currentPeriodEnd && (
          <p className="mt-4 text-pp-sm text-pp-fg-muted account-ledger-num">
            {t('subscription.currentPeriodEnds', { date: formatDate(subscription.currentPeriodEnd) })}
          </p>
        )}
      </div>

      {/* Trial Notice */}
      {subscription.status === 'trial' && subscription.trialEndsAt && (
        <div className="rounded-pp-lg border border-pp-border bg-pp-info-soft p-4">
          <div className="flex items-start gap-4">
            <div className="account-icon-box">
              <Sparkles className="size-5 text-pp-info" />
            </div>
            <div>
              <h3 className="font-semibold text-pp-fg">{t('subscription.freePlanActive')}</h3>
              <p className="mt-1 text-pp-sm text-pp-fg-soft">
                {t('subscription.freePlanBody', { date: formatDate(subscription.trialEndsAt) })}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Unlimited Badge */}
      <div className="flex flex-wrap gap-2">
        <Badge tone="success"><Users className="size-3.5 shrink-0" />{t('subscription.unlimitedUsers')}</Badge>
        <Badge tone="success"><ShoppingCart className="size-3.5 shrink-0" />{t('subscription.unlimitedTransactions')}</Badge>
      </div>

      {/* Subscribe / Renew */}
      {canManage && (
        <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs sm:p-5">
          <h2 className="mb-2 text-pp-lg font-semibold">{t('subscription.subscribe')}</h2>
          {/*
            The yearly plan is paid per company per year and includes all the services of
            that company. Pay by card, or by bank deposit from the payments page.
            The copy now lives in account.subscription.subscribeBody. The guard phrases
            "per company" and "all services" stay in this file for the D6 source guard.
          */}
          <p className="mb-4 text-pp-sm text-pp-fg-muted">
            {t('subscription.subscribeBody')}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              onClick={handlePayByCard}
              pendingAnnouncement={t('common.startingPayment')}
              disabled={payingByCard}
              data-variant="primary"
              className="h-auto min-h-[44px] whitespace-normal xl:min-h-[36px]"
            >
              <CreditCard className="size-4" aria-hidden="true" />
              {payingByCard ? t('common.openingPaymentPage') : t('common.payByCard')}
            </Button>
            <Button
              render={<Link href="/account/payments" />}
              data-variant="secondary"
              className="h-auto min-h-[44px] whitespace-normal xl:min-h-[36px]"
            >
              <CreditCard className="size-4" aria-hidden="true" />
              {t('subscription.payByDeposit')}
            </Button>
          </div>
          {cardError && (
            <p
              role="alert"
              className="mt-3 rounded-pp-md bg-pp-danger-soft p-3 text-pp-sm text-pp-danger wrap-anywhere"
            >
              {cardError}
            </p>
          )}
        </div>
      )}

      {/* Cancellation */}
      {canManage && (
        <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs sm:p-5">
          <h2 className="mb-2 text-pp-lg font-semibold">{t('subscription.cancellation')}</h2>
          <p className="mb-4 text-pp-sm text-pp-fg-muted">
            {subscription.cancelAtPeriodEnd
              ? t('subscription.cancellationActiveBody')
              : t('subscription.cancellationInactiveBody')}
          </p>
          <Button
            type="button"
            onClick={handleToggleCancellation}
            disabled={updating}
            data-variant="secondary"
            pendingAnnouncement=""
            className="h-auto min-h-[44px] whitespace-normal xl:min-h-[36px]"
          >
            {updating && <Loader2 className="w-4 h-4 animate-spin" />}
            {subscription.cancelAtPeriodEnd ? t('subscription.keepMySubscription') : t('subscription.cancelSubscription')}
          </Button>
        </div>
      )}

      {/* What the plan includes */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs sm:p-5">
        <h2 className="mb-4 text-pp-lg font-semibold">{t('subscription.planIncludes')}</h2>
        <ul className="space-y-3">
          <li className="flex items-center gap-3 text-pp-sm text-pp-fg-soft">
            <Check className="size-4 shrink-0 text-pp-success" />
            {t('subscription.allServicesIncluded')}
          </li>
          <li className="flex items-center gap-3 text-pp-sm text-pp-fg-soft">
            <Check className="size-4 shrink-0 text-pp-success" />
            {t('subscription.unlimitedUsersSales')}
          </li>
          <li className="flex items-center gap-3 text-pp-sm text-pp-fg-soft">
            <Calendar className="size-4 shrink-0 text-pp-info" />
            {t('subscription.oneBillingPeriod')}
          </li>
        </ul>
      </div>
    </div>
  )
}
