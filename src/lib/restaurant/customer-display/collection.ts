import { NextResponse } from 'next/server'
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import type { CompanySession } from '@/lib/auth'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, requireBranchAccess } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  kitchenOrderItems,
  kitchenOrders,
  posPaymentAttempts,
  restaurantBillParts,
  restaurantCustomerCollectionItems,
  restaurantCustomerCollections,
  restaurantCustomerDisplayReadiness,
  restaurantOrders,
} from '@/lib/db/schema'
import { OPEN_PAYMENT_ATTEMPT_STATES } from '@/lib/pos/payment-attempts'
import { canRoleRecordRestaurantPickup } from '@/lib/pos/restaurant-order-type-access'
import { allowedOrderTypesFor, type RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { historicalBatch, onKitchenScreen } from '@/lib/pos/restaurant-preparation'
import { logActivityTx } from '@/lib/utils/activity-log'
import { permissionUnavailableResponse } from './authority'
import { acceptedPublicOrderNumber, type RestaurantPickupResult, type StaffCollectionState } from './contracts'
import { loadSingleOrderEvidence } from './evidence'
import { computeCoverageDigest, evaluateOrderReadiness, type Coverage, type PreparationOrder } from './projection'
import { ensureLegacyOrderReadiness, syncOrderReadiness } from './readiness'

export type CollectionRefusalCode =
  | 'CUSTOMER_DISPLAY_INVALID_REQUEST'
  | 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED'
  | 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN'
  | 'ORDER_TYPE_NOT_ALLOWED'
  | 'BRANCH_OUT_OF_SCOPE'
  | 'ROW_NOT_FOUND'
  | 'CUSTOMER_DISPLAY_NOT_READY'
  | 'CUSTOMER_DISPLAY_PREPARATION_CHANGED'
  | 'CUSTOMER_DISPLAY_ALREADY_PICKED_UP'
  | 'PAYMENT_VERIFICATION_PENDING'
  | 'CONFLICT'

export class CustomerDisplayCollectionError extends Error {
  constructor(public readonly status: 400 | 403 | 404 | 409, public readonly code: CollectionRefusalCode) {
    super(code)
    this.name = 'CustomerDisplayCollectionError'
  }
}

export function collectionRefusalResponse(status: 400 | 403 | 404 | 409, code: CollectionRefusalCode): NextResponse {
  return NextResponse.json({ status, code, error: code }, { status })
}

export async function requireCurrentPickupAuthority(db: TenantDb, session: CompanySession) {
  const decision = await requireFreshPermission(db, {
    permission: 'takeRestaurantOrders',
    userId: session.user.id,
    accountId: session.user.accountId,
  })
  if (decision.kind === 'refused') {
    if (decision.code === 'PERMISSION_UNREADABLE') {
      return { ok: false as const, response: permissionUnavailableResponse() }
    }
    return { ok: false as const, response: collectionRefusalResponse(403, 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN') }
  }
  if (!canRoleRecordRestaurantPickup(decision.role, true)) {
    return { ok: false as const, response: collectionRefusalResponse(403, 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN') }
  }
  return {
    ok: true as const,
    role: decision.role,
    allowedOrderTypes: allowedOrderTypesFor(decision.role, true),
  }
}

export async function hasPendingPaymentVerification(
  db: Pick<TenantDb, 'select'>,
  tenantId: string,
  branchId: string,
  order: { id: string; pendingOfflineActionId: string | null },
): Promise<boolean> {
  if (order.pendingOfflineActionId !== null) return true

  const [pendingAttempt] = await db.select({ id: posPaymentAttempts.id }).from(posPaymentAttempts).where(and(
    eq(posPaymentAttempts.tenantId, tenantId),
    eq(posPaymentAttempts.branchId, branchId),
    inArray(posPaymentAttempts.state, OPEN_PAYMENT_ATTEMPT_STATES),
    or(
      eq(posPaymentAttempts.restaurantOrderId, order.id),
      and(
        isNull(posPaymentAttempts.restaurantOrderId),
        sql`lower(${posPaymentAttempts.terms} #>> '{sale,restaurantOrderId}') = lower(${order.id})`,
      ),
    ),
  )).limit(1)
  if (pendingAttempt) return true

  const [pendingPart] = await db.select({ id: restaurantBillParts.id }).from(restaurantBillParts).where(and(
    eq(restaurantBillParts.tenantId, tenantId),
    eq(restaurantBillParts.branchId, branchId),
    eq(restaurantBillParts.orderId, order.id),
    isNotNull(restaurantBillParts.pendingAttemptKey),
  )).limit(1)
  return !!pendingPart
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown }
    if (candidate.code === '23505') return true
    current = candidate.cause
  }
  return false
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)

function compareCoverage(left: Coverage, right: Coverage) {
  return compareText(left.kitchenOrderId, right.kitchenOrderId)
    || compareText(left.kitchenOrderItemId, right.kitchenOrderItemId)
    || compareText(left.restaurantOrderItemId, right.restaurantOrderItemId)
}

function hasActiveUncollectedWork(order: PreparationOrder): boolean {
  return order.kitchenOrders.some(batch => {
    const historical = historicalBatch(
      order.status,
      order.orderType,
      batch.batchNo,
      batch.items.some(item => item.submittedQuantity === null && item.legacyBaselineQuantity === null),
    )
    if (!onKitchenScreen({ ...batch, historical })) return false
    return batch.items.some(portion =>
      (portion.remainingQuantity ?? 0) > 0
      && !portion.collected
      && (portion.portionLeftScreenAt ?? null) === null
      && ['pending', 'preparing', 'ready'].includes(portion.status))
  })
}

export async function recordCashierCollection(
  db: TenantDb,
  input: {
    tenantId: string
    branchId: string
    orderId: string
    actorUserId: string
    expectedPreparationRevision: string
    paymentChecked: boolean
  },
): Promise<{ result: RestaurantPickupResult; collectionId: string; kitchenOrderIds: string[] }> {
  const { tenantId, branchId, orderId } = input

  const [order] = await db.select({
    id: restaurantOrders.id,
    branchId: restaurantOrders.branchId,
    orderNo: restaurantOrders.orderNo,
    pendingOfflineActionId: restaurantOrders.pendingOfflineActionId,
  }).from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.branchId, branchId),
    eq(restaurantOrders.id, orderId),
  )).for('update')
  if (!order) throw new CustomerDisplayCollectionError(404, 'ROW_NOT_FOUND')

  const actorScope = await loadBranchScope(db, tenantId, input.actorUserId)
  requireBranchAccess(actorScope, order.branchId)

  const batches = await db.select({ id: kitchenOrders.id }).from(kitchenOrders).where(and(
    eq(kitchenOrders.tenantId, tenantId),
    eq(kitchenOrders.restaurantOrderId, orderId),
  )).orderBy(asc(kitchenOrders.id)).for('update')
  const batchIds = batches.map(batch => batch.id)
  if (batchIds.length > 0) {
    await db.select({ id: kitchenOrderItems.id }).from(kitchenOrderItems).where(and(
      eq(kitchenOrderItems.tenantId, tenantId),
      inArray(kitchenOrderItems.kitchenOrderId, batchIds),
    )).orderBy(asc(kitchenOrderItems.id)).for('update')
  }

  if (input.paymentChecked !== true) {
    throw new CustomerDisplayCollectionError(400, 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED')
  }

  await ensureLegacyOrderReadiness(db, tenantId, branchId, orderId)

  const [readiness] = await db.select({
    preparationRevision: restaurantCustomerDisplayReadiness.preparationRevision,
  }).from(restaurantCustomerDisplayReadiness).where(and(
    eq(restaurantCustomerDisplayReadiness.tenantId, tenantId),
    eq(restaurantCustomerDisplayReadiness.branchId, branchId),
    eq(restaurantCustomerDisplayReadiness.orderId, orderId),
  )).for('update')

  const existingCollections = await db.select({
    id: restaurantCustomerCollections.id,
    coverageDigest: restaurantCustomerCollections.coverageDigest,
  }).from(restaurantCustomerCollections).where(and(
    eq(restaurantCustomerCollections.tenantId, tenantId),
    eq(restaurantCustomerCollections.branchId, branchId),
    eq(restaurantCustomerCollections.orderId, orderId),
  )).orderBy(desc(restaurantCustomerCollections.handedAt), desc(restaurantCustomerCollections.id))

  const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, orderId)
  if (!loaded) throw new CustomerDisplayCollectionError(404, 'ROW_NOT_FOUND')
  const evaluated = evaluateOrderReadiness(loaded.order)

  if (evaluated.state === 'inactive' && existingCollections.length > 0) {
    throw new CustomerDisplayCollectionError(409, 'CUSTOMER_DISPLAY_ALREADY_PICKED_UP')
  }
  if (await hasPendingPaymentVerification(db, tenantId, branchId, {
    id: order.id,
    pendingOfflineActionId: order.pendingOfflineActionId,
  })) {
    throw new CustomerDisplayCollectionError(409, 'PAYMENT_VERIFICATION_PENDING')
  }
  if (evaluated.state !== 'ready') {
    if (readiness && String(readiness.preparationRevision) !== input.expectedPreparationRevision) {
      throw new CustomerDisplayCollectionError(409, 'CUSTOMER_DISPLAY_PREPARATION_CHANGED')
    }
    throw new CustomerDisplayCollectionError(409, 'CUSTOMER_DISPLAY_NOT_READY')
  }
  if (!readiness || String(readiness.preparationRevision) !== input.expectedPreparationRevision) {
    throw new CustomerDisplayCollectionError(409, 'CUSTOMER_DISPLAY_PREPARATION_CHANGED')
  }
  const orderNo = acceptedPublicOrderNumber(order.orderNo)
  if (!orderNo || evaluated.coverage.length === 0) {
    throw new CustomerDisplayCollectionError(409, 'CUSTOMER_DISPLAY_NOT_READY')
  }
  if (existingCollections.some(collection => collection.coverageDigest === evaluated.coverageDigest)) {
    throw new CustomerDisplayCollectionError(409, 'CUSTOMER_DISPLAY_ALREADY_PICKED_UP')
  }

  const coveredKitchenOrderIds = [...new Set(evaluated.coverage.map(entry => entry.kitchenOrderId))]

  let inserted: { id: string; handedAt: Date }
  try {
    const [header] = await db.insert(restaurantCustomerCollections).values({
      tenantId,
      branchId,
      orderId,
      handedBy: input.actorUserId,
      source: 'cashier',
      paymentChecked: true,
      coverageDigest: evaluated.coverageDigest,
      preparationRevision: readiness.preparationRevision,
    }).returning({
      id: restaurantCustomerCollections.id,
      handedAt: restaurantCustomerCollections.handedAt,
    })
    inserted = header
    await db.insert(restaurantCustomerCollectionItems).values(evaluated.coverage.map(entry => ({
      tenantId,
      branchId,
      orderId,
      collectionId: inserted.id,
      kitchenOrderId: entry.kitchenOrderId,
      kitchenOrderItemId: entry.kitchenOrderItemId,
      restaurantOrderItemId: entry.restaurantOrderItemId,
      coveredQuantity: entry.coveredQuantity,
    })))
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new CustomerDisplayCollectionError(409, 'CUSTOMER_DISPLAY_ALREADY_PICKED_UP')
    }
    throw error
  }

  // The batches are locked FOR UPDATE above; bump their timestamps so the KDS
  // differential poll (`updatedSince`) sees `collectedByCashier` immediately.
  if (coveredKitchenOrderIds.length > 0) {
    await db.update(kitchenOrders).set({
      updatedAt: sql`GREATEST(statement_timestamp(), ${kitchenOrders.updatedAt} + interval '1 millisecond')`,
    }).where(and(
      eq(kitchenOrders.tenantId, tenantId),
      eq(kitchenOrders.restaurantOrderId, orderId),
      inArray(kitchenOrders.id, coveredKitchenOrderIds),
    ))
  }

  await syncOrderReadiness(db, tenantId, branchId, orderId)
  await logActivityTx(db, {
    tenantId,
    userId: input.actorUserId,
    action: 'create',
    entityType: 'restaurant_customer_collection',
    entityId: inserted.id,
    createdAt: inserted.handedAt,
    metadata: {
      orderId,
      orderNo,
      branchId,
      source: 'cashier',
      preparationRevision: readiness.preparationRevision,
      coveredAllocations: evaluated.coverage.length,
      paymentChecked: true,
    },
  })

  return {
    result: { pickedUp: true, handedAt: inserted.handedAt.toISOString(), orderNo },
    collectionId: inserted.id,
    kitchenOrderIds: coveredKitchenOrderIds,
  }
}

