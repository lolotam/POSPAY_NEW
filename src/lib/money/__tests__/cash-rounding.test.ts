/** @jest-environment node */

import { cashRoundSteps, roundUpToStep } from '../cash-rounding'

describe('cashRoundSteps', () => {
  it.each(['KWD', 'BHD', 'OMR'])('offers steps of 1 and 5 for the three-decimal currency %s', (code) => {
    expect(cashRoundSteps(code)).toEqual([1, 5])
  })

  it.each(['SAR', 'AED', 'QAR'])('offers steps of 10 and 50 for the two-decimal currency %s', (code) => {
    expect(cashRoundSteps(code)).toEqual([10, 50])
  })

  it('falls back to two-decimal steps for an unknown currency code', () => {
    expect(cashRoundSteps('USD')).toEqual([10, 50])
  })
})

describe('roundUpToStep', () => {
  it('rounds a KWD amount up to the next 1 or 5 dinars with three decimals', () => {
    expect(roundUpToStep(12.345, 1, 'KWD')).toBe('13.000')
    expect(roundUpToStep(12.345, 5, 'KWD')).toBe('15.000')
  })

  it('returns an amount that is already a multiple unchanged', () => {
    expect(roundUpToStep(10, 5, 'KWD')).toBe('10.000')
    expect(roundUpToStep(12, 1, 'KWD')).toBe('12.000')
    expect(roundUpToStep(20, 10, 'SAR')).toBe('20.00')
    expect(roundUpToStep(50, 50, 'SAR')).toBe('50.00')
  })

  it('returns zero with the currency decimals', () => {
    expect(roundUpToStep(0, 1, 'KWD')).toBe('0.000')
    expect(roundUpToStep(0, 10, 'SAR')).toBe('0.00')
  })

  it('rounds a two-decimal currency with steps of 10 and 50 and two decimals', () => {
    expect(roundUpToStep(11, 10, 'SAR')).toBe('20.00')
    expect(roundUpToStep(12.345, 10, 'AED')).toBe('20.00')
    expect(roundUpToStep(21, 50, 'QAR')).toBe('50.00')
  })

  it('drops float representation noise before rounding up', () => {
    expect(roundUpToStep(0.1 + 0.2, 1, 'KWD')).toBe('1.000')
    expect(roundUpToStep(1.1 + 2.2, 1, 'KWD')).toBe('4.000')
    expect(roundUpToStep(1.1 + 2.2, 5, 'KWD')).toBe('5.000')
  })

  it('rounds a negative amount up toward zero to the next multiple', () => {
    expect(roundUpToStep(-1.5, 1, 'KWD')).toBe('-1.000')
    expect(roundUpToStep(-2.5, 5, 'KWD')).toBe('0.000')
  })

  it('refuses a step that is not positive or is smaller than the minor unit', () => {
    expect(() => roundUpToStep(1, 0, 'KWD')).toThrow(RangeError)
    expect(() => roundUpToStep(1, -5, 'KWD')).toThrow(RangeError)
    expect(() => roundUpToStep(1, Number.NaN, 'KWD')).toThrow(RangeError)
    expect(() => roundUpToStep(1, 0.0001, 'KWD')).toThrow(RangeError)
  })
})
