/**
 * The method of a payment that a member of the company writes by hand.
 *
 * An online payment is money the customer paid on the page of the provider:
 * it arrives on its own, and nobody writes it down. The schemas of the
 * documents a person writes refuse it, and the schemas that only read a
 * payment name it.
 */

import { createWorkOrderInvoiceSchema } from '@/lib/validation/schemas/work-orders'
import { layawayPaymentSchema } from '@/lib/validation/schemas/layaways'
import { addPurchasePaymentSchema } from '@/lib/validation/schemas/purchases'
import {
  closePosShiftSchema,
  createPosOpeningSchema,
  posProfilePaymentMethodsSchema,
} from '@/lib/validation/schemas/pos'
import { addSalePaymentSchema } from '@/lib/validation/schemas/sales'
import { paymentMethodSchema } from '@/lib/validation/schemas/common'

const PROFILE_ID = '11111111-1111-4111-8111-111111111111'

describe('the method of a payment that is written by hand', () => {
  it('refuses an online payment on the invoice of a work order', () => {
    expect(
      createWorkOrderInvoiceSchema.safeParse({ paymentMethod: 'online' }).success,
    ).toBe(false)
  })

  it('refuses an online payment on a layaway', () => {
    expect(
      layawayPaymentSchema.safeParse({ amount: 10, paymentMethod: 'online' }).success,
    ).toBe(false)
  })

  it('refuses an online payment on a purchase', () => {
    expect(
      addPurchasePaymentSchema.safeParse({ amount: 10, paymentMethod: 'online' }).success,
    ).toBe(false)
  })

  it('refuses an online payment in the opening of a shift', () => {
    expect(
      createPosOpeningSchema.safeParse({
        posProfileId: PROFILE_ID,
        openingBalances: [{ paymentMethod: 'online', amount: 10 }],
      }).success,
    ).toBe(false)
  })

  it('refuses an online payment in the closing of a shift', () => {
    expect(
      closePosShiftSchema.safeParse({
        actualAmounts: [{ paymentMethod: 'online', amount: 10 }],
      }).success,
    ).toBe(false)
  })

  it('refuses an online payment in the register of a company', () => {
    expect(
      posProfilePaymentMethodsSchema.safeParse({ paymentMethods: ['online'] }).success,
    ).toBe(false)
  })

  it('refuses an online payment that is recorded on a sale by hand', () => {
    expect(
      addSalePaymentSchema.safeParse({ amount: 10, method: 'online' }).success,
    ).toBe(false)
  })

  it('accepts the methods that a person may write down', () => {
    expect(
      createWorkOrderInvoiceSchema.safeParse({ paymentMethod: 'cash' }).success,
    ).toBe(true)
    expect(
      layawayPaymentSchema.safeParse({ amount: 10, paymentMethod: 'card' }).success,
    ).toBe(true)
    expect(
      addPurchasePaymentSchema.safeParse({ amount: 10, paymentMethod: 'bank_transfer' })
        .success,
    ).toBe(true)
  })

  it('accepts a KNET payment that is written by hand', () => {
    // Station 3.4 (decision D1): KNET is a method of its own, like the card.
    expect(
      addSalePaymentSchema.safeParse({ amount: 10, method: 'knet' }).success,
    ).toBe(true)
    expect(
      posProfilePaymentMethodsSchema.safeParse({ paymentMethods: ['knet'] }).success,
    ).toBe(true)
    expect(
      createPosOpeningSchema.safeParse({
        posProfileId: PROFILE_ID,
        openingBalances: [{ paymentMethod: 'knet', amount: 10 }],
      }).success,
    ).toBe(true)
  });

  it('names the online method in the paths that only read a payment', () => {
    // The report of the payments of a company shows the online payments: the
    // method is named there.
    expect(paymentMethodSchema.safeParse('online').success).toBe(true)
  })
})
