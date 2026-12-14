import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { ConditionalSidebar } from '@/components/layout/ConditionalSidebar'
import { Navbar } from '@/components/layout/Navbar'
import { SessionProvider } from 'next-auth/react'
import { ToastProvider } from '@/components/layout/ToastProvider'
import { ClientProviders } from '@/components/layout/ClientProviders'
import { SessionValidator } from '@/components/auth/SessionValidator'
import { SessionRenewal } from '@/components/auth/SessionRenewal'
import { ActivityTracker } from '@/components/auth/ActivityTracker'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { SystemAnnouncement } from '@/components/layout/SystemAnnouncement'
import { TrialBanner } from '@/components/layout/TrialBanner'
import { StorageBanner } from '@/components/layout/StorageBanner'
import { ChatHub } from '@/components/chat/ChatHub'
import { SubdomainUrlCleaner } from '@/components/layout/SubdomainUrlCleaner'
import { TenantShell } from '@/components/pospay/TenantShell'
import { POSPAY_PHASE2_ENABLED } from '@/lib/navigation/product-theme'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { isPublicTenantPath } from '@/lib/navigation/tenant-public-paths'
import { AppIntlProvider } from '@/components/i18n/AppIntlProvider'
import { AttendanceShell } from '@/components/attendance/AttendanceShell'
import { getLocale } from 'next-intl/server'
import { toAppLocale } from '@/i18n/config'
import { getSalonTerms } from '@/lib/terminology-salon'
import { loadCompanyMembership, loadCompanyTenant } from '@/lib/company/screen-context'

interface CompanyLayoutProps {
  children: React.ReactNode
  params: Promise<{ slug: string }>
}

/**
 * Every company page, signed in or not, renders in the user's language.
 * The content resolves first, so its redirects still happen before anything
 * renders.
 */
export default async function CompanyLayout(props: CompanyLayoutProps) {
  const content = await CompanyLayoutContent(props)
  return <AppIntlProvider>{content}</AppIntlProvider>
}

