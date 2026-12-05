import { db } from '@/lib/db'
import { subscriptions, tenants } from '@/lib/db/schema'
import { desc, eq } from 'drizzle-orm'

/**
 * One company (tenant) row for the super admin company list.
 *
 * `subscriptionStatus` is null when the tenant has no subscription row, which
 * is a normal state: the company exists, its subscription does not.
 */
export interface AdminCompanyRow {
  id: string
  name: string
  slug: string
  tenantStatus: string
  plan: string
  planExpiresAt: Date | null
  createdAt: Date
  subscriptionStatus: string | null
  trialEndsAt: Date | null
  currentPeriodEnd: Date | null
  fileStorageCapOverrideBytes: number | null
}

/**
 * Every tenant on the platform with its subscription.
 *
 * The subscription is a left join because `subscriptions.tenant_id` is unique:
 * a tenant can have no subscription, and never more than one, so the join
 * cannot duplicate a row.
 */
export async function listAdminCompanies(
  database: Pick<typeof db, 'select'> = db,
): Promise<AdminCompanyRow[]> {
  return database
    .select({
      id: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      tenantStatus: tenants.status,
      plan: tenants.plan,
      planExpiresAt: tenants.planExpiresAt,
      createdAt: tenants.createdAt,
      subscriptionStatus: subscriptions.status,
      trialEndsAt: subscriptions.trialEndsAt,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      fileStorageCapOverrideBytes: tenants.fileStorageCapOverrideBytes,
    })
    .from(tenants)
    .leftJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
    .orderBy(desc(tenants.createdAt), tenants.name)
}
