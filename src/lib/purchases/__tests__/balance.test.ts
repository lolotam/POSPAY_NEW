import { addPurchasePaymentSchema } from '@/lib/validation/schemas/purchases'
import {
  applyPurchasePayment,
  purchaseBalanceDue,
  purchaseOverpayment,
  purchasePaymentState,
  purchaseReturnBalanceDue,
  purchaseSettlementBalanceDue,
  purchaseSettlementOverpayment,
  purchaseStatusAfterPayment,
  reversePurchasePayment,
} from '../balance'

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

describe('purchasePaymentState', () => {
  it.each([
    {
      purchase: { total: '10.000', paidAmount: '9.999', status: 'paid' },
      currency: 'KWD',
      expected: { outstanding: '0.001', status: 'partial' },
    },
    {
      purchase: { total: '10.000', paidAmount: '10.000', status: 'paid' },
      currency: 'KWD',
      expected: { outstanding: '0.000', status: 'paid' },
    },
    {
      purchase: { total: '1.000', paidAmount: '1.001', status: 'paid' },
      currency: 'KWD',
      expected: { outstanding: '0.000', status: 'paid' },
    },
    {
      purchase: { total: '10.000', paidAmount: '9.999', status: 'cancelled' },
      currency: 'KWD',
      expected: { outstanding: '0.001', status: 'cancelled' },
    },
    {
      purchase: { total: '10.000', paidAmount: '0.000', status: 'draft' },
      currency: 'KWD',
      expected: { outstanding: '10.000', status: 'draft' },
    },
    {
      purchase: { total: '-10.000', paidAmount: '0.000', status: 'pending', isReturn: true },
      currency: 'KWD',
      expected: { outstanding: '-10.000', status: 'pending' },
    },
    {
      purchase: { total: '-10.000', paidAmount: '-4.000', status: 'partial', isReturn: true },
      currency: 'KWD',
      expected: { outstanding: '-6.000', status: 'partial' },
    },
    {
      purchase: { total: '-10.000', paidAmount: '-9.999', status: 'paid', isReturn: true },
      currency: 'KWD',
      expected: { outstanding: '-0.001', status: 'partial' },
    },
    {
      purchase: { total: '-10.000', paidAmount: '-10.000', status: 'paid', isReturn: true },
      currency: 'KWD',
      expected: { outstanding: '0.000', status: 'paid' },
    },
    {
      purchase: { total: '-10.000', paidAmount: '-10.001', status: 'paid', isReturn: true },
      currency: 'KWD',
      expected: { outstanding: '0.000', status: 'paid' },
    },
    {
      purchase: { total: '10.000', paidAmount: '4.000', status: 'partial', isReturn: true },
      currency: 'KWD',
      expected: { outstanding: '6.000', status: 'partial' },
    },
  ])('normalizes $purchase.status ($purchase.paidAmount / $purchase.total $currency)', ({ purchase, currency, expected }) => {
    expect(purchasePaymentState(purchase, currency)).toEqual(expected)
  })
})

describe('purchaseReturnBalanceDue', () => {
  it.each([
    { total: '-10.000', paidAmount: '0.000', currency: 'KWD', expected: '10.000' },
    { total: '-10.000', paidAmount: '-4.000', currency: 'KWD', expected: '6.000' },
    { total: '10.000', paidAmount: '0.000', currency: 'KWD', expected: '10.000' },
    { total: '-10.000', paidAmount: '-10.001', currency: 'KWD', expected: '0.000' },
    { total: '-10.006', paidAmount: '-10.004', currency: 'SAR', expected: '0.01' },
  ])('computes return balance for $total / $paidAmount ($currency) as $expected', ({ total, paidAmount, currency, expected }) => {
    expect(purchaseReturnBalanceDue({ total, paidAmount }, currency)).toBe(expected)
  })
})

