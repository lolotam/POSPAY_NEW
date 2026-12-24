/**
 * Authoritative delivery decision time and governed branch hours (spec FR-007,
 * FR-009, FR-010; plan §6.3, §6.4; T033).
 *
 * The decision instant is always controlled by the server; client clocks,
 * register timestamps, draft creation dates and quotations never establish it.
 * The effective time zone resolves through readEffectiveBranchTimeZone: the
 * valid branch zone, else the valid tenant zone, else unavailable.
 *
 * Inactive or absent policies impose no delivery calendar or preparation
 * cutoff, so the decision reports an exempt manual mode without evaluating the
 * calendar. Active policies evaluate the stored weekly calendar and the dated
 * replacements with the effective zone and the authoritative instant.
 */
import { createHash } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import {
  restaurantDeliveryAreas,
  restaurantDeliveryCalendarExceptions,
  restaurantDeliveryPolicies,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { readEffectiveBranchTimeZone } from '@/lib/branches/read-timezone'
import {
  addDeliveryChargeToTotal,
  calculateGovernedDelivery,
  calculateManualDelivery,
  DeliveryCalculationError,
  normalizeDeliveryAmount,
} from './calc'
import {
  evaluateDeliveryHours,
  type DatedHoursReplacement,
  type DeliveryHoursEvaluation,
  type DeliveryHoursInterval,
  type DeliveryHoursRefusalCode,
  type DeliveryHoursStatus,
  type DeliveryHoursUnavailableReason,
  type DeliveryHoursWindow,
} from './hours'
import { normalizeDeliveryAreaName } from './coverage'
import type {
  DeliveryExceptionRequest,
  DeliveryExceptionType,
  DeliveryPolicyMode,
  DeliveryQuotation,
  DeliveryTimeIntervalEvidence,
  WeeklyHours,
} from './types'

export type DeliveryDecisionTime =
  | {
      kind: 'resolved'
      instant: Date
      epochMs: number
      timeZone: string
    }
  | {
      kind: 'unavailable'
      instant: Date | null
      epochMs: number | null
      timeZone: string | null
      reason: 'invalid_time_zone' | 'invalid_decision_instant'
    }

function parseDecisionInstant(now: Date | string | number | undefined): number | null {
  const value = now ?? new Date()
  let ms: number
  if (value instanceof Date) ms = value.getTime()
  else if (typeof value === 'number') ms = value
  else if (typeof value === 'string') ms = Date.parse(value)
  else return null
  return Number.isFinite(ms) ? ms : null
}

/**
 * Resolve the authoritative decision time for one branch. Callers pass the
 * server instant sampled after acquiring the applicable locks; the time zone
 * is resolved from the branch and its tenant.
 */
export async function resolveDeliveryDecisionTime(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  options: { now?: Date | string | number } = {},
): Promise<DeliveryDecisionTime> {
  const timeZone = await readEffectiveBranchTimeZone(db, tenantId, branchId)
  const epochMs = parseDecisionInstant(options.now)
  if (!timeZone) {
    return {
      kind: 'unavailable',
      instant: epochMs === null ? null : new Date(epochMs),
      epochMs,
      timeZone: null,
      reason: 'invalid_time_zone',
    }
  }
  if (epochMs === null) {
    return {
      kind: 'unavailable',
      instant: null,
      epochMs: null,
      timeZone,
      reason: 'invalid_decision_instant',
    }
  }
  return { kind: 'resolved', instant: new Date(epochMs), epochMs, timeZone }
}

export type DeliveryHoursDecisionStatus = 'exempt' | DeliveryHoursStatus

export interface DeliveryHoursDecision {
  governed: boolean
  policyMode: DeliveryPolicyMode
  status: DeliveryHoursDecisionStatus
  refusalCode: DeliveryHoursRefusalCode
  /** True when the branch's hours allow an ordinary delivery at this instant. */
  acceptsOrdinaryDelivery: boolean
  timeZone: string | null
  evaluatedAt: string | null
  localDate: string | null
  localTime: string | null
  policyRevision: number | null
  interval: DeliveryHoursInterval | null
  cutoffLocal: string | null
  closingLocal: string | null
  nextOpening: DeliveryHoursWindow | null
  evaluation: DeliveryHoursEvaluation | null
  reason: DeliveryHoursUnavailableReason | 'inactive_policy' | null
}

export interface EvaluateBranchDeliveryHoursOptions {
  /** Server-controlled decision instant. Defaults to the current server time. */
  now?: Date | string | number
  maxLookaheadDays?: number
}

/**
 * Evaluate the applicable delivery-hours decision of one branch under its
 * current authoritative policy. Inactive or absent policies are exempt; active
 * policies answer open, cutoff, closed or unavailable.
 */
export async function evaluateBranchDeliveryHours(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  options: EvaluateBranchDeliveryHoursOptions = {},
): Promise<DeliveryHoursDecision> {
  const [policy] = await db
    .select({
      isActive: restaurantDeliveryPolicies.isActive,
      revision: restaurantDeliveryPolicies.revision,
      weeklyHours: restaurantDeliveryPolicies.weeklyHours,
    })
    .from(restaurantDeliveryPolicies)
    .where(
      and(
        eq(restaurantDeliveryPolicies.tenantId, tenantId),
        eq(restaurantDeliveryPolicies.branchId, branchId),
      ),
    )
    .limit(1)

  const resolved = await resolveDeliveryDecisionTime(db, tenantId, branchId, {
    now: options.now,
  })
  const timeZone = resolved.timeZone
  const evaluatedAt = resolved.kind === 'resolved'
    ? resolved.instant.toISOString()
    : resolved.instant?.toISOString() ?? null

  // Inactive or absent policy: no governed coverage, tariff, thresholds or
  // delivery-hours calendar applies (spec FR-010, FR-038).
  if (!policy || !policy.isActive) {
    return {
      governed: false,
      policyMode: 'manual',
      status: 'exempt',
      refusalCode: null,
      acceptsOrdinaryDelivery: true,
      timeZone,
      evaluatedAt,
      localDate: null,
      localTime: null,
      policyRevision: policy?.revision ?? null,
      interval: null,
      cutoffLocal: null,
      closingLocal: null,
      nextOpening: null,
      evaluation: null,
      reason: 'inactive_policy',
    }
  }

  if (resolved.kind === 'unavailable') {
    return {
      governed: true,
      policyMode: 'governed',
      status: 'unavailable',
      refusalCode: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      acceptsOrdinaryDelivery: false,
      timeZone,
      evaluatedAt,
      localDate: null,
      localTime: null,
      policyRevision: policy.revision,
      interval: null,
      cutoffLocal: null,
      closingLocal: null,
      nextOpening: null,
      evaluation: null,
      reason: resolved.reason,
    }
  }

  const exceptions = await db
    .select({
      localDate: restaurantDeliveryCalendarExceptions.localDate,
      hours: restaurantDeliveryCalendarExceptions.hours,
    })
    .from(restaurantDeliveryCalendarExceptions)
    .where(
      and(
        eq(restaurantDeliveryCalendarExceptions.tenantId, tenantId),
        eq(restaurantDeliveryCalendarExceptions.branchId, branchId),
      ),
    )
    .orderBy(asc(restaurantDeliveryCalendarExceptions.localDate))

  const evaluation = evaluateDeliveryHours({
    weeklyHours: policy.weeklyHours,
    exceptions,
    timeZone: resolved.timeZone,
    now: resolved.epochMs,
    maxLookaheadDays: options.maxLookaheadDays,
  })

  return {
    governed: true,
    policyMode: 'governed',
    status: evaluation.status,
    refusalCode: evaluation.refusalCode,
    acceptsOrdinaryDelivery: evaluation.acceptsOrdinaryDelivery,
    timeZone: evaluation.timeZone,
    evaluatedAt: evaluation.evaluatedAt,
    localDate: evaluation.localDate,
    localTime: evaluation.localTime,
    policyRevision: policy.revision,
    interval: evaluation.interval,
    cutoffLocal: evaluation.cutoffLocal,
    closingLocal: evaluation.closingLocal,
    nextOpening: evaluation.nextOpening,
    evaluation,
    reason: evaluation.reason,
  }
}


// ─── Ordered common and governed evaluator (FR-011–FR-018, FR-023; T037) ────

export type DeliverySurface = 'pos' | 'restaurant_orders'

export interface DeliveryDecisionDestination {
  areaId?: string | null
  areaName?: string | null
  address?: string | null
  phone?: string | null
  notes?: string | null
}

export interface DeliveryDecisionPolicy {
  revision: number
  isActive: boolean
  weeklyHours: WeeklyHours | null
}

export interface DeliveryDecisionArea {
  id: string
  nameAr: string
  nameEn: string
  normalizedNameAr: string
  normalizedNameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
  isActive: boolean
}

export interface DeliveryDecisionSource {
  policy: DeliveryDecisionPolicy | null
  areas: DeliveryDecisionArea[]
  exceptions: DatedHoursReplacement[]
}

export interface EvaluateDeliveryQuotationInput {
  tenantId: string
  branchId: string
  orderId?: string | null
  draftId?: string | null
  surface?: DeliverySurface
  currency: string
  eligibleAmount: string
  totalBeforeDelivery?: string
  policy: DeliveryDecisionPolicy | null
  areas: readonly DeliveryDecisionArea[]
  exceptions?: readonly DatedHoursReplacement[]
  destination?: DeliveryDecisionDestination | null
  /** Explicit manual charge for the manual policy mode; defaults to a confirmed zero. */
  manualFee?: string | null
  timeZone: string | null | undefined
  now?: Date | string | number
  maxLookaheadDays?: number
  basketDigest?: string | null
}

function canonicalJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJsonValue)
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalJsonValue((value as Record<string, unknown>)[key])
    }
    return sorted
  }
  return value
}

