/**
 * The rules of the register (QA-014, fix round 8).
 *
 * The maximum of the register is a share of the money of the line, and the
 * comparison is between money amounts: a discount of 15% on 1.050 KWD is
 * 0.158, and 0.158 is what the cashier may give. Comparing the reverse
 * percentage (0.158 of 1.050 is 15.048%) refused a discount that was inside
 * the limit, and it rounded a percentage at the decimals of the money.
 *
 * The discounts of the lines and the discount of the sale together may not
 * go over the maximum either: a line of 10% and a sale of 10% are 19% of
 * the cart.
 */

import { checkPosProfileRules, type PosProfileRules } from '@/lib/pos/profile-rules'

const KWD = 'KWD'
const JPY = 'JPY'

function rules(overrides: Partial<PosProfileRules> = {}): PosProfileRules {
  return {
    profileId: '11111111-1111-4111-8111-111111111111',
    name: 'Main POS',
    allowRateChange: true,
    allowDiscountChange: true,
    maxDiscountPercent: '15.00',
    ...overrides,
  }
}

describe('the maximum discount of the register', () => {
  it('lets a discount that is at the limit through', () => {
    // 15% of 1.050 is 0.1575, which the money of the company rounds to 0.158.
    // The cashier gave 0.158: it is the limit, and it is allowed.
    const result = checkPosProfileRules({
      rules: rules({ maxDiscountPercent: '15.00' }),
      currency: KWD,
      lines: [
        {
          itemId: 'item-1',
          name: 'Small item',
          unitPrice: '1.050',
          discount: '0.158',
          quantity: 1,
        },
      ],
      cataloguePrices: new Map([['item-1', '1.050']]),
      headerDiscount: '0.000',
      subtotal: '0.892',
    })

    expect(result.ok).toBe(true)
  })

  it('refuses a discount that is over the limit', () => {
    const result = checkPosProfileRules({
      rules: rules({ maxDiscountPercent: '15.00' }),
      currency: KWD,
      lines: [
        {
          itemId: 'item-1',
          name: 'Small item',
          unitPrice: '1.050',
          discount: '0.159',
          quantity: 1,
        },
      ],
      cataloguePrices: new Map([['item-1', '1.050']]),
      headerDiscount: '0.000',
      subtotal: '0.891',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('DISCOUNT_OVER_LIMIT')
  })

  it('refuses a discount of the line and of the sale that together are over the limit', () => {
    // 10.000 of 100.000 on the line, and 9.000 of 90.000 on the sale: 19% of
    // the cart, and the register allows 10%.
    const result = checkPosProfileRules({
      rules: rules({ maxDiscountPercent: '10.00' }),
      currency: KWD,
      lines: [
        {
          itemId: 'item-1',
          name: 'Line',
          unitPrice: '100.000',
          discount: '10.000',
          quantity: 1,
        },
      ],
      cataloguePrices: new Map([['item-1', '100.000']]),
      headerDiscount: '9.000',
      subtotal: '90.000',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('DISCOUNT_OVER_LIMIT')
  })

  it('compares the money of the discount, and not a rounded percentage', () => {
    // A currency without decimals: the percentage of the register is not
    // money, and it may not be rounded at the decimals of the money.
    const result = checkPosProfileRules({
      rules: rules({ maxDiscountPercent: '12.50' }),
      currency: JPY,
      lines: [
        {
          itemId: 'item-1',
          name: 'Line',
          unitPrice: '1000',
          discount: '126',
          quantity: 1,
        },
      ],
      cataloguePrices: new Map([['item-1', '1000']]),
      headerDiscount: '0',
      subtotal: '874',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('DISCOUNT_OVER_LIMIT')
  })
})
