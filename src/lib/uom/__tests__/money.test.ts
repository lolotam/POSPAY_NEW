import { parseConversionFactor } from '../decimal'
import { parseQuantity } from '../quantity'
import {
  resolveUnitPrice,
  lineTotalFromRate,
  moneyFromRatio,
  roundHalfUpRatio,
  calculateBaseCost,
  calculateWeightedCost,
  allocateReturnEntitlement,
  minorFromAmount,
  amountFromMinor,
  parsePriceOrThrow,
} from '../money'
import { isUomError } from '../errors'

function expectCode(fn: () => unknown, code: string) {
  try { fn(); throw new Error('Expected refusal ' + code) }
  catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
  }
}

describe('US1 FR-061 Q1 pricing and money', () => {
  it('derives a proportional unit price and exact line total', () => {
    const price = resolveUnitPrice({ baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('24') })
    expect(price.source).toBe('proportional')
    expect(price.unitPrice).toBe('8.400')
    expect(lineTotalFromRate(price.rate, parseQuantity('1'), 'KWD')).toEqual({
      minor: BigInt(8400), amount: '8.400',
    })
    const pieces = resolveUnitPrice({ baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('1') })
    expect(lineTotalFromRate(pieces.rate, parseQuantity('5'), 'KWD')).toEqual({
      minor: BigInt(1750), amount: '1.750',
    })
  })

  it('prefers an explicit price including an authorised zero', () => {
    const explicit = resolveUnitPrice({
      baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('24'), explicitUnitPrice: '7.800',
    })
    expect(explicit.source).toBe('explicit')
    expect(explicit.unitPrice).toBe('7.800')
    expect(lineTotalFromRate(explicit.rate, parseQuantity('1'), 'KWD').amount).toBe('7.800')

    const zero = resolveUnitPrice({
      baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('24'), explicitUnitPrice: '0.000',
    })
    expect(zero.source).toBe('explicit')
    expect(lineTotalFromRate(zero.rate, parseQuantity('1'), 'KWD')).toEqual({ minor: BigInt(0), amount: '0.000' })
  })

  it('clears an override back to the proportional price and rejects negative prices', () => {
    const cleared = resolveUnitPrice({
      baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('24'), explicitUnitPrice: null,
    })
    expect(cleared.source).toBe('proportional')
    expect(cleared.unitPrice).toBe('8.400')
    expectCode(
      () => resolveUnitPrice({ baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('24'), explicitUnitPrice: '-1.000' }),
      'UOM_PRICE_INVALID',
    )
    expectCode(
      () => resolveUnitPrice({ baseUnitPrice: 'abc', currency: 'KWD', factor: parseConversionFactor('24') }),
      'UOM_PRICE_INVALID',
    )
  })

  it('computes exact mixed totals and rounds each line once half-up', () => {
    const carton = resolveUnitPrice({
      baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('24'), explicitUnitPrice: '7.800',
    })
    const piece = resolveUnitPrice({ baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('1') })
    const total =
      lineTotalFromRate(carton.rate, parseQuantity('1'), 'KWD').minor +
      lineTotalFromRate(piece.rate, parseQuantity('5'), 'KWD').minor
    expect(amountFromMinor(total, 'KWD')).toBe('9.550')

    const half = lineTotalFromRate({ numerator: BigInt(335), denominator: BigInt(1) }, parseQuantity('0.5'), 'KWD')
    expect(half.amount).toBe('0.168')
    expect(amountFromMinor(half.minor * BigInt(2), 'KWD')).toBe('0.336')
  })

  it('applies currency-specific decimal precision for all six GCC currencies', () => {
    for (const currency of ['KWD', 'BHD', 'OMR']) {
      expect(amountFromMinor(moneyFromRatio({ numerator: BigInt(12345), denominator: BigInt(10000) }, currency), currency)).toBe('1.235')
    }
    for (const currency of ['SAR', 'AED', 'QAR']) {
      expect(amountFromMinor(moneyFromRatio({ numerator: BigInt(1235), denominator: BigInt(1000) }, currency), currency)).toBe('1.24')
    }
    expect(roundHalfUpRatio(BigInt(5), BigInt(2))).toBe(BigInt(3))
    expect(roundHalfUpRatio(BigInt(-5), BigInt(2))).toBe(BigInt(-3))
    expect(minorFromAmount('1.234', 'KWD')).toBe(BigInt(1234))
    expect(minorFromAmount('1.23', 'SAR')).toBe(BigInt(123))
    expect(minorFromAmount('0.000', 'KWD')).toBe(BigInt(0))
    expect(minorFromAmount('99999999999.999', 'KWD')).toBe(BigInt('99999999999999'))
  })

  it('accepts numeric(14,3) database prices with insignificant trailing fractional zeros', () => {
    expect(minorFromAmount('10.500', 'SAR')).toBe(BigInt(1050))
    expect(minorFromAmount('0.000', 'SAR')).toBe(BigInt(0))
    expect(minorFromAmount('1.230', 'SAR')).toBe(BigInt(123))
    expect(minorFromAmount('1.230', 'AED')).toBe(BigInt(123))
    expect(minorFromAmount('1.230', 'QAR')).toBe(BigInt(123))
    expect(minorFromAmount('0.000', 'AED')).toBe(BigInt(0))
    expect(resolveUnitPrice({
      baseUnitPrice: '10.500', currency: 'SAR', factor: parseConversionFactor('1'),
    }).unitPrice).toBe('10.50')
    expectCode(() => minorFromAmount('1.234', 'SAR'), 'UOM_PRICE_INVALID')
    expectCode(() => minorFromAmount('1.2340', 'SAR'), 'UOM_PRICE_INVALID')
    expectCode(() => minorFromAmount('-0.001', 'SAR'), 'UOM_PRICE_INVALID')
  })

  it('maps malformed price text to UOM_PRICE_INVALID through the throw helper', () => {
    expect(parsePriceOrThrow('10.500', 'SAR')).toBe(BigInt(1050))
    expectCode(() => parsePriceOrThrow('abc', 'KWD'), 'UOM_PRICE_INVALID')
    expectCode(() => parsePriceOrThrow('-1.000', 'KWD'), 'UOM_PRICE_INVALID')
    expectCode(() => parsePriceOrThrow(10.5, 'KWD'), 'UOM_PRICE_INVALID')
    expectCode(() => parsePriceOrThrow('1.234', 'SAR'), 'UOM_PRICE_INVALID')
  })

  it('rejects over-precision, negative sub-minor and out-of-range net prices', () => {
    expectCode(() => minorFromAmount('1.2345', 'KWD'), 'UOM_PRICE_INVALID')
    expectCode(() => minorFromAmount('1.234', 'SAR'), 'UOM_PRICE_INVALID')
    expectCode(() => minorFromAmount('-0.0001', 'KWD'), 'UOM_PRICE_INVALID')
    expectCode(() => minorFromAmount('-0.001', 'KWD'), 'UOM_PRICE_INVALID')
    expectCode(() => minorFromAmount('100000000000.000', 'KWD'), 'UOM_PRICE_INVALID')
    expectCode(() => resolveUnitPrice({
      baseUnitPrice: '0.350', currency: 'KWD', factor: parseConversionFactor('24'), explicitUnitPrice: '1.2345',
    }), 'UOM_PRICE_INVALID')
  })

  it('accepts only supported GCC currencies on monetary operations', () => {
    for (const unsupported of ['USD', 'EUR', 'kwd', '']) {
      expectCode(() => minorFromAmount('1.000', unsupported), 'UOM_PRICE_INVALID')
      expectCode(() => amountFromMinor(BigInt(1000), unsupported), 'UOM_PRICE_INVALID')
      expectCode(() => moneyFromRatio({ numerator: BigInt(1), denominator: BigInt(1) }, unsupported), 'UOM_PRICE_INVALID')
      expectCode(() => resolveUnitPrice({
        baseUnitPrice: '1.000', currency: unsupported, factor: parseConversionFactor('1'),
      }), 'UOM_PRICE_INVALID')
      expectCode(() => lineTotalFromRate(
        { numerator: BigInt(1), denominator: BigInt(1) }, parseQuantity('1'), unsupported,
      ), 'UOM_PRICE_INVALID')
      expectCode(() => calculateBaseCost({
        commercialValueMinor: BigInt(100), baseMills: BigInt(1000), currency: unsupported,
      }), 'UOM_PRICE_INVALID')
      expectCode(() => calculateWeightedCost({
        previousValueMinor: BigInt(100), previousBaseMills: BigInt(1000),
        incomingValueMinor: BigInt(100), incomingBaseMills: BigInt(1000), currency: unsupported,
      }), 'UOM_PRICE_INVALID')
    }
  })
})