describe('purchaseStatusAfterPayment', () => {
  it.each([
    { purchase: { total: '10.000', status: 'cancelled' }, nextPaidAmount: '0.000', currency: 'KWD', expected: 'cancelled' },
    { purchase: { total: '10.000', status: 'cancelled' }, nextPaidAmount: '5.000', currency: 'KWD', expected: 'cancelled' },
    { purchase: { total: '10.000', status: 'draft' }, nextPaidAmount: '0.000', currency: 'KWD', expected: 'draft' },
    { purchase: { total: '10.004', status: 'partial' }, nextPaidAmount: '10.00', currency: 'SAR', expected: 'paid' },
    { purchase: { total: '10.000', status: 'pending' }, nextPaidAmount: '4.000', currency: 'KWD', expected: 'partial' },
    { purchase: { total: '10.000', status: 'partial' }, nextPaidAmount: '0.000', currency: 'KWD', expected: 'pending' },
    { purchase: { total: '-10.000', status: 'pending', isReturn: true }, nextPaidAmount: '0.000', currency: 'KWD', expected: 'pending' },
    { purchase: { total: '-10.000', status: 'pending', isReturn: true }, nextPaidAmount: '-4.000', currency: 'KWD', expected: 'partial' },
    { purchase: { total: '-10.000', status: 'partial', isReturn: true }, nextPaidAmount: '-10.000', currency: 'KWD', expected: 'paid' },
    { purchase: { total: '-10.000', status: 'cancelled', isReturn: true }, nextPaidAmount: '-4.000', currency: 'KWD', expected: 'cancelled' },
    { purchase: { total: '-10.000', status: 'draft', isReturn: true }, nextPaidAmount: '0.000', currency: 'KWD', expected: 'draft' },
  ])('computes status for $purchase.status ($purchase.total -> $nextPaidAmount $currency) as $expected', ({ purchase, nextPaidAmount, currency, expected }) => {
    expect(purchaseStatusAfterPayment(purchase, nextPaidAmount, currency)).toBe(expected)
  })
})

describe('purchaseSettlementBalanceDue', () => {
  it.each([
    { purchase: { total: '10.000', paidAmount: '4.000', isReturn: false }, currency: 'KWD', expected: '6.000' },
    { purchase: { total: '10.006', paidAmount: '10.004', isReturn: false }, currency: 'SAR', expected: '0.01' },
    { purchase: { total: '-1.000', paidAmount: '0.000', isReturn: false }, currency: 'KWD', expected: '0.000' },
    { purchase: { total: '-10.000', paidAmount: '0.000', isReturn: true }, currency: 'KWD', expected: '10.000' },
    { purchase: { total: '-10.000', paidAmount: '-4.000', isReturn: true }, currency: 'KWD', expected: '6.000' },
    { purchase: { total: '-10.000', paidAmount: '-10.000', isReturn: true }, currency: 'KWD', expected: '0.000' },
    { purchase: { total: '-10.006', paidAmount: '-10.004', isReturn: true }, currency: 'SAR', expected: '0.01' },
  ])('computes settlement balance for $purchase.total / $purchase.paidAmount (isReturn=$purchase.isReturn, $currency) as $expected', ({ purchase, currency, expected }) => {
    expect(purchaseSettlementBalanceDue(purchase, currency)).toBe(expected)
  })
})

describe('purchaseSettlementOverpayment', () => {
  it.each([
    { purchase: { total: '10.000', paidAmount: '0.000', isReturn: false }, amount: '10.000', currency: 'KWD', expected: null },
    { purchase: { total: '10.000', paidAmount: '0.000', isReturn: false }, amount: '10.001', currency: 'KWD', expected: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '10.000' } },
    { purchase: { total: '-10.000', paidAmount: '0.000', isReturn: true }, amount: '10.000', currency: 'KWD', expected: null },
    { purchase: { total: '-10.000', paidAmount: '0.000', isReturn: true }, amount: '10.001', currency: 'KWD', expected: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '10.000' } },
    { purchase: { total: '-10.000', paidAmount: '-4.000', isReturn: true }, amount: '6.000', currency: 'KWD', expected: null },
    { purchase: { total: '-10.000', paidAmount: '-4.000', isReturn: true }, amount: '6.001', currency: 'KWD', expected: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '6.000' } },
  ])('checks $amount against $purchase.paidAmount / $purchase.total (isReturn=$purchase.isReturn, $currency)', ({ purchase, amount, currency, expected }) => {
    const result = purchaseSettlementOverpayment(purchase, amount, currency)
    if (expected === null) {
      expect(result).toBeNull()
      return
    }
    expect(result).toMatchObject(expected)
  })
})

