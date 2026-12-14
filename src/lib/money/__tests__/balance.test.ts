import {
  balanceDifference,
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
    ['SAR', '0.005', true],
    ['KWD', '0.000', true],
  ])('a thousandth difference in %s (%s) balances: %s', (currency, extra, balanced) => {
    const debits = ['10.000']
    const credits = [String(10 - Number(extra))]
    // SAR has two decimals, so 9.995 reads as 10.00 and the difference vanishes.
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
})
