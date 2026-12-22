import { addPurchasePaymentSchema } from '@/lib/validation/schemas/purchases'
import { purchaseBalanceDue, purchaseOverpayment } from '../balance'

describe('purchase balance', () => {
  it.each([
    { total: '0.300', paidAmount: '0.299', currency: 'KWD', expected: '0.001' },
    { total: '1.000', paidAmount: '1.001', currency: 'KWD', expected: '0.000' },
    { total: '-1.000', paidAmount: '0', currency: 'KWD', expected: '0.000' },
    { total: '1234.565', paidAmount: '0.002', currency: 'SAR', expected: '1234.57' },
    { total: '10.004', paidAmount: '0.005', currency: 'SAR', expected: '9.99' },
  ])('computes $total - $paidAmount ($currency) as $expected', ({ total, paidAmount, currency, expected }) => {
    expect(purchaseBalanceDue({ total, paidAmount }, currency)).toBe(expected)
  })

  it.each([
    { total: '10.000', paidAmount: '0.000', amount: '9.999', currency: 'KWD', expected: null },
    { total: '10.000', paidAmount: '9.999', amount: '0.001', currency: 'KWD', expected: null },
    { total: '10.000', paidAmount: '9.999', amount: '0.002', currency: 'KWD', expected: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.001' } },
    { total: '10.000', paidAmount: '10.000', amount: '0.001', currency: 'KWD', expected: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.000' } },
  ])('checks $amount against $paidAmount / $total ($currency)', ({ total, paidAmount, amount, currency, expected }) => {
    const result = purchaseOverpayment({ total, paidAmount }, amount, currency)
    if (expected === null) {
      expect(result).toBeNull()
      return
    }
    expect(result).toMatchObject(expected)
  })
})

describe('addPurchasePaymentSchema', () => {
  it.each([
    { input: '10.001', expected: '10.001' },
    { input: '10.000', expected: '10.000' },
    { input: '0.0001', expected: '0.0001' },
    { input: 10, expected: '10' },
    { input: 9.999, expected: '9.999' },
  ])('normalizes $input to $expected', ({ input, expected }) => {
    expect(addPurchasePaymentSchema.parse({ amount: input }).amount).toBe(expected)
  })

  it.each(['0', '0.000', 0, '-0.001', -1])('rejects nonpositive amount %p', (amount) => {
    expect(addPurchasePaymentSchema.safeParse({ amount }).success).toBe(false)
  })
})