export async function recordKdsCollectionIfFinal(
  db: TenantDb,
  input: {
    tenantId: string
    branchId: string
    orderId: string
    actorUserId: string
    servedAllocationIds: readonly string[]
  },
): Promise<{ recorded: boolean; collectionId: string | null }> {
  const { tenantId, branchId, orderId } = input
  if (input.servedAllocationIds.length === 0) return { recorded: false, collectionId: null }

  const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, orderId)
  if (!loaded || loaded.order.status === 'cancelled') return { recorded: false, collectionId: null }

  // The guest projection turns `inactive` for withheld orders too, so the
  // final-service gate reads the active kitchen batches directly (AC-094).
  if (hasActiveUncollectedWork(loaded.order)) return { recorded: false, collectionId: null }

  const uncoveredServed: Coverage[] = []
  for (const batch of loaded.order.kitchenOrders) {
    const historical = historicalBatch(
      loaded.order.status,
      loaded.order.orderType,
      batch.batchNo,
      batch.items.some(item => item.submittedQuantity === null && item.legacyBaselineQuantity === null),
    )
    if (historical) continue
    for (const portion of batch.items) {
      if (portion.status !== 'served' || portion.collected) continue
      const coveredQuantity = portion.remainingQuantity ?? 0
      if (coveredQuantity <= 0) continue
      uncoveredServed.push({
        kitchenOrderId: batch.id,
        kitchenOrderItemId: portion.id,
        restaurantOrderItemId: portion.restaurantOrderItemId,
        coveredQuantity,
      })
    }
  }
  uncoveredServed.sort(compareCoverage)
  if (uncoveredServed.length === 0) return { recorded: false, collectionId: null }

  const served = new Set(input.servedAllocationIds)
  if (!uncoveredServed.some(entry => served.has(entry.kitchenOrderItemId))) {
    return { recorded: false, collectionId: null }
  }

  const [readiness] = await db.select({
    preparationRevision: restaurantCustomerDisplayReadiness.preparationRevision,
  }).from(restaurantCustomerDisplayReadiness).where(and(
    eq(restaurantCustomerDisplayReadiness.tenantId, tenantId),
    eq(restaurantCustomerDisplayReadiness.branchId, branchId),
    eq(restaurantCustomerDisplayReadiness.orderId, orderId),
  )).limit(1)
  const preparationRevision = readiness?.preparationRevision ?? 1

  const coverageDigest = computeCoverageDigest('ready', uncoveredServed, [])
  const [existing] = await db.select({ id: restaurantCustomerCollections.id }).from(restaurantCustomerCollections).where(and(
    eq(restaurantCustomerCollections.tenantId, tenantId),
    eq(restaurantCustomerCollections.branchId, branchId),
    eq(restaurantCustomerCollections.orderId, orderId),
    eq(restaurantCustomerCollections.coverageDigest, coverageDigest),
  )).limit(1)
  if (existing) return { recorded: false, collectionId: null }

  const [inserted] = await db.insert(restaurantCustomerCollections).values({
    tenantId,
    branchId,
    orderId,
    handedBy: input.actorUserId,
    source: 'kds',
    paymentChecked: null,
    coverageDigest,
    preparationRevision,
  }).returning({
    id: restaurantCustomerCollections.id,
    handedAt: restaurantCustomerCollections.handedAt,
  })
  await db.insert(restaurantCustomerCollectionItems).values(uncoveredServed.map(entry => ({
    tenantId,
    branchId,
    orderId,
    collectionId: inserted.id,
    kitchenOrderId: entry.kitchenOrderId,
    kitchenOrderItemId: entry.kitchenOrderItemId,
    restaurantOrderItemId: entry.restaurantOrderItemId,
    coveredQuantity: entry.coveredQuantity,
  })))

  await logActivityTx(db, {
    tenantId,
    userId: input.actorUserId,
    action: 'create',
    entityType: 'restaurant_customer_collection',
    entityId: inserted.id,
    createdAt: inserted.handedAt,
    metadata: {
      orderId,
      orderNo: loaded.order.orderNo,
      branchId,
      source: 'kds',
      preparationRevision,
      coveredAllocations: uncoveredServed.length,
    },
  })
  return { recorded: true, collectionId: inserted.id }
}

