import { and, eq } from 'drizzle-orm'
import { branches, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { isValidTimeZone } from './timezone'

export async function readBranchTimeZone(
  db: TenantDb,
  tenantId: string,
  branchId: string,
): Promise<string | null> {
  const [branch] = await db
    .select({ timezone: branches.timezone })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)

  return branch?.timezone && isValidTimeZone(branch.timezone) ? branch.timezone : null
}

/**
 * Authoritative time zone of a branch (spec FR-007): a valid branch zone,
 * else a valid tenant zone, else none. Governed delivery availability cannot
 * be established without a valid zone.
 */
export async function readEffectiveBranchTimeZone(
  db: TenantDb,
  tenantId: string,
  branchId: string,
): Promise<string | null> {
  const [row] = await db
    .select({
      branchTimezone: branches.timezone,
      tenantTimezone: tenants.timezone,
    })
    .from(branches)
    .innerJoin(tenants, eq(tenants.id, branches.tenantId))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)

  if (!row) return null
  const branch = typeof row.branchTimezone === 'string' ? row.branchTimezone.trim() : ''
  if (branch && isValidTimeZone(branch)) return branch
  const tenant = typeof row.tenantTimezone === 'string' ? row.tenantTimezone.trim() : ''
  if (tenant && isValidTimeZone(tenant)) return tenant
  return null
}
