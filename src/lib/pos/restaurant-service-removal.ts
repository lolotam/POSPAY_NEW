import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import { posOfflineActions, posPaymentAttempts, restaurantBillParts, restaurantOrders, sales, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { branchFilter, requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { compareMoney, subMoney, toDbAmount } from '@/lib/money'
import { logActivityTx } from '@/lib/utils/activity-log'
import { canChangeTableBillAmount, lockTableBillWrites } from './open-table-bills'
import { nextBillVersion, priceBill, refuse } from './restaurant-bill'
import { formatServicePercentage } from './restaurant-service-charge'
import { billEvidenceDigest, billEvidenceFromOrder } from './offline/service-evidence'

/** Offline provenance recorded with an accepted removal (plan section 1.7). */
export interface ServiceRemovalOrigin {
  actionId: string
  deviceId: string
  capturedAt: string
}

/** Verified offline evidence compared against the locked recomputation. */
export interface ServiceRemovalExpected {
  removedAmount: string
  currency: string
  serviceBase: string
  serviceRateBps: number
  policyRevision: string
  beforeTotal: string
  afterTotal: string
}

export interface RemoveServiceChargeInput {
  tenantId: string
  /** The verified original operator, also for offline replay. */
  actorId: string
  orderId: string
  scope: BranchScope
  expectedUpdatedAt: string
  /** Trimmed mandatory reason (1..500 characters). */
  reason: string
  mode?: 'online' | 'offline'
  origin?: ServiceRemovalOrigin
  expected?: ServiceRemovalExpected
  /** Existing restaurant order access of the stored order type. */
  assertOrderAccess?: (orderType: string) => void
  /** Canonical bill evidence digest captured offline (plan 6.1/6.5). */
  billEvidenceDigest?: string
  /** Offline command scope: the bill must belong to the device branch and client order. */
  expectedBranchId?: string
  expectedClientOrderId?: string
}

export interface ServiceRemovalResponse {
  id: string
  updatedAt: string
  serviceCharge: {
    percentage: string
    base: string
    amount: string
    removed: true
    removalId: string
  }
  total: string
}

export interface ServiceRemovalOutcome {
  branchId: string
  orderId: string
  orderNo: string
  result: ServiceRemovalResponse
  removedAmount: string
  beforeTotal: string
  afterTotal: string
  policyRevision: string | null
  currency: string
}

/** Server-only context from reconcileLate after locking the closed shift, branch and bill. */
export interface LateRemovalLocks {
  db: TenantDb
  tenantId: string
  branchId: string
  orderId: string
}

/**
 * The one locked financial transition of a full service-charge removal.
 *
 * Transport authentication, queue reservation and response formatting stay
 * outside; the locked eligibility classification, recalculation, persistence
 * and the transactional successful activity live here, shared by the online
 * command and the verified offline replay of Phase 9.
 */
export async function removeServiceCharge(
  db: TenantDb,
  input: RemoveServiceChargeInput,
  lateLocks?: LateRemovalLocks,
): Promise<ServiceRemovalOutcome> {
  const { tenantId, orderId, scope } = input

  // Resolve the branch first for the lock order of the open table bills.
  const [target] = await db.select({ branchId: restaurantOrders.branchId }).from(restaurantOrders)
    .where(and(
      eq(restaurantOrders.tenantId, tenantId),
      eq(restaurantOrders.id, orderId),
      branchFilter(scope, restaurantOrders.branchId),
    ))
  if (!target) refuse('Restaurant order not found', 404)
  requireBranchAccess(scope, target.branchId)
  if (input.expectedBranchId && target.branchId !== input.expectedBranchId) {
    refuse('Restaurant order not found', 404)
  }

  if (lateLocks) {
    // Never acquire an open shift (slot 1) after the branch and order (slots 2 and 4).
    if (input.mode !== 'offline' || lateLocks.db !== db || lateLocks.tenantId !== tenantId ||
        lateLocks.branchId !== target.branchId || lateLocks.orderId !== orderId) {
      refuse('Shift closed', 409)
    }
  } else {
    const shifts = await lockTableBillWrites(db, tenantId, target.branchId)
    if (!canChangeTableBillAmount(shifts)) refuse('Shift closed', 409)
  }

  const [order] = await db.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.branchId, target.branchId),
    eq(restaurantOrders.id, orderId),
  )).for('update')
  if (!order) refuse('Restaurant order not found', 404)
  requireBranchAccess(scope, order.branchId)
  if (input.expectedClientOrderId && (order.clientOrderId ?? order.id) !== input.expectedClientOrderId) {
    refuse('Restaurant order not found', 404)
  }
  input.assertOrderAccess?.(order.orderType)

  // 4. Classify issued or collected state, protected payment, closed state
  // and an active unpaid split, in the precedence of the specification.
  const [sale] = await db.select({ id: sales.id }).from(sales).where(and(
    eq(sales.tenantId, tenantId),
    eq(sales.branchId, order.branchId),
    eq(sales.restaurantOrderId, order.id),
    eq(sales.isReturn, false),
    ne(sales.status, 'void'),
  )).limit(1)
  if (sale || order.saleId) {
    refuse('Payment or invoicing has started. Removal cannot be applied.', 409, 'SERVICE_CHARGE_PAYMENT_STARTED')
  }

  if (order.pendingOfflineActionId) {
    // A dependent payment of the same offline chain that was reserved before
    // this removal is not independent protection; a pre-existing attempt is.
    let ownDependent = false
    if (input.mode === 'offline' && input.origin?.actionId) {
      if (order.pendingOfflineActionId === input.origin.actionId) {
        ownDependent = true
      } else {
        const [pending] = await db.select({ clientOrderId: posOfflineActions.clientOrderId, dependsOn: posOfflineActions.dependsOn })
          .from(posOfflineActions).where(and(
            eq(posOfflineActions.tenantId, tenantId),
            eq(posOfflineActions.id, order.pendingOfflineActionId),
          )).limit(1)
        ownDependent = !!pending && pending.clientOrderId === (order.clientOrderId ?? order.id) &&
          Array.isArray(pending.dependsOn) && pending.dependsOn.includes(input.origin.actionId)
      }
    }
    if (!ownDependent) refuse('PAYMENT_VERIFICATION_PENDING', 409, 'PAYMENT_VERIFICATION_PENDING')
  }
  const [attempt] = await db.select({ id: posPaymentAttempts.id }).from(posPaymentAttempts).where(and(
    eq(posPaymentAttempts.tenantId, tenantId),
    eq(posPaymentAttempts.branchId, order.branchId),
    eq(posPaymentAttempts.restaurantOrderId, order.id),
    inArray(posPaymentAttempts.state, ['pending', 'review', 'approved']),
  )).limit(1)
  if (attempt) refuse('PAYMENT_VERIFICATION_PENDING', 409, 'PAYMENT_VERIFICATION_PENDING')
  const [protectedPart] = await db.select({ id: restaurantBillParts.id }).from(restaurantBillParts).where(and(
    eq(restaurantBillParts.tenantId, tenantId),
    eq(restaurantBillParts.orderId, order.id),
    isNotNull(restaurantBillParts.pendingAttemptKey),
  )).limit(1)
  if (protectedPart) refuse('PAYMENT_VERIFICATION_PENDING', 409, 'PAYMENT_VERIFICATION_PENDING')

  if (order.status !== 'open') {
    refuse('The bill is no longer open for removal.', 409, 'SERVICE_CHARGE_BILL_CLOSED')
  }
  if (order.splitMode) {
    refuse('Undo the unpaid split before removing the service charge.', 409, 'SERVICE_CHARGE_SPLIT_ACTIVE')
  }

  // 5. Previous accepted removal and stored business/order eligibility.
  if (order.serviceRemovedAt !== null || order.serviceRemovalId !== null || order.serviceRemovedAmount !== null) {
    refuse('Service charge was already removed from this bill.', 409, 'SERVICE_CHARGE_ALREADY_REMOVED')
  }
  const [tenant] = await db.select({ businessType: tenants.businessType }).from(tenants)
    .where(eq(tenants.id, tenantId))
  if (!tenant || tenant.businessType !== 'restaurant' || order.orderType !== 'dine_in') {
    refuse('Service charge is not available for this order.', 400, 'SERVICE_CHARGE_INELIGIBLE')
  }

  // 6. Expected bill version.
  if (order.updatedAt.getTime() !== Date.parse(input.expectedUpdatedAt)) {
    if (input.mode === 'offline') {
      refuse('The bill changed on another device.', 409, 'SERVICE_CHARGE_BILL_CHANGED')
    }
    refuse('Order has changed', 409, 'CONFLICT')
  }

  // 7. Positive effective service at the accepted policy.
  const priced = await priceBill(db, order)
  if (!priced.service.available) {
    refuse('No service charge is applied to this bill.', 409, 'SERVICE_CHARGE_NOT_APPLIED')
  }
  if (!priced.service.eligible) {
    refuse('Service charge is not available for this order.', 400, 'SERVICE_CHARGE_INELIGIBLE')
  }
  const currency = priced.currency
  if (compareMoney(priced.service.amount, '0', currency) <= 0) {
    refuse('No service charge is applied to this bill.', 409, 'SERVICE_CHARGE_NOT_APPLIED')
  }

  const removedAmount = priced.service.amount
  const beforeTotal = priced.header.total
  const afterTotal = subMoney(beforeTotal, removedAmount, currency)

  if (input.billEvidenceDigest) {
    const currentDigest = await billEvidenceDigest(billEvidenceFromOrder(order, priced))
    if (currentDigest !== input.billEvidenceDigest) {
      refuse('The saved removal evidence could not be verified.', 409, 'SERVICE_CHARGE_MISMATCH')
    }
  }

  if (input.expected) {
    const expected = input.expected
    const mismatch = expected.currency !== currency ||
      compareMoney(expected.removedAmount, removedAmount, currency) !== 0 ||
      compareMoney(expected.serviceBase, priced.service.base, currency) !== 0 ||
      expected.serviceRateBps !== (priced.service.rateBps ?? 0) ||
      (priced.service.policyRevision !== null && expected.policyRevision !== String(priced.service.policyRevision)) ||
      compareMoney(expected.beforeTotal, beforeTotal, currency) !== 0 ||
      compareMoney(expected.afterTotal, afterTotal, currency) !== 0
    if (mismatch) refuse('The saved removal amount could not be verified.', 409, 'SERVICE_CHARGE_MISMATCH')
  }

  // 8. Persist the accepted removal identity, immutability evidence, zero
  // effective service and the revised total in one versioned write.
  const stored = (text: string) => toDbAmount(text, currency, { integerDigits: 11 })
  const now = new Date()
  const removalId = crypto.randomUUID()
  const policyRevision = priced.service.policyRevision !== null ? String(priced.service.policyRevision) : null
  const [saved] = await db.update(restaurantOrders).set({
    serviceAmount: stored('0'),
    serviceRemovedAt: now,
    serviceRemovedAmount: stored(removedAmount),
    serviceRemovalId: removalId,
    total: stored(afterTotal),
    updatedAt: nextBillVersion,
  }).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.branchId, order.branchId),
    eq(restaurantOrders.id, order.id),
  )).returning({ updatedAt: restaurantOrders.updatedAt, total: restaurantOrders.total })
  if (!saved) refuse('Restaurant order not found', 404)

  // The successful activity belongs to the transaction: its failure rolls the
  // removal back.
  await logActivityTx(db, {
    tenantId,
    userId: input.actorId,
    action: 'update',
    entityType: 'restaurant_order',
    entityId: order.id,
    entityName: order.orderNo,
    description: `Removed service charge of ${removedAmount} from ${order.orderNo}`,
    metadata: {
      event: 'service_charge_removed',
      removalId,
      branchId: order.branchId,
      currency,
      removedAmount,
      reason: input.reason,
      beforeTotal,
      afterTotal,
      policyRevision,
      ...(input.origin ? {
        origin: 'offline',
        offlineActionId: input.origin.actionId,
        deviceId: input.origin.deviceId,
        capturedAt: input.origin.capturedAt,
      } : {}),
    },
  })

  const result: ServiceRemovalResponse = {
    id: order.id,
    updatedAt: saved.updatedAt.toISOString(),
    serviceCharge: {
      percentage: formatServicePercentage(priced.service.rateBps ?? 0),
      base: stored(priced.service.base),
      amount: stored('0'),
      removed: true,
      removalId,
    },
    total: saved.total,
  }

  return {
    branchId: order.branchId,
    orderId: order.id,
    orderNo: order.orderNo,
    result,
    removedAmount,
    beforeTotal,
    afterTotal,
    policyRevision,
    currency,
  }
}
