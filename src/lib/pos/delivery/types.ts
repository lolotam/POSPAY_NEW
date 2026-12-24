/**
 * Contracts of the delivery zones, fees and branch hours station (5.10).
 *
 * The types of this file are the shared vocabulary of the persistence layer,
 * the validators, the evaluator and the offline register. They carry no
 * database or framework import so both the server and the register can use
 * them.
 */
import type { DeliveryRefusalCode } from '@/lib/pos/refusal'
import type { DeliveryHoursWindow } from './hours'

/** The stored policy state of a restaurant order. NULL is kept for historical rows. */
export const DELIVERY_ORDER_POLICY_STATES = [
  'draft',
  'accepted',
  'manual',
  'historical',
  'unclassified',
] as const

export type DeliveryOrderPolicyState = (typeof DELIVERY_ORDER_POLICY_STATES)[number]

/** The commercial mode that applies to a delivery decision. */
export const DELIVERY_POLICY_MODES = ['governed', 'manual'] as const

export type DeliveryPolicyMode = (typeof DELIVERY_POLICY_MODES)[number]

/** The seven local weekdays of the weekly calendar, Sunday first. */
export const DELIVERY_WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const

export type DeliveryWeekday = (typeof DELIVERY_WEEKDAYS)[number]

/** A local opening period in HH:MM. Opening is inclusive, closing is exclusive. */
export interface DeliveryPeriod {
  open: string
  close: string
}

/**
 * The hours of one local day: closed, continuous service, or one or more
 * non-overlapping periods. A closing time before the opening time continues
 * into the next local date.
 */
export type DeliveryDayHours =
  | { mode: 'closed' }
  | { mode: 'all_day' }
  | { mode: 'periods'; periods: DeliveryPeriod[] }

/** The complete seven-day calendar of a branch. */
export type WeeklyHours = Record<DeliveryWeekday, DeliveryDayHours>

export interface DeliveryPolicyRecord {
  tenantId: string
  branchId: string
  isActive: boolean
  revision: number
  weeklyHours: WeeklyHours | null
  activatedAt: string | Date | null
  updatedBy: string
  updatedAt: string | Date
}

export interface DeliveryAreaRecord {
  id: string
  tenantId: string
  branchId: string
  nameAr: string
  nameEn: string
  normalizedNameAr: string
  normalizedNameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
  isActive: boolean
  updatedAt: string | Date
}

export interface DeliveryCalendarExceptionRecord {
  id: string
  tenantId: string
  branchId: string
  localDate: string
  hours: DeliveryDayHours
  updatedAt: string | Date
}

/** The single-order exceptions of FR-027. */
export const DELIVERY_EXCEPTION_TYPES = [
  'OUT_OF_ZONE',
  'AFTER_CUTOFF',
  'AFTER_CLOSING',
  'FEE_CHANGE',
  'MINIMUM_NOT_MET',
] as const

export type DeliveryExceptionType = (typeof DELIVERY_EXCEPTION_TYPES)[number]

/** The evidence a minimum waiver must retain: eligible amount, minimum and exact shortfall. */
export interface MinimumWaiverEvidence {
  eligibleAmount: string
  minimum: string
  shortfall: string
}

/** The request shape of an explicit single-order exception. */
export interface DeliveryExceptionRequest {
  types: DeliveryExceptionType[]
  reason: string
  newFee?: string
}

/** The persisted exception evidence, kept free of the audit-only reason. */
export interface DeliveryExceptionEvidence {
  types: DeliveryExceptionType[]
  previousFee: string | null
  newFee: string | null
  minimumWaiver?: MinimumWaiverEvidence
}

/** An effective opening interval resolved for one local date. */
export interface DeliveryTimeIntervalEvidence {
  localDate: string
  openLocal: string
  closeLocal: string
  cutoffLocal?: string | null
}

/** The commercial and destination terms of an accepted delivery (FR-024). */
export interface DeliveryAcceptedTerms {
  state: Extract<DeliveryOrderPolicyState, 'accepted' | 'manual' | 'historical'>
  policyMode: DeliveryPolicyMode
  acceptedAt: string
  timeZone: string | null
  areaId: string | null
  areaNameAr: string | null
  areaNameEn: string | null
  uncoveredDestination: string | null
  address: string
  phone: string
  notes: string | null
  policyRevision: number | null
  interval: DeliveryTimeIntervalEvidence | null
  eligibleAmount: string | null
  minimumOrder: string | null
  shortfall: string | null
  baseFee: string | null
  freeDeliveryFrom: string | null
  ordinaryFee: string | null
  deliveryFee: string
  amountDue: string | null
  currency: string
  decisionRevision: number
  quoteFingerprint: string | null
  exceptions: DeliveryExceptionEvidence[]
}

