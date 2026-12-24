/**
 * Transactional delivery acceptance (spec FR-023, FR-024; plan §8.5; T039).
 *
 * Acceptance commits the authoritative destination, price and evidence of a
 * server draft in one transaction and in the global lock order: the branch
 * delivery policy row is acquired FOR SHARE at slot 2b (or its parent branch
 * row while no policy row exists), before the order row at slot 4.
 *
 * Manual acceptance carries the explicit manual charge and no fabricated
 * tariff, coverage or calendar evidence. The audit row records the commercial
 * decision without the destination address, phone or notes.
 */
import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import type { CompanySession } from '@/lib/auth'
import { restaurantOrders } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { BranchScope } from '@/lib/branches/scope'
import { visibleRow } from '@/lib/branches/scope'
import { AbortWrite } from '@/lib/idempotency'
import {
  assertUnpaid,
  lockBill,
  nextBillVersion,
  priceBill,
  refuse,
  type Bill,
} from '@/lib/pos/restaurant-bill'
import { freshDeliveryOverrideAuthority } from './access'
import { recordDeliveryAcceptanceAudit } from './audit'
import { deliveryBasketDigest } from './basket'
import { deliveryFeesMatch, normalizeDeliveryAmount } from './calc'
import {
  applyDeliveryException,
  evaluateDeliveryQuotation,
  loadDeliveryDecisionSource,
  type DeliveryDecisionPolicy,
} from './decision'
import { lockDeliveryPolicy } from './locks'
import { loadDeliveryBranchContext } from './policy'
import type {
  DeliveryAcceptedTerms,
  DeliveryDecisionEvidence,
  DeliveryExceptionRequest,
  DeliveryQuotation,
  DeliveryTimeIntervalEvidence,
} from './types'

/** The destination supplied to confirmation. Fields may be absent in manual mode. */
export interface DeliveryAcceptanceDestination {
  areaId?: string | null
  areaName?: string | null
  address?: string | null
  phone?: string | null
  notes?: string | null
}

export interface AcceptDraftDeliveryInput {
  tenantId: string
  actorUserId: string
  scope: BranchScope
  orderId: string
  expectedUpdatedAt: string
  destination: DeliveryAcceptanceDestination | null
  quotationFingerprint: string
  reviewedDeliveryFee: string
  basketDigest?: string | null
  session?: CompanySession
  exception?: DeliveryExceptionRequest
  now?: Date
}

export interface AcceptDraftDeliveryResult {
  order: Bill
  quotation: DeliveryQuotation
  decisionRevision: number
  currency: string
}

export type DeliveryTermsProjection = Omit<DeliveryAcceptedTerms, 'address' | 'phone'> & {
  address: string | null
  phone: string | null
}

function trimmedOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function abortJson(body: Record<string, unknown>, status: number): never {
  throw new AbortWrite(NextResponse.json(body, { status }))
}

function safeNormalizeFee(value: string, currency: string): string {
  try {
    return normalizeDeliveryAmount(value, currency, 'reviewed fee')
  } catch {
    return value
  }
}

/**
 * The safe accepted-terms projection returned by order reads and mutations.
 * Drafts, unclassified and historical rows carry no accepted terms here.
 */
