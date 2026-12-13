import { and, eq } from 'drizzle-orm'
import { branches } from '@/lib/db/schema'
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
