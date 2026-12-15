import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { loadCompanyTenant } from './screen-context'

export async function requireCompanySession(slug: string) {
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
  return { session, tenant }
}
