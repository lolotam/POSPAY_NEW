/**
 * The stable machine code of a refusal the server answered with.
 *
 * A refusal carries a code (`code`) or a reason (`reason`) that never changes
 * with the language of the server, and an English sentence (`error`) that is
 * the text of the server and not the text of a screen.
 *
 * A screen answers with its own words: the sentence of the server is never
 * shown (fix round 2, P2-11). An unknown code falls back to a translated
 * generic message instead of the sentence of the server.
 */

/** The refusals of a shift the register knows how to answer. */
export const SHIFT_REFUSAL_CODES = ['OPEN_SHIFT_REQUIRED', 'SHIFT_NOT_OPEN'] as const

/** Stable refusal codes of the restaurant service charge contract (station 5.2). */
export const SERVICE_CHARGE_REFUSAL_CODES = [
  'SERVICE_CHARGE_RATE_INVALID',
  'SERVICE_CHARGE_INELIGIBLE',
  'SERVICE_CHARGE_FORBIDDEN',
  'SERVICE_CHARGE_REMOVAL_FORBIDDEN',
  'SERVICE_CHARGE_REASON_REQUIRED',
  'SERVICE_CHARGE_REASON_INVALID',
  'SERVICE_CHARGE_OVERRIDE_FORBIDDEN',
  'SERVICE_CHARGE_NOT_APPLIED',
  'SERVICE_CHARGE_ALREADY_REMOVED',
  'SERVICE_CHARGE_SPLIT_ACTIVE',
  'SERVICE_CHARGE_PAYMENT_STARTED',
  'SERVICE_CHARGE_BILL_CLOSED',
  'SERVICE_CHARGE_BILL_CHANGED',
  'SERVICE_CHARGE_MISMATCH',
  'SERVICE_CHARGE_REFUND_EXCEEDED',
  'SERVICE_CHARGE_OFFLINE_UNAVAILABLE',
  'SERVICE_CHARGE_REMOVAL_NOT_SAVED',
] as const

export type ServiceChargeRefusalCode = (typeof SERVICE_CHARGE_REFUSAL_CODES)[number]

export const SERVICE_CHARGE_REFUSAL_STATUS: Record<ServiceChargeRefusalCode, number> = {
  SERVICE_CHARGE_RATE_INVALID: 400,
  SERVICE_CHARGE_INELIGIBLE: 400,
  SERVICE_CHARGE_FORBIDDEN: 403,
  SERVICE_CHARGE_REMOVAL_FORBIDDEN: 403,
  SERVICE_CHARGE_REASON_REQUIRED: 400,
  SERVICE_CHARGE_REASON_INVALID: 400,
  SERVICE_CHARGE_OVERRIDE_FORBIDDEN: 403,
  SERVICE_CHARGE_NOT_APPLIED: 409,
  SERVICE_CHARGE_ALREADY_REMOVED: 409,
  SERVICE_CHARGE_SPLIT_ACTIVE: 409,
  SERVICE_CHARGE_PAYMENT_STARTED: 409,
  SERVICE_CHARGE_BILL_CLOSED: 409,
  SERVICE_CHARGE_BILL_CHANGED: 409,
  SERVICE_CHARGE_MISMATCH: 409,
  SERVICE_CHARGE_REFUND_EXCEEDED: 409,
  SERVICE_CHARGE_OFFLINE_UNAVAILABLE: 409,
  SERVICE_CHARGE_REMOVAL_NOT_SAVED: 409,
}

/** Accounting exception marker: never a refusal code. */
export const SERVICE_CHARGE_ORIGINAL_POSTING_MISSING = 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING' as const

export function isServiceChargeRefusalCode(code: string | null): code is ServiceChargeRefusalCode {
  return code !== null && (SERVICE_CHARGE_REFUSAL_CODES as readonly string[]).includes(code)
}

export type ShiftRefusalCode = (typeof SHIFT_REFUSAL_CODES)[number]

