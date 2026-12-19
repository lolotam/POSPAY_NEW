import { compareMoney, fromMinor, sumMoney, toMinor } from '@/lib/money'

export const SERVICE_CHARGE_BPS_MAX = 10000
export const SERVICE_CHARGE_REASON_MAX_LENGTH = 500
export const GCC_SERVICE_CURRENCIES = ['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'] as const

const ZERO = BigInt(0)
const HALF_BPS = BigInt(5000)
const BPS_SCALE = BigInt(10000)
const HUNDRED = BigInt(100)

export interface TaxComponentEvidence {
  amount: string | number
  includedInPrice: boolean
}

export type ServicePercentageParse =
  | { ok: true; bps: number; percentage: string }
  | { ok: false }

/**
 * Parses an exact percentage text (max two decimals) into integer basis points.
 * Zero, negative, over 100 and malformed texts are refused.
 */
export function parseServicePercentage(input: unknown): ServicePercentageParse {
  if (typeof input !== 'string') return { ok: false }
  const text = input.trim()
  const match = /^(?:0|[1-9]\d{0,2})(?:\.(\d{1,2}))?$/.exec(text)
  if (!match) return { ok: false }
  const whole = BigInt(text.split('.')[0])
  const fraction = (match[1] ?? '').padEnd(2, '0')
  const bps = whole * HUNDRED + BigInt(fraction || '0')
  if (bps <= ZERO || bps > BigInt(SERVICE_CHARGE_BPS_MAX)) return { ok: false }
  return { ok: true, bps: Number(bps), percentage: formatServicePercentage(Number(bps)) }
}

/** Two-decimal canonical percentage text (12.50). */
export function formatServicePercentage(bps: number): string {
  if (!Number.isInteger(bps) || bps < 0 || bps > SERVICE_CHARGE_BPS_MAX) {
    throw new RangeError('Invalid service charge rate')
  }
  return (bps / 100).toFixed(2)
}

/** Short label without trailing zeros (10, 12.5, 12.25). */
export function servicePercentageLabel(bps: number): string {
  return formatServicePercentage(bps).replace(/\.?0+$/, '')
}

/** One bill-level half-up service amount in minor units. */
export function serviceChargeMinor(eligibleMinor: bigint, rateBps: number): bigint {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > SERVICE_CHARGE_BPS_MAX) {
    throw new RangeError('Invalid service charge rate')
  }
  if (eligibleMinor <= ZERO || rateBps === 0) return ZERO
  return (eligibleMinor * BigInt(rateBps) + HALF_BPS) / BPS_SCALE
}

/** Sum of tax components already included in the displayed line price. */
export function includedTaxText(breakdown: readonly TaxComponentEvidence[] | null | undefined, currency: string): string {
  if (!breakdown?.length) return fromMinor(ZERO, currency)
  return sumMoney(
    breakdown.filter((component) => component.includedInPrice).map((component) => String(component.amount)),
    currency,
  )
}

export interface ServiceLineContribution {
  gross: string
  discountShare: string
  taxBreakdown?: readonly TaxComponentEvidence[] | null
  giftCard?: boolean
}

/** Eligible merchandise contribution of one accepted line after discounts and included tax. */
export function eligibleServiceLineBase(line: ServiceLineContribution, currency: string): string {
  const zero = fromMinor(ZERO, currency)
  if (line.giftCard) return zero
  const net = fromMinor(toMinor(line.gross, currency) - toMinor(line.discountShare, currency), currency)
  if (compareMoney(net, zero, currency) <= 0) return zero
  const included = includedTaxText(line.taxBreakdown ?? null, currency)
  const base = fromMinor(toMinor(net, currency) - toMinor(included, currency), currency)
  return compareMoney(base, zero, currency) < 0 ? zero : base
}

export interface ServiceCalculationInput {
  lines: readonly ServiceLineContribution[]
  rateBps: number | null
  eligible: boolean
  removed?: boolean
  currency: string
}

export interface ServiceCalculationResult {
  base: string
  amount: string
  baseMinor: bigint
  amountMinor: bigint
  lineBases: string[]
}

/** Shared accepted calculation: one half-up bill-level service amount. */
export function calculateServiceCharge(input: ServiceCalculationInput): ServiceCalculationResult {
  const { lines, rateBps, eligible, removed = false, currency } = input
  const zero = fromMinor(ZERO, currency)
  if (!eligible) {
    return { base: zero, amount: zero, baseMinor: ZERO, amountMinor: ZERO, lineBases: lines.map(() => zero) }
  }
  const lineBases = lines.map((line) => eligibleServiceLineBase(line, currency))
  const base = sumMoney(lineBases, currency)
  const baseMinor = toMinor(base, currency)
  if (removed || rateBps === null || rateBps <= 0) {
    return { base, amount: zero, baseMinor, amountMinor: ZERO, lineBases }
  }
  const amountMinor = serviceChargeMinor(baseMinor, rateBps)
  return { base, amount: fromMinor(amountMinor, currency), baseMinor, amountMinor, lineBases }
}

export interface OperationalServicePolicy {
  enabled: boolean
  percentage: string
  rateBps: number
  revision: number
}