/** Stable opaque fingerprint of the commercial decision evidence. */
export function deliveryQuoteFingerprint(payload: Record<string, unknown>): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalJsonValue(payload)))
    .digest('hex')
}

function trimmedOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function evidenceInterval(interval: DeliveryHoursInterval | null): DeliveryTimeIntervalEvidence | null {
  if (!interval || interval.closeLocal === null) return null
  return {
    localDate: interval.localDate,
    openLocal: interval.openLocal,
    closeLocal: interval.closeLocal,
    cutoffLocal: interval.cutoffLocal,
  }
}

function fingerprintDestination(destination: DeliveryDecisionDestination | null | undefined) {
  if (!destination) return null
  const areaName = trimmedOrNull(destination.areaName)
  return {
    areaId: destination.areaId ?? null,
    areaName: areaName ? normalizeDeliveryAreaName(areaName) : null,
    address: trimmedOrNull(destination.address),
    phone: trimmedOrNull(destination.phone),
    notes: trimmedOrNull(destination.notes),
  }
}

interface FingerprintIdentity {
  tenantId: string
  branchId: string
  orderId?: string | null
  draftId?: string | null
  basketDigest?: string | null
}

function finalizeQuotation(
  quotation: Omit<DeliveryQuotation, 'quoteFingerprint'>,
  identity: FingerprintIdentity,
  timeEvidence: Record<string, unknown>,
): DeliveryQuotation {
  const quoteFingerprint = deliveryQuoteFingerprint({
    schemaVersion: 1,
    tenantId: identity.tenantId,
    branchId: identity.branchId,
    orderId: identity.orderId ?? null,
    draftId: identity.draftId ?? null,
    basketDigest: identity.basketDigest ?? null,
    outcome: quotation.outcome,
    code: quotation.code,
    policyMode: quotation.policyMode,
    currency: quotation.currency,
    policyRevision: quotation.policyRevision,
    timeZone: quotation.timeZone,
    eligibleAmount: quotation.eligibleAmount,
    minimum: quotation.minimum,
    shortfall: quotation.shortfall,
    baseFee: quotation.baseFee,
    freeDeliveryFrom: quotation.freeDeliveryFrom,
    ordinaryFee: quotation.ordinaryFee,
    deliveryFee: quotation.deliveryFee,
    amountDue: quotation.amountDue,
    cutoffLocal: quotation.cutoffLocal,
    closingLocal: quotation.closingLocal,
    interval: quotation.interval,
    areaId: quotation.areaId,
    areaNameAr: quotation.areaNameAr,
    areaNameEn: quotation.areaNameEn,
    exceptions: quotation.exceptions,
    exceptionReview: quotation.exceptionReview,
    time: timeEvidence,
  })
  return { ...quotation, quoteFingerprint }
}

