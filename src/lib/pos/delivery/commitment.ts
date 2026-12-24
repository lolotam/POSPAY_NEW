/**
 * Uniform delivery commitment guard (spec FR-020–FR-025, FR-031–FR-033;
 * plan §§6.4–6.6; T046–T049).
 *
 * Every path that first commits a delivery order or changes an already
 * accepted obligation passes through this module while holding the branch
 * delivery policy lock (slot 2b) and the order lock (slot 4). A draft delivery
 * is evaluated under the authoritative current policy and instant; an eligible
 * first commitment persists the accepted terms and its audit evidence in the
 * same transaction. Additional merchandise requires a fresh decision.
 * Changed commercial terms need explicit review. Equivalent destination
 * corrections preserve the existing decision revision.
 *
 * Incremental draft edits, floor reductions and existing accepted completions
 * create no fresh decision: an unchanged accepted order keeps its stored terms
 * through cutoff, closure and configuration changes (FR-025, FR-031, FR-032).
 */
import { NextResponse } from 'next/server'
import type { TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency'
import { priceBill, refuse, type Bill } from '@/lib/pos/restaurant-bill'
import { commitDeliveryAcceptance } from './acceptance'
import { deliveryFeesMatch } from './calc'
import { deliveryBasketDigest } from './basket'
import {
  evaluateDeliveryQuotation,
  loadDeliveryDecisionSource,
  type DeliveryDecisionDestination,
  type DeliveryDecisionPolicy,
} from './decision'
import type { DeliveryPolicyLockResult } from './locks'
import { loadDeliveryBranchContext } from './policy'
import type { DeliveryQuotation } from './types'

export type DeliveryCommitmentMode = 'commit' | 'mutation' | 'preview'

export interface DeliveryCommitmentInput {
  tenantId: string
  actorUserId: string
  order: Bill
  /**
   * The locked policy row (or null while the branch has no policy row).
   * Undefined means slot 2b was not acquired for this write: a needed fresh
   * decision then fails safe with a conflict instead of assuming manual mode.
   */
  policy?: DeliveryDecisionPolicy | null
  /**
   * 'commit' evaluates a draft at its first commitment and persists the
   * accepted order. Preview only quotes the proposed allocation.
   */
  mode: DeliveryCommitmentMode
  /** Only 'mutation' considers fresh: true; a draft edit never evaluates. */
  fresh?: boolean
  /** Proposed destination of a mutation; defaults to the stored destination. */
  destination?: DeliveryDecisionDestination | null
  /** Explicit manual charge; defaults to the stored delivery fee. */
  manualFee?: string | null
  now?: Date
}

export interface DeliveryCommitmentResult {
  order: Bill
  quotation: DeliveryQuotation | null
  committed: boolean
}

/** Convert the slot 2b lock result into the evaluator policy contract. */
export function deliveryDecisionPolicyFromLock(
  lock: DeliveryPolicyLockResult | null | undefined,
): DeliveryDecisionPolicy | null | undefined {
  if (!lock) return undefined
  return lock.policy
    ? {
        revision: lock.policy.revision,
        isActive: lock.policy.isActive,
        weeklyHours: lock.policy.weeklyHours,
      }
    : null
}

function trimmedOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function storedDestination(order: Bill): DeliveryDecisionDestination {
  return {
    areaId: order.deliveryAreaId,
    areaName: order.deliveryAreaId ? null : order.deliveryAreaName,
    address: order.deliveryAddress,
    phone: order.deliveryPhone,
    notes: order.deliveryNotes,
  }
}

function abortJson(body: Record<string, unknown>, status: number): never {
  throw new AbortWrite(NextResponse.json(body, { status }))
}

function rejectionBody(
  quotation: DeliveryQuotation,
  timeZone: string | null,
): Record<string, unknown> {
  return {
    error: 'Delivery is not available',
    outcome: 'REJECTED',
    code: quotation.code,
    eligibleAmount: quotation.eligibleAmount,
    minimum: quotation.minimum,
    shortfall: quotation.shortfall,
    cutoffLocal: quotation.cutoffLocal,
    closingLocal: quotation.closingLocal,
    nextOpening: quotation.nextOpening ?? null,
    timeZone: quotation.timeZone ?? timeZone,
    policyMode: quotation.policyMode,
    policyRevision: quotation.policyRevision,
    deliveryFee: quotation.deliveryFee,
    quotation,
  }
}

/**
 * Evaluate and commit one delivery write under the already-locked policy and
 * order. Non-delivery orders, unchanged completions and incremental draft
 * edits return without any evaluation or write.
 */
export async function commitDeliveryGuard(
  db: TenantDb,
  input: DeliveryCommitmentInput,
): Promise<DeliveryCommitmentResult> {
  const { order, tenantId } = input
  if (order.orderType !== 'delivery') {
    return { order, quotation: null, committed: false }
  }
  const state = order.deliveryPolicyState
  const preview = input.mode === 'preview'
  const firstCommitment = (preview || input.mode === 'commit') &&
    (state === 'draft' || state === 'unclassified')
  const freshMutation = input.mode === 'mutation' && input.fresh === true &&
    state !== 'draft' && state !== 'unclassified'
  if (!firstCommitment && !freshMutation) {
    return { order, quotation: null, committed: false }
  }
  if (freshMutation && order.deliveryDecision?.exceptions.length) {
    refuse('Delivery exception requires a new decision', 409, 'DELIVERY_QUOTE_CHANGED')
  }
  if (!preview && input.policy === undefined) {
    refuse('Order has changed', 409, 'CONFLICT')
  }

  const now = input.now ?? new Date()
  const context = await loadDeliveryBranchContext(db, tenantId, order.branchId)
  if (!context) refuse('Restaurant order not found', 404)
  const priced = await priceBill(db, order)
  if (priced.lines.length === 0) {
    if (firstCommitment) refuse('Empty bill', 400)
    return { order, quotation: null, committed: false }
  }
  const currency = priced.currency
  const source = await loadDeliveryDecisionSource(db, tenantId, order.branchId, {
    policyOverride: preview ? undefined : { policy: input.policy ?? null },
  })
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
  const destination = input.destination ?? storedDestination(order)
  const orderManualFee = order.deliveryFee ?? null
  const manualFee = input.manualFee !== undefined ? input.manualFee : orderManualFee

  // A draft captured while the branch was governed carries no manual charge.
  // A deactivated policy changes the applicable mode to manual, but the
  // confirmed fee cannot silently become zero: the first commitment requires
  // an explicit reviewed manual fee.
  if (firstCommitment && source.policy?.isActive !== true && manualFee === null) {
    if (preview) return { order, quotation: null, committed: false }
    const quotation = evaluateDeliveryQuotation({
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
      destination,
      manualFee: '0',
      timeZone: context.timeZone,
      now,
      basketDigest,
    })
    abortJson(
      {
        error: 'Delivery terms changed',
        outcome: 'FEE_CHANGED',
        code: 'DELIVERY_QUOTE_CHANGED',
        previousDeliveryFee: null,
        deliveryFee: null,
        requiresManualFee: true,
        policyMode: 'manual',
        policyRevision: null,
        changedComponents: ['policyMode', 'deliveryFee'],
        quotation,
        currency,
      },
      409,
    )
  }

  const quotation = evaluateDeliveryQuotation({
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
    destination,
    manualFee,
    timeZone: context.timeZone,
    now,
    basketDigest,
  })

  if (preview) return { order, quotation, committed: false }
  if (quotation.outcome === 'REJECTED') {
    abortJson(rejectionBody(quotation, context.timeZone), 409)
  }

  if (!firstCommitment) {
    // A header or line edit cannot acknowledge changed commercial terms.
    if ((state === 'accepted') !== (quotation.policyMode === 'governed') ||
        (state === 'accepted' && quotation.policyRevision !== order.deliveryPolicyRevision) ||
        !deliveryFeesMatch(quotation.deliveryFee, order.deliveryFee ?? '0', currency)) {
      refuse('Delivery terms changed', 409, 'DELIVERY_QUOTE_CHANGED')
    }
    if (state !== 'accepted' || input.destination) return { order, quotation, committed: false }
  }

  if (quotation.deliveryFee === null) {
    abortJson(
      {
        error: 'Delivery is not available',
        code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      },
      409,
    )
  }

  const committed = await commitDeliveryAcceptance(db, {
    tenantId,
    actorUserId: input.actorUserId,
    order,
    quotation,
    currency,
    contextTimeZone: context.timeZone,
    address: trimmedOrNull(destination?.address),
    phone: trimmedOrNull(destination?.phone),
    notes: trimmedOrNull(destination?.notes),
    now,
  })
  return { order: committed.order, quotation, committed: true }
}
