// The runtime helpers of the operational writers of station 1.8.
//
// The writers do not read a branch id from the request. They name the SOURCE
// of the branch (a stock location, a parent document, the tenant default) and
// the resolver answers with the validated branch. This module keeps that
// pattern short for the writers of dispatch 3 and adds the one check they
// all need: two stamps that disagree are a conflict, never a silent
// re-stamp.
//
// The resolver locks the rows its answer depends on FOR SHARE, so a stock
// location cannot be moved while the writer decides and writes. No writer
// takes the tenant wide hierarchy lock (spec K2).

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
): Promise<string | null> {
  const resolved = await resolveBranch(
    tx,
    tenantId,
    { kind: 'warehouse', warehouseId },
    { allowLegacyCompany: true }
  )
  return branchIdOf(resolved)
}

/**
 * The default branch of the company, resolved inside the caller's
 * transaction. It is the answer of the last resort, so the writers only use
 * it when no named source exists.
 */
export async function branchOfDefault(
  tx: TenantDb,
  tenantId: string
): Promise<string | null> {
  const resolved = await resolveBranch(
    tx,
    tenantId,
    { kind: 'default' },
    { allowLegacyCompany: true }
  )
  return branchIdOf(resolved)
}

/**
 * Two stamps have to agree.
 *
 * A missing stamp is not a contradiction: it is a row of a company whose
 * branch history is not complete yet, and the backfill of the expansion
 * release fills it. Two DIFFERENT stamps are a contradiction, and that is
 * reported as a conflict before anything is written.
 */
export function assertStampsAgree(
  first: string | null,
  second: string | null,
  message: string
): void {
  if (first !== null && second !== null && first !== second) {
    throw new HierarchyConflictError('BRANCH_MISMATCH', message)
  }
}

/**
 * The stamp to write: the stamp of the document when it has one, otherwise
 * the stamp of the row the operation really happens on.
 */
export function stampFor(
  documentStamp: string | null,
  operationStamp: string | null
): string | null {
  return documentStamp ?? operationStamp
}