function emptyQuotation(
  input: EvaluateDeliveryQuotationInput,
  policyMode: DeliveryPolicyMode,
  policyRevision: number | null,
  eligibleAmount: string,
): Omit<DeliveryQuotation, 'quoteFingerprint'> {
  return {
    outcome: 'ELIGIBLE',
    code: null,
    policyMode,
    currency: input.currency,
    policyRevision,
    timeZone: trimmedOrNull(input.timeZone ?? null),
    eligibleAmount,
    minimum: null,
    shortfall: null,
    baseFee: null,
    freeDeliveryFrom: null,
    ordinaryFee: null,
    deliveryFee: null,
    amountDue: null,
    cutoffLocal: null,
    closingLocal: null,
    interval: null,
    areaId: null,
    areaNameAr: null,
    areaNameEn: null,
    exceptions: [],
    nextOpening: null,
  }
}

/**
 * Evaluate the ordered common and governed delivery rules. Pure and
 * deterministic: the server controls the decision instant and the caller
 * supplies the authoritative policy, areas, currency and merchandise basis.
 */
export function evaluateDeliveryQuotation(
  input: EvaluateDeliveryQuotationInput,
): DeliveryQuotation {
  const governed = input.policy?.isActive === true
  const policyMode: DeliveryPolicyMode = governed ? 'governed' : 'manual'
  const policyRevision = governed && input.policy ? input.policy.revision : null
  const identity: FingerprintIdentity = {
    tenantId: input.tenantId,
    branchId: input.branchId,
    orderId: input.orderId,
    draftId: input.draftId,
    basketDigest: input.basketDigest,
  }
  const destinationFingerprint = fingerprintDestination(input.destination)

  let eligibleAmount: string
  try {
    eligibleAmount = normalizeDeliveryAmount(input.eligibleAmount, input.currency, 'eligible amount')
  } catch (error) {
    if (error instanceof DeliveryCalculationError) throw error
    throw error
  }

  if (!governed) {
    const quotation = emptyQuotation(input, 'manual', null, eligibleAmount)
    const fee = input.manualFee === null || input.manualFee === undefined
      ? '0'
      : input.manualFee
    const calculation = calculateManualDelivery({
      currency: input.currency,
      eligibleAmount,
      fee,
      confirmed: true,
    })
    const totalBeforeDelivery = normalizeDeliveryAmount(
      input.totalBeforeDelivery ?? eligibleAmount,
      input.currency,
      'total before delivery',
    )
    quotation.deliveryFee = calculation.deliveryFee
    quotation.amountDue = calculation.deliveryFee === null
      ? null
      : addDeliveryChargeToTotal(totalBeforeDelivery, calculation.deliveryFee, input.currency)
    return finalizeQuotation(quotation, identity, {
      status: 'manual',
      timeZone: quotation.timeZone,
      destination: destinationFingerprint,
    })
  }

  const policy = input.policy!
  const quotation = emptyQuotation(input, policyMode, policyRevision, eligibleAmount)

  const hours = evaluateDeliveryHours({
    weeklyHours: policy.weeklyHours,
    exceptions: input.exceptions ?? [],
    timeZone: input.timeZone,
    now: input.now ?? Date.now(),
    maxLookaheadDays: input.maxLookaheadDays,
  })
  const timeEvidence = {
    status: hours.status,
    timeZone: hours.timeZone,
    localDate: hours.localDate,
    openLocal: hours.interval?.openLocal ?? null,
    closeLocal: hours.interval?.closeLocal ?? null,
    cutoffLocal: hours.cutoffLocal,
    reason: hours.reason,
  }
  quotation.timeZone = hours.timeZone
  quotation.cutoffLocal = hours.cutoffLocal
  quotation.closingLocal = hours.closingLocal
  quotation.interval = evidenceInterval(hours.interval)
  quotation.nextOpening = hours.nextOpening

  const reject = (code: DeliveryQuotation['code']): DeliveryQuotation => {
    quotation.outcome = 'REJECTED'
    quotation.code = code
    return finalizeQuotation(quotation, identity, {
      ...timeEvidence,
      destination: destinationFingerprint,
    })
  }

  // The authoritative time zone and calendar must be resolvable before a
  // governed offer can promise anything (FR-007, FR-023).
  if (hours.status === 'unavailable') return reject('DELIVERY_AVAILABILITY_UNAVAILABLE')

  const destination = input.destination ?? null
  const areaId = destination?.areaId ?? null
  const areaName = trimmedOrNull(destination?.areaName)
  const address = trimmedOrNull(destination?.address)
  const phone = trimmedOrNull(destination?.phone)

  // Common destination requirements precede governed coverage (spec §7).
  if (areaId === null && areaName === null) return reject('DELIVERY_AREA_REQUIRED')
  if (address === null) return reject('DELIVERY_ADDRESS_REQUIRED')
  if (phone === null) return reject('DELIVERY_PHONE_REQUIRED')
  if (areaId !== null && areaName !== null) return reject('DELIVERY_ZONE_AMBIGUOUS')

  const activeAreas = input.areas.filter((area) => area.isActive)
  let selected: DeliveryDecisionArea | undefined
  if (areaId !== null) {
    selected = activeAreas.find((area) => area.id === areaId)
    if (!selected) return reject('DELIVERY_OUT_OF_ZONE')
  } else if (areaName !== null) {
    const normalized = normalizeDeliveryAreaName(areaName)
    const matches = activeAreas.filter(
      (area) => area.normalizedNameAr === normalized || area.normalizedNameEn === normalized,
    )
    if (!normalized) return reject('DELIVERY_AREA_REQUIRED')
    if (matches.length > 1) return reject('DELIVERY_ZONE_AMBIGUOUS')
    selected = matches[0]
  }

  quotation.areaId = selected?.id ?? null
  quotation.areaNameAr = selected?.nameAr ?? null
  quotation.areaNameEn = selected?.nameEn ?? null

  // Governed coverage precedes hours, cutoff, minimum and price (spec §7).

  let calculation
  try {
    calculation = calculateGovernedDelivery({
      currency: input.currency,
      eligibleAmount,
      baseFee: selected?.fee ?? null,
      minimumOrder: selected?.minimumOrder,
      freeDeliveryFrom: selected?.freeDeliveryFrom,
    })
  } catch (error) {
    if (error instanceof DeliveryCalculationError) {
      return reject('DELIVERY_AVAILABILITY_UNAVAILABLE')
    }
    throw error
  }
  quotation.minimum = calculation.minimum
  quotation.shortfall = calculation.shortfall
  quotation.baseFee = calculation.baseFee
  quotation.freeDeliveryFrom = calculation.freeDeliveryFrom
  quotation.ordinaryFee = calculation.ordinaryFee

  if (selected && calculation.ordinaryFee === null) return reject('DELIVERY_AVAILABILITY_UNAVAILABLE')
  const required: DeliveryExceptionType[] = []
  if (!selected) required.push('OUT_OF_ZONE')
  if (hours.status === 'cutoff') required.push('AFTER_CUTOFF')
  if (hours.status === 'closed') required.push('AFTER_CLOSING')
  if (calculation.minimumRefusalCode) required.push('MINIMUM_NOT_MET')
  const totalBeforeDelivery = normalizeDeliveryAmount(input.totalBeforeDelivery ?? eligibleAmount, input.currency)
  quotation.exceptionReview = { required, totalBeforeDelivery }
  if (required.length) return reject(refusalFor(required[0]))
  if (calculation.deliveryFee === null || calculation.amountDue === null) {
    return reject('DELIVERY_AVAILABILITY_UNAVAILABLE')
  }

  quotation.outcome = 'ELIGIBLE'
  quotation.code = null
  quotation.deliveryFee = calculation.deliveryFee
  quotation.amountDue = addDeliveryChargeToTotal(totalBeforeDelivery, calculation.deliveryFee, input.currency)
  return finalizeQuotation(quotation, identity, {
    ...timeEvidence,
    destination: destinationFingerprint,
  })
}