export function deliveryTermsProjection(
  order: Bill,
  currency: string,
): DeliveryTermsProjection | null {
  if (order.orderType !== 'delivery') return null
  const state = order.deliveryPolicyState
  if (state !== 'accepted' && state !== 'manual') return null

  const acceptedAt = order.deliveryAcceptedAt?.toISOString() ?? new Date(0).toISOString()

  if (state === 'manual') {
    return {
      state: 'manual',
      policyMode: 'manual',
      acceptedAt,
      timeZone: null,
      areaId: null,
      areaNameAr: null,
      areaNameEn: null,
      uncoveredDestination: null,
      address: order.deliveryAddress,
      phone: order.deliveryPhone,
      notes: order.deliveryNotes,
      policyRevision: null,
      interval: null,
      eligibleAmount: null,
      minimumOrder: null,
      shortfall: null,
      baseFee: null,
      freeDeliveryFrom: null,
      ordinaryFee: null,
      deliveryFee: order.deliveryFee ?? '0',
      amountDue: null,
      currency,
      decisionRevision: order.deliveryDecisionRevision,
      quoteFingerprint: null,
      exceptions: [],
    }
  }

  const decision = order.deliveryDecision
  return {
    state: 'accepted',
    policyMode: 'governed',
    acceptedAt,
    timeZone: decision?.timeZone ?? null,
    areaId: order.deliveryAreaId,
    areaNameAr: decision?.areaNameAr ?? null,
    areaNameEn: decision?.areaNameEn ?? null,
    uncoveredDestination: decision?.uncoveredDestination ?? null,
    address: order.deliveryAddress,
    phone: order.deliveryPhone,
    notes: order.deliveryNotes,
    policyRevision: order.deliveryPolicyRevision,
    interval: decision?.interval ?? null,
    eligibleAmount: order.deliveryEligibleAmount,
    minimumOrder: order.deliveryMinimumOrder,
    shortfall: decision?.shortfall ?? null,
    baseFee: order.deliveryBaseFee,
    freeDeliveryFrom: order.deliveryFreeFrom,
    ordinaryFee: order.deliveryOrdinaryFee,
    deliveryFee: order.deliveryFee ?? '0',
    amountDue: decision?.amountDue ?? null,
    currency,
    decisionRevision: order.deliveryDecisionRevision,
    quoteFingerprint: decision?.quoteFingerprint ?? null,
    exceptions: decision?.exceptions ?? [],
  }
}

/**
 * Ordinary order responses carry no internal evidence: the JSONB draft
 * confirmation is transactional state of the delivery decision, never a field
 * for the client.
 */
export function omitInternalDeliveryEvidence<T extends { deliveryDraftConfirmation?: unknown }>(
  order: T,
): Omit<T, 'deliveryDraftConfirmation'> {
  const { deliveryDraftConfirmation, ...publicOrder } = order
  void deliveryDraftConfirmation
  return publicOrder
}

function changedQuotationBody(input: {
  quotation: DeliveryQuotation
  currency: string
  previousFingerprint: string
  reviewedDeliveryFee: string
}): Record<string, unknown> {
  return {
    error: 'Delivery quotation has changed',
    code: 'DELIVERY_QUOTE_CHANGED',
    previousFingerprint: input.previousFingerprint,
    previousDeliveryFee: safeNormalizeFee(input.reviewedDeliveryFee, input.currency),
    deliveryFee: input.quotation.deliveryFee,
    policyMode: input.quotation.policyMode,
    policyRevision: input.quotation.policyRevision,
    quotation: input.quotation,
  }
}


export interface CommitDeliveryAcceptanceInput {
  tenantId: string
  actorUserId: string
  order: Bill
  quotation: DeliveryQuotation
  currency: string
  contextTimeZone: string | null
  address: string | null
  phone: string | null
  notes: string | null
  exceptionReason?: string
  uncoveredDestination?: string | null
  confirmationId?: string
  now?: Date
}

export interface CommitDeliveryAcceptanceResult {
  order: Bill
  decisionRevision: number
  deliveryFee: string
}

/**
 * Persist the accepted terms of one delivery order and its mandatory audit
 * evidence inside the current transaction. The caller holds the policy lock
 * (slot 2b) and the order lock (slot 4) and has already established the
 * authoritative eligible quotation.
 */
