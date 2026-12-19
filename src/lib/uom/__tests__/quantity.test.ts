import { parseConversionFactor, parseQuantityIncrement } from '../decimal'
import {
  parseQuantity,
  convertToBaseExact,
  sumExactQuantities,
  assertQuantityIncrement,
  requireInventoryQuantity,
  assertResultingBalance,
  formatBaseQuantity,
} from '../quantity'
import { aggregateConsumptionContributions, aggregateIndependentLines, checkAvailability } from '../availability'
import { isUomError } from '../errors'

function expectCode(fn: () => unknown, code: string, messageIncludes?: string) {
  try {
    fn()
    throw new Error('Expected refusal ' + code)
  } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) {
      expect(error.code).toBe(code)
      if (messageIncludes) expect(error.message).toContain(messageIncludes)
    }
  }
}

const factor = (value: string) => parseConversionFactor(value)
describe('US2/US3 FR-013 FR-016 FR-017 FR-019 exact conversion and precision', () => {
  it('converts direct quantities to exact base quantity', () => {
    const cartons = convertToBaseExact(parseQuantity('2'), factor('24'))
    const base = requireInventoryQuantity(cartons)
    expect(base.mills).toBe(BigInt(48000))
    expect(formatBaseQuantity(base.mills)).toBe('48.000')

    const flour = convertToBaseExact(parseQuantity('250'), factor('0.001'))
    expect(formatBaseQuantity(requireInventoryQuantity(flour).mills)).toBe('0.250')

    const half = convertToBaseExact(parseQuantity('0.5'), factor('24'))
    expect(requireInventoryQuantity(half).mills).toBe(BigInt(12000))
  })

  it('validates increments before physical divisibility and precision', () => {
    assertQuantityIncrement(parseQuantity('0.5'), parseQuantityIncrement('0.5'))
    expectCode(
      () => assertQuantityIncrement(parseQuantity('0.5'), parseQuantityIncrement('1')),
      'UOM_QTY_INCREMENT',
    )
    const fraction = convertToBaseExact(parseQuantity('0.1'), factor('24'))
    expectCode(() => requireInventoryQuantity(fraction, { whole: true }), 'UOM_QTY_NOT_DIVISIBLE')
  })

  it('preserves exact intermediate products and rejects unrepresentable final quantities', () => {
    const exact = convertToBaseExact(parseQuantity('2.5000'), factor('0.001'))
    expect(exact.numerator).toBe(BigInt(1))
    expect(exact.denominator).toBe(BigInt(400))
    expectCode(
      () => requireInventoryQuantity(exact, { whole: false }),
      'UOM_QTY_NOT_REPRESENTABLE',
      'smaller base unit',
    )
    const two = sumExactQuantities([exact, exact])
    expect(requireInventoryQuantity(two).mills).toBe(BigInt(5))
    expect(formatBaseQuantity(BigInt(5))).toBe('0.005')

    const subGram = convertToBaseExact(parseQuantity('0.5000'), factor('0.001'))
    expectCode(() => requireInventoryQuantity(subGram), 'UOM_QTY_NOT_REPRESENTABLE')
    expect(requireInventoryQuantity(sumExactQuantities([subGram, subGram])).mills).toBe(BigInt(1))
  })

  it('aggregates ten exact 0.100 kg entries to exactly 1.000 kg', () => {
    const entry = convertToBaseExact(parseQuantity('0.100'), factor('1'))
    const aggregated = sumExactQuantities(Array.from({ length: 10 }, () => entry))
    expect(formatBaseQuantity(requireInventoryQuantity(aggregated).mills)).toBe('1.000')
    expect(formatBaseQuantity(requireInventoryQuantity(entry).mills)).toBe('0.100')
  })

  it('enforces storage range and overflow', () => {
    const max = requireInventoryQuantity(convertToBaseExact(parseQuantity('999999999.999'), factor('1')))
    expect(max.mills).toBe(BigInt('999999999999'))
    expectCode(() => assertResultingBalance(max.mills, BigInt(1)), 'UOM_QTY_OVERFLOW')
    expectCode(
      () => requireInventoryQuantity(convertToBaseExact(parseQuantity('1000000000'), factor('1'))),
      'UOM_QTY_OVERFLOW',
    )
    expectCode(() => requireInventoryQuantity(convertToBaseExact(parseQuantity('0.0025'), factor('1'))), 'UOM_QTY_NOT_REPRESENTABLE')
  })

  it('rejects zero or prohibited sign quantities but permits authorised reversals', () => {
    expectCode(() => parseQuantity('0'), 'UOM_QTY_INVALID')
    expectCode(() => parseQuantity('-1'), 'UOM_QTY_INVALID')
    expectCode(() => parseQuantity(''), 'UOM_QTY_INVALID')
    expectCode(() => parseQuantity('abc'), 'UOM_QTY_INVALID')
    expect(parseQuantity('-1', { allowNegative: true }).coefficient).toBe(BigInt(-1))
    expect(parseQuantity('0', { allowZero: true }).coefficient).toBe(BigInt(0))
  })
})

describe('US3/US7 FR-018 aggregation boundary', () => {
  it('rejects two independently returnable 0.0025 kg lines together', () => {
    const line = { key: 'op|loc|item|customer-return', exact: convertToBaseExact(parseQuantity('2.5000'), factor('0.001')) }
    expectCode(() => aggregateIndependentLines([line, { ...line }]), 'UOM_QTY_NOT_REPRESENTABLE')
  })

  it('accepts two ingredient contributions of 0.0025 kg in one eligible posting', () => {
    const contribution = { tenantId: 't', operationId: 'op', locationId: 'wh', itemId: 'p', direction: 'out' as const,
      exact: convertToBaseExact(parseQuantity('2.5000'), factor('0.001')) }
    const result = aggregateConsumptionContributions([contribution, { ...contribution }])
    expect(result).toHaveLength(1)
    expect(result[0].base.mills).toBe(BigInt(5))
    expect(formatBaseQuantity(result[0].base.mills)).toBe('0.005')
  })

  it('never combines contributions of different postings, locations, items or directions', () => {
    const base = { tenantId: 't', operationId: 'op', locationId: 'wh', itemId: 'p', direction: 'out' as const,
      exact: convertToBaseExact(parseQuantity('2.5000'), factor('0.001')) }
    const variants = [
      { ...base, operationId: 'other' },
      { ...base, locationId: 'other' },
      { ...base, itemId: 'other' },
      { ...base, direction: 'in' as const },
    ]
    for (const variant of variants) {
      expectCode(() => aggregateConsumptionContributions([base, variant]), 'UOM_QTY_NOT_REPRESENTABLE')
    }
  })

  it('checks aggregate availability and resulting balance', () => {
    expect(() => checkAvailability(BigInt(48000), BigInt(29000))).not.toThrow()
    expectCode(() => checkAvailability(BigInt(28000), BigInt(29000)), 'INSUFFICIENT_STOCK')
  })

  it('keeps generated exact products deterministic across a fixed table', () => {
    for (let i = 1; i <= 25; i += 1) {
      const quantity = parseQuantity(String(i * 3) + '.000')
      const result = convertToBaseExact(quantity, factor('0.001'))
      const base = requireInventoryQuantity(result, { whole: false })
      expect(base.mills).toBe(BigInt(i * 3) * BigInt(1))
    }
  })
})