function refusalFor(type: DeliveryExceptionType): DeliveryQuotation['code'] {
  switch (type) {
    case 'OUT_OF_ZONE': return 'DELIVERY_OUT_OF_ZONE'
    case 'AFTER_CUTOFF': return 'DELIVERY_PREP_CUTOFF'
    case 'AFTER_CLOSING': return 'DELIVERY_BRANCH_CLOSED'
    case 'MINIMUM_NOT_MET': return 'DELIVERY_MINIMUM_NOT_MET'
    case 'FEE_CHANGE': return 'DELIVERY_OVERRIDE_INVALID'
  }
}

// Keep the reviewed ordinary fingerprint. The command hash binds the explicit grant.
export function applyDeliveryException(q: DeliveryQuotation, request: DeliveryExceptionRequest): DeliveryQuotation {
  const reject = (code: DeliveryQuotation['code']): DeliveryQuotation => ({
    ...q, outcome: 'REJECTED', code, deliveryFee: null, amountDue: null, exceptions: [],
  })
  const review = q.exceptionReview
  if (!review) return reject(q.code ?? 'DELIVERY_OVERRIDE_INVALID')
  const { types, newFee } = request
  const prices = types.includes('FEE_CHANGE') || types.includes('OUT_OF_ZONE')
  if (!request.reason?.trim()) return reject('DELIVERY_OVERRIDE_REASON_REQUIRED')
  if (q.policyMode !== 'governed' || q.exceptions.length || !types.length ||
      request.reason.trim().length > 500 || new Set(types).size !== types.length ||
      prices !== (newFee != null) || types.some(type => type === 'FEE_CHANGE'
        ? q.ordinaryFee === null : !review.required.includes(type))) {
    return reject('DELIVERY_OVERRIDE_INVALID')
  }
  const outstanding = review.required.find(type => !types.includes(type))
  if (outstanding) return reject(refusalFor(outstanding))

  try {
    const charge = calculateGovernedDelivery({
      currency: q.currency, eligibleAmount: q.eligibleAmount, baseFee: q.baseFee,
      minimumOrder: q.minimum, freeDeliveryFrom: q.freeDeliveryFrom, newFee,
      waiveMinimum: types.includes('MINIMUM_NOT_MET'),
    })
    const finalFee = charge.deliveryFee
    if (finalFee === null || (prices && finalFee === q.ordinaryFee)) return reject('DELIVERY_OVERRIDE_INVALID')
    return {
      ...q, outcome: 'ELIGIBLE', code: null, deliveryFee: finalFee,
      amountDue: addDeliveryChargeToTotal(review.totalBeforeDelivery, finalFee, q.currency),
      exceptions: [{
        types: [...types], previousFee: q.ordinaryFee, newFee: prices ? finalFee : null,
        ...(charge.minimumWaiver && { minimumWaiver: charge.minimumWaiver }),
      }],
    }
  } catch (error) {
    if (error instanceof DeliveryCalculationError) return reject('DELIVERY_OVERRIDE_INVALID')
    throw error
  }
}