export async function commitDeliveryAcceptance(
  db: TenantDb,
  input: CommitDeliveryAcceptanceInput,
): Promise<CommitDeliveryAcceptanceResult> {
  const { tenantId, order, quotation, currency, contextTimeZone } = input
  const now = input.now ?? new Date()
  const grant = quotation.exceptions[0]
  const uncoveredDestination = grant?.types.includes('OUT_OF_ZONE')
    ? trimmedOrNull(input.uncoveredDestination) : null
  if (quotation.outcome !== 'ELIGIBLE' || quotation.exceptions.length > 1 ||
      (!!grant !== !!input.exceptionReason?.trim()) ||
      (grant?.types.includes('OUT_OF_ZONE') && !uncoveredDestination)) {
    refuse('Invalid exception evidence', 400, 'DELIVERY_OVERRIDE_INVALID')
  }
  const finalDeliveryFee = quotation.deliveryFee
  if (finalDeliveryFee === null) {
    abortJson(
      {
        error: 'Delivery is not available',
        code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      },
      409,
    )
  }
  const decisionRevision = order.deliveryDecisionRevision + 1
  const updatedAt = nextBillVersion
  const where = and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.branchId, order.branchId),
    eq(restaurantOrders.id, order.id),
  )

  let saved: Bill
  if (quotation.policyMode === 'manual') {
    const [updated] = await db
      .update(restaurantOrders)
      .set({
        deliveryPolicyState: 'manual',
        deliveryAreaId: null,
        deliveryAreaName: null,
        deliveryAcceptedAt: now,
        deliveryPolicyRevision: null,
        deliveryDecisionRevision: decisionRevision,
        deliveryEligibleAmount: null,
        deliveryBaseFee: null,
        deliveryMinimumOrder: null,
        deliveryFreeFrom: null,
        deliveryOrdinaryFee: null,
        deliveryDecision: null,
        deliveryDraftConfirmation: order.deliveryDraftConfirmation,
        deliveryFee: finalDeliveryFee,
        deliveryAddress: input.address,
        deliveryPhone: input.phone,
        deliveryNotes: input.notes,
        updatedAt,
      })
      .where(where)
      .returning()
    if (!updated) refuse('Restaurant order not found', 404)
    saved = updated
  } else {
    const evidence: DeliveryDecisionEvidence = {
      schemaVersion: 1,
      policyMode: 'governed',
      currency,
      timeZone: quotation.timeZone ?? contextTimeZone,
      areaId: quotation.areaId,
      areaNameAr: quotation.areaNameAr,
      areaNameEn: quotation.areaNameEn,
      uncoveredDestination,
      policyRevision: quotation.policyRevision,
      interval: quotation.interval as DeliveryTimeIntervalEvidence | null,
      eligibleAmount: quotation.eligibleAmount,
      minimumOrder: quotation.minimum,
      shortfall: quotation.shortfall,
      baseFee: quotation.baseFee,
      freeDeliveryFrom: quotation.freeDeliveryFrom,
      ordinaryFee: quotation.ordinaryFee,
      deliveryFee: finalDeliveryFee,
      amountDue: quotation.amountDue,
      decisionRevision,
      quoteFingerprint: quotation.quoteFingerprint,
      exceptions: quotation.exceptions,
    }
    const [updated] = await db
      .update(restaurantOrders)
      .set({
        deliveryPolicyState: 'accepted',
        deliveryAreaId: quotation.areaId,
        deliveryAreaName: uncoveredDestination ?? quotation.areaNameEn ?? quotation.areaNameAr ?? null,
        deliveryAcceptedAt: now,
        deliveryPolicyRevision: quotation.policyRevision,
        deliveryDecisionRevision: decisionRevision,
        deliveryEligibleAmount: quotation.eligibleAmount,
        deliveryBaseFee: quotation.baseFee,
        deliveryMinimumOrder: quotation.minimum,
        deliveryFreeFrom: quotation.freeDeliveryFrom,
        deliveryOrdinaryFee: quotation.ordinaryFee,
        deliveryDecision: evidence,
        deliveryDraftConfirmation: order.deliveryDraftConfirmation,
        deliveryFee: finalDeliveryFee,
        deliveryAddress: input.address,
        deliveryPhone: input.phone,
        deliveryNotes: input.notes,
        updatedAt,
      })
      .where(where)
      .returning()
    if (!updated) refuse('Restaurant order not found', 404)
    saved = updated
  }

  await recordDeliveryAcceptanceAudit(db, {
    tenantId,
    branchId: order.branchId,
    actorUserId: input.actorUserId,
    orderId: order.id,
    orderNo: order.orderNo,
    decisionRevision,
    policyMode: quotation.policyMode,
    policyRevision: quotation.policyRevision,
    currency,
    timeZone: quotation.timeZone ?? contextTimeZone,
    areaId: quotation.areaId,
    areaNameAr: quotation.areaNameAr,
    areaNameEn: quotation.areaNameEn,
    uncoveredDestination,
    interval: quotation.interval,
    eligibleAmount: quotation.eligibleAmount,
    minimumOrder: quotation.minimum,
    shortfall: quotation.shortfall,
    baseFee: quotation.baseFee,
    freeDeliveryFrom: quotation.freeDeliveryFrom,
    ordinaryFee: quotation.ordinaryFee,
    deliveryFee: finalDeliveryFee,
    amountDue: quotation.amountDue,
    quoteFingerprint: quotation.quoteFingerprint,
    exceptionTypes: grant?.types ?? [],
    exception: grant && {
      reason: input.exceptionReason!.trim(), minimumWaiver: grant.minimumWaiver,
      confirmationId: input.confirmationId,
      cutoffLocal: quotation.cutoffLocal, closingLocal: quotation.closingLocal,
    },
    occurredAt: now,
  })

  return { order: saved, decisionRevision, deliveryFee: finalDeliveryFee }
}

