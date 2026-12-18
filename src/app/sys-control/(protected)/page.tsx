import { adminLabel } from '@/app/sys-control/translations'
import { getServerFormatting } from '@/i18n/formatting-server'
import { getTranslations } from 'next-intl/server'
import { db } from '@/lib/db'
import { accounts, tenants, subscriptions, paymentDeposits, tenantUsage, payhereTransactions, systemSettings } from '@/lib/db/schema'
import { count, eq, sql, and, gte } from 'drizzle-orm'
import Link from 'next/link'
import {
  Users, Building2, CreditCard, Clock, CheckCircle,
  HardDrive, TrendingUp, AlertTriangle, Lock, Zap,
  Bell, Settings, Ticket, Sparkles, ArrowRight,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/pospay/Card'
import { StatCard } from '@/components/pospay/StatCard'
import { cn } from '@/lib/utils'
import { requireAdminPage } from '@/lib/admin/page-guard'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { getCurrentPlan } from '@/lib/billing/plan'

export const dynamic = 'force-dynamic'

// Safe query helper -- returns fallback on error (e.g. missing tables in local dev)
async function safeQuery<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    console.warn('[AdminDashboard] Query failed (table may not exist locally):', (e as Error).message?.slice(0, 120))
    return fallback
  }
}

const QUICK_ACTION_TONE = {
  info: 'bg-pp-info-soft text-pp-info',
  warning: 'bg-pp-warning-soft text-pp-warning',
  success: 'bg-pp-success-soft text-pp-success',
  neutral: 'bg-pp-surface-2 text-pp-fg-soft',
} as const

interface QuickAction {
  label: string
  href: string
  icon: LucideIcon
  tone: keyof typeof QUICK_ACTION_TONE
}

/**
 * A stat tile that needs more than a label and a number: a footer line, a
 * footer link, or a status colour on the number. Same chrome as `StatCard`.
 */
function MetricTile({
  label,
  value,
  icon,
  valueClassName,
  footer,
}: {
  label: string
  value: string
  icon: ReactNode
  valueClassName?: string
  footer?: ReactNode
}) {
  return (
    <Card className="flex min-w-0 flex-col gap-[8px]">
      <div className="flex items-start justify-between gap-[8px]">
        <span className="text-pp-sm text-pp-fg-muted">{label}</span>
        <span className="shrink-0 text-pp-fg-muted">{icon}</span>
      </div>
      <p className={cn('text-pp-3xl font-semibold tabular-nums text-pp-fg', valueClassName)}>{value}</p>
      {footer}
    </Card>
  )
}

