/** @jest-environment node */
jest.mock('@/lib/db', () => ({ db: {} }))

import { findPaymentMismatch } from '../webhook'

// The comparison of a payment with its order decides whether the payment
// is applied at all. A payment that carries something else than what the
// order was created for is a failed payment, and nothing is activated for
// it.

describe('the comparison of a payment with its order', () => {
  it('accepts a payment that carries exactly what the order was created for', () => {
    expect(
      findPaymentMismatch(
        { amount: '50.000', currency: 'KWD' },
        { amount: '50.000', currency: 'KWD', baseCurrency: 'KWD' },
      ),
    ).toBeNull()
  })

  it('refuses a payment whose currency cannot be read at all', () => {
    // The provider named no currency and the account of the merchant
    // declares none: the money of the payment is in a currency that cannot
    // be read, so it is never the money of the plan.
    expect(
      findPaymentMismatch(
        { amount: '50.000', currency: 'KWD' },
        { amount: '50.000', currency: null, baseCurrency: null },
      ),
    ).toBe('Currency mismatch: expected KWD, got none')
  })

  it('refuses a payment in another currency', () => {
    expect(
      findPaymentMismatch(
        { amount: '50.000', currency: 'KWD' },
        { amount: '50.000', currency: 'USD', baseCurrency: 'KWD' },
      ),
    ).toBe('Currency mismatch: expected KWD, got USD')
  })

  it('refuses a payment of another amount, without rounding it', () => {
    expect(
      findPaymentMismatch(
        { amount: '50.000', currency: 'KWD' },
        { amount: '49.999', currency: 'KWD', baseCurrency: 'KWD' },
      ),
    ).toBe('Amount mismatch: expected 50.000, got 49.999')
  })
})
