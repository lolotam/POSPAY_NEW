/**
 * Service charge entitlement of a linked return (station 5.2, US4).
 *
 * The original invoice's stored service line is the maximum reversible
 * amount. The cumulative eligible returned value is built from the original
 * merchandise lines only: service lines are never merchandise, never
 * selectable and never consume merchandise quantity. The entitlement is
 * proportional to the eligible goods that came back so far, and the current
 * return releases the difference from the effective reversals of the earlier
 * returns. A zero-base invoice releases its accepted service on the final
 * eligible return without a division by zero.
 *
 * Every amount is exact decimal text at the decimals of the currency of the
 * company and every operation is one of the operations of `@/lib/money` or
 * an exact bigint operation on minor units.
 */

import { absMoney, addMoney, compareMoney, fromMinor, roundMoney, subMoney, sumMoney, toMinor } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { parseQuantityMills } from '@/lib/utils/quantity-values'
import {
  cumulativeServiceEntitlement,
  eligibleServiceLineBase,
  type TaxComponentEvidence,
} from '@/lib/pos/restaurant-service-charge'

const ZERO = BigInt(0)
const TWO = BigInt(2)

/** The kinds of a sale line: ordinary merchandise or the dedicated service line. */
export const SERVICE_CHARGE_LINE_KIND = 'service_charge'

/** One stored sale line, of the original invoice or of an earlier/current return. */
export interface ServiceChargeLineLike {
  id?: string | null
  itemId?: string | null
  itemName?: string | null
  name?: string | null
  unitPrice: string | number
  quantity: string | number
  total: string | number
  discount?: string | number | null
  taxAmount?: string | number | null
  taxBreakdown?: unknown
  lineKind?: string | null
  serviceEligibleBase?: string | number | null
  originalSaleItemId?: string | null
}

/** The stored service evidence of the original invoice header. */
export interface OriginalSaleServiceFields {
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | number | null
  serviceAmount: string | number | null
  serviceRemovalId: string | null
}

/** The stored service evidence of the original invoice. */
export interface OriginalServiceChargeEvidence {
  /** Whether the original invoice carries a positive stored service line. */
  hasPositiveService: boolean
  /** The positive magnitude of the stored service line, or zero. */
  originalService: string
  /** The stored eligible merchandise base of the original invoice. */
  originalBase: string
  /** The stored accepted rate of the original invoice. */
  originalRateBps: number | null
  /** The stored accepted policy revision of the original invoice. */
  originalPolicyRevision: number | null
  /** The originating removal identity of the original invoice, when any. */
  originalRemovalId: string | null
  /** The id of the stored service line of the original invoice, when present. */
  serviceLineId: string | null
  /** The merchandise lines of the original invoice (service lines excluded). */
  goodsLines: ServiceChargeLineLike[]
}

function lineName(line: ServiceChargeLineLike): string {
  return line.itemName ?? line.name ?? ''
}

function isServiceLine(line: ServiceChargeLineLike): boolean {
  return line.lineKind === SERVICE_CHARGE_LINE_KIND
}

/**
 * The eligible merchandise contribution of a stored line.
 *
 * A line that stores its accepted eligible base uses it. A historical line
 * without that evidence derives the base from its own amount, discount and
 * tax breakdown, the way the shared calculation does.
 */
export function eligibleGoodsLineBase(line: ServiceChargeLineLike, currency: string): string {
  const zero = roundMoney('0', currency)
  if (isServiceLine(line)) return zero
  const stored = line.serviceEligibleBase
  if (stored !== null && stored !== undefined && String(stored).trim() !== '') {
    return absMoney(moneyText(stored, currency), currency)
  }
  const breakdown = Array.isArray(line.taxBreakdown)
    ? (line.taxBreakdown as TaxComponentEvidence[])
    : null
  const total = absMoney(moneyText(line.total, currency), currency)
  const discount = absMoney(moneyText(line.discount ?? '0', currency), currency)
  if (breakdown && breakdown.length > 0) {
    return eligibleServiceLineBase(
      {
        gross: addMoney(total, discount, currency),
        discountShare: discount,
        taxBreakdown: breakdown,
      },
      currency,
    )
  }
  const tax = absMoney(moneyText(line.taxAmount ?? '0', currency), currency)
  const base = subMoney(total, tax, currency)
  return compareMoney(base, zero, currency) > 0 ? base : zero
}

