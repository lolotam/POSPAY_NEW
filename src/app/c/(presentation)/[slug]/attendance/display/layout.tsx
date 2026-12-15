import { redirect } from 'next/navigation'
import { SessionProvider } from 'next-auth/react'
import { SessionValidator } from '@/components/auth/SessionValidator'
import { ActivityTracker } from '@/components/auth/ActivityTracker'
import { AppIntlProvider } from '@/components/i18n/AppIntlProvider'
import { SubdomainUrlCleaner } from '@/components/layout/SubdomainUrlCleaner'
import { requireCompanySession } from '@/lib/company/require-company-session'
import { loadCompanyMembership } from '@/lib/company/screen-context'

export default async function DisplayLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const { session, tenant } = await requireCompanySession(slug)
  if (tenant.status === 'locked') redirect(`/c/${slug}/locked`)
  if (tenant.status !== 'active') redirect('/account?error=suspended')
  const member = await loadCompanyMembership({ tenantId: tenant.id, userId: session.user.id })
  if (!member) redirect(`/c/${slug}/login`)
  if (!tenant.setupCompletedAt) redirect(`/c/${slug}/setup`)

  return <AppIntlProvider>
    <SessionProvider session={session} refetchInterval={0} refetchOnWindowFocus={false}>
      <SessionValidator scope="company" tenantSlug={slug}>
        <ActivityTracker scope="company" tenantSlug={slug} />
        <SubdomainUrlCleaner />
        {children}
      </SessionValidator>
    </SessionProvider>
  </AppIntlProvider>
}
