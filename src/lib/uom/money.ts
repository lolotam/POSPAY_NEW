import { fromMinor } from '@/lib/money/money'
import { currencyDecimals, isSupportedCurrency } from '@/lib/money/currencies'
import { uomError } from './errors'
import { parseExactDecimal, parseConversionFactor, pow10, normalizeExactDecimal } from './decimal'
import { gcd, parseQuantity } from './quantity'
import type { ConversionFactor, ExactDecimal, ExactRatio } from './types'

const ZERO = BigInt(0)
const ONE = BigInt(1)
const TWO = BigInt(2)
const SCALE_9 = BigInt(1000000000)
const MAX_AMOUNT_INTEGER_DIGITS = 11
/** Monetary columns are numeric(14,3); trailing fractional zeros are insignificant. */
const MAX_AMOUNT_TEXT_SCALE = 3

export function roundHalfUpRatio(numerator: bigint, denominator: bigint): bigint {
  if (denominator === ZERO) throw new RangeError('A ratio denominator must not be zero')
  const negative = (numerator < ZERO) !== (denominator < ZERO)
  const absNumerator = numerator < ZERO ? -numerator : numerator
  const absDenominator = denominator < ZERO ? -denominator : denominator
  const quotient = absNumerator / absDenominator
  const remainder = absNumerator % absDenominator
  const rounded = remainder * TWO >= absDenominator ? quotient + ONE : quotient
  return negative ? -rounded : rounded
}

function reduce(numerator: bigint, denominator: bigint): ExactRatio {
  if (denominator === ZERO) throw new RangeError('A ratio denominator must not be zero')
  if (denominator < ZERO) return reduce(-numerator, -denominator)
  if (numerator === ZERO) return { numerator: ZERO, denominator: ONE }
  const divisor = gcd(numerator, denominator)
  return { numerator: numerator / divisor, denominator: denominator / divisor }
}

/** Supported GCC currencies only; write paths refuse anything else. */
export function assertSupportedCurrency(currency: string): void {
  if (!isSupportedCurrency(currency)) {
    throw uomError('UOM_PRICE_INVALID', 'The currency is not supported')
  }
}

function validatedCurrencyDecimals(currency: string): 2 | 3 {
  assertSupportedCurrency(currency)
  return currencyDecimals(currency)
}

function priceMinor(value: unknown, currency: string): bigint {
  const decimals = validatedCurrencyDecimals(currency)
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: MAX_AMOUNT_INTEGER_DIGITS,
      maxScale: MAX_AMOUNT_TEXT_SCALE,
    })
  } catch {
    throw uomError('UOM_PRICE_INVALID')
  }
  const normalized = normalizeExactDecimal(parsed)
  if (normalized.scale > decimals) throw uomError('UOM_PRICE_INVALID')
  return normalized.coefficient * pow10(decimals - normalized.scale)
}

export function minorFromAmount(value: unknown, currency: string): bigint {
  return priceMinor(value, currency)
}

export function amountFromMinor(minor: bigint, currency: string): string {
  validatedCurrencyDecimals(currency)
  return fromMinor(minor, currency)
}

/** Rounds a rational monetary amount to the currency's minor unit once, half-up. */
export function moneyFromRatio(ratio: ExactRatio, currency: string): bigint {
  const decimals = validatedCurrencyDecimals(currency)
  return roundHalfUpRatio(ratio.numerator * pow10(decimals), ratio.denominator)
}

export interface ResolvedUnitPrice {
  source: 'explicit' | 'proportional'
  /** Exact rate in currency minor units per selected unit. */
  rate: ExactRatio
  unitPrice: string
}

export interface ResolveUnitPriceInput {
  baseUnitPrice: unknown
  explicitUnitPrice?: unknown
  currency: string
  factor: ConversionFactor
}

/**
 * Q1-A: an explicit price (including an authorised zero) takes precedence; without
 * an override the price is the base price multiplied by the exact conversion factor.
 */
