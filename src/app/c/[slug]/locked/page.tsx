import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { tenants, subscriptions, tenantUsage, accountTenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { getFileStorageCapBytes } from '@/lib/billing/plan'

interface LockedPageProps {
  params: Promise<{ slug: string }>
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  // The index stays inside the unit list, so a size beyond the terabyte still reads.
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1)
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
}

export default async function LockedPage({ params }: LockedPageProps) {
  const session = await auth()
  const { slug } = await params
  const t = await getTranslations('auth')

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

  const fileLimit = await getFileStorageCapBytes(tenant.id)

  const fileUsage = usage?.fileStorageBytes || 0

  const reasonMessages: Record<string, { title: string; description: string }> = {
    trial_expired: {
      title: t('locked.trialExpiredTitle'),
      description: t('locked.trialExpiredBody'),
    },
    storage_full: {
      title: t('locked.storageFullTitle'),
      description: t('locked.storageFullBody'),
    },
    subscription_expired: {
      title: t('locked.subscriptionExpiredTitle'),
      description: t('locked.subscriptionExpiredBody'),
    },
  }

  const reason = reasonMessages[tenant.lockedReason || ''] || {
    title: t('locked.fallbackTitle'),
    description: t('locked.fallbackBody'),
  }

  return (
    <div className="min-h-dvh bg-pp-surface-2 flex items-center justify-center p-4">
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
        {fileLimit > 0 && (
          <div className="bg-pp-surface-2 rounded p-4 mb-6 space-y-3">
            <h3 className="font-medium text-pp-fg text-sm">{t('locked.storageUsage')}</h3>
            {fileLimit > 0 && (
              <div>
                <div className="flex justify-between text-sm text-pp-fg-soft mb-1">
                  <span>{t('locked.fileStorage')}</span>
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
            {t('locked.subscribeNow')}
          </Link>
          <Link
            href="/account"
            className="w-full flex items-center justify-center min-h-[44px] px-4 py-3 bg-pp-surface-2 text-pp-fg-soft rounded font-medium hover:bg-pp-surface-3 transition-colors"
          >
            {t('locked.goToAccount')}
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