export interface LoadDeliveryDecisionSourceOptions {
  /** Use this already locked/selected policy instead of reading the row again. */
  policyOverride?: { policy: DeliveryDecisionPolicy | null }
}

/**
 * Load the authoritative policy, scoped areas and dated replacements of one
 * branch. Every query filters explicitly by tenant and branch.
 */
export async function loadDeliveryDecisionSource(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  options: LoadDeliveryDecisionSourceOptions = {},
): Promise<DeliveryDecisionSource> {
  let policy: DeliveryDecisionPolicy | null
  if (options.policyOverride) {
    policy = options.policyOverride.policy
  } else {
    const [row] = await db
      .select({
        revision: restaurantDeliveryPolicies.revision,
        isActive: restaurantDeliveryPolicies.isActive,
        weeklyHours: restaurantDeliveryPolicies.weeklyHours,
      })
      .from(restaurantDeliveryPolicies)
      .where(
        and(
          eq(restaurantDeliveryPolicies.tenantId, tenantId),
          eq(restaurantDeliveryPolicies.branchId, branchId),
        ),
      )
      .limit(1)
    policy = row ?? null
  }

  const areas = await db
    .select({
      id: restaurantDeliveryAreas.id,
      nameAr: restaurantDeliveryAreas.nameAr,
      nameEn: restaurantDeliveryAreas.nameEn,
      normalizedNameAr: restaurantDeliveryAreas.normalizedNameAr,
      normalizedNameEn: restaurantDeliveryAreas.normalizedNameEn,
      fee: restaurantDeliveryAreas.fee,
      minimumOrder: restaurantDeliveryAreas.minimumOrder,
      freeDeliveryFrom: restaurantDeliveryAreas.freeDeliveryFrom,
      isActive: restaurantDeliveryAreas.isActive,
    })
    .from(restaurantDeliveryAreas)
    .where(
      and(
        eq(restaurantDeliveryAreas.tenantId, tenantId),
        eq(restaurantDeliveryAreas.branchId, branchId),
      ),
    )
    .orderBy(asc(restaurantDeliveryAreas.nameEn), asc(restaurantDeliveryAreas.id))

  const exceptions = await db
    .select({
      localDate: restaurantDeliveryCalendarExceptions.localDate,
      hours: restaurantDeliveryCalendarExceptions.hours,
    })
    .from(restaurantDeliveryCalendarExceptions)
    .where(
      and(
        eq(restaurantDeliveryCalendarExceptions.tenantId, tenantId),
        eq(restaurantDeliveryCalendarExceptions.branchId, branchId),
      ),
    )
    .orderBy(asc(restaurantDeliveryCalendarExceptions.localDate))

  return { policy, areas, exceptions }
}