export function resolveUnitPrice(input: ResolveUnitPriceInput): ResolvedUnitPrice {
  if (input.explicitUnitPrice !== undefined && input.explicitUnitPrice !== null) {
    const explicitMinor = priceMinor(input.explicitUnitPrice, input.currency)
    return {
      source: 'explicit',
      rate: { numerator: explicitMinor, denominator: ONE },
      unitPrice: fromMinor(explicitMinor, input.currency),
    }
  }
  const baseMinor = priceMinor(input.baseUnitPrice, input.currency)
  const rate = reduce(baseMinor * input.factor.scaled9, SCALE_9)
  return {
    source: 'proportional',
    rate,
    unitPrice: fromMinor(roundHalfUpRatio(rate.numerator, rate.denominator), input.currency),
  }
}

/** The line charge from an exact rate and entered/measured quantity, rounded once. */
export function lineTotalFromRate(
  rate: ExactRatio,
  quantity: ExactDecimal,
  currency: string,
): { minor: bigint; amount: string } {
  // The rate is already in currency minor units per selected unit, so the exact
  // product is rounded to minor units once, half-up.
  validatedCurrencyDecimals(currency)
  const minor = roundHalfUpRatio(
    rate.numerator * quantity.coefficient,
    rate.denominator * pow10(quantity.scale),
  )
  return { minor, amount: fromMinor(minor, currency) }
}

export interface CostResult {
  minor: bigint
  amount: string
  /** Exact minor units per base unit. */
  exactRate: ExactRatio
}

export function calculateBaseCost(input: {
  commercialValueMinor: bigint
  baseMills: bigint
  currency: string
}): CostResult {
  if (input.baseMills <= ZERO) throw new RangeError('Base quantity must be positive')
  validatedCurrencyDecimals(input.currency)
  const exactRate = reduce(input.commercialValueMinor * BigInt(1000), input.baseMills)
  const minor = roundHalfUpRatio(exactRate.numerator, exactRate.denominator)
  return { minor, amount: fromMinor(minor, input.currency), exactRate }
}

export function calculateWeightedCost(input: {
  previousValueMinor: bigint
  previousBaseMills: bigint
  incomingValueMinor: bigint
  incomingBaseMills: bigint
  currency: string
}): CostResult {
  const quantity = input.previousBaseMills + input.incomingBaseMills
  if (quantity <= ZERO) throw new RangeError('Combined quantity must be positive')
  validatedCurrencyDecimals(input.currency)
  const value = input.previousValueMinor + input.incomingValueMinor
  const exactRate = reduce(value * BigInt(1000), quantity)
  const minor = roundHalfUpRatio(exactRate.numerator, exactRate.denominator)
  return { minor, amount: fromMinor(minor, input.currency), exactRate }
}

export interface ReturnEntitlementInput {
  originalMinor: bigint
  originalBaseMills: bigint
  cumulativeReturnedBaseMills: bigint
  previouslyAllocatedMinor: bigint
}

/**
 * Cumulative partial-return allocation of one monetary component using the
 * original physical base quantity. Returns the nonnegative allocation for the
 * new cumulative returned quantity.
 */
export function allocateReturnEntitlement(input: ReturnEntitlementInput): bigint {
  if (input.originalMinor < ZERO || input.originalBaseMills <= ZERO) {
    throw new RangeError('Invalid original entitlement')
  }
  if (input.cumulativeReturnedBaseMills < ZERO
    || input.cumulativeReturnedBaseMills > input.originalBaseMills) {
    throw new RangeError('Cumulative returned quantity exceeds the original base quantity')
  }
  if (input.previouslyAllocatedMinor < ZERO || input.previouslyAllocatedMinor > input.originalMinor) {
    throw new RangeError('Previously allocated amount is inconsistent')
  }
  const remaining = input.originalMinor - input.previouslyAllocatedMinor
  if (input.cumulativeReturnedBaseMills === input.originalBaseMills) return remaining

  const targetCumulative = roundHalfUpRatio(
    input.originalMinor * input.cumulativeReturnedBaseMills,
    input.originalBaseMills,
  )
  const difference = targetCumulative - input.previouslyAllocatedMinor
  if (difference <= ZERO) return ZERO
  return difference > remaining ? remaining : difference
}

/** Helper for assertions on exact parse text used by callers and tests. */
export function parsePriceOrThrow(value: unknown, currency: string): bigint {
  if (typeof value !== 'string') throw uomError('UOM_PRICE_INVALID')
  return priceMinor(value, currency)
}

export function factorRatioOfText(factorText: string): ConversionFactor {
  return parseConversionFactor(factorText)
}

export function quantityOfText(value: string): ExactDecimal {
  return parseQuantity(value)
}