/**
 * Accept one server delivery draft under the current authoritative policy.
 * The caller invokes this inside the transaction of the command so the order
 * update and its audit commit or roll back together.
 */
export async function acceptDraftDelivery(
  db: TenantDb,
  input: AcceptDraftDeliveryInput,
): Promise<AcceptDraftDeliveryResult> {
  const { tenantId } = input

  // Scoped non-locking pre-read: the branch of the order must be visible and
  // its policy lock (slot 2b) must be taken before the order lock (slot 4).
  const [previewRow] = await db
    .select({
      branchId: restaurantOrders.branchId,
      orderType: restaurantOrders.orderType,
    })
    .from(restaurantOrders)
    .where(
      and(
        eq(restaurantOrders.tenantId, tenantId),
        eq(restaurantOrders.id, input.orderId),
      ),
    )
    .limit(1)
  const preview = visibleRow(input.scope, previewRow)
  if (!preview) refuse('Restaurant order not found', 404)
  if (preview.orderType !== 'delivery') refuse('Order is not a delivery order', 409)

  const policyLock = await lockDeliveryPolicy(
    db,
    tenantId,
    preview.branchId,
    'share',
  )
  if (!policyLock.branchFound) refuse('Restaurant order not found', 404)

  const order = await lockBill(
    db,
    tenantId,
    input.scope,
    input.orderId,
    input.expectedUpdatedAt,
  )
  if (order.branchId !== preview.branchId) refuse('Order has changed', 409, 'CONFLICT')
  if (order.orderType !== 'delivery') refuse('Order is not a delivery order', 409)
  if (order.status !== 'open') refuse('Order is not open', 409)
  const replacing = order.deliveryPolicyState === 'accepted'
  if (!replacing && order.deliveryPolicyState !== 'draft' &&
      order.deliveryPolicyState !== 'unclassified' && order.deliveryPolicyState !== 'manual') {
    refuse('Delivery is not awaiting confirmation', 409, 'CONFLICT')
  }
  await assertUnpaid(db, order)
  if (input.exception && order.deliveryPolicyState === 'manual' && !policyLock.policy?.isActive) {
    refuse('Invalid delivery exception', 400, 'DELIVERY_OVERRIDE_INVALID')
  }

  const context = await loadDeliveryBranchContext(db, tenantId, order.branchId)
  if (!context) refuse('Restaurant order not found', 404)

  const lockedPolicy: DeliveryDecisionPolicy | null = policyLock.policy
    ? {
        revision: policyLock.policy.revision,
        isActive: policyLock.policy.isActive,
        weeklyHours: policyLock.policy.weeklyHours,
      }
    : null
  const source = await loadDeliveryDecisionSource(db, tenantId, order.branchId, {
    policyOverride: { policy: lockedPolicy },
  })

  const priced = await priceBill(db, order)
  if (priced.lines.length === 0) refuse('Empty bill', 400)
  const currency = priced.currency
  const basketDigest = deliveryBasketDigest({
    currency,
    lines: priced.lines.map((line) => ({
      itemId: line.itemId ?? null,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      modifierIds: ((line.modifiers ?? []) as { id: string }[]).map((modifier) => modifier.id),
      notes: line.notes ?? null,
    })),
    discountType: order.discountType ?? null,
    discountValue: order.discountValue ?? null,
  })

  const now = input.now ?? new Date()
  const ordinary = evaluateDeliveryQuotation({
    tenantId,
    branchId: order.branchId,
    orderId: order.id,
    surface: 'restaurant_orders',
    currency,
    eligibleAmount: priced.eligibleAmount,
    totalBeforeDelivery: priced.header.total,
    policy: source.policy,
    areas: source.areas,
    exceptions: source.exceptions,
    destination: input.destination,
    manualFee: input.reviewedDeliveryFee,
    timeZone: context.timeZone,
    now,
    basketDigest,
  })

  const quotation = await reviewDeliveryDecision(db, input, ordinary, basketDigest)
  if (replacing && !input.exception && quotation.areaId === order.deliveryAreaId &&
      trimmedOrNull(input.destination?.address) === order.deliveryAddress &&
      trimmedOrNull(input.destination?.phone) === order.deliveryPhone &&
      trimmedOrNull(input.destination?.notes) === order.deliveryNotes) {
    refuse('Delivery is not awaiting confirmation', 409, 'CONFLICT')
  }
  const committed = await commitDeliveryAcceptance(db, {
    tenantId, actorUserId: input.actorUserId, order, quotation, currency, contextTimeZone: context.timeZone,
    address: trimmedOrNull(input.destination?.address), phone: trimmedOrNull(input.destination?.phone),
    notes: trimmedOrNull(input.destination?.notes), uncoveredDestination: input.destination?.areaName,
    exceptionReason: input.exception?.reason, now,
  })
  return { order: committed.order, quotation, decisionRevision: committed.decisionRevision, currency }
}

