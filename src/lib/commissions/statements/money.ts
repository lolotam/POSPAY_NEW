/**
 * Station 4.6: the exact monetary arithmetic of the salon commission statement
 * (specs/003-salon-commission-statement/data-model.md section 5).
 *
 * Every amount of the station is a decimal string at scale three. The sums run
 * on bigint thousandths, so no amount is ever read through a float and no third
 * decimal is rounded away because a currency happens to use two.
 *
 * The helpers take and return the text PostgreSQL gives back for a
 * `numeric(14,3)` column, and refuse an amount that leaves the supported range
 * of data-model.md section 5.1 before any row is written.
 */

import { parseMoney } from '@/lib/commissions/engine/domain'
import { formatMinorUnits } from '@/lib/commissions/rules'
import { isSupportedCurrency } from '@/lib/money/currencies'
import { roundMoney } from '@/lib/money/money'

// The project compiles to `ES2017`, where bigint literals do not exist, so every
// bigint here is built with a `BigInt(...)` call (src/lib/money/money.ts).
const ZERO = BigInt(0)

/** A decimal with at most three fractional digits, with an optional sign. */
const DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d{1,3}))?$/

/** A statement amount that is not a decimal, or that leaves the supported range. */
export class SalonStatementAmountError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SalonStatementAmountError'
  }
}

/** The exact value of a scale-three decimal string, in thousandths. */
export function toThousandths(value: string): bigint {
  const text = String(value).trim()
  try {
    // `parseMoney` carries the range of data-model.md section 5.1 through
    // `assertMoney`: -99,999,999,999.999 through 99,999,999,999.999.
    return parseMoney(text.replace(/^\+/, ''))
  } catch (error) {
    if (error instanceof RangeError) {
      throw new SalonStatementAmountError(
        `The amount "${text}" exceeds the supported range of a statement amount`,
      )
    }
    throw new SalonStatementAmountError(
      `A statement amount is not a decimal with at most three decimals: "${text}"`,
    )
  }
}

/** The scale-three decimal string of a number of thousandths. */
export function fromThousandths(units: bigint): string {
  return formatMinorUnits(units)
}

/** The exact sum of a list of amounts, in thousandths. */
function sumUnits(values: readonly string[]): bigint {
  let total = ZERO
  for (const value of values) total += toThousandths(value)
  return total
}

/** The exact sum of scale-three amounts; an empty list sums to `0.000`. */
export function sumThousandths(values: readonly string[]): string {
  return fromThousandths(sumUnits(values))
}

/** The exact sum of two scale-three amounts. */
export function addThousandths(a: string, b: string): string {
  return fromThousandths(toThousandths(a) + toThousandths(b))
}

/** The absolute value of a scale-three amount. */
export function absThousandths(value: string): string {
  const units = toThousandths(value)
  return fromThousandths(units < ZERO ? -units : units)
}

/** True when the amount is below zero. */
export function isNegativeThousandths(value: string): boolean {
  return toThousandths(value) < ZERO
}

/** True when the amount is exactly zero. */
export function isZeroThousandths(value: string): boolean {
  return toThousandths(value) === ZERO
}

/** True when the amount fits the eleven whole digits of `numeric(14,3)`. */
export function fitsStatementColumn(value: string): boolean {
  const match = DECIMAL_PATTERN.exec(String(value).trim())
  if (!match) return false
  return match[2].replace(/^0+(?=\d)/, '').length <= 11
}

/** Refuses an amount that leaves the supported range of data-model.md 5.1. */
export function assertStatementAmount(value: string): string {
  toThousandths(value)
  return value
}

/** The signed amount of one included event of the ledger. */
export interface SalonStatementEventAmount {
  kind: string
  amount: string
}

/** The derived financial model of data-model.md section 5. */
export interface SalonStatementTotals {
  gross: string
  deductions: string
  net: string
  carryIn: string
  due: string
}

/**
 * The exact totals of a membership: the earnings, the absolute value of the
 * reversals, the signed net of the events, the signed incoming carry and the
 * amount due. Every total is refused when it leaves the supported range.
 */
export function statementTotalsOf(
  events: readonly SalonStatementEventAmount[],
  carryAmounts: readonly string[],
): SalonStatementTotals {
  const grossUnits = sumUnits(
    events.filter((event) => event.kind === 'earn').map((event) => event.amount),
  )
  const deductionUnits = sumUnits(
    events.filter((event) => event.kind !== 'earn').map((event) => event.amount),
  )
  const netUnits = sumUnits(events.map((event) => event.amount))
  const carryUnits = sumUnits(carryAmounts)

  const totals: SalonStatementTotals = {
    gross: fromThousandths(grossUnits),
    deductions: fromThousandths(deductionUnits < ZERO ? -deductionUnits : deductionUnits),
    net: fromThousandths(netUnits),
    carryIn: fromThousandths(carryUnits),
    due: fromThousandths(netUnits + carryUnits),
  }

  for (const value of Object.values(totals)) assertStatementAmount(value)
  return totals
}

/** The disposition of an approved statement (data-model.md sections 2.2 and 5.2). */
export type SalonStatementDisposition = 'payable' | 'closed_zero' | 'carry_forward'

/** The result of the classification of an exact amount due. */
export interface SalonStatementApprovalResult {
  disposition: SalonStatementDisposition
  /** The currency-rounded amount the bank transfer settles, or null. */
  payable: string | null
}

/** The settlement reconciliation of an exact approved amount due (data-model.md section 5). */
export interface SalonStatementSettlement {
  /** The amount the bank transfer settles, at the precision of the currency. */
  payable: string | null
  /** The signed settled amount minus the exact approved amount, at scale three. */
  difference: string | null
}

/**
 * The settlement of an exact approved amount due: the amount rounded once,
 * half-up, to the minor unit of the currency, and the signed difference
 * against the exact amount. The answer is null when nothing can be settled.
 *
 * The rounding runs through the money helper of the project, so the currency
 * decides the precision and the exact amount is never read through a float.
 */
export function settlementOf(due: string, currency: string): SalonStatementSettlement {
  if (!isSupportedCurrency(currency)) {
    throw new SalonStatementAmountError(
      `An unsupported currency cannot settle a statement: "${currency}"`,
    )
  }

  // The exact amount is refused before anything is rounded.
  const units = toThousandths(due)
  if (units <= ZERO) return { payable: null, difference: null }

  const payable = roundMoney(due, currency)
  // A rounded amount that leaves the supported range is refused as well.
  const roundedUnits = toThousandths(payable)
  if (roundedUnits === ZERO) return { payable: null, difference: null }

  return { payable, difference: fromThousandths(roundedUnits - units) }
}

/**
 * Classifies the exact amount due of a statement the way an approval does:
 * a negative result and a positive result that would settle to zero are
 * carried, an exact zero closes the month, anything else is payable.
 */
export function classifyApprovalResult(due: string, currency: string): SalonStatementApprovalResult {
  const settlement = settlementOf(due, currency)
  if (settlement.payable !== null) {
    return { disposition: 'payable', payable: settlement.payable }
  }
  return {
    disposition: toThousandths(due) === ZERO ? 'closed_zero' : 'carry_forward',
    payable: null,
  }
}