describe('US3 FR-065/FR-066 weighed-line and historical money regressions', () => {
  it('keeps the exact 2.4 fils/g rate for 350 g and charges 0.840 KWD once', () => {
    const gramRate = resolveUnitPrice({ baseUnitPrice: '2.400', currency: 'KWD', factor: parseConversionFactor('0.001') })
    expect(gramRate.source).toBe('proportional')
    const charge = lineTotalFromRate(gramRate.rate, parseQuantity('350'), 'KWD')
    expect(charge).toEqual({ minor: BigInt(840), amount: '0.840' })
    // The regression demonstrates the old defect: rounding the rate to 2 fils/g first gives 700 fils.
    const roundedRateFirst = BigInt(2) * BigInt(350)
    expect(roundedRateFirst).toBe(BigInt(700))
    expect(charge.minor).not.toBe(roundedRateFirst)
  })

  it('derives base cost from original value and preserves the exact ratio', () => {
    const baseCost = calculateBaseCost({ commercialValueMinor: BigInt(10000), baseMills: BigInt(24000), currency: 'KWD' })
    expect(baseCost.minor).toBe(BigInt(417))
    expect(baseCost.amount).toBe('0.417')
    expect(baseCost.exactRate).toEqual({ numerator: BigInt(1250), denominator: BigInt(3) })
    const simple = calculateBaseCost({ commercialValueMinor: BigInt(6000), baseMills: BigInt(24000), currency: 'KWD' })
    expect(simple.amount).toBe('0.250')
  })

  it('calculates weighted-average cost from exact values and quantities', () => {
    const weighted = calculateWeightedCost({
      previousValueMinor: BigInt(4800), previousBaseMills: BigInt(24000),
      incomingValueMinor: BigInt(6000), incomingBaseMills: BigInt(24000), currency: 'KWD',
    })
    expect(weighted.amount).toBe('0.225')
    expect(weighted.exactRate).toEqual({ numerator: BigInt(225), denominator: BigInt(1) })
  })
})