export class ServiceChargeMismatch extends Error {
  constructor() { super('SERVICE_CHARGE_MISMATCH') }
}

export function storedServiceMinor(
  header: string | number | null | undefined,
  lines: readonly { lineKind?: string | null; total?: string | number | null }[],
  currency: string,
): bigint | null {
  const service = lines.filter(line => line.lineKind === SERVICE_CHARGE_LINE_KIND)
  const amount = toMinor(header ?? '0', currency)
  if (!service.length) return amount === ZERO ? ZERO : null
  const value = service[0].total
  if (service.length !== 1 || value == null || amount < ZERO) return null
  const stored = toMinor(value, currency)
  return stored === amount ? stored : null
}

/**
 * Reads the stored service evidence of the original invoice: the single
 * positive stored service line is the ceiling, and the header supplies the
 * rate, the revision and the removal identity. A removed, disabled or
 * zero-service invoice has no positive service line and no reversable amount.
 */
export function originalServiceChargeEvidence(input: {
  originalSale: OriginalSaleServiceFields
  originalLines: readonly ServiceChargeLineLike[]
  currency: string
}): OriginalServiceChargeEvidence {
  const { currency } = input
  const zero = roundMoney('0', currency)
  const minor = storedServiceMinor(input.originalSale.serviceAmount, input.originalLines, currency)
  if (minor === null) throw new ServiceChargeMismatch()
  const hasPositiveService = minor > ZERO
  const originalService = fromMinor(minor, currency)
  const serviceLine = hasPositiveService ? input.originalLines.find(isServiceLine) : undefined
  const goodsLines = input.originalLines.filter((line) => !isServiceLine(line))
  const headerBase = input.originalSale.serviceBase
  const storedHeaderBase =
    headerBase !== null && headerBase !== undefined && String(headerBase).trim() !== ''
      ? absMoney(moneyText(headerBase, currency), currency)
      : zero
  const originalBase =
    compareMoney(storedHeaderBase, zero, currency) > 0
      ? storedHeaderBase
      : sumMoney(
          goodsLines.map((line) => eligibleGoodsLineBase(line, currency)),
          currency,
        )
  return {
    hasPositiveService,
    originalService: hasPositiveService ? originalService : zero,
    originalBase,
    originalRateBps: input.originalSale.serviceRateBps ?? null,
    originalPolicyRevision: input.originalSale.servicePolicyRevision ?? null,
    originalRemovalId: input.originalSale.serviceRemovalId ?? null,
    serviceLineId: serviceLine?.id ?? null,
    goodsLines,
  }
}

interface GoodsLineState {
  id: string | null
  itemId: string | null
  itemName: string
  unitPrice: string
  origQty: number
  returnedQty: number
  baseMinor: bigint
}

function buildGoodsStates(originalLines: readonly ServiceChargeLineLike[], currency: string): GoodsLineState[] {
  return originalLines
    .filter((line) => !isServiceLine(line))
    .map((line) => ({
      id: line.id ?? null,
      itemId: line.itemId ?? null,
      itemName: lineName(line),
      unitPrice: moneyText(line.unitPrice, currency),
      origQty: Math.abs(parseQuantityMills(line.quantity)),
      returnedQty: 0,
      baseMinor: toMinor(eligibleGoodsLineBase(line, currency), currency),
    }))
}

function contributionMinor(state: GoodsLineState, quantity: number): bigint {
  if (quantity <= 0 || state.origQty <= 0 || state.baseMinor <= ZERO) return ZERO
  if (quantity >= state.origQty) return state.baseMinor
  const orig = BigInt(state.origQty)
  return (TWO * state.baseMinor * BigInt(quantity) + orig) / (TWO * orig)
}