describe('applyPurchasePayment and reversePurchasePayment', () => {
  it('tracks the full negative return lifecycle in KWD', () => {
    const step1 = applyPurchasePayment(
      { total: '-10.000', paidAmount: '0.000', status: 'pending', isReturn: true },
      '4.000',
      'KWD',
    )
    expect(step1).toEqual({ paidAmount: '-4.000', status: 'partial' })

    const step2 = applyPurchasePayment(
      { total: '-10.000', paidAmount: step1.paidAmount, status: step1.status, isReturn: true },
      '6.000',
      'KWD',
    )
    expect(step2).toEqual({ paidAmount: '-10.000', status: 'paid' })

    const step3 = reversePurchasePayment(
      { total: '-10.000', paidAmount: step2.paidAmount, status: step2.status, isReturn: true },
      '6.000',
      'KWD',
    )
    expect(step3).toEqual({ paidAmount: '-4.000', status: 'partial' })

    const step4 = reversePurchasePayment(
      { total: '-10.000', paidAmount: step3.paidAmount, status: step3.status, isReturn: true },
      '4.000',
      'KWD',
    )
    expect(step4).toEqual({ paidAmount: '0.000', status: 'pending' })
  })

  it.each([
    { purchase: { total: '10.000', paidAmount: '3.000', status: 'partial', isReturn: false }, amount: '5.000', currency: 'KWD' },
    { purchase: { total: '-10.000', paidAmount: '-3.000', status: 'partial', isReturn: true }, amount: '5.000', currency: 'KWD' },
  ])('clamps over-reversal to 0.000 pending (isReturn=$purchase.isReturn)', ({ purchase, amount, currency }) => {
    expect(reversePurchasePayment(purchase, amount, currency)).toEqual({ paidAmount: '0.000', status: 'pending' })
  })

  it('settles a -10.004 SAR negative return with 10.00 stored as 3-decimal -10.000', () => {
    expect(applyPurchasePayment(
      { total: '-10.004', paidAmount: '0.000', status: 'pending', isReturn: true },
      '10.00',
      'SAR',
    )).toEqual({ paidAmount: '-10.000', status: 'paid' })
  })

  it('reverses historic 1.005 SAR allocation at exact 3-decimal precision on both normal purchases and negative returns', () => {
    expect(reversePurchasePayment(
      { total: '10.000', paidAmount: '5.000', status: 'partial', isReturn: false },
      '1.005',
      'SAR',
    )).toEqual({ paidAmount: '3.995', status: 'partial' })

    expect(reversePurchasePayment(
      { total: '-10.000', paidAmount: '-5.000', status: 'partial', isReturn: true },
      '1.005',
      'SAR',
    )).toEqual({ paidAmount: '-3.995', status: 'partial' })
  })

  it('reverses historic SAR allocations path-independently at exact 3-decimal precision', () => {
    const afterFirst = reversePurchasePayment(
      { total: '10.000', paidAmount: '4.010', status: 'partial', isReturn: false },
      '1.005',
      'SAR',
    )
    expect(afterFirst).toEqual({ paidAmount: '3.005', status: 'partial' })

    const afterSecond = reversePurchasePayment(
      { total: '10.000', paidAmount: afterFirst.paidAmount, status: afterFirst.status, isReturn: false },
      '2.005',
      'SAR',
    )
    expect(afterSecond).toEqual({ paidAmount: '1.000', status: 'partial' })

    const reversedAtOnce = reversePurchasePayment(
      { total: '10.000', paidAmount: '4.010', status: 'partial', isReturn: false },
      '3.010',
      'SAR',
    )
    expect(afterSecond).toEqual(reversedAtOnce)
  })

  it.each([
    { purchase: { total: '10.000', paidAmount: '4.000', status: 'cancelled', isReturn: false }, op: 'apply' as const, amount: '2.000', expectedPaid: '6.000' },
    { purchase: { total: '10.000', paidAmount: '4.000', status: 'draft', isReturn: false }, op: 'reverse' as const, amount: '2.000', expectedPaid: '2.000' },
    { purchase: { total: '-10.000', paidAmount: '-4.000', status: 'cancelled', isReturn: true }, op: 'apply' as const, amount: '2.000', expectedPaid: '-6.000' },
    { purchase: { total: '-10.000', paidAmount: '-4.000', status: 'draft', isReturn: true }, op: 'reverse' as const, amount: '2.000', expectedPaid: '-2.000' },
  ])('preserves $purchase.status on $op (isReturn=$purchase.isReturn)', ({ purchase, op, amount, expectedPaid }) => {
    const result = op === 'apply'
      ? applyPurchasePayment(purchase, amount, 'KWD')
      : reversePurchasePayment(purchase, amount, 'KWD')
    expect(result).toEqual({ paidAmount: expectedPaid, status: purchase.status })
  })

  it('preserves 3-decimal precision when applying SAR 1.000 over historic 1.005 and reversing back to 0.000', () => {
    const afterApply = applyPurchasePayment(
      { total: '10.000', paidAmount: '1.005', status: 'partial', isReturn: false },
      '1.000',
      'SAR',
    )
    expect(afterApply).toEqual({ paidAmount: '2.005', status: 'partial' })

    const afterReverseFirst = reversePurchasePayment(
      { total: '10.000', paidAmount: afterApply.paidAmount, status: afterApply.status, isReturn: false },
      '1.000',
      'SAR',
    )
    expect(afterReverseFirst).toEqual({ paidAmount: '1.005', status: 'partial' })

    const afterReverseSecond = reversePurchasePayment(
      { total: '10.000', paidAmount: afterReverseFirst.paidAmount, status: afterReverseFirst.status, isReturn: false },
      '1.005',
      'SAR',
    )
    expect(afterReverseSecond).toEqual({ paidAmount: '0.000', status: 'pending' })

    const returnAfterApply = applyPurchasePayment(
      { total: '-10.000', paidAmount: '-1.005', status: 'partial', isReturn: true },
      '1.000',
      'SAR',
    )
    expect(returnAfterApply).toEqual({ paidAmount: '-2.005', status: 'partial' })

    const returnAfterReverseFirst = reversePurchasePayment(
      { total: '-10.000', paidAmount: returnAfterApply.paidAmount, status: returnAfterApply.status, isReturn: true },
      '1.000',
      'SAR',
    )
    expect(returnAfterReverseFirst).toEqual({ paidAmount: '-1.005', status: 'partial' })

    const returnAfterReverseSecond = reversePurchasePayment(
      { total: '-10.000', paidAmount: returnAfterReverseFirst.paidAmount, status: returnAfterReverseFirst.status, isReturn: true },
      '1.005',
      'SAR',
    )
    expect(returnAfterReverseSecond).toEqual({ paidAmount: '0.000', status: 'pending' })
  })
})

describe('legacy positive paidAmount on negative returns', () => {
  const legacyReturn = { total: '-10.000', paidAmount: '4.000', status: 'partial', isReturn: true }

  it('normalizes legacy positive paidAmount when applying and reversing payments', () => {
    expect(applyPurchasePayment(legacyReturn, '6.000', 'KWD')).toEqual({ paidAmount: '-10.000', status: 'paid' })
    expect(applyPurchasePayment(legacyReturn, '2.000', 'KWD')).toEqual({ paidAmount: '-6.000', status: 'partial' })
    expect(reversePurchasePayment(legacyReturn, '2.000', 'KWD')).toEqual({ paidAmount: '-2.000', status: 'partial' })
    expect(reversePurchasePayment(legacyReturn, '4.000', 'KWD')).toEqual({ paidAmount: '0.000', status: 'pending' })
  })

  it('keeps partial status for legacy positive paidAmount on a negative return', () => {
    expect(purchaseStatusAfterPayment(
      { total: '-10.000', status: 'partial', isReturn: true },
      '4.000',
      'KWD',
    )).toBe('partial')
  })
})
