import { LanguageSwitch } from '@/components/i18n/LanguageSwitch'
import { Button } from '@ui-sdk/react/button'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { AdminSessionTimer } from '@/components/admin/AdminSessionTimer'
import { AdminShell } from '@/components/pospay/AdminShell'
import { validateAdminSession, getAdminFromSession } from '@/lib/admin'
import { POSPAY_PHASE2_ENABLED } from '@/lib/navigation/product-theme'

export default async function AdminProtectedLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // Validate admin session from super_admins table
  const session = await validateAdminSession()

  // Redirect to admin login if not authenticated
  if (!session) {
    redirect('/sys-control/login')
  }

  // Get admin details
  const admin = await getAdminFromSession()

  if (POSPAY_PHASE2_ENABLED) {
    // The phase 2 shell replaces the legacy header, its links and the page width.
    return <AdminShell adminEmail={admin?.email ?? ''}>{children}</AdminShell>
  }

  const t = await getTranslations('sysControl')

  return (
    <div className="min-h-screen bg-gray-100">
      {/* Admin Header */}
      <header className="bg-gray-900 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <Link href="/sys-control" className="font-bold text-lg">
                {t('adminPanel')}
              </Link>
              <nav className="flex flex-wrap gap-x-4">
                <Link
                  href="/sys-control"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('dashboard')}
                </Link>
                <Link
                  href="/sys-control/users"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('users')}
                </Link>
                <Link
                  href="/sys-control/payments"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('payments')}
                </Link>
                <Link
                  href="/sys-control/subscriptions"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('subscriptions')}
                </Link>
                <Link
                  href="/sys-control/audit-logs"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('auditLogs')}
                </Link>
                <Link
                  href="/sys-control/error-logs"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('errorLogs')}
                </Link>
                <Link
                  href="/sys-control/messages"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('messages')}
                </Link>
                <Link
                  href="/sys-control/notifications"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('notifications')}
                </Link>
                <Link
                  href="/sys-control/settings"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('settings')}
                </Link>
                <Link
                  href="/sys-control/send-email"
                  className="inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition-colors"
                >
                  {t('sendEmail')}
                </Link>
              </nav>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-4">
              <LanguageSwitch />
              <AdminSessionTimer tone="inverse" />
              <span className="break-all text-sm text-gray-400">{admin?.email}</span>
              <form action="/api/sys-control/auth/logout" method="POST" className="inline">
                <Button
                  type="submit"
                  className="min-h-[44px] text-sm text-gray-400 hover:text-white"
                >
                  {t('logout')}
                </Button>
              </form>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {children}
      </main>
    </div>
  )
}