async function CompanyLayoutContent({
  children,
  params,
}: CompanyLayoutProps) {
  const { slug } = await params

  // Get pathname early (set by middleware) to detect page type
  const headersList = await headers()
  const pathname = headersList.get('x-pathname') || ''

  // ── PUBLIC PAGES: No auth required (breaks redirect loop for unauthenticated users) ──
  if (isPublicTenantPath(pathname, slug)) {
    return (
      <>
        <SubdomainUrlCleaner />
        {children}
        <ToastProvider />
      </>
    )
  }

  // ── AUTH CHECK ──
  const session = await auth()

  if (!session) {
    redirect(`/c/${slug}/login`)
  }

  // A session the server ended is not a missing session: the session callback
  // answers a session whose user carries an empty id. The login page must not
  // open a new company session from the account session by itself in that case.
  if (!session.user?.id) {
    redirect(`/c/${slug}/login?reason=revoked`)
  }

  // ── TENANT CONTEXT CHECK ──
  // If the session is for a different company,
  // redirect to the company login page so the user can sign in to this specific company.
  if (session.user.tenantSlug !== slug) {
    redirect(`/c/${slug}/login`)
  }

  // Super admins cannot access company pages - redirect to admin panel
  if (session.user.accountId) {
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, session.user.accountId),
      columns: { isSuperAdmin: true },
    })
    if (account?.isSuperAdmin) {
      redirect('/sys-control')
    }
  }

  // ── TENANT LOOKUP ──
  // The tenant of the session, not the tenant of the slug alone: the slug of
  // the address and the tenant of the session have to be the same company.
  if (!session.user.tenantId) {
    redirect(`/c/${slug}/login`)
  }

  const tenant = await loadCompanyTenant({
    tenantId: session.user.tenantId,
    slug,
  })

  if (!tenant) {
    // Company not found - redirect to account page
    redirect('/account')
  }

  // ── LOCKED PAGE: Auth required, skip status check (breaks redirect loop) ──
  const isLockedPage = pathname === `/c/${slug}/locked`
  if (isLockedPage) {
    // The cookie of the session lives fifteen minutes, and the renewal of the
    // tab signs it again every five minutes: the session of an open tab never
    // expires, even when nobody touches the screen. The provider does not
    // poll the session endpoint: a poll that fails turns a live session into
    // a session that is not there.
    return (
      <SessionProvider
        session={session}
        refetchInterval={0}
        refetchOnWindowFocus={false}
      >
        <ClientProviders>
          {/* The renewal of the cookie belongs to the tab, and this page has
              no guard of the session: the renewal sits here, so a user that
              waits on this page does not lose the session. */}
          <SessionRenewal sessionUrl="/api/auth/session" />
          <SubdomainUrlCleaner />
          {children}
          <ToastProvider />
        </ClientProviders>
      </SessionProvider>
    )
  }

  // ── TENANT STATUS CHECKS ──
  if (tenant.status === 'locked') {
    redirect(`/c/${slug}/locked`)
  }

  if (tenant.status !== 'active') {
    // Company suspended/cancelled - redirect to account page
    redirect('/account?error=suspended')
  }

  // Verify user has access to this company. The tenant of the row is
  // stated in the query, and not left to the row level security alone.
  const userRecord = await loadCompanyMembership({
    tenantId: session.user.tenantId,
    userId: session.user.id,
  })

  if (!userRecord) {
    // No access to this company
    redirect(`/c/${slug}/login`)
  }

  // Check if this is the setup page
  const isSetupPage = pathname === `/c/${slug}/setup` || pathname.startsWith(`/c/${slug}/setup/`)

  // Setup wizard guard: redirect to setup if not completed (unless already on setup page)
  if (!tenant.setupCompletedAt && !isSetupPage) {
    redirect(`/c/${slug}/setup`)
  }

  // Build company context for client components
  const companyContext = {
    userId: session.user.id,
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    tenantName: tenant.name,
    businessType: tenant.businessType,
    role: userRecord.role,
    isOwner: userRecord.role === 'owner',
    currency: tenant.currency || DEFAULT_CURRENCY_CODE,
    // The settings are handed over as they are stored: an empty or an
    // unknown value is not a choice, and the language decides (decision D4).
    dateFormat: tenant.dateFormat,
    // The clock is the one exception: a company that never chose one keeps the
    // product default of the column, the 12-hour clock, instead of falling
    // back to the convention of the language.
    timeFormat:
      tenant.timeFormat === '' || tenant.timeFormat === null || tenant.timeFormat === undefined
        ? '12h'
        : tenant.timeFormat,
    timezone: tenant.timezone,
    // The language of the screen travels with the context, so the money and
    // the dates of the company are written in the language of the person
    // (station 2.7b).
    locale: toAppLocale(await getLocale()) ?? undefined,
    terms: tenant.businessType === 'salon' ? await getSalonTerms() : undefined,
  }

  // Setup page: render minimal layout (no sidebar, navbar, etc.)
  if (isSetupPage) {
    // The cookie of the session lives fifteen minutes, and the renewal of the
    // tab signs it again every five minutes: the session of an open tab never
    // expires, even when nobody touches the screen. The provider does not
    // poll the session endpoint: a poll that fails turns a live session into
    // a session that is not there.
    return (
      <SessionProvider
        session={session}
        refetchInterval={0}
        refetchOnWindowFocus={false}
      >
        <CompanyContextProvider value={companyContext}>
          <SessionValidator scope="company" tenantSlug={slug}>
            <ActivityTracker scope="company" tenantSlug={slug} />
            <ClientProviders>
              <SubdomainUrlCleaner />
              {children}
              <ToastProvider />
            </ClientProviders>
          </SessionValidator>
        </CompanyContextProvider>
      </SessionProvider>
    )
  }

  // The cookie of the session lives fifteen minutes, and the renewal of the
  // tab signs it again every five minutes: the session of an open tab never
  // expires, even when nobody touches the screen. The provider does not poll
  // the session endpoint: a poll that fails turns a live session into a
  // session that is not there.
  return (
    <SessionProvider
        session={session}
        refetchInterval={0}
        refetchOnWindowFocus={false}
      >
      <CompanyContextProvider value={companyContext}>
        <SessionValidator scope="company" tenantSlug={slug}>
          <ActivityTracker scope="company" tenantSlug={slug} />
          <ClientProviders>
            <SubdomainUrlCleaner />
            <AttendanceShell display={children}>
            {POSPAY_PHASE2_ENABLED ? (
              // The phase 2 shell replaces the navbar and the module sidebar.
              <>
                <TenantShell
                  tenantName={tenant.name}
                  userEmail={session.user.email || ''}
                  appVersion={process.env.APP_VERSION}
                  companySlug={slug}
                >
                  {children}
                </TenantShell>
                {/* ToastProvider renders in the ui-sdk top layer above shell panels. */}
                <ToastProvider />
                <ChatHub />
              </>
            ) : (
              <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--page-bg)' }}>
                {/* Navbar: full width, sticky top */}
                <Navbar
                  tenantName={tenant.name}
                  userEmail={session.user.email || ''}
                  appVersion={process.env.APP_VERSION}
                  companySlug={slug}
                />
                {/* Content area: module sidebar + main side by side */}
                <div className="flex flex-1">
                  <ConditionalSidebar companySlug={slug} />
                  <main className="flex-1 min-w-0">
                    <SystemAnnouncement />
                    <TrialBanner companySlug={slug} />
                    <StorageBanner companySlug={slug} />
                    <div className="p-5">
                      {children}
                    </div>
                  </main>
                </div>
                <ToastProvider />
                <ChatHub />
              </div>
            )}
            </AttendanceShell>
          </ClientProviders>
        </SessionValidator>
      </CompanyContextProvider>
    </SessionProvider>
  )
}

