/** @jest-environment node */

/**
 * Station 4.6, T029: the exact money and the settlement rounding of the salon
 * commission statement (research.md R06, data-model.md sections 5 and 5.1,
 * contracts/api.md section 1, spec.md FR-018 to FR-021).
 *
 * Every expected amount of the suite is computed here, with bigint thousandths
 * and no call into the code under test, so an expectation can never agree with
 * an implementation by sharing its arithmetic.
 *
 * The contract this suite binds to, which tasks.md T033 supplies in
 * `src/lib/commissions/statements/money.ts`:
 *
 *   export interface SalonStatementSettlement {
 *     payable: string | null
 *     difference: string | null
 *   }
 *   export function settlementOf(due: string, currency: string): SalonStatementSettlement
 *
 *   - `payable` is the exact amount due rounded once, half-up, to the minor unit
 *     of the currency, as text at the precision of that currency
 *     (contracts/api.md section 1: the payable and settled display amounts use
 *     the decimal precision of the currency). It is null when the statement
 *     cannot be paid: an exact zero, a negative result, or a positive result
 *     that settles to zero.
 *   - `difference` is the signed payable amount minus the exact approved amount
 *     due, as text at scale three (data-model.md section 5). It is null exactly
 *     when `payable` is null.
 *   - The answer carries exactly these two fields.
 *   - An unsupported currency, an amount that is not a decimal with at most
 *     three decimals, an amount outside the supported range and a rounded
 *     amount that leaves the supported range throw `SalonStatementAmountError`,
 *     so a route answers 422 MONEY_RANGE_EXCEEDED (contracts/api.md section 11).
 *
 * `settlementOf` is resolved at run time: the suite fails with the name of the
 * missing export until T033 lands, and the type check of the repository stays
 * green meanwhile.
 */

import {
  SalonStatementAmountError,
  classifyApprovalResult,
  statementTotalsOf,
} from '@/lib/commissions/statements/money'

const MONEY_MODULE = '@/lib/commissions/statements/money'

/** The settlement of an exact amount due (data-model.md section 5). */
interface Settlement {
  payable: string | null
  difference: string | null
}

type SettlementOf = (due: string, currency: string) => Settlement

/** Resolves the settlement reconciliation; a missing export fails the test that needs it. */
async function loadSettlementOf(): Promise<SettlementOf> {
  let loaded: Record<string, unknown>
  try {
    loaded = (await import(MONEY_MODULE)) as Record<string, unknown>
  } catch (error) {
    throw new Error('The money module of the statement cannot be loaded: ' + String(error))
  }
  const settlementOf = loaded.settlementOf
  if (typeof settlementOf !== 'function') {
    throw new Error(
      'src/lib/commissions/statements/money.ts exports no settlementOf function (tasks.md T033)',
    )
  }
  return settlementOf as SettlementOf
}

const ZERO = BigInt(0)
const ONE = BigInt(1)
const TWO = BigInt(2)
const TEN = BigInt(10)
const HUNDRED = BigInt(100)
const THOUSAND = BigInt(1000)

/** The six supported currencies and their decimals (data-model.md section 5.1). */
const DECIMALS: Record<string, number> = {
  KWD: 3,
  BHD: 3,
  OMR: 3,
  SAR: 2,
  AED: 2,
  QAR: 2,
}

const CURRENCIES = ['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR']

/** True when the text is one or more decimal digits and nothing else. */
function isDigits(text: string): boolean {
  if (text.length === 0) return false
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 48 || code > 57) return false
  }
  return true
}

/** The number of decimals of a decimal text. */
function fractionDigitsOf(text: string): number {
  const dot = text.indexOf('.')
  return dot < 0 ? 0 : text.length - dot - 1
}

/** A scale-three decimal text as a number of thousandths, computed by the test. */
function unitsOf(text: string): bigint {
  let body = text.trim()
  let sign = ONE
  if (body.charAt(0) === '-') {
    sign = BigInt(-1)
    body = body.slice(1)
  } else if (body.charAt(0) === '+') {
    body = body.slice(1)
  }
  const dot = body.indexOf('.')
  const whole = dot < 0 ? body : body.slice(0, dot)
  const fraction = dot < 0 ? '' : body.slice(dot + 1)
  if (!isDigits(whole) || !isDigits(fraction) || fraction.length > 3) {
    throw new Error('The test helper cannot read the amount ' + text)
  }
  const padded = (fraction + '000').slice(0, 3)
  return sign * (BigInt(whole) * THOUSAND + BigInt(padded))
}

