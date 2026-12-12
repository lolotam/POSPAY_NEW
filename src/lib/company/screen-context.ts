/**
 * The screen context of a company (station 2.7).
 *
 * The layout of a company reads two things: the row of the tenant and the
 * row of the person in that company. Both reads are bound to the tenant of
 * the session, so a request of one company can never see the settings of
 * another one, whatever slug it carries.
 *
 * The reads run inside the tenant transaction of that tenant, so the row
 * level security of the database is a second wall and not the only one.
 */

import { and, eq } from 'drizzle-orm'
import { withTenant } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import { tenants, users } from '@/lib/db/schema'

/** The row of the tenant, as the layout of a company needs it. */
export interface CompanyTenantRow {
  id: string
  name: string
  slug: string
  businessType: string
  currency: string
  /** The date pattern as it is stored: an empty or unknown value is not a choice (D4). */
  dateFormat: string
  /** The clock as it is stored: an empty or unknown value is not a choice (D4). */
  timeFormat: string
  timezone: string
  status: typeof tenants.$inferSelect['status']
  setupCompletedAt: Date | null
}

/** The row of the person in the company. */
export interface CompanyMembershipRow {
  id: string
  role: typeof users.$inferSelect['role']
}

/**
 * The tenant of the session, when it is the company of the slug.
 *
 * The slug alone is not enough: the tenant of the session and the slug of
 * the address have to be the same company. The row is null when they are
 * not, and the caller decides what to do about it.
 */
export async function loadCompanyTenant(params: {
  tenantId: string
  slug: string
}): Promise<CompanyTenantRow | null> {
  const { tenantId, slug } = params

  return withTenant(
    systemTenant(tenantId, 'the company layout reads the tenant of the session'),
    async (tdb) => {
      const [row] = await tdb
        .select({
          id: tenants.id,
          name: tenants.name,
          slug: tenants.slug,
          businessType: tenants.businessType,
          currency: tenants.currency,
          dateFormat: tenants.dateFormat,
          timeFormat: tenants.timeFormat,
          timezone: tenants.timezone,
          status: tenants.status,
          setupCompletedAt: tenants.setupCompletedAt,
        })
        .from(tenants)
        .where(and(eq(tenants.id, tenantId), eq(tenants.slug, slug)))
        .limit(1)

      return row ?? null
    },
  )
}

/**
 * The person of the session, when they are an active member of the company.
 *
 * The tenant of the row is stated in the query, and not left to the row
 * level security of the database alone.
 */
export async function loadCompanyMembership(params: {
  tenantId: string
  userId: string
}): Promise<CompanyMembershipRow | null> {
  const { tenantId, userId } = params

  return withTenant(
    systemTenant(tenantId, 'the company layout reads the membership of the person'),
    async (tdb) => {
      const [row] = await tdb
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(
          and(
            eq(users.tenantId, tenantId),
            eq(users.id, userId),
            eq(users.isActive, true),
          ),
        )
        .limit(1)

      return row ?? null
    },
  )
}
