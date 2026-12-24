/**
 * Exact commercial calculations of restaurant delivery (spec FR-015–FR-020,
 * FR-027; plan §6.2).
 *
 * Every amount is validated before the shared money helpers may normalize it:
 * excessive precision, negative values, grouping, exponent forms, unsupported
 * currencies and values outside the money column range are refused. The
 * calculation is pure, deterministic and independent from persistence.
 */
import {
  addMoney,
  compareMoney,
  compareMoneyExact,
  currencyDecimals,
  fromMinor,
  isSupportedCurrency,
  MONEY_STORAGE_SCALE,
  mulMoney,
  roundMoney,
  subMoney,
  toDbAmount,
} from '@/lib/money'
import type { MinimumWaiverEvidence } from './types'

/** Fee states kept distinct by the commercial layer (plan §6.2). */
export type DeliveryFeeState = 'unknown' | 'provisional_zero' | 'confirmed_zero' | 'confirmed_positive'

/** How a charge was qualified. */
export type DeliveryQualification = 'free_delivery' | 'base_fee' | 'manual' | 'unknown'

/** The value and state of one delivery charge. */
export interface DeliveryFeeValue {
  currency: string
  state: DeliveryFeeState
  amount: string | null
  confirmed: boolean
}

/** The refusal code a failed minimum produces when no waiver is granted. */
export type DeliveryMinimumRefusal = 'DELIVERY_MINIMUM_NOT_MET' | null

export interface DeliveryChargeCalculation {
  policyMode: 'governed' | 'manual'
  currency: string
  eligibleAmount: string
  minimum: string | null
  shortfall: string | null
  baseFee: string | null
  freeDeliveryFrom: string | null
  minimumMet: boolean
  freeDeliveryQualified: boolean
  qualification: DeliveryQualification
  ordinaryFee: string | null
  deliveryFee: string | null
  amountDue: string | null
  feeState: DeliveryFeeState
  minimumWaived: boolean
  minimumWaiver: MinimumWaiverEvidence | null
  feeChangeApplied: boolean
  minimumRefusalCode: DeliveryMinimumRefusal
}

export interface GovernedDeliveryPricingInput {
  currency: string
  eligibleAmount: string
  /** The configured area fee. Missing/unknown never establishes free delivery. */
  baseFee: string | null | undefined
  minimumOrder?: string | null
  freeDeliveryFrom?: string | null
  /** Apply MINIMUM_NOT_MET only when explicitly granted. */
  waiveMinimum?: boolean
  /** Apply a separately authorized FEE_CHANGE final fee. */
  newFee?: string | null
}

export interface ManualDeliveryPricingInput {
  currency: string
  eligibleAmount: string
  /** The manually authorized charge; missing/unknown is distinct from zero. */
  fee: string | null | undefined
  /** False marks a local provisional zero that is not confirmed server-side. */
  confirmed?: boolean
}

export type DeliveryPricingInput =
  | ({ policyMode: 'governed' } & GovernedDeliveryPricingInput)
  | ({ policyMode: 'manual' } & ManualDeliveryPricingInput)

/** A refused calculation input (precision, sign, range, currency or tariff). */
export class DeliveryCalculationError extends RangeError {
  constructor(message: string) {
    super(message)
    this.name = 'DeliveryCalculationError'
  }
}

const AMOUNT_PATTERN = /^(0|[1-9]\d{0,10})(?:\.(\d+))?$/
const MAX_INTEGER_DIGITS = 11

/**
 * Validate and normalize one strict nonnegative delivery amount.
 *
 * Persisted money columns hold three decimals, so storage text of a
 * two-decimal currency (for example '1.250' for SAR) is accepted when its
 * extra digit is zero. Any non-zero digit beyond the currency minor unit is
 * refused before rounding could hide it.
 */
