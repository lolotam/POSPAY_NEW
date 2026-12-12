import { and, eq, ne, sql } from 'drizzle-orm'
import { insuranceEstimates, warehouses } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

export class ClaimNumberConflict extends Error {}

export async function assertUniqueClaimNumber(
  db: Pick<TenantDb, 'execute' | 'select'>,
  tenantId: string,
  targetBranchId: string | null,
  claimNumber: string,
  excludeEstimateId?: string,
): Promise<void> {
  // Creation uses this same lock to allocate the tenant's estimate numbers.
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('insurance_estimate_' || ${tenantId}))`)
  const [conflict] = await db.select({
    estimateNo: insuranceEstimates.estimateNo,
    branchId: warehouses.branchId,
  }).from(insuranceEstimates)
    .leftJoin(warehouses, and(
      eq(warehouses.id, insuranceEstimates.warehouseId),
      eq(warehouses.tenantId, tenantId),
    ))
    .where(and(
      eq(insuranceEstimates.tenantId, tenantId),
      eq(insuranceEstimates.estimateType, 'insurance'),
      eq(insuranceEstimates.claimNumber, claimNumber),
      excludeEstimateId ? ne(insuranceEstimates.id, excludeEstimateId) : undefined,
    ))
    .limit(1)

  if (!conflict) return
  throw new ClaimNumberConflict(conflict.branchId === targetBranchId
    ? `An estimate with claim number "${claimNumber}" already exists (${conflict.estimateNo})`
    : 'An estimate with this claim number already exists')
}