/** The machine code of a refusal, or null when the answer carries none. */
/** Refusal payload of a service charge refusal, serialized with its stable code. */
export function serviceChargeRefusalPayload(code: ServiceChargeRefusalCode, message?: string) {
  return { error: message ?? code, code }
}

export function readRefusalCode(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const { code, reason } = payload as { code?: unknown; reason?: unknown }
  if (typeof code === 'string' && code) return code
  if (typeof reason === 'string' && reason) return reason
  return null
}

/** Whether a refusal is one of the refusals of a shift the register knows. */
export function isShiftRefusalCode(code: string | null): code is ShiftRefusalCode {
  return code !== null && (SHIFT_REFUSAL_CODES as readonly string[]).includes(code)
}

/** The delivery refusals a register or screen knows how to answer. */
export const DELIVERY_REFUSAL_CODES = [
  'DELIVERY_SETTINGS_FORBIDDEN',
  'DELIVERY_CONFIG_INCOMPLETE',
  'DELIVERY_ZONE_INVALID',
  'DELIVERY_ZONE_OVERLAP',
  'DELIVERY_HOURS_INVALID',
  'DELIVERY_AREA_REQUIRED',
  'DELIVERY_ADDRESS_REQUIRED',
  'DELIVERY_PHONE_REQUIRED',
  'DELIVERY_OUT_OF_ZONE',
  'DELIVERY_ZONE_AMBIGUOUS',
  'DELIVERY_PREP_CUTOFF',
  'DELIVERY_BRANCH_CLOSED',
  'DELIVERY_MINIMUM_NOT_MET',
  'DELIVERY_FEE_MISMATCH',
  'DELIVERY_QUOTE_CHANGED',
  'DELIVERY_OVERRIDE_FORBIDDEN',
  'DELIVERY_OVERRIDE_REASON_REQUIRED',
  'DELIVERY_OVERRIDE_INVALID',
  'DELIVERY_SCHEDULING_UNSUPPORTED',
  'DELIVERY_REQUIRES_ONLINE',
  'DELIVERY_NOT_CONFIRMED',
  'DELIVERY_AVAILABILITY_UNAVAILABLE',
  // Retained existing refusal codes the delivery workflows reuse.
  'ORDER_TYPE_NOT_ALLOWED',
  'DELIVERY_SETTLEMENT_REQUIRES_ONLINE',
  'CONFLICT',
  'SPLIT_DELIVERY_FEE',
  'SPLIT_ONLINE_ONLY',
  'PAYMENT_VERIFICATION_PENDING',
  'SHIFT_NOT_OPEN',
] as const

export type DeliveryRefusalCode = (typeof DELIVERY_REFUSAL_CODES)[number]

/** The decision refusal codes a delivery commitment path answers with. */
export const DELIVERY_DECISION_REFUSAL_CODES = [
  'DELIVERY_AREA_REQUIRED',
  'DELIVERY_ADDRESS_REQUIRED',
  'DELIVERY_PHONE_REQUIRED',
  'DELIVERY_OUT_OF_ZONE',
  'DELIVERY_ZONE_AMBIGUOUS',
  'DELIVERY_PREP_CUTOFF',
  'DELIVERY_BRANCH_CLOSED',
  'DELIVERY_MINIMUM_NOT_MET',
  'DELIVERY_FEE_MISMATCH',
  'DELIVERY_QUOTE_CHANGED',
  'DELIVERY_NOT_CONFIRMED',
  'DELIVERY_AVAILABILITY_UNAVAILABLE',
] as const

/** Whether a refusal code is a delivery decision refusal. */
export function isDeliveryDecisionRefusalCode(code: string | null): boolean {
  return code !== null && (DELIVERY_DECISION_REFUSAL_CODES as readonly string[]).includes(code)
}

/** Whether a refusal code belongs to the delivery workflows. */
export function isDeliveryRefusalCode(code: string | null): code is DeliveryRefusalCode {
  return code !== null && (DELIVERY_REFUSAL_CODES as readonly string[]).includes(code)
}
