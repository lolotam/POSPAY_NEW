import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { tenants, subscriptions, tenantUsage, pricingTiers, accountTenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import Link from 'next/link'

interface LockedPageProps {
  params: Promise<{ slug: string }>
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
}

export default async function LockedPage({ params }: LockedPageProps) {
  const session = await auth()
  const { slug } = await params

  if (!session?.user?.accountId) {
    redirect('/login')
  }

  const tenant = await db.query.tenants.findFirst({
    where: eq(tenants.slug, slug),
  })

  if (!tenant) {
    redirect('/account')
  }

  if (tenant.status !== 'locked') {
    redirect(`/c/${slug}`)
  }

  // Verify membership
  const membership = await db.query.accountTenants.findFirst({
    where: and(
      eq(accountTenants.accountId, session.user.accountId),
      eq(accountTenants.tenantId, tenant.id),
      eq(accountTenants.isActive, true)
    ),
  })

  if (!membership) {
    redirect('/account?error=no_access')
  }

  // Get subscription and usage info
  const subscription = await db.query.subscriptions.findFirst({
    where: eq(subscriptions.tenantId, tenant.id),
  })

  const usage = await db.query.tenantUsage.findFirst({
    where: eq(tenantUsage.tenantId, tenant.id),
  })

  let tier = null
  if (subscription?.tierId) {
    tier = await db.query.pricingTiers.findFirst({
      where: eq(pricingTiers.id, subscription.tierId),
    })
  }

  const dbUsage = usage?.storageBytes || 0
  const fileUsage = usage?.fileStorageBytes || 0
  const dbLimit = tier?.maxDatabaseBytes || 0
  const fileLimit = tier?.maxFileStorageBytes || 0

  const reasonMessages: Record<string, { title: string; description: string }> = {
    trial_expired: {
      title: 'Your free trial has ended',
      description: 'Your one-month free trial has ended and your company is locked. Your data is kept: upgrade to a paid plan or contact support to reactivate it.',
    },
    storage_full: {
      title: 'Storage limit exceeded',
      description: 'Your company has exceeded its storage limits. Upgrade to a higher plan to get more storage.',
    },
    subscription_expired: {
      title: 'Your subscription has expired',
      description: 'Your subscription payment is overdue. Please renew to continue using your company.',
    },
  }

  const reason = reasonMessages[tenant.lockedReason || ''] || {
    title: 'Company access locked',
    description: 'Your company access has been restricted. Please contact support or upgrade your plan.',
  }

  return (
    <div className="min-h-screen bg-pp-surface-2 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-pp-surface rounded-md shadow-pp-lg p-8">
        {/* Lock Icon */}
        <div className="flex justify-center mb-6">
          <div className="w-16 h-16 bg-pp-danger-soft rounded-full flex items-center justify-center">
            <svg className="w-8 h-8 text-pp-danger" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>
        </div>

        {/* Title */}
        <h1 className="text-2xl font-bold text-pp-fg text-center mb-2">
          {reason.title}
        </h1>
        <p className="text-pp-fg-soft text-center mb-6">
          {reason.description}
        </p>

        {/* Storage Usage */}
        {(dbLimit > 0 || fileLimit > 0) && (
          <div className="bg-pp-surface-2 rounded p-4 mb-6 space-y-3">
            <h3 className="font-medium text-pp-fg text-sm">Storage Usage</h3>
            {dbLimit > 0 && (
              <div>
                <div className="flex justify-between text-sm text-pp-fg-soft mb-1">
                  <span>Database</span>
                  <span><bdi dir="ltr">{formatBytes(dbUsage)} / {formatBytes(dbLimit)}</bdi></span>
                </div>
                <div className="w-full bg-pp-surface-3 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full ${dbUsage > dbLimit ? 'bg-pp-danger' : dbUsage > dbLimit * 0.8 ? 'bg-pp-warning' : 'bg-pp-primary'}`}
                    style={{ width: `${Math.min(100, (dbUsage / dbLimit) * 100)}%` }}
                  />
                </div>
              </div>
            )}
            {fileLimit > 0 && (
              <div>
                <div className="flex justify-between text-sm text-pp-fg-soft mb-1">
                  <span>File Storage</span>
                  <span><bdi dir="ltr">{formatBytes(fileUsage)} / {formatBytes(fileLimit)}</bdi></span>
                </div>
                <div className="w-full bg-pp-surface-3 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full ${fileUsage > fileLimit ? 'bg-pp-danger' : fileUsage > fileLimit * 0.8 ? 'bg-pp-warning' : 'bg-pp-primary'}`}
                    style={{ width: `${Math.min(100, (fileUsage / fileLimit) * 100)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Action Buttons */}
        <div className="space-y-3">
          <Link
            href={`/account/subscription/${tenant.id}`}
            className="w-full flex items-center justify-center min-h-[44px] px-4 py-3 bg-pp-primary text-pp-primary-fg rounded font-medium hover:bg-pp-primary-hover transition-colors"
          >
            Upgrade Now
          </Link>
          <Link
            href="/account"
            className="w-full flex items-center justify-center min-h-[44px] px-4 py-3 bg-pp-surface-2 text-pp-fg-soft rounded font-medium hover:bg-pp-surface-3 transition-colors"
          >
            Go to Account Dashboard
          </Link>
        </div>

        {/* Company Info */}
        <p className="text-center text-sm text-pp-fg-muted mt-6 wrap-anywhere">
          {tenant.name} (<bdi dir="ltr">{slug}</bdi>)
        </p>
      </div>
    </div>
  )
}
