import {
  balanceDifference,
  hasExcessPrecision,
  isPositiveAmount,
  isBalancedAmounts,
  sumAmounts,
  unallocatedPaymentAmount,
} from '../balance'

describe('balance', () => {
  it('sums three-decimal dinar amounts without float drift', () => {
    expect(sumAmounts(['0.1', '0.2', '0.3'], 'KWD')).toBe('0.600')
    expect(sumAmounts([0.1, 0.2], 'KWD')).toBe('0.300')
  })

  it('reads empty, non-numeric and non-finite amounts as zero', () => {
    expect(sumAmounts(['', 'abc', null as never, undefined as never, Number.NaN, '1.5'], 'KWD')).toBe('1.500')
  })

  it.each([
    ['KWD', '0.005', false],
    ['SAR', '0.005', false],
    ['KWD', '0.000', true],
  ])('a thousandth difference in %s (%s) balances: %s', (currency, extra, balanced) => {
    const debits = ['10.000']
    const credits = [String(10 - Number(extra))]
    // SAR has two decimals: 9.995 is no Riyal amount, so the lines never balance.
    expect(isBalancedAmounts(debits, credits, currency)).toBe(balanced)
  })

  it('reports a negative difference when credits exceed debits', () => {
    expect(balanceDifference(['1.000'], ['1.250', '0.750'], 'KWD')).toBe('-1.000')
  })

  it('rounds each amount to the currency before summing', () => {
    expect(balanceDifference(['0.0005', '0.0005'], [], 'KWD')).toBe('0.002')
    expect(balanceDifference(['0.004'], [], 'SAR')).toBe('0.00')
  })

  it('leaves a payment unallocated after invoices and deductions', () => {
    expect(unallocatedPaymentAmount('100.000', ['60.000', '30.000'], ['5.000'], 'KWD')).toBe('5.000')
    expect(unallocatedPaymentAmount('100.000', ['100.000'], ['5.000'], 'KWD')).toBe('-5.000')
    expect(unallocatedPaymentAmount('', [], [], 'KWD')).toBe('0.000')
  })

  it('reads amounts written without a leading zero', () => {
    expect(isBalancedAmounts(['.50'], ['0.50'], 'SAR')).toBe(true)
    expect(isBalancedAmounts(['.5'], ['0.5'], 'KWD')).toBe(true)
    expect(unallocatedPaymentAmount('.50', [], [], 'SAR')).toBe('0.50')
    expect(sumAmounts(['-.5', '1.'], 'KWD')).toBe('0.500')
  })

  it('never calls lines balanced when an amount holds more decimals than the currency', () => {
    expect(isBalancedAmounts(['10.00'], ['9.995'], 'SAR')).toBe(false)
    expect(hasExcessPrecision(['9.995'], 'SAR')).toBe(true)
    expect(hasExcessPrecision(['9.990', '10.000'], 'SAR')).toBe(false)
    expect(hasExcessPrecision(['0.1234567890123456'], 'KWD')).toBe(true)
  })

  it('does not throw on an amount with more digits than the money module reads', () => {
    expect(() => unallocatedPaymentAmount('10.000', ['0.12345678901234567890'], [], 'KWD')).not.toThrow()
  })

  it.each([
    ['0.001', 'KWD', true],
    ['0.001', 'SAR', true],
    ['0.000', 'SAR', false],
    ['-0.004', 'SAR', false],
    ['-1.00', 'KWD', false],
    ['', 'KWD', false],
    ['abc', 'KWD', false],
    ['.50', 'SAR', true],
  ])('reads %s in %s as a positive line: %s', (value, currency, positive) => {
    expect(isPositiveAmount(value, currency)).toBe(positive)
  })
})