/** Read-only operational policy evidence for authorized order-taking clients. */
export function operationalServicePolicy(input: {
  enabled: boolean; rateBps: number | null; revision: number
}): OperationalServicePolicy {
  const rateBps = input.enabled && input.rateBps !== null && input.rateBps > 0 ? input.rateBps : 0
  return {
    enabled: input.enabled,
    percentage: formatServicePercentage(rateBps),
    rateBps,
    revision: input.revision,
  }
}

export interface ServicePolicyTenantFields {
  enabled: boolean
  rateBps: number | null
  revision: number
  currency: string
}

export interface ServicePolicySnapshotFields {
  servicePolicyRevision: number
  serviceRateBps: number
  serviceBase: string
  serviceAmount: string
  serviceCurrency: string
}

/**
 * Captures the tenant policy for a newly created order. A disabled policy is
 * stored as rate zero with its revision; a currency outside the GCC set keeps
 * the order on the legacy zero-service shape.
 */
export function captureServicePolicy(input: ServicePolicyTenantFields): ServicePolicySnapshotFields | null {
  if (!(GCC_SERVICE_CURRENCIES as readonly string[]).includes(input.currency)) return null
  const rateBps = input.enabled && input.rateBps !== null && input.rateBps > 0 ? input.rateBps : 0
  return {
    servicePolicyRevision: input.revision,
    serviceRateBps: rateBps,
    // The first pricing of the order fills the accepted base and amount from
    // its lines; the initial zero keeps the snapshot complete for that pricing.
    serviceBase: '0',
    serviceAmount: '0',
    serviceCurrency: input.currency,
  }
}

export interface ServiceSnapshotRow {
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceAmount: string | null
  serviceCurrency: string | null
}

/** A legacy order has no accepted policy snapshot at all. */
export function hasServiceSnapshot(row: ServiceSnapshotRow): boolean {
  return row.servicePolicyRevision !== null && row.serviceRateBps !== null &&
    row.serviceBase !== null && row.serviceAmount !== null && row.serviceCurrency !== null
}

export interface ServiceChargeSummary {
  available: boolean
  eligible: boolean
  policyRevision: number | null
  rateBps: number | null
  percentage: string | null
  base: string
  amount: string
  currency: string
  removed: boolean
  removalId: string | null
  removedAmount: string | null
  lineBases: string[]
}

export interface ServiceSummaryOrderFields extends ServiceSnapshotRow {
  orderType: string
  serviceRemovedAt: Date | string | null
  serviceRemovedAmount: string | null
  serviceRemovalId: string | null
}

/** Builds the shared read projection of the accepted service of an order. */
export function buildServiceSummary(
  order: ServiceSummaryOrderFields,
  calculation: ServiceCalculationResult,
  currency: string,
): ServiceChargeSummary {
  const available = hasServiceSnapshot(order)
  const removed = order.serviceRemovedAt !== null && order.serviceRemovalId !== null
  if (!available) {
    return {
      available: false, eligible: false, policyRevision: null, rateBps: null, percentage: null,
      base: fromMinor(ZERO, currency), amount: fromMinor(ZERO, currency), currency,
      removed: false, removalId: null, removedAmount: null, lineBases: calculation.lineBases,
    }
  }
  const rateBps = order.serviceRateBps as number
  return {
    available: true,
    eligible: order.orderType === 'dine_in',
    policyRevision: order.servicePolicyRevision,
    rateBps,
    percentage: formatServicePercentage(rateBps),
    base: calculation.base,
    amount: calculation.amount,
    currency: order.serviceCurrency ?? currency,
    removed,
    removalId: order.serviceRemovalId,
    removedAmount: order.serviceRemovedAmount,
    lineBases: calculation.lineBases,
  }
}

export interface CumulativeServiceEntitlementInput {
  originalService: string
  originalBase: string
  cumulativeEligibleReturned: string
  priorReversals: string
  currency: string
}

export interface CumulativeServiceEntitlement {
  entitled: string
  currentReversal: string
}

/**
 * Invoice-based cumulative entitlement: the original stored service line is the
 * ceiling, proportional to the eligible returned value, and the current return
 * releases the difference from prior effective reversals.
 */
export function cumulativeServiceEntitlement(input: CumulativeServiceEntitlementInput): CumulativeServiceEntitlement {
  const two = BigInt(2)
  const originalServiceMinor = toMinor(input.originalService, input.currency)
  const originalBaseMinor = toMinor(input.originalBase, input.currency)
  const returnedMinor = toMinor(input.cumulativeEligibleReturned, input.currency)
  const priorMinor = toMinor(input.priorReversals, input.currency)
  const maxService = originalServiceMinor < ZERO ? ZERO : originalServiceMinor
  let entitledMinor: bigint
  if (maxService <= ZERO || returnedMinor <= ZERO) {
    entitledMinor = ZERO
  } else if (originalBaseMinor > ZERO) {
    entitledMinor = (maxService * returnedMinor + originalBaseMinor / two) / originalBaseMinor
  } else {
    // A zero-base split share releases its accepted service on a full return.
    entitledMinor = maxService
  }
  if (entitledMinor > maxService) entitledMinor = maxService
  if (entitledMinor < ZERO) entitledMinor = ZERO
  const currentMinor = entitledMinor - priorMinor
  return {
    entitled: fromMinor(entitledMinor, input.currency),
    currentReversal: fromMinor(currentMinor > ZERO ? currentMinor : ZERO, input.currency),
  }
}