export function normalizeDeliveryAmount(
  value: string,
  currency: string,
  field = 'amount',
): string {
  if (!isSupportedCurrency(currency)) {
    throw new DeliveryCalculationError(`Unsupported delivery currency: ${currency}`)
  }
  if (typeof value !== 'string') {
    throw new DeliveryCalculationError(`${field} must be a decimal string`)
  }
  const match = AMOUNT_PATTERN.exec(value)
  if (!match) {
    throw new DeliveryCalculationError(`${field} must be a canonical nonnegative decimal`)
  }
  const fraction = match[2] ?? ''
  if (fraction.length > MONEY_STORAGE_SCALE) {
    throw new DeliveryCalculationError(`${field} has excessive precision`)
  }
  const decimals = currencyDecimals(currency)
  if (fraction.length > decimals && /[1-9]/.test(fraction.slice(decimals))) {
    throw new DeliveryCalculationError(
      `${field} has more precision than ${currency} supports`,
    )
  }
  // Validates the column range through the shared money helper.
  toDbAmount(value, currency, { integerDigits: MAX_INTEGER_DIGITS })
  return roundMoney(value, currency)
}

/** Whether two fees represent the same confirmed amount, or are both unknown. */
export function deliveryFeesMatch(
  submitted: string | null | undefined,
  expected: string | null | undefined,
  currency: string,
): boolean {
  if (submitted === null || submitted === undefined) {
    return expected === null || expected === undefined
  }
  if (expected === null || expected === undefined) return false
  const left = normalizeDeliveryAmount(submitted, currency, 'submitted fee')
  const right = normalizeDeliveryAmount(expected, currency, 'expected fee')
  return compareMoneyExact(left, right) === 0
}

/** Classify a fee without conflating unknown, provisional zero and confirmed values. */
export function classifyDeliveryFee(
  amount: string | null | undefined,
  currency: string,
  options?: { confirmed?: boolean },
): DeliveryFeeValue {
  if (amount === null || amount === undefined) {
    return { currency, state: 'unknown', amount: null, confirmed: false }
  }
  const normalized = normalizeDeliveryAmount(amount, currency, 'fee')
  const confirmed = options?.confirmed !== false
  if (compareMoney(normalized, '0', currency) === 0) {
    return confirmed
      ? { currency, state: 'confirmed_zero', amount: normalized, confirmed: true }
      : { currency, state: 'provisional_zero', amount: normalized, confirmed: false }
  }
  return { currency, state: 'confirmed_positive', amount: normalized, confirmed }
}

/** The merchandise total of one persisted priced line. */
export function calculateLineTotal(
  unitPrice: string,
  quantity: number,
  currency: string,
): string {
  const normalizedUnit = normalizeDeliveryAmount(unitPrice, currency, 'unit price')
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new DeliveryCalculationError('Line quantity must be a nonnegative integer')
  }
  return mulMoney(normalizedUnit, String(quantity), currency)
}

/** Eligible merchandise: the exact merchandise subtotal less its authorized discount. */
export function calculateEligibleMerchandise(input: {
  currency: string
  subtotal: string
  discount: string
}): string {
  const { currency } = input
  const subtotal = normalizeDeliveryAmount(input.subtotal, currency, 'subtotal')
  const discount = normalizeDeliveryAmount(input.discount, currency, 'discount')
  if (compareMoney(discount, subtotal, currency) > 0) {
    throw new DeliveryCalculationError('Discount exceeds the merchandise subtotal')
  }
  return subMoney(subtotal, discount, currency)
}

function optionalAmount(
  value: string | null | undefined,
  currency: string,
  field: string,
): string | null {
  if (value === null || value === undefined) return null
  return normalizeDeliveryAmount(value, currency, field)
}

function baseResult(
  policyMode: 'governed' | 'manual',
  currency: string,
  eligibleAmount: string,
): DeliveryChargeCalculation {
  return {
    policyMode,
    currency,
    eligibleAmount,
    minimum: null,
    shortfall: null,
    baseFee: null,
    freeDeliveryFrom: null,
    minimumMet: true,
    freeDeliveryQualified: false,
    qualification: 'unknown',
    ordinaryFee: null,
    deliveryFee: null,
    amountDue: null,
    feeState: 'unknown',
    minimumWaived: false,
    minimumWaiver: null,
    feeChangeApplied: false,
    minimumRefusalCode: null,
  }
}