export interface BranchDeliveryQuotationParams {
  tenantId: string
  branch: { branchId: string; currency: string; timeZone: string | null }
  eligibleAmount: string
  totalBeforeDelivery?: string
  destination?: DeliveryDecisionDestination | null
  manualFee?: string | null
  orderId?: string | null
  draftId?: string | null
  surface?: DeliverySurface
  basketDigest?: string | null
  now?: Date | string | number
  maxLookaheadDays?: number
}

/** Read the current branch policy state and evaluate one quotation without side effects. */
export async function evaluateBranchDeliveryQuotation(
  db: TenantDb,
  params: BranchDeliveryQuotationParams,
): Promise<DeliveryQuotation> {
  const source = await loadDeliveryDecisionSource(db, params.tenantId, params.branch.branchId)
  return evaluateDeliveryQuotation({
    tenantId: params.tenantId,
    branchId: params.branch.branchId,
    orderId: params.orderId,
    draftId: params.draftId,
    surface: params.surface,
    currency: params.branch.currency,
    eligibleAmount: params.eligibleAmount,
    totalBeforeDelivery: params.totalBeforeDelivery,
    policy: source.policy,
    areas: source.areas,
    exceptions: source.exceptions,
    destination: params.destination,
    manualFee: params.manualFee,
    timeZone: params.branch.timeZone,
    now: params.now,
    maxLookaheadDays: params.maxLookaheadDays,
    basketDigest: params.basketDigest,
  })
}