export async function loadStaffCollectionState(
  db: TenantDb,
  session: CompanySession,
  order: {
    id: string
    tenantId: string
    branchId: string
    orderNo: string | null
    orderType: RestaurantOrderType
    pendingOfflineActionId: string | null
  },
): Promise<{ collection: StaffCollectionState | null; paymentVerificationPending: boolean }> {
  const authority = await requireCurrentPickupAuthority(db, session)
  const canPickup = authority.ok && authority.allowedOrderTypes.includes(order.orderType)
  let restaurantStaff = authority.ok
  if (!restaurantStaff) {
    const manage = await requireFreshPermission(db, {
      permission: 'manageRestaurantOrders',
      userId: session.user.id,
      accountId: session.user.accountId,
    })
    restaurantStaff = manage.kind === 'granted'
  }
  if (!restaurantStaff) {
    const take = await requireFreshPermission(db, {
      permission: 'takeRestaurantOrders',
      userId: session.user.id,
      accountId: session.user.accountId,
    })
    restaurantStaff = take.kind === 'granted'
  }
  if (!canPickup && !restaurantStaff) {
    return { collection: null, paymentVerificationPending: false }
  }

  const loaded = await loadSingleOrderEvidence(db, order.tenantId, order.branchId, order.id)
  const evaluated = loaded ? evaluateOrderReadiness(loaded.order) : null

  const [latestCollection] = await db.select({
    id: restaurantCustomerCollections.id,
    handedAt: restaurantCustomerCollections.handedAt,
  }).from(restaurantCustomerCollections).where(and(
    eq(restaurantCustomerCollections.tenantId, order.tenantId),
    eq(restaurantCustomerCollections.branchId, order.branchId),
    eq(restaurantCustomerCollections.orderId, order.id),
  )).orderBy(desc(restaurantCustomerCollections.handedAt), desc(restaurantCustomerCollections.id)).limit(1)

  const paymentVerificationPending = await hasPendingPaymentVerification(db, order.tenantId, order.branchId, {
    id: order.id,
    pendingOfflineActionId: order.pendingOfflineActionId,
  })

  const isReady = evaluated?.state === 'ready' && evaluated.coverage.length > 0
    && acceptedPublicOrderNumber(order.orderNo) !== undefined
  const readiness = loaded?.order.readiness ?? null
  const preparationRevision = readiness ? String(readiness.preparationRevision) : isReady ? '1' : null
  const collected = !!latestCollection && !!loaded && !hasActiveUncollectedWork(loaded.order)
  const handedAt = collected && latestCollection ? latestCollection.handedAt.toISOString() : null
  const available = canPickup && isReady && !paymentVerificationPending

  return {
    collection: { available, preparationRevision, collected, handedAt },
    paymentVerificationPending,
  }
}