export function calculateGovernedDelivery(
  input: GovernedDeliveryPricingInput,
): DeliveryChargeCalculation {
  const { currency } = input
  const eligibleAmount = normalizeDeliveryAmount(input.eligibleAmount, currency, 'eligible amount')
  const minimum = optionalAmount(input.minimumOrder, currency, 'minimum order')
  const freeDeliveryFrom = optionalAmount(input.freeDeliveryFrom, currency, 'free delivery threshold')
  if (minimum !== null && freeDeliveryFrom !== null &&
      compareMoney(freeDeliveryFrom, minimum, currency) < 0) {
    throw new DeliveryCalculationError('Free-delivery threshold cannot be below the minimum order')
  }
  const baseFee = optionalAmount(input.baseFee, currency, 'base fee')
  const newFee = optionalAmount(input.newFee, currency, 'replacement fee')

  const result = baseResult('governed', currency, eligibleAmount)
  result.minimum = minimum
  result.baseFee = baseFee
  result.freeDeliveryFrom = freeDeliveryFrom

  const minimumMet = minimum === null || compareMoney(eligibleAmount, minimum, currency) >= 0
  result.minimumMet = minimumMet
  result.shortfall = minimum !== null && !minimumMet
    ? subMoney(minimum, eligibleAmount, currency)
    : null

  if (input.waiveMinimum) {
    if (minimum === null || minimumMet || result.shortfall === null) {
      throw new DeliveryCalculationError('A minimum waiver requires a failed minimum order')
    }
    result.minimumWaived = true
    result.minimumWaiver = {
      eligibleAmount,
      minimum,
      shortfall: result.shortfall,
    }
  }

  result.minimumRefusalCode =
    !minimumMet && !result.minimumWaived ? 'DELIVERY_MINIMUM_NOT_MET' : null

  // An unknown base fee cannot establish free delivery or a confirmed charge.
  const freeQualified = baseFee !== null && freeDeliveryFrom !== null &&
    compareMoney(eligibleAmount, freeDeliveryFrom, currency) >= 0
  result.freeDeliveryQualified = freeQualified

  if (baseFee === null) {
    if (newFee !== null) {
      const fee = classifyDeliveryFee(newFee, currency)
      result.qualification = 'base_fee'
      result.deliveryFee = fee.amount
      result.feeState = fee.state
      result.amountDue = fee.amount === null
        ? null
        : addMoney(eligibleAmount, fee.amount, currency)
      result.feeChangeApplied = true
    } else {
      result.qualification = 'unknown'
    }
    return result
  }

  const ordinaryFee = freeQualified ? fromMinor(BigInt(0), currency) : baseFee
  result.ordinaryFee = ordinaryFee
  result.qualification = freeQualified ? 'free_delivery' : 'base_fee'

  const finalFee = newFee !== null ? newFee : ordinaryFee
  const fee = classifyDeliveryFee(finalFee, currency)
  result.feeChangeApplied = newFee !== null
  result.deliveryFee = fee.amount
  result.feeState = fee.state
  result.amountDue = addMoney(eligibleAmount, finalFee, currency)
  return result
}

export function calculateManualDelivery(
  input: ManualDeliveryPricingInput,
): DeliveryChargeCalculation {
  const { currency } = input
  const eligibleAmount = normalizeDeliveryAmount(input.eligibleAmount, currency, 'eligible amount')
  const result = baseResult('manual', currency, eligibleAmount)
  if (input.fee === null || input.fee === undefined) return result

  const fee = classifyDeliveryFee(input.fee, currency, { confirmed: input.confirmed })
  result.feeState = fee.state
  if (fee.state === 'provisional_zero') {
    // A local placeholder zero is not a confirmed charge or a free delivery.
    result.qualification = 'unknown'
    return result
  }
  result.qualification = 'manual'
  result.deliveryFee = fee.amount
  result.amountDue = fee.amount === null
    ? null
    : addMoney(eligibleAmount, fee.amount, currency)
  return result
}

/** Evaluate a governed or manual delivery basket through one entry point. */
export function calculateDeliveryCharge(
  input: DeliveryPricingInput,
): DeliveryChargeCalculation {
  if (input.policyMode === 'governed') return calculateGovernedDelivery(input)
  return calculateManualDelivery(input)
}

/** The settlement total: the priced restaurant header plus the applicable fee. */
export function addDeliveryChargeToTotal(
  headerTotal: string,
  deliveryFee: string,
  currency: string,
): string {
  const header = normalizeDeliveryAmount(headerTotal, currency, 'header total')
  const fee = normalizeDeliveryAmount(deliveryFee, currency, 'delivery fee')
  return addMoney(header, fee, currency)
}
