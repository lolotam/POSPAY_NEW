import { and, eq } from 'drizzle-orm'
import { insuranceEstimates, insuranceEstimateItems } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The lock order of the writers of an estimate (spec 007, review round 1,
 * R1-05).
 *
 * Every writer of an estimate follows one order:
 *
 * 1. the estimate is locked FOR UPDATE at its first read, with the tenant of
 *    the request in the predicate of the read;
 * 2. its lines are read after that lock, inside the same transaction, with
 *    the tenant of the request and the estimate itself in the predicate of
 *    the read;
 * 3. only then are the relationships of the operation validated and the
 *    lines written.
 *
 * The order is the same in every writer, so two operations that touch the
 * same estimate meet on the same lock in the same order: the estimate first,
 * its lines afterwards. A writer that read the estimate without a lock, and
 * its lines with one, could write a snapshot of a state that another
 * transaction had already replaced.
 *
 * The reads carry the tenant of the request in their predicate, so a row of
 * another tenant is never read through the row level security alone
 * (Constitution, rule I).
 */

/** The row of an estimate, as it is locked. */
export type LockedEstimate = typeof insuranceEstimates.$inferSelect

/** A line of an estimate, as it is read. */
export type EstimateLine = typeof insuranceEstimateItems.$inferSelect

/**
 * The estimate of the request, locked for update at its first read.
 *
 * The read carries the tenant of the request, so the row of another tenant
 * is never returned, and the lock is the final one: the writer updates this
 * row later in the same transaction.
 *
 * @returns The locked row, or undefined when the estimate does not exist
 */
export async function lockEstimateForUpdate(
  db: TenantDb,
  estimateId: string,
  tenantId: string,
): Promise<LockedEstimate | undefined> {
  const [row] = await db
    .select()
    .from(insuranceEstimates)
    .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, tenantId)))
    .for('update')
  return row
}

/**
 * The lines of the estimate, read after the estimate was locked.
 *
 * The read carries the tenant of the request and the estimate itself, so a
 * line of another estimate or of another tenant is never part of the set.
 *
 * @returns The lines of the estimate, in the order of their sort order
 */
export async function readEstimateLines(
  db: TenantDb,
  estimateId: string,
  tenantId: string,
  lockForUpdate = false,
): Promise<EstimateLine[]> {
  const query = db
    .select()
    .from(insuranceEstimateItems)
    .where(
      and(
        eq(insuranceEstimateItems.estimateId, estimateId),
        eq(insuranceEstimateItems.tenantId, tenantId),
      ),
    )
  return lockForUpdate
    ? query.orderBy(insuranceEstimateItems.id).for('update')
    : query.orderBy(insuranceEstimateItems.sortOrder)
}