/** The JSONB evidence stored on an accepted governed order. */
export interface DeliveryDecisionEvidence {
  schemaVersion: 1
  policyMode: DeliveryPolicyMode
  currency: string
  timeZone: string | null
  areaId: string | null
  areaNameAr: string | null
  areaNameEn: string | null
  uncoveredDestination: string | null
  policyRevision: number | null
  interval: DeliveryTimeIntervalEvidence | null
  eligibleAmount: string | null
  minimumOrder: string | null
  shortfall: string | null
  baseFee: string | null
  freeDeliveryFrom: string | null
  ordinaryFee: string | null
  deliveryFee: string
  amountDue: string | null
  decisionRevision: number
  quoteFingerprint: string | null
  exceptions: DeliveryExceptionEvidence[]
}

/** The quotation outcome returned by the evaluator (plan §8.4). */
export interface DeliveryQuotation {
  exceptionReview?: { required: DeliveryExceptionType[]; totalBeforeDelivery: string }
  outcome: 'ELIGIBLE' | 'REJECTED'
  code: DeliveryRefusalCode | null
  policyMode: DeliveryPolicyMode
  currency: string
  policyRevision: number | null
  timeZone: string | null
  eligibleAmount: string
  minimum: string | null
  shortfall: string | null
  baseFee: string | null
  freeDeliveryFrom: string | null
  ordinaryFee: string | null
  deliveryFee: string | null
  amountDue: string | null
  cutoffLocal: string | null
  closingLocal: string | null
  interval: DeliveryTimeIntervalEvidence | null
  areaId: string | null
  areaNameAr: string | null
  areaNameEn: string | null
  quoteFingerprint: string
  exceptions: DeliveryExceptionEvidence[]
  /** The next future service window for cutoff and closure recovery. */
  nextOpening?: DeliveryHoursWindow | null
}

/** The local states of a register delivery draft (plan §10.2). */
export const DELIVERY_DRAFT_STATES = [
  'DRAFT_LOCAL',
  'REVALIDATING',
  'CONFIRMED_SENT',
  'AWAITING_FEE_CONFIRMATION',
  'REJECTED',
  'RETRY_PENDING',
  'DISCARDED',
] as const

export type DeliveryDraftState = (typeof DELIVERY_DRAFT_STATES)[number]

/**
 * The immutable identity generated at local draft creation. The client order
 * id is also the reconnect Idempotency-Key and the durable offline_client_order
 * uniqueness value.
 */
export interface DeliveryDraftIdentity {
  tenantId: string
  branchId: string
  clientOrderId: string
  deviceId: string
  posProfileId: string
  localRevision: number
}

/** One submitted line inside the durable confirmation. */
export interface DeliveryConfirmationKitchenLine {
  lineId: string
  itemId: string | null
  submittedQuantity: number
}

/**
 * The immutable successful reconnect result stored on the accepted order in
 * delivery_draft_confirmation (plan §5.4). The monetary columns of the order
 * remain authoritative for later financial operations.
 */
export interface DeliveryDraftConfirmation {
  schemaVersion: 1
  operationId: string
  draftKey: string
  clientOrderId: string
  deviceId: string
  posProfileId: string
  localRevision: number
  requestFingerprint: string
  orderId: string
  orderNo: string
  acceptedOrderVersion: number
  currency: string
  eligibleAmount: string
  deliveryFee: string
  amountDue: string
  decisionRevision: number
  policyRevision: number | null
  exceptions: DeliveryExceptionEvidence[]
  kitchen: {
    state: 'sent'
    batchId: string
    sentQuantity: number
    lines: DeliveryConfirmationKitchenLine[]
  }
  confirmedAt: string
  submittedAt: string
  outcome: 'CONFIRMED'
}

/** The successful response of a reconnect confirmation (plan §8.6). */
export interface DeliveryConfirmedOutcome {
  outcome: 'CONFIRMED'
  clientOrderId: string
  orderId: string
  orderNo: string
  currency: string
  deliveryFee: string
  amountDue: string
  acceptedAt: string
  updatedAt: string
  kitchen: {
    state: 'sent'
    batchId: string
    sentQuantity: number
  }
}

/** The commercial review response of a reconnect confirmation (plan §8.6). */
export interface DeliveryFeeChangedOutcome {
  outcome: 'FEE_CHANGED'
  previousFee: string | null
  deliveryFee: string | null
  previousTotal: string | null
  amountDue: string | null
  currency: string
  changedComponents: string[]
  quoteFingerprint: string
}

/** The refusal response of a reconnect confirmation (plan §8.6). */
export interface DeliveryRejectedOutcome {
  outcome: 'REJECTED'
  code: DeliveryRefusalCode
  cutoffLocal?: string | null
  closingLocal?: string | null
  timeZone?: string | null
}

export type DeliveryConfirmationOutcome =
  | DeliveryConfirmedOutcome
  | DeliveryFeeChangedOutcome
  | DeliveryRejectedOutcome