// Both online and reconnect callers supply a fresh, locked order or draft quotation.
export async function reviewDeliveryDecision(
  db: TenantDb,
  input: Pick<AcceptDraftDeliveryInput, 'tenantId' | 'actorUserId' | 'session' | 'exception' |
    'quotationFingerprint' | 'reviewedDeliveryFee' | 'basketDigest'>,
  ordinary: DeliveryQuotation,
  basketDigest: string,
): Promise<DeliveryQuotation> {
  const { currency } = ordinary
  if (input.exception && (!input.session || input.session.user.tenantId !== input.tenantId ||
      (await freshDeliveryOverrideAuthority(db, input.session, { userId: input.actorUserId })).kind !== 'granted')) {
    refuse('Delivery exception forbidden', 403, 'DELIVERY_OVERRIDE_FORBIDDEN')
  }
  if ((input.exception || ordinary.outcome === 'ELIGIBLE') &&
      (input.quotationFingerprint !== ordinary.quoteFingerprint ||
       (input.basketDigest && input.basketDigest !== basketDigest))) {
    abortJson(changedQuotationBody({
      quotation: ordinary, currency, previousFingerprint: input.quotationFingerprint,
      reviewedDeliveryFee: input.reviewedDeliveryFee,
    }), 409)
  }
  const quotation = input.exception ? applyDeliveryException(ordinary, input.exception) : ordinary
  if (quotation.outcome === 'REJECTED') {
    abortJson(
      {
        error: 'Delivery is not available',
        outcome: 'REJECTED',
        code: quotation.code,
        eligibleAmount: quotation.eligibleAmount,
        minimum: quotation.minimum,
        shortfall: quotation.shortfall,
        cutoffLocal: quotation.cutoffLocal,
        closingLocal: quotation.closingLocal,
        nextOpening: quotation.nextOpening ?? null,
        timeZone: quotation.timeZone,
        policyMode: quotation.policyMode,
        policyRevision: quotation.policyRevision,
        deliveryFee: quotation.deliveryFee,
        quotation,
      },
      quotation.code === 'DELIVERY_OVERRIDE_INVALID' || quotation.code === 'DELIVERY_OVERRIDE_REASON_REQUIRED' ? 400 : 409,
    )
  }

  if (!deliveryFeesMatch(input.reviewedDeliveryFee, quotation.deliveryFee, currency)) {
    abortJson(
      {
        error: 'Delivery fee mismatch',
        code: 'DELIVERY_FEE_MISMATCH',
        deliveryFee: quotation.deliveryFee,
        reviewedDeliveryFee: safeNormalizeFee(input.reviewedDeliveryFee, currency),
      },
      409,
    )
  }
  const finalDeliveryFee = quotation.deliveryFee
  if (finalDeliveryFee === null) {
    abortJson(
      {
        error: 'Delivery is not available',
        code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      },
      409,
    )
  }
  return quotation
}
