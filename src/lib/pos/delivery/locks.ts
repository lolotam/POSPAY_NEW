/**
 * Slot 2b of the global lock order: the branch delivery policy row.
 *
 * Acceptance acquires the policy row FOR SHARE; configuration writers acquire
 * it FOR UPDATE. A missing row cannot be locked, so the scoped parent branches
 * row is locked in the same mode and the policy is read again after the parent
 * lock is held. When both rows are needed the parent is always taken before
 * the newly observed policy. The policy row stays after deactivation, so the
 * slot keeps one stable lock target.
 */
import { and, eq } from 'drizzle-orm'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { branches, restaurantDeliveryPolicies } from '@/lib/db/schema'
import type * as schema from '@/lib/db/schema'

export type DeliveryPolicyLockMode = 'share' | 'update'

export type DeliveryPolicyRow = typeof restaurantDeliveryPolicies.$inferSelect

export interface DeliveryPolicyLockResult {
  /** The locked policy row, or null while the branch has no policy yet. */
  policy: DeliveryPolicyRow | null
  /** False when the scoped branch itself does not exist. */
  branchFound: boolean
  /** True when the parent branches row was locked as the fallback. */
  parentLocked: boolean
  mode: DeliveryPolicyLockMode
}

/**
 * Acquire the slot 2b lock for one branch and return the authoritative policy.
 *
 * Never reverse the order: the policy row is attempted first; only when it is
 * absent is the parent branch row locked; the policy is re-read after the
 * parent lock. The caller holds the lock until the transaction completes.
 */
export async function lockDeliveryPolicy<TQueryResult extends PgQueryResultHKT>(
  db: PgDatabase<TQueryResult, typeof schema>,
  tenantId: string,
  branchId: string,
  mode: DeliveryPolicyLockMode,
): Promise<DeliveryPolicyLockResult> {
  const lockMode = mode === 'share' ? 'share' : 'update'
  const policyQuery = () =>
    db
      .select()
      .from(restaurantDeliveryPolicies)
      .where(
        and(
          eq(restaurantDeliveryPolicies.tenantId, tenantId),
          eq(restaurantDeliveryPolicies.branchId, branchId),
        ),
      )
      .for(lockMode)

  const [existing] = await policyQuery()
  if (existing) {
    return { policy: existing, branchFound: true, parentLocked: false, mode }
  }

  const [branch] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .for(lockMode)
  if (!branch) {
    return { policy: null, branchFound: false, parentLocked: false, mode }
  }

  const [policy] = await policyQuery()
  return { policy: policy ?? null, branchFound: true, parentLocked: true, mode }
}