export default async function AdminDashboard() {
  // Before any query: a visitor with no valid session gets no dashboard data.
  await requireAdminPage()
  const t = await getTranslations('sysControl')
  const formatting = await getServerFormatting()

  const now = new Date()
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

  const emptyCount = [{ count: 0 }]

  // Get stats -- each query is safe so one failure doesn't crash the page
  const [
    totalAccounts,
    totalTenants,
    activeSubscriptions,
    freeSubscriptions,
    lockedSubscriptions,
    pastDueSubscriptions,
    pendingPayments,
    successfulPayhere,
    allCoupons,
    seasonalOfferSetting,
  ] = await Promise.all([
    safeQuery(() => db.select({ count: count() }).from(accounts), emptyCount),
    safeQuery(() => db.select({ count: count() }).from(tenants), emptyCount),
    safeQuery(() => db.select({ count: count() }).from(subscriptions).where(eq(subscriptions.status, 'active')), emptyCount),
    safeQuery(() => db.select({ count: count() }).from(subscriptions).where(eq(subscriptions.status, 'trial')), emptyCount),
    safeQuery(() => db.select({ count: count() }).from(subscriptions).where(eq(subscriptions.status, 'locked')), emptyCount),
    safeQuery(() => db.select({ count: count() }).from(subscriptions).where(eq(subscriptions.status, 'past_due')), emptyCount),
    safeQuery(() => db.select({ count: count() }).from(paymentDeposits).where(eq(paymentDeposits.status, 'pending')), emptyCount),
    safeQuery(() => db.select({ count: count() }).from(payhereTransactions).where(eq(payhereTransactions.status, 'success')), emptyCount),
    safeQuery(() => db.query.couponCodes.findMany(), []),
    safeQuery(() => db.query.systemSettings.findFirst({
      where: eq(systemSettings.key, 'seasonal_offer'),
    }), null),
  ])

  // Count active coupons (isActive && validUntil is null or > now)
  const activeCouponsCount = allCoupons.filter((c) => {
    if (!c.isActive) return false
    if (c.validUntil && new Date(c.validUntil) < now) return false
    return true
  }).length

  // Parse seasonal offer
  const seasonalOffer = seasonalOfferSetting?.value as { enabled?: boolean; title?: string; discountPercent?: number; validUntil?: string } | null
  const isSeasonalOfferActive = !!(seasonalOffer?.enabled && (!seasonalOffer.validUntil || new Date(seasonalOffer.validUntil) > now))

  // Revenue stats: the yearly plan price of every active subscription
  const planPriceYearly = Number((await safeQuery(() => getCurrentPlan(), null))?.priceYearly || 0)
  const activePaidCount = await safeQuery(() => db
    .select({ count: count() })
    .from(subscriptions)
    .where(eq(subscriptions.status, 'active')),
    [{ count: 0 }]
  )

  const arr = planPriceYearly * Number(activePaidCount[0]?.count || 0)
  const mrr = arr / 12

  // Revenue this month from approved bank deposits
  const monthlyBankRevenueResult = await safeQuery(() => db
    .select({
      total: sql<number>`COALESCE(SUM(CAST(${paymentDeposits.amount} AS NUMERIC)), 0)`,
    })
    .from(paymentDeposits)
    .where(
      and(
        eq(paymentDeposits.status, 'approved'),
        gte(paymentDeposits.createdAt, startOfMonth)
      )
    ),
    [{ total: 0 }]
  )

  // Revenue this month from PayHere successful transactions
  const monthlyPayhereRevenueResult = await safeQuery(() => db
    .select({
      total: sql<number>`COALESCE(SUM(CAST(${payhereTransactions.amount} AS NUMERIC)), 0)`,
    })
    .from(payhereTransactions)
    .where(
      and(
        eq(payhereTransactions.status, 'success'),
        gte(payhereTransactions.createdAt, startOfMonth)
      )
    ),
    [{ total: 0 }]
  )

  const revenueThisMonth = Number(monthlyBankRevenueResult[0]?.total || 0) + Number(monthlyPayhereRevenueResult[0]?.total || 0)

  // Pending payments total
  const pendingTotalResult = await safeQuery(() => db
    .select({
      total: sql<number>`COALESCE(SUM(CAST(${paymentDeposits.amount} AS NUMERIC)), 0)`,
    })
    .from(paymentDeposits)
    .where(eq(paymentDeposits.status, 'pending')),
    [{ total: 0 }]
  )

  const pendingTotal = Number(pendingTotalResult[0]?.total || 0)

  // Subscriber count by status (one plan only)
  const statusBreakdown = await safeQuery(() => db
    .select({
      status: subscriptions.status,
      count: count(),
    })
    .from(subscriptions)
    .where(sql`${subscriptions.status} IN ('active', 'trial')`)
    .groupBy(subscriptions.status),
    []
  )

  // Storage overview: companies near the file storage cap (>80% usage)
  const planFileStorageCapBytes = Number((await safeQuery(() => getCurrentPlan(), null))?.fileStorageCapBytes || 0)

  const storageAtRisk = await safeQuery(() => db
    .select({
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      fileStorageBytes: tenantUsage.fileStorageBytes,
      fileStorageCapOverrideBytes: tenants.fileStorageCapOverrideBytes,
    })
    .from(tenantUsage)
    .innerJoin(tenants, eq(tenantUsage.tenantId, tenants.id))
    .innerJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
    .where(eq(subscriptions.status, 'active')),
    []
  )

  const atRiskCompanies = storageAtRisk.filter((r) => {
    const effectiveCap = r.fileStorageCapOverrideBytes ?? planFileStorageCapBytes
    const filePercent = effectiveCap > 0
      ? (Number(r.fileStorageBytes) / effectiveCap) * 100
      : 0
    return filePercent >= 80
  })

  // Get recent pending payments
  const recentPendingPayments = await safeQuery(() => db.query.paymentDeposits.findMany({
    where: eq(paymentDeposits.status, 'pending'),
    with: {
      account: true,
    },
    orderBy: (deposits, { desc }) => [desc(deposits.createdAt)],
    limit: 5,
  }), [])

  // Get recent accounts
  const recentAccounts = await safeQuery(() => db.query.accounts.findMany({
    orderBy: (accounts, { desc }) => [desc(accounts.createdAt)],
    limit: 5,
  }), [])

  const quickActions: QuickAction[] = [
    {
      label: t('sendNotification'),
      href: '/sys-control/notifications',
      icon: Bell,
      tone: 'info',
    },
    {
      label: t('viewSubscriptions'),
      href: '/sys-control/subscriptions',
      icon: Clock,
      tone: 'warning',
    },
    {
      label: t('reviewPayments'),
      href: '/sys-control/payments',
      icon: CreditCard,
      tone: 'success',
    },
    {
      label: t('manageSettings'),
      href: '/sys-control/settings',
      icon: Settings,
      tone: 'neutral',
    },
  ]

  const linkClass = 'max-xl:inline-flex max-xl:items-center max-xl:min-h-[44px] max-xl:min-w-[44px] text-pp-sm text-pp-accent transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:underline'

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">{t('adminDashboard')}</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">{t('platformOverviewAndKeyMetrics')}</p>
      </div>

      {/* Quick Actions Bar */}
      <div className="grid grid-cols-1 gap-[12px] sm:grid-cols-2 xl:grid-cols-4">
        {quickActions.map((action) => (
          <Link
            key={action.href}
            href={action.href}
            className="flex min-h-[44px] items-center gap-[12px] rounded-pp-lg border border-pp-border bg-pp-surface px-[16px] py-[12px] shadow-pp-xs transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2"
          >
            <span className={cn('flex size-[36px] shrink-0 items-center justify-center rounded-pp-md', QUICK_ACTION_TONE[action.tone])}>
              <action.icon aria-hidden="true" className="size-[18px]" />
            </span>
            <span className="flex-1 truncate text-pp-sm font-medium text-pp-fg">{action.label}</span>
            <ArrowRight aria-hidden="true" className="size-[16px] shrink-0 text-pp-fg-muted rtl:-scale-x-100" />
          </Link>
        ))}
      </div>

      {/* Revenue Stats */}
      <div className="grid grid-cols-1 gap-[12px] md:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label={t('monthlyRecurringRevenue')}
          value={formatting.formatMoney(mrr, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })}
          icon={<TrendingUp aria-hidden="true" className="size-[20px]" />}
          footer={
            <p className="text-pp-sm text-pp-fg-muted">
              {t('arr')} {formatting.formatMoney(arr, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })}
            </p>
          }
        />

        <MetricTile
          label={t('revenueThisMonth')}
          value={formatting.formatMoney(revenueThisMonth, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })}
          icon={<CreditCard aria-hidden="true" className="size-[20px]" />}
          footer={
            <p className="text-pp-sm text-pp-fg-muted">
              {t('legacyPayhereBankDepositsSince')} {formatting.formatCivilDate(startOfMonth, { style: 'long' })}
            </p>
          }
        />

        <MetricTile
          label={t('pendingPayments')}
          value={formatting.formatMoney(pendingTotal, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })}
          icon={<Clock aria-hidden="true" className="size-[20px]" />}
          footer={
            <Link href="/sys-control/payments" className={linkClass}>
              {formatting.formatCount(pendingPayments[0]?.count || 0)} {t('bankDepositsToReview')}
            </Link>
          }
        />

        <MetricTile
          label={t('payhereLegacyTransactions')}
          value={formatting.formatCount(successfulPayhere[0]?.count || 0)}
          icon={<Zap aria-hidden="true" className="size-[20px]" />}
          footer={
            <Link href="/sys-control/payments" className={linkClass}>
              {t('successfulPayments')}
            </Link>
          }
        />
      </div>

      {/* Platform Stats Grid */}
      <div className="grid grid-cols-1 gap-[12px] md:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label={t('totalUsers')}
          value={formatting.formatCount(totalAccounts[0]?.count || 0)}
          icon={<Users aria-hidden="true" className="size-[20px]" />}
          footer={
            <Link href="/sys-control/users" className={linkClass}>
              {t('viewAll')}
            </Link>
          }
        />

        <StatCard
          label={t('companies')}
          value={formatting.formatCount(totalTenants[0]?.count || 0)}
          icon={<Building2 aria-hidden="true" className="size-[20px]" />}
        />

        <MetricTile
          label={t('active')}
          value={formatting.formatCount(activeSubscriptions[0]?.count || 0)}
          icon={<CheckCircle aria-hidden="true" className="size-[20px] text-pp-success" />}
          footer={
            <Link href="/sys-control/subscriptions" className={linkClass}>
              {t('manage')}
            </Link>
          }
        />

        <StatCard
          label={t('freePlans')}
          value={formatting.formatCount(freeSubscriptions[0]?.count || 0)}
          icon={<Clock aria-hidden="true" className="size-[20px]" />}
        />

        <MetricTile
          label={t('locked')}
          value={formatting.formatCount(lockedSubscriptions[0]?.count || 0)}
          icon={<Lock aria-hidden="true" className="size-[20px] text-pp-danger" />}
          valueClassName="text-pp-danger"
        />

        <MetricTile
          label={t('pastDue')}
          value={formatting.formatCount(pastDueSubscriptions[0]?.count || 0)}
          icon={<AlertTriangle aria-hidden="true" className="size-[20px] text-pp-warning" />}
          valueClassName="text-pp-warning"
        />

        {/* Coupon management lives in Settings, so this tile carries no link. */}
        <StatCard
          label={t('activeCoupons')}
          value={formatting.formatCount(activeCouponsCount)}
          icon={<Ticket aria-hidden="true" className="size-[20px]" />}
        />

        <MetricTile
          label={t('seasonalOffer')}
          value={isSeasonalOfferActive ? t('active') : t('off')}
          valueClassName={isSeasonalOfferActive ? 'text-pp-success' : 'text-pp-fg-muted'}
          icon={
            <Sparkles
              aria-hidden="true"
              className={cn('size-[20px]', isSeasonalOfferActive ? 'text-pp-success' : 'text-pp-fg-muted')}
            />
          }
          footer={
            isSeasonalOfferActive && seasonalOffer?.discountPercent ? (
              <p className="text-pp-sm text-pp-success">
                {seasonalOffer.validUntil
                  ? t('discountPercentOffUntil', { percent: formatting.formatPercent(seasonalOffer.discountPercent), date: formatting.formatCivilDate(seasonalOffer.validUntil) })
                  : t('discountPercentOff', { percent: formatting.formatPercent(seasonalOffer.discountPercent) })}
              </p>
            ) : (
              <Link href="/sys-control/settings" className={linkClass}>
                {t('configure')}
              </Link>
            )
          }
        />
      </div>

      {/* Subscribers by Status */}
      {statusBreakdown.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('subscribersByStatus')}</CardTitle>
          </CardHeader>
          <CardBody>
            <div className="flex flex-wrap gap-[8px]">
              {statusBreakdown.map((row) => (
                <div key={row.status} className="flex items-center gap-[8px] rounded-pp-md bg-pp-surface-2 px-[12px] py-[8px]">
                  <span className="text-pp-sm text-pp-fg-soft">{adminLabel(t, row.status)}</span>
                  <span className="text-pp-md font-semibold tabular-nums text-pp-fg">{formatting.formatCount(row.count)}</span>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      )}

      {/* At Risk Section */}
      {atRiskCompanies.length > 0 && (
        <Card className="border-pp-warning/30 bg-pp-warning-soft">
          <CardHeader>
            <CardTitle className="flex items-center gap-[8px] text-pp-warning">
              <AlertTriangle aria-hidden="true" className="size-[20px]" />
              {t('attentionRequired')}
            </CardTitle>
          </CardHeader>
          <CardBody>
            <div className="flex flex-col gap-[8px]">
              {atRiskCompanies.map((company) => {
                const effectiveCap = company.fileStorageCapOverrideBytes ?? planFileStorageCapBytes
                const filePercent = effectiveCap > 0
                  ? Math.round((Number(company.fileStorageBytes) / effectiveCap) * 100)
                  : 0
                return (
                  <div key={company.tenantSlug} className="flex flex-wrap items-center justify-between gap-[8px] rounded-pp-md bg-pp-surface px-[12px] py-[8px]">
                    <div className="min-w-0">
                      <p className="text-pp-sm font-medium text-pp-fg">{company.tenantName}</p>
                      <p className="text-pp-xs text-pp-fg-muted">{t('standardPlan')}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-[8px]">
                      {filePercent >= 80 && (
                        <Badge tone={filePercent >= 95 ? 'danger' : 'warning'}>
                          <HardDrive aria-hidden="true" className="size-[12px]" />
                          {t('files')} {formatting.formatPercent(filePercent)}
                        </Badge>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </CardBody>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-[20px] xl:grid-cols-2">
        {/* Pending Payments */}
        <Card className="flex min-w-0 flex-col p-0">
          <div className="flex items-center justify-between gap-[8px] border-b border-pp-border px-[16px] py-[12px]">
            <h2 className="text-pp-lg font-semibold text-pp-fg">{t('pendingPayments')}</h2>
            <Link href="/sys-control/payments" className={linkClass}>
              {t('viewAllLabel')}
            </Link>
          </div>
          {recentPendingPayments.length === 0 ? (
            <p className="px-[16px] py-[24px] text-center text-pp-sm text-pp-fg-muted">
              {t('noPendingPayments')}
            </p>
          ) : (
            <div className="divide-y divide-pp-border">
              {recentPendingPayments.map((payment) => {
                const account = Array.isArray(payment.account) ? payment.account[0] : payment.account
                return (
                  <div key={payment.id} className="flex flex-wrap items-center justify-between gap-[8px] px-[16px] py-[12px]">
                    <div className="min-w-0">
                      <p className="text-pp-sm font-medium text-pp-fg">
                        {account?.fullName || t('unknown')}
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        <bdi dir="ltr">{account?.email}</bdi>
                      </p>
                    </div>
                    <div className="text-end">
                      <p className="text-pp-sm font-semibold tabular-nums text-pp-fg">
                        {formatting.formatMoney(Number(payment.amount), { currency: PLATFORM_BILLING_CURRENCY, symbol: true })}
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        {formatting.formatCivilDate(payment.createdAt)}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Card>

        {/* Recent Users */}
        <Card className="flex min-w-0 flex-col p-0">
          <div className="flex items-center justify-between gap-[8px] border-b border-pp-border px-[16px] py-[12px]">
            <h2 className="text-pp-lg font-semibold text-pp-fg">{t('recentUsers')}</h2>
            <Link href="/sys-control/users" className={linkClass}>
              {t('viewAllLabel')}
            </Link>
          </div>
          <div className="divide-y divide-pp-border">
            {recentAccounts.map((account) => (
              <div key={account.id} className="flex flex-wrap items-center justify-between gap-[8px] px-[16px] py-[12px]">
                <div className="min-w-0">
                  <p className="text-pp-sm font-medium text-pp-fg">{account.fullName}</p>
                  <p className="text-pp-xs text-pp-fg-muted">
                    <bdi dir="ltr">{account.email}</bdi>
                  </p>
                </div>
                <p className="text-pp-xs text-pp-fg-muted">
                  {formatting.formatCivilDate(account.createdAt)}
                </p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('adminDashboard') }
}