describe('US4 FR-050 partial return entitlement allocation', () => {
  it('allocates one 10.000 KWD return over 24 pieces with exact remainder', () => {
    const first = allocateReturnEntitlement({
      originalMinor: BigInt(10000), originalBaseMills: BigInt(24000),
      cumulativeReturnedBaseMills: BigInt(1000), previouslyAllocatedMinor: BigInt(0),
    })
    expect(first).toBe(BigInt(417))
    const rest = allocateReturnEntitlement({
      originalMinor: BigInt(10000), originalBaseMills: BigInt(24000),
      cumulativeReturnedBaseMills: BigInt(24000), previouslyAllocatedMinor: first,
    })
    expect(rest).toBe(BigInt(9583))
    expect(first + rest).toBe(BigInt(10000))
  })

  it('reproduces the 3-fils over 7 pieces cumulative allocation with cancellations', () => {
    const original = { originalMinor: BigInt(3), originalBaseMills: BigInt(7000) }
    const allocations: bigint[] = []
    let previously = BigInt(0)
    for (let i = 1; i <= 4; i += 1) {
      const allocation = allocateReturnEntitlement({
        ...original,
        cumulativeReturnedBaseMills: BigInt(i * 1000),
        previouslyAllocatedMinor: previously,
      })
      allocations.push(allocation)
      previously += allocation
    }
    expect(allocations.map(String)).toEqual(['0', '1', '0', '1'])
    // Cancel returns one and three; the active state is rebuilt from persisted amounts.
    const activeAfterCancel = allocations[1] + allocations[3]
    expect(activeAfterCancel).toBe(BigInt(2))
    expect(BigInt(7000) - BigInt(2000)).toBe(BigInt(5000))
    // Next single piece targets 1 fil cumulatively; 1 was recorded, so it gets 0.
    const next = allocateReturnEntitlement({
      ...original,
      cumulativeReturnedBaseMills: BigInt(3000),
      previouslyAllocatedMinor: activeAfterCancel,
    })
    expect(next).toBe(BigInt(0))
    const last = allocateReturnEntitlement({
      ...original,
      cumulativeReturnedBaseMills: BigInt(7000),
      previouslyAllocatedMinor: activeAfterCancel + next,
    })
    expect(last).toBe(BigInt(1))
    expect(activeAfterCancel + next + last).toBe(BigInt(3))
  })

  it('refuses inconsistent allocation history', () => {
    expect(() => allocateReturnEntitlement({
      originalMinor: BigInt(100), originalBaseMills: BigInt(1000),
      cumulativeReturnedBaseMills: BigInt(1001), previouslyAllocatedMinor: BigInt(0),
    })).toThrow(RangeError)
    expect(() => allocateReturnEntitlement({
      originalMinor: BigInt(100), originalBaseMills: BigInt(1000),
      cumulativeReturnedBaseMills: BigInt(100), previouslyAllocatedMinor: BigInt(101),
    })).toThrow(RangeError)
  })
})