/** A number of thousandths as decimal text with the requested decimals. */
function textOf(units: bigint, decimals: number): string {
  const negative = units < ZERO
  const absolute = negative ? -units : units
  const perMinor = decimals === 3 ? ONE : TEN
  const perUnit = decimals === 3 ? THOUSAND : HUNDRED
  const minor = absolute / perMinor
  const whole = minor / perUnit
  const digits = (minor % perUnit).toString()
  const padded = '0'.repeat(decimals - digits.length) + digits
  return (negative ? '-' : '') + whole.toString() + '.' + padded
}

/** The settlement the specification requires, computed without the code under test. */
function expectedSettlement(due: string, currency: string): Settlement {
  const units = unitsOf(due)
  if (units <= ZERO) return { payable: null, difference: null }
  const decimals = DECIMALS[currency]
  const perMinor = decimals === 3 ? ONE : TEN
  const quotient = units / perMinor
  const remainder = units % perMinor
  const rounded = (remainder * TWO >= perMinor ? quotient + ONE : quotient) * perMinor
  if (rounded === ZERO) return { payable: null, difference: null }
  return { payable: textOf(rounded, decimals), difference: textOf(rounded - units, 3) }
}

describe('station 4.6 T029: the exact money and the settlement rounding', () => {
  it('settles the six examples of research.md R06 exactly', async () => {
    const settlementOf = await loadSettlementOf()
    const rows: Array<{
      due: string
      currency: string
      payable: string | null
      difference: string | null
    }> = [
      { due: '2.010', currency: 'SAR', payable: '2.01', difference: '0.000' },
      { due: '10.005', currency: 'SAR', payable: '10.01', difference: '0.005' },
      { due: '10.004', currency: 'SAR', payable: '10.00', difference: '-0.004' },
      { due: '0.004', currency: 'SAR', payable: null, difference: null },
      { due: '0.005', currency: 'SAR', payable: '0.01', difference: '0.005' },
      { due: '0.001', currency: 'KWD', payable: '0.001', difference: '0.000' },
    ]

    for (const row of rows) {
      expect(settlementOf(row.due, row.currency)).toEqual({
        payable: row.payable,
        difference: row.difference,
      })
    }
  })

  it('applies the smallest payable amount of each of the six currencies', async () => {
    const settlementOf = await loadSettlementOf()

    for (const currency of ['KWD', 'BHD', 'OMR']) {
      expect(settlementOf('0.001', currency)).toEqual({ payable: '0.001', difference: '0.000' })
      expect(settlementOf('0.000', currency)).toEqual({ payable: null, difference: null })
      expect(settlementOf('-0.001', currency)).toEqual({ payable: null, difference: null })
    }

    for (const currency of ['SAR', 'AED', 'QAR']) {
      expect(settlementOf('0.004', currency)).toEqual({ payable: null, difference: null })
      expect(settlementOf('0.005', currency)).toEqual({ payable: '0.01', difference: '0.005' })
      expect(settlementOf('0.000', currency)).toEqual({ payable: null, difference: null })
      expect(settlementOf('-0.005', currency)).toEqual({ payable: null, difference: null })
    }
  })

  it('keeps the exact total of the events and rounds once, at the settlement boundary', async () => {
    const settlementOf = await loadSettlementOf()

    // R06: two SAR earnings of 1.005 settle as 2.01, with no difference.
    const first = statementTotalsOf(
      [
        { kind: 'earn', amount: '1.005' },
        { kind: 'earn', amount: '1.005' },
      ],
      [],
    )
    expect(first).toEqual({
      gross: '2.010',
      deductions: '0.000',
      net: '2.010',
      carryIn: '0.000',
      due: '2.010',
    })
    expect(settlementOf(first.due, 'SAR')).toEqual({ payable: '2.01', difference: '0.000' })

    // Rounding every event would settle 2.00; the boundary rounds 2.008 once.
    const second = statementTotalsOf(
      [
        { kind: 'earn', amount: '1.004' },
        { kind: 'earn', amount: '1.004' },
      ],
      [],
    )
    expect(second.due).toBe('2.008')
    expect(settlementOf(second.due, 'SAR')).toEqual({ payable: '2.01', difference: '0.002' })
  })

  it('answers the payable amount at the precision of the currency and the difference at scale three', async () => {
    const settlementOf = await loadSettlementOf()

    for (const currency of CURRENCIES) {
      const decimals = DECIMALS[currency]
      const answer = settlementOf('1234.567', currency)
      const payable = answer.payable
      const difference = answer.difference

      expect(typeof payable).toBe('string')
      expect(typeof difference).toBe('string')
      expect(fractionDigitsOf(payable as string)).toBe(decimals)
      expect(fractionDigitsOf(difference as string)).toBe(3)
      // The difference is exactly the settled amount minus the approved amount.
      expect(unitsOf(payable as string) - unitsOf('1234.567')).toBe(unitsOf(difference as string))
      expect(settlementOf('1234.567', currency)).toEqual(expectedSettlement('1234.567', currency))
    }
  })

  it('agrees with an independent half-up rounding over a grid of amounts', async () => {
    const settlementOf = await loadSettlementOf()
    const amounts = [
      '0.001',
      '0.004',
      '0.005',
      '0.009',
      '0.010',
      '0.014',
      '0.015',
      '0.994',
      '0.995',
      '1.005',
      '2.008',
      '2.010',
      '10.004',
      '10.005',
      '18.000',
      '999.999',
      '1000.000',
      '12345.678',
      '99999999999.994',
    ]

    for (const currency of CURRENCIES) {
      for (const due of amounts) {
        expect(settlementOf(due, currency)).toEqual(expectedSettlement(due, currency))
      }
    }
  })

  it('refuses a rounded amount that leaves the supported range of data-model.md 5.1', async () => {
    const settlementOf = await loadSettlementOf()

    // R06: the exact amount fits the header before rounding and does not after it.
    expect(() => settlementOf('99999999999.999', 'SAR')).toThrow(SalonStatementAmountError)
    expect(() => settlementOf('99999999999.995', 'SAR')).toThrow(SalonStatementAmountError)

    // The largest amount that still fits after rounding stays payable.
    expect(settlementOf('99999999999.994', 'SAR')).toEqual({
      payable: '99999999999.99',
      difference: '-0.004',
    })

    // A currency of three decimals never rounds, so the exact range is the range.
    expect(settlementOf('99999999999.999', 'KWD')).toEqual({
      payable: '99999999999.999',
      difference: '0.000',
    })

    // An exact amount outside the range is refused before anything is rounded.
    expect(() => settlementOf('100000000000.000', 'KWD')).toThrow(SalonStatementAmountError)
  })

  it('refuses an unsupported currency and an amount that is not a scale-three decimal', async () => {
    const settlementOf = await loadSettlementOf()

    expect(() => settlementOf('1.000', 'USD')).toThrow(SalonStatementAmountError)
    expect(() => settlementOf('1.0000', 'KWD')).toThrow(SalonStatementAmountError)
    expect(() => settlementOf('abc', 'KWD')).toThrow(SalonStatementAmountError)
    expect(() => settlementOf('', 'KWD')).toThrow(SalonStatementAmountError)
    expect(() => settlementOf('1,000', 'KWD')).toThrow(SalonStatementAmountError)
  })

  it('classifies an approval with the amount the settlement rounds to', () => {
    const rows: Array<{
      due: string
      currency: string
      disposition: string
      payableUnits: bigint | null
    }> = [
      { due: '2.010', currency: 'SAR', disposition: 'payable', payableUnits: unitsOf('2.010') },
      { due: '10.005', currency: 'SAR', disposition: 'payable', payableUnits: unitsOf('10.010') },
      { due: '10.004', currency: 'SAR', disposition: 'payable', payableUnits: unitsOf('10.000') },
      { due: '0.004', currency: 'SAR', disposition: 'carry_forward', payableUnits: null },
      { due: '0.005', currency: 'SAR', disposition: 'payable', payableUnits: unitsOf('0.010') },
      { due: '0.001', currency: 'KWD', disposition: 'payable', payableUnits: unitsOf('0.001') },
      { due: '0.000', currency: 'KWD', disposition: 'closed_zero', payableUnits: null },
      { due: '-2.000', currency: 'KWD', disposition: 'carry_forward', payableUnits: null },
    ]

    for (const row of rows) {
      const answer = classifyApprovalResult(row.due, row.currency)
      expect(answer.disposition).toBe(row.disposition)

      if (row.payableUnits === null) {
        expect(answer.payable).toBeNull()
      } else {
        expect(answer.payable).not.toBeNull()
        // The value, whatever text precision the classification answers with.
        expect(unitsOf(answer.payable as string)).toBe(row.payableUnits)
      }
    }
  })

  it('settles exactly the amount the approval classified as payable', async () => {
    const settlementOf = await loadSettlementOf()

    for (const currency of CURRENCIES) {
      for (const due of ['0.005', '10.005', '18.000', '1234.567']) {
        const classified = classifyApprovalResult(due, currency)
        const settlement = settlementOf(due, currency)

        if (classified.payable === null) {
          expect(settlement.payable).toBeNull()
          expect(settlement.difference).toBeNull()
        } else {
          expect(settlement.payable).not.toBeNull()
          expect(unitsOf(settlement.payable as string)).toBe(unitsOf(classified.payable))
        }
      }
    }
  })
})