function attributeReturnLine(
  states: readonly GoodsLineState[],
  line: ServiceChargeLineLike,
  currency: string,
): number {
  const quantity = Math.abs(parseQuantityMills(line.quantity))
  if (quantity <= 0 || states.length === 0) return 0
  const linePrice = moneyText(line.unitPrice, currency)
  const lineItemId = line.itemId ?? null
  const name = lineName(line)
  const matchesItem = (state: GoodsLineState) => Boolean(lineItemId) && state.itemId === lineItemId
  const matchesName = (state: GoodsLineState) => Boolean(name) && state.itemName === name
  const matchesPrice = (state: GoodsLineState) =>
    compareMoney(state.unitPrice, linePrice, currency) === 0
  const hasQuantity = (state: GoodsLineState) => state.origQty - state.returnedQty > 0
  const exact = line.originalSaleItemId
    ? states.filter((state) => state.id === line.originalSaleItemId)
    : []
  let candidates = exact
  if (candidates.length === 0) {
    const open = states.filter(hasQuantity)
    const byIdPrice = open.filter((state) => matchesItem(state) && matchesPrice(state))
    const byNamePrice = open.filter((state) => matchesName(state) && matchesPrice(state))
    const byId = open.filter(matchesItem)
    const byName = open.filter(matchesName)
    candidates =
      byIdPrice.length > 0
        ? byIdPrice
        : byNamePrice.length > 0
          ? byNamePrice
          : byId.length > 0
            ? byId
            : byName
  }
  let remaining = quantity
  let attributed = 0
  for (const state of candidates) {
    if (remaining <= 0) break
    const available = state.origQty - state.returnedQty
    if (available <= 0) continue
    const take = Math.min(available, remaining)
    state.returnedQty += take
    remaining -= take
    attributed += take
  }
  return attributed
}

function eligibleReturnedMinor(states: readonly GoodsLineState[]): bigint {
  return states.reduce((total, state) => total + contributionMinor(state, state.returnedQty), ZERO)
}

/** The cumulative eligible goods value that came back before and after the current return. */
export interface CumulativeEligibleReturnedResult {
  /** The eligible value returned by the earlier effective returns. */
  before: string
  /** The eligible value returned by this return. */
  current: string
  /** The cumulative eligible value returned including this return. */
  after: string
  /** Whether this return carries a positive quantity of a merchandise line. */
  hasReturnedQuantity: boolean
  /** Whether every merchandise line of the original invoice is fully returned. */
  allGoodsReturned: boolean
}

/**
 * Builds the cumulative eligible returned value of a return from the stored
 * merchandise lines of the original invoice and the quantity of the earlier
 * and current returns. Service return lines are excluded: they carry no
 * merchandise quantity and no eligible base.
 */
export function cumulativeEligibleServiceReturned(input: {
  originalLines: readonly ServiceChargeLineLike[]
  priorReturnLines: readonly ServiceChargeLineLike[]
  currentReturnLines: readonly ServiceChargeLineLike[]
  currency: string
}): CumulativeEligibleReturnedResult {
  const { currency } = input
  const states = buildGoodsStates(input.originalLines, currency)
  for (const line of input.priorReturnLines) {
    if (isServiceLine(line)) continue
    attributeReturnLine(states, line, currency)
  }
  const beforeMinor = eligibleReturnedMinor(states)
  let hasReturnedQuantity = false
  for (const line of input.currentReturnLines) {
    if (isServiceLine(line)) continue
    if (Math.abs(parseQuantityMills(line.quantity)) > 0) hasReturnedQuantity = true
    attributeReturnLine(states, line, currency)
  }
  const afterMinor = eligibleReturnedMinor(states)
  const currentMinor = afterMinor > beforeMinor ? afterMinor - beforeMinor : ZERO
  const allGoodsReturned = states.every(
    (state) => state.origQty <= 0 || state.returnedQty >= state.origQty,
  )
  return {
    before: fromMinor(beforeMinor, currency),
    current: fromMinor(currentMinor, currency),
    after: fromMinor(afterMinor, currency),
    hasReturnedQuantity,
    allGoodsReturned,
  }
}

