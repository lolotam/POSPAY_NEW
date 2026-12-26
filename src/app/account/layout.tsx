import { accountAuth } from '@/lib/auth/account-auth'
import { redirect } from 'next/navigation'
import { SessionProvider } from 'next-auth/react'
import { AccountShell } from '@/components/account/AccountShell'
import { SessionValidator } from '@/components/auth/SessionValidator'
import { ActivityTracker } from '@/components/auth/ActivityTracker'
import { AppIntlProvider } from '@/components/i18n/AppIntlProvider'
import { SystemAnnouncement } from '@/components/layout/SystemAnnouncement'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import './account-executive.css'

export default async function AccountLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await accountAuth()

  // Redirect to login if no session or session is invalid (account deleted)
  if (!session || !session.user?.id) {
    redirect('/login')
  }

  // Super admins should only access /sys-control
  if (session.user.accountId) {
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, session.user.accountId),
      columns: { isSuperAdmin: true },
    })
    if (account?.isSuperAdmin) {
      redirect('/sys-control')
    }
  }

  return (
    <AppIntlProvider>
    {/* The cookie of the session lives fifteen minutes, and the renewal of the
        tab signs it again every five minutes: the session of an open tab never
        expires, even when nobody touches the screen. The provider does not
        poll the session endpoint: a poll that fails turns a live session into
        a session that is not there. */}
    <SessionProvider
      basePath="/api/account-auth"
      session={session}
      refetchInterval={0}
      refetchOnWindowFocus={false}
    >
      <SessionValidator
        validateUrl="/api/account-auth/validate"
        scope="account"
      >
        <ActivityTracker
          heartbeatUrl="/api/account-auth/heartbeat"
          validateUrl="/api/account-auth/validate"
          scope="account"
        />
        <div className="account-executive bg-pp-bg">
          <AccountShell announcement={<SystemAnnouncement />}>
            {children}
          </AccountShell>
        </div>
      </SessionValidator>
    </SessionProvider>
    </AppIntlProvider>
  )
}
