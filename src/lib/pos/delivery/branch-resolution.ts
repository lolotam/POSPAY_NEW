/**
 * Branch resolution shared by the delivery quotation and ordering-area routes
 * (plan §8.3; T038).
 *
 * The branch comes from the stored order when one is named, then from the
 * opening the actor named, then from the open shift of the actor, then from
 * the permitted default branch. An explicit branch id is honoured only after
 * the branch scope check accepts it. Every result is checked against the
 * scope of the session before the caller reads or quotes the branch.
 */
import { and, eq } from 'drizzle-orm'
import { posOpeningEntries, restaurantOrders } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { branchIdOf, findOpenShiftOfCashier, resolveBranch } from '@/lib/branches/operations'
import {
  requireBranchAccess,
  visibleRow,
  type BranchScope,
} from '@/lib/branches/scope'
import { refuse, type Bill } from '@/lib/pos/restaurant-bill'

export interface ResolveDeliveryBranchInput {
  tenantId: string
  userId: string
  scope: BranchScope
  orderId?: string | null
  branchId?: string | null
  posOpeningEntryId?: string | null
}

export interface ResolvedDeliveryBranch {
  branchId: string
  order: Bill | null
}

export async function resolveDeliveryOrderBranch(
  db: TenantDb,
  input: ResolveDeliveryBranchInput,
): Promise<ResolvedDeliveryBranch> {
  const { tenantId, userId, scope } = input

  if (input.orderId) {
    const [row] = await db
      .select()
      .from(restaurantOrders)
      .where(
        and(
          eq(restaurantOrders.tenantId, tenantId),
          eq(restaurantOrders.id, input.orderId),
        ),
      )
      .limit(1)
    const order = visibleRow(scope, row)
    if (!order) refuse('Restaurant order not found', 404)
    requireBranchAccess(scope, order.branchId)
    if (input.branchId && input.branchId !== order.branchId) {
      refuse('Order has changed', 409, 'CONFLICT')
    }
    return { branchId: order.branchId, order }
  }

  if (input.posOpeningEntryId) {
    const [opening] = await db
      .select({ id: posOpeningEntries.id })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.tenantId, tenantId),
          eq(posOpeningEntries.id, input.posOpeningEntryId),
        ),
      )
    if (!opening) refuse('Opening not found', 404)
    const resolved = await resolveBranch(db, tenantId, {
      kind: 'shift',
      openingEntryId: input.posOpeningEntryId,
      actorUserId: userId,
    })
    const branchId = branchIdOf(resolved)
    requireBranchAccess(scope, branchId)
    return { branchId, order: null }
  }

  if (input.branchId) {
    requireBranchAccess(scope, input.branchId)
    return { branchId: input.branchId, order: null }
  }

  const actorOpenShift = await findOpenShiftOfCashier(
    db,
    tenantId,
    userId,
    undefined,
    'share',
  )
  const resolved = actorOpenShift
    ? await resolveBranch(db, tenantId, {
        kind: 'shift',
        openingEntryId: actorOpenShift.id,
        actorUserId: userId,
      })
    : await resolveBranch(db, tenantId, { kind: 'default' })
  const branchId = branchIdOf(resolved)
  requireBranchAccess(scope, branchId)
  return { branchId, order: null }
}
