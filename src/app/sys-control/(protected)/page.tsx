import { db } from '@/lib/db'
import { accounts, tenants, subscriptions, paymentDeposits, pricingTiers, tenantUsage, payhereTransactions, systemSettings } from '@/lib/db/schema'
import { count, eq, sql, and, gte, gt } from 'drizzle-orm'
import Link from 'next/link'
import {
  Users, Building2, CreditCard, Clock, CheckCircle,
  Database, HardDrive, TrendingUp, AlertTriangle, Lock, Zap,
  Bell, Settings, Ticket, Sparkles, ArrowRight,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/pospay/Card'
import { StatCard } from '@/components/pospay/StatCard'
import { cn } from '@/lib/utils'
import { requireAdminPage } from '@/lib/admin/page-guard'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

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

  // Revenue stats: MRR from active subscriptions
  const mrrResult = await safeQuery(() => db
    .select({
      totalMrr: sql<number>`COALESCE(SUM(CAST(${pricingTiers.priceMonthly} AS NUMERIC)), 0)`,
    })
    .from(subscriptions)
    .innerJoin(pricingTiers, eq(subscriptions.tierId, pricingTiers.id))
    .where(eq(subscriptions.status, 'active')),
    [{ totalMrr: 0 }]
  )

  const mrr = Number(mrrResult[0]?.totalMrr || 0)
  const arr = mrr * 12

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

  // Subscriber count by tier
  const tierBreakdown = await safeQuery(() => db
    .select({
      tierName: pricingTiers.displayName,
      count: count(),
    })
    .from(subscriptions)
    .innerJoin(pricingTiers, eq(subscriptions.tierId, pricingTiers.id))
    .where(sql`${subscriptions.status} IN ('active', 'trial')`)
    .groupBy(pricingTiers.displayName),
    []
  )

  // Storage overview: companies near limit (>80% usage)
  const storageAtRisk = await safeQuery(() => db
    .select({
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      storageBytes: tenantUsage.storageBytes,
      fileStorageBytes: tenantUsage.fileStorageBytes,
      maxDb: pricingTiers.maxDatabaseBytes,
      maxFiles: pricingTiers.maxFileStorageBytes,
      tierName: pricingTiers.displayName,
    })
    .from(tenantUsage)
    .innerJoin(tenants, eq(tenantUsage.tenantId, tenants.id))
    .innerJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
    .innerJoin(pricingTiers, eq(subscriptions.tierId, pricingTiers.id))
    .where(
      and(
        eq(subscriptions.status, 'active'),
        gt(pricingTiers.maxDatabaseBytes, 0)
      )
    ),
    []
  )

  const atRiskCompanies = storageAtRisk.filter((r) => {
    const dbPercent = r.maxDb ? (Number(r.storageBytes) / Number(r.maxDb)) * 100 : 0
    const filePercent = r.maxFiles ? (Number(r.fileStorageBytes) / Number(r.maxFiles)) * 100 : 0
    return dbPercent >= 80 || filePercent >= 80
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
      label: 'Send Notification',
      href: '/sys-control/notifications',
      icon: Bell,
      tone: 'info',
    },
    {
      label: 'View Subscriptions',
      href: '/sys-control/subscriptions',
      icon: Clock,
      tone: 'warning',
    },
    {
      label: 'Review Payments',
      href: '/sys-control/payments',
      icon: CreditCard,
      tone: 'success',
    },
    {
      label: 'Manage Settings',
      href: '/sys-control/settings',
      icon: Settings,
      tone: 'neutral',
    },
  ]

  const linkClass = 'text-pp-sm text-pp-accent transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:underline'

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">Admin Dashboard</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">Platform overview and key metrics</p>
      </div>

      {/* Quick Actions Bar */}
      <div className="grid grid-cols-1 gap-[12px] sm:grid-cols-2 xl:grid-cols-4">
        {quickActions.map((action) => (
          <Link
            key={action.href}
            href={action.href}
            className="flex min-h-[44px] items-center gap-[12px] rounded-pp-lg border border-pp-border bg-pp-surface px-[16px] py-[12px] shadow-pp-xs transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 xl:min-h-0"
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
          label="Monthly Recurring Revenue"
          value={formatCurrencyWithSymbol(mrr, PLATFORM_BILLING_CURRENCY)}
          icon={<TrendingUp aria-hidden="true" className="size-[20px]" />}
          footer={
            <p className="text-pp-sm text-pp-fg-muted">
              ARR: {formatCurrencyWithSymbol(arr, PLATFORM_BILLING_CURRENCY)}
            </p>
          }
        />

        <MetricTile
          label="Revenue This Month"
          value={formatCurrencyWithSymbol(revenueThisMonth, PLATFORM_BILLING_CURRENCY)}
          icon={<CreditCard aria-hidden="true" className="size-[20px]" />}
          footer={
            <p className="text-pp-sm text-pp-fg-muted">
              PayHere + bank deposits since {startOfMonth.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </p>
          }
        />

        <MetricTile
          label="Pending Payments"
          value={formatCurrencyWithSymbol(pendingTotal, PLATFORM_BILLING_CURRENCY)}
          icon={<Clock aria-hidden="true" className="size-[20px]" />}
          footer={
            <Link href="/sys-control/payments" className={linkClass}>
              {pendingPayments[0]?.count || 0} bank deposits to review →
            </Link>
          }
        />

        <MetricTile
          label="PayHere Transactions"
          value={String(successfulPayhere[0]?.count || 0)}
          icon={<Zap aria-hidden="true" className="size-[20px]" />}
          footer={
            <Link href="/sys-control/payments" className={linkClass}>
              Successful payments →
            </Link>
          }
        />
      </div>

      {/* Platform Stats Grid */}
      <div className="grid grid-cols-1 gap-[12px] md:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Total Users"
          value={String(totalAccounts[0]?.count || 0)}
          icon={<Users aria-hidden="true" className="size-[20px]" />}
          footer={
            <Link href="/sys-control/users" className={linkClass}>
              View all →
            </Link>
          }
        />

        <StatCard
          label="Companies"
          value={String(totalTenants[0]?.count || 0)}
          icon={<Building2 aria-hidden="true" className="size-[20px]" />}
        />

        <MetricTile
          label="Active"
          value={String(activeSubscriptions[0]?.count || 0)}
          icon={<CheckCircle aria-hidden="true" className="size-[20px] text-pp-success" />}
          footer={
            <Link href="/sys-control/subscriptions" className={linkClass}>
              Manage →
            </Link>
          }
        />

        <StatCard
          label="Free Plans"
          value={String(freeSubscriptions[0]?.count || 0)}
          icon={<Clock aria-hidden="true" className="size-[20px]" />}
        />

        <MetricTile
          label="Locked"
          value={String(lockedSubscriptions[0]?.count || 0)}
          icon={<Lock aria-hidden="true" className="size-[20px] text-pp-danger" />}
          valueClassName="text-pp-danger"
        />

        <MetricTile
          label="Past Due"
          value={String(pastDueSubscriptions[0]?.count || 0)}
          icon={<AlertTriangle aria-hidden="true" className="size-[20px] text-pp-warning" />}
          valueClassName="text-pp-warning"
        />

        {/* Coupon management lives in Settings, so this tile carries no link. */}
        <StatCard
          label="Active Coupons"
          value={String(activeCouponsCount)}
          icon={<Ticket aria-hidden="true" className="size-[20px]" />}
        />

        <MetricTile
          label="Seasonal Offer"
          value={isSeasonalOfferActive ? 'Active' : 'Off'}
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
                {seasonalOffer.discountPercent}% off
                {seasonalOffer.validUntil && ` until ${new Date(seasonalOffer.validUntil).toLocaleDateString()}`}
              </p>
            ) : (
              <Link href="/sys-control/settings" className={linkClass}>
                Configure →
              </Link>
            )
          }
        />
      </div>

      {/* Subscribers by Tier */}
      {tierBreakdown.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Subscribers by Tier</CardTitle>
          </CardHeader>
          <CardBody>
            <div className="flex flex-wrap gap-[8px]">
              {tierBreakdown.map((tier) => (
                <div key={tier.tierName} className="flex items-center gap-[8px] rounded-pp-md bg-pp-surface-2 px-[12px] py-[8px]">
                  <span className="text-pp-sm text-pp-fg-soft">{tier.tierName}</span>
                  <span className="text-pp-md font-semibold tabular-nums text-pp-fg">{tier.count}</span>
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
              Attention Required
            </CardTitle>
          </CardHeader>
          <CardBody>
            <div className="flex flex-col gap-[8px]">
              {atRiskCompanies.map((company) => {
                const dbPercent = company.maxDb ? Math.round((Number(company.storageBytes) / Number(company.maxDb)) * 100) : 0
                const filePercent = company.maxFiles ? Math.round((Number(company.fileStorageBytes) / Number(company.maxFiles)) * 100) : 0
                return (
                  <div key={company.tenantSlug} className="flex flex-wrap items-center justify-between gap-[8px] rounded-pp-md bg-pp-surface px-[12px] py-[8px]">
                    <div className="min-w-0">
                      <p className="text-pp-sm font-medium text-pp-fg">{company.tenantName}</p>
                      <p className="text-pp-xs text-pp-fg-muted">{company.tierName}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-[8px]">
                      {dbPercent >= 80 && (
                        <Badge tone={dbPercent >= 95 ? 'danger' : 'warning'}>
                          <Database aria-hidden="true" className="size-[12px]" />
                          DB {dbPercent}%
                        </Badge>
                      )}
                      {filePercent >= 80 && (
                        <Badge tone={filePercent >= 95 ? 'danger' : 'warning'}>
                          <HardDrive aria-hidden="true" className="size-[12px]" />
                          Files {filePercent}%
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
            <h2 className="text-pp-lg font-semibold text-pp-fg">Pending Payments</h2>
            <Link href="/sys-control/payments" className={linkClass}>
              View all
            </Link>
          </div>
          {recentPendingPayments.length === 0 ? (
            <p className="px-[16px] py-[24px] text-center text-pp-sm text-pp-fg-muted">
              No pending payments
            </p>
          ) : (
            <div className="divide-y divide-pp-border">
              {recentPendingPayments.map((payment) => {
                const account = Array.isArray(payment.account) ? payment.account[0] : payment.account
                return (
                  <div key={payment.id} className="flex flex-wrap items-center justify-between gap-[8px] px-[16px] py-[12px]">
                    <div className="min-w-0">
                      <p className="text-pp-sm font-medium text-pp-fg">
                        {account?.fullName || 'Unknown'}
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        <bdi dir="ltr">{account?.email}</bdi>
                      </p>
                    </div>
                    <div className="text-end">
                      <p className="text-pp-sm font-semibold tabular-nums text-pp-fg">
                        {formatCurrencyWithSymbol(Number(payment.amount), PLATFORM_BILLING_CURRENCY)}
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        {new Date(payment.createdAt).toLocaleDateString()}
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
            <h2 className="text-pp-lg font-semibold text-pp-fg">Recent Users</h2>
            <Link href="/sys-control/users" className={linkClass}>
              View all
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
                  {new Date(account.createdAt).toLocaleDateString()}
                </p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}