/** The service entitlement of a linked return. */
export interface ServiceChargeReturnEntitlement {
  /** The cumulative service that the eligible goods returned so far are entitled to. */
  entitled: string
  /** The service to reverse on this return. */
  currentReversal: string
  /** The eligible goods value returned before this return. */
  eligibleReturnedBefore: string
  /** The cumulative eligible goods value returned including this return. */
  eligibleReturnedAfter: string
  /** The eligible goods value returned by this return. */
  currentEligibleReturned: string
  /** Whether this return carries a positive quantity of a merchandise line. */
  hasReturnedQuantity: boolean
  /** Whether the final eligible return takes the rest of the merchandise. */
  allGoodsReturned: boolean
}

/**
 * The cumulative service entitlement of a linked return.
 *
 * The entitlement is based on the original invoice's stored service line and
 * eligible base, never on the current rate or the current policy. The final
 * eligible return releases the remaining service exactly. A zero-base
 * invoice releases its accepted service only on the final eligible return.
 */
export function serviceChargeEntitlementForReturn(input: {
  evidence: OriginalServiceChargeEvidence
  originalLines: readonly ServiceChargeLineLike[]
  priorReturnLines: readonly ServiceChargeLineLike[]
  currentReturnLines: readonly ServiceChargeLineLike[]
  priorReversals: string | number
  currency: string
}): ServiceChargeReturnEntitlement {
  const { currency, evidence } = input
  const zero = roundMoney('0', currency)
  const cumulative = cumulativeEligibleServiceReturned({
    originalLines: input.originalLines,
    priorReturnLines: input.priorReturnLines,
    currentReturnLines: input.currentReturnLines,
    currency,
  })
  if (!evidence.hasPositiveService) {
    return {
      entitled: zero,
      currentReversal: zero,
      eligibleReturnedBefore: cumulative.before,
      eligibleReturnedAfter: cumulative.after,
      currentEligibleReturned: cumulative.current,
      hasReturnedQuantity: cumulative.hasReturnedQuantity,
      allGoodsReturned: cumulative.allGoodsReturned,
    }
  }
  const baseMinor = toMinor(evidence.originalBase, currency)
  let beforeMinor = toMinor(cumulative.before, currency)
  let afterMinor = toMinor(cumulative.after, currency)
  if (baseMinor > ZERO) {
    if (beforeMinor > baseMinor) beforeMinor = baseMinor
    if (afterMinor > baseMinor) afterMinor = baseMinor
    if (cumulative.allGoodsReturned) afterMinor = baseMinor
  }
  let cumulativeEligible: string
  if (baseMinor > ZERO) {
    cumulativeEligible = fromMinor(afterMinor, currency)
  } else {
    // A zero-base invoice carries no division: the full eligible return
    // releases the accepted service through the zero-base branch of the
    // shared cumulative entitlement.
    cumulativeEligible =
      cumulative.allGoodsReturned && cumulative.hasReturnedQuantity
        ? fromMinor(BigInt(1), currency)
        : zero
  }
  const entitlement = cumulativeServiceEntitlement({
    originalService: evidence.originalService,
    originalBase: evidence.originalBase,
    cumulativeEligibleReturned: cumulativeEligible,
    priorReversals: moneyText(input.priorReversals ?? '0', currency),
    currency,
  })
  const currentMinor = afterMinor > beforeMinor ? afterMinor - beforeMinor : ZERO
  return {
    entitled: entitlement.entitled,
    currentReversal: entitlement.currentReversal,
    eligibleReturnedBefore: fromMinor(beforeMinor, currency),
    eligibleReturnedAfter: fromMinor(afterMinor, currency),
    currentEligibleReturned: fromMinor(currentMinor, currency),
    hasReturnedQuantity: cumulative.hasReturnedQuantity,
    allGoodsReturned: cumulative.allGoodsReturned,
  }
}

/** The sum of the effective service reversals of the earlier returns of an invoice. */
export function sumPriorServiceReversals(
  returns: readonly { serviceAmount?: string | number | null }[],
  currency: string,
): string {
  const zero = roundMoney('0', currency)
  if (returns.length === 0) return zero
  return sumMoney(
    returns.map((row) =>
      absMoney(moneyText(row.serviceAmount ?? '0', currency), currency),
    ),
    currency,
  )
}
