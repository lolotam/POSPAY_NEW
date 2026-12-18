/** @jest-environment node */

import { canCollectPaymentFor } from '../collect-payment-policy'

/**
 * The permission to collect the money of a sale.
 *
 * The owner of the company decides whether the waiter collects (owner
 * decision D1): the decision is the grant of createSales, and the screen
 * reads it with the overrides of the company.
 */
describe('the permission to collect the money', () => {
  it('follows the grant of createSales of the company', () => {
    // The company took createSales from the role: nobody takes the money.
    expect(canCollectPaymentFor('restaurant', false, true)).toBe(false)
    expect(canCollectPaymentFor('retail', false, true)).toBe(false)
    expect(canCollectPaymentFor('restaurant', false, false)).toBe(false)
  })

  it('gives the money to the people who may create a sale', () => {
    expect(canCollectPaymentFor('restaurant', true, true)).toBe(true)
    expect(canCollectPaymentFor('retail', true, true)).toBe(true)
  })

  it('asks the order taking as well in a restaurant', () => {
    // Every sale of a restaurant asks the permission of the order taking, so
    // the button of the payment follows it there.
    expect(canCollectPaymentFor('restaurant', true, false)).toBe(false)
    // Outside the restaurant the order taking is not a condition of the money.
    expect(canCollectPaymentFor('retail', true, false)).toBe(true)
  })
})
