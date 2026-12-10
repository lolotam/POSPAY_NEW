/**
 * The rules of the register, round 2 (the findings of the review of the fix
 * of round 8).
 *
 * The cap of the cart is rounded once and shared by the parts of the cart:
 * two lines that are each at their own limit are inside the cap, and the
 * discount of the sale has only the room that the lines left in the cap.
 *
 * The refusal of a line that carries modifiers is never lost: a line that
 * has too many modifiers of the same group keeps its refusal, and a
 * modifier that does not belong to the line refuses the line.
 */

import {
  checkPosProfileRules,
  resolveCartLinePrices,
  type PosProfileRules,
} from '@/lib/pos/profile-rules'

const KWD = 'KWD'
const ITEM_ID = 'item-1'
const OTHER_ITEM_ID = 'item-2'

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

/** The rows the query of the modifiers of the cart returns. */
function modifierRows(
  rows: {
    id: string
    price: string
    groupId: string
    isActive: boolean
    groupIsActive: boolean
    maxSelections: number | null
    itemId: string | null
  }[],
) {
  const chain: Record<string, (...args: unknown[]) => unknown> = {}
  chain.select = () => chain
  chain.from = () => chain
  chain.innerJoin = () => chain
  chain.where = () => Promise.resolve(rows)
  return chain
}

describe('the cap of the cart of the register (round 2)', () => {
  it('lets two lines that are each at their own limit through', () => {
    // 15% of 1.050 is 0.1575, and the money of the company rounds it to
    // 0.158: the cashier gave the limit of each of the two lines. The cap
    // of the cart is 15% of 2.100, that is 0.315, and the extra 0.001 is
    // the rounding of the cap: two lines that are each at their limit are
    // inside the cap.
    const result = checkPosProfileRules({
      rules: rules({ maxDiscountPercent: '15.00' }),
      currency: KWD,
      lines: [
        {
          itemId: ITEM_ID,
          name: 'Small item',
          unitPrice: '1.050',
          discount: '0.158',
          quantity: 1,
        },
        {
          itemId: ITEM_ID,
          name: 'Small item',
          unitPrice: '1.050',
          discount: '0.158',
          quantity: 1,
        },
      ],
      cataloguePrices: new Map([[ITEM_ID, '1.050']]),
      headerDiscount: '0.000',
      subtotal: '1.784',
    })

    expect(result.ok).toBe(true)
  })

  it('refuses a discount of the sale that is stacked on the discounts of the lines', () => {
    // The two lines are each at their limit, and the sale takes 0.100 more
    // on top of them: the discount of the sale has no room in the cap, and
    // it is refused.
    const result = checkPosProfileRules({
      rules: rules({ maxDiscountPercent: '15.00' }),
      currency: KWD,
      lines: [
        {
          itemId: ITEM_ID,
          name: 'Small item',
          unitPrice: '1.050',
          discount: '0.158',
          quantity: 1,
        },
        {
          itemId: ITEM_ID,
          name: 'Small item',
          unitPrice: '1.050',
          discount: '0.158',
          quantity: 1,
        },
      ],
      cataloguePrices: new Map([[ITEM_ID, '1.050']]),
      headerDiscount: '0.100',
      subtotal: '1.784',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('DISCOUNT_OVER_LIMIT')
    // The refusal is the one of the discount of the sale: it is stacked on
    // the discounts of the lines, and the cap has no room left for it.
    expect(result.error).toBe(
      'The discount of the sale is over the maximum of 15.00%',
    )
  })
})

describe('the modifiers of a cart line (round 2)', () => {
  it('keeps the refusal of a line that has too many modifiers of the same group', async () => {
    const prices = await resolveCartLinePrices({
      db: modifierRows([
        {
          id: 'mod-1',
          price: '0.500',
          groupId: 'group-1',
          isActive: true,
          groupIsActive: true,
          maxSelections: 1,
          itemId: ITEM_ID,
        },
        {
          id: 'mod-2',
          price: '0.500',
          groupId: 'group-1',
          isActive: true,
          groupIsActive: true,
          maxSelections: 1,
          itemId: ITEM_ID,
        },
      ]),
      tenantId: 'tenant-1',
      currency: KWD,
      cataloguePrices: new Map([[ITEM_ID, '10.000']]),
      lines: [
        {
          cartIndex: 0,
          itemId: ITEM_ID,
          name: 'Burger',
          modifiers: [{ id: 'mod-1' }, { id: 'mod-2' }],
        },
        // A modifier that was sent twice counts once.
        {
          cartIndex: 1,
          itemId: ITEM_ID,
          name: 'Burger',
          modifiers: [{ id: 'mod-1' }, { id: 'mod-1' }],
        },
        // A line with no price in the catalogue carries no price and no
        // refusal.
        {
          cartIndex: 2,
          itemId: 'item-unknown',
          name: 'Unknown item',
          modifiers: [{ id: 'mod-1' }],
        },
      ],
    })

    // The refusal of the line is never replaced by the price of the line.
    const refused = prices.get(0)
    expect(refused?.error).toBe(
      'Too many modifiers of the same group on "Burger"',
    )
    expect(refused?.price).toBe('10.000')

    // A modifier that was sent twice counts once.
    expect(prices.get(1)?.error).toBeUndefined()
    expect(prices.get(1)?.price).toBe('10.500')

    // A line with no price in the catalogue is not in the answer.
    expect(prices.get(2)).toBeUndefined()
  })

  it('refuses a line with a modifier that does not belong to the item of the line', async () => {
    const prices = await resolveCartLinePrices({
      db: modifierRows([
        {
          id: 'mod-3',
          price: '0.500',
          groupId: 'group-2',
          isActive: true,
          groupIsActive: true,
          maxSelections: null,
          itemId: OTHER_ITEM_ID,
        },
      ]),
      tenantId: 'tenant-1',
      currency: KWD,
      cataloguePrices: new Map([[ITEM_ID, '10.000']]),
      lines: [
        {
          cartIndex: 0,
          itemId: ITEM_ID,
          name: 'Burger',
          modifiers: [{ id: 'mod-3' }],
        },
      ],
    })

    expect(prices.get(0)?.error).toBe(
      'The modifier "mod-3" is not available for "Burger"',
    )
  })

  it('refuses a line with a modifier that is not active', async () => {
    const prices = await resolveCartLinePrices({
      db: modifierRows([
        {
          id: 'mod-4',
          price: '0.500',
          groupId: 'group-1',
          isActive: false,
          groupIsActive: true,
          maxSelections: null,
          itemId: ITEM_ID,
        },
      ]),
      tenantId: 'tenant-1',
      currency: KWD,
      cataloguePrices: new Map([[ITEM_ID, '10.000']]),
      lines: [
        {
          cartIndex: 0,
          itemId: ITEM_ID,
          name: 'Burger',
          modifiers: [{ id: 'mod-4' }],
        },
      ],
    })

    expect(prices.get(0)?.error).toBe(
      'The modifier "mod-4" is not available for "Burger"',
    )
  })

  it('refuses a line with a modifier the server does not know', async () => {
    const prices = await resolveCartLinePrices({
      db: modifierRows([]),
      tenantId: 'tenant-1',
      currency: KWD,
      cataloguePrices: new Map([[ITEM_ID, '10.000']]),
      lines: [
        {
          cartIndex: 0,
          itemId: ITEM_ID,
          name: 'Burger',
          modifiers: [{ id: 'mod-unknown' }],
        },
      ],
    })

    expect(prices.get(0)?.error).toBe(
      'The modifier "mod-unknown" is not available for "Burger"',
    )
  })
})
