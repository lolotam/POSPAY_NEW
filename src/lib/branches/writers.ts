// The runtime helpers of the operational writers of station 1.8.
//
// The writers do not read a branch id from the request. They name the SOURCE
// of the branch (a stock location, a parent document, the tenant default) and
// the resolver answers with the validated branch. This module keeps that
// pattern short for the writers of dispatch 3 and adds the one check they
// all need: two stamps that disagree are a conflict, never a silent
// re-stamp.
//
// After the contract step of station 1.8 (the NOT NULL migration) every
// stamp exists, so none of these helpers has a fallback for a missing stamp
// any more: a missing stamp is a broken row, not a state the writers have to
// survive.
//
// The resolver locks the rows its answer depends on FOR SHARE, so a stock
// location cannot be moved while the writer decides and writes. No writer
// takes the tenant wide hierarchy lock (spec K2).

import { and, eq } from 'drizzle-orm'
import { warehouses } from '@/lib/db/schema'
import { branchIdOf, resolveBranch } from './operations'
import { HierarchyConflictError } from './errors'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The branch of a stock location, resolved inside the caller's transaction.
 *
 * The stock location is locked FOR SHARE by the resolver, so the branch
 * cannot change between the decision and the write.
 */
export async function branchOfWarehouse(
  tx: TenantDb,
  tenantId: string,
  warehouseId: string
): Promise<string> {
  const resolved = await resolveBranch(
    tx,
    tenantId,
    { kind: 'warehouse', warehouseId }
  )
  return branchIdOf(resolved)
}

/**
 * The branch a stock location sits on RIGHT NOW, without the usability check.
 *
 * The resolver answers the branch of a stock location for a NEW operation,
 * and it refuses a branch that is not active any more. A historical document
 * that is being closed, cancelled or reversed needs a different answer: the
 * branch it was stamped with stays valid even when the branch was
 * deactivated in the meantime (section 2 of the spec), so this helper only
 * reads the stamp and compares it.
 *
 * The stock location is locked FOR SHARE, so it cannot move between the
 * read and the write of the caller.
 */
export async function currentBranchOfWarehouse(
  tx: TenantDb,
  tenantId: string,
  warehouseId: string
): Promise<string> {
  const rows = await tx
    .select({ id: warehouses.id, branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)))
    .limit(1)
    .for('share')
  const warehouse = rows[0]
  if (!warehouse) {
    throw new HierarchyConflictError(
      'WAREHOUSE_NOT_FOUND',
      'This stock location does not belong to this company.'
    )
  }
  return warehouse.branchId
}

/**
 * The default branch of the company, resolved inside the caller's
 * transaction. It is the answer of the last resort, so the writers only use
 * it when no named source exists.
 */
export async function branchOfDefault(
  tx: TenantDb,
  tenantId: string
): Promise<string> {
  const resolved = await resolveBranch(tx, tenantId, { kind: 'default' })
  return branchIdOf(resolved)
}

/**
 * Two stamps have to agree.
 *
 * Every stamp exists after the contract step, so two different stamps are a
 * contradiction, and that is reported as a conflict before anything is
 * written. There is no missing stamp any more that could be tolerated.
 */
export function assertStampsAgree(
  first: string,
  second: string,
  message: string
): void {
  if (first !== second) {
    throw new HierarchyConflictError('BRANCH_MISMATCH', message)
  }
}
