/**
 * The weighed lines of the register (QA-014, the finding of the review of
 * PR #132).
 *
 * A register that forbids a price change refused every weighed line of a
 * supermarket: the POS sells a weighed line as one unit whose price is the
 * price of the item of the catalogue multiplied by the weight, and the rule
 * compared that price with the price of one kilogram of the item. 0.5 kg of
 * an item of 10.000 KWD is 5.000, and 5.000 is not 10.000.
 *
 * The weight is honoured only for an item the catalogue says may be weighed
 * (`items.is_weighable`, read from the database by the caller): a weight on
 * an item that is not weighed never changes the price the line must carry.
 */

import { checkPosProfileRules, type PosProfileRules } from '@/lib/pos/profile-rules'
import { computeWeightedLinePrice } from '@/lib/pos/cart-money'

const KWD = 'KWD'
const WEIGHABLE_ITEM_ID = 'item-weighable'
const PLAIN_ITEM_ID = 'item-plain'

function rules(overrides: Partial<PosProfileRules> = {}): PosProfileRules {
  return {
    profileId: '11111111-1111-4111-8111-111111111111',
    name: 'Main POS',
    allowRateChange: false,
    allowDiscountChange: true,
    maxDiscountPercent: '15.00',
    ...overrides,
  }
}

function check(input: {
  itemId?: string
  unitPrice: string
  weight?: number | null
  cataloguePrice?: string | null
  rules?: Partial<PosProfileRules>
  weighableItemIds?: Set<string>
  cataloguePrices?: Map<string, string>
}) {
  return checkPosProfileRules({
    rules: rules(input.rules),
    currency: KWD,
    lines: [
      {
        itemId: input.itemId ?? WEIGHABLE_ITEM_ID,
        name: 'Weighed item',
        unitPrice: input.unitPrice,
        discount: '0.000',
        quantity: 1,
        weight: input.weight ?? null,
        cataloguePrice: input.cataloguePrice ?? null,
      },
    ],
    cataloguePrices:
      input.cataloguePrices ??
      new Map([
        [WEIGHABLE_ITEM_ID, '10.000'],
        [PLAIN_ITEM_ID, '10.000'],
      ]),
    weighableItemIds: input.weighableItemIds ?? new Set([WEIGHABLE_ITEM_ID]),
    headerDiscount: '0.000',
    subtotal: input.unitPrice,
  })
}

describe('a weighed line of a register that forbids a price change', () => {
  it.each([
    { weight: 0.5, unitPrice: '5.000' },
    { weight: 1, unitPrice: '10.000' },
    { weight: 1.25, unitPrice: '12.500' },
  ])('lets $weight kg of an item of 10.000 KWD through at $unitPrice', ({ weight, unitPrice }) => {
    expect(check({ unitPrice, weight }).ok).toBe(true)
  })

  it('prices the line with the very helper the POS uses', () => {
    // The rounding of the line is the rounding of the POS: 1.235 x 0.5 is
    // 0.618 at the three decimals of KWD.
    const expected = computeWeightedLinePrice('1.235', 0.5, KWD)
    expect(expected).toBe('0.618')

    const result = check({
      cataloguePrices: new Map([[WEIGHABLE_ITEM_ID, '1.235']]),
      unitPrice: expected,
      weight: 0.5,
    })
    expect(result.ok).toBe(true)
  })

  it('refuses a weighed line whose price is not the weighted price of the catalogue', () => {
    const result = check({ unitPrice: '4.000', weight: 0.5 })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.status).toBe(403)
    expect(result.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('refuses a weighed line that carries no weight at a price that is not the catalogue', () => {
    const result = check({ unitPrice: '5.000', weight: null })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('lets a line of a weighable item at the price of the catalogue through', () => {
    expect(check({ unitPrice: '10.000', weight: null }).ok).toBe(true)
  })

  it('never lets a weight on an item that is not weighed bypass the check', () => {
    // The item is not weighed: the weight of the request changes nothing,
    // and 5.000 is not the 10.000 of the catalogue.
    const result = check({ itemId: PLAIN_ITEM_ID, unitPrice: '5.000', weight: 0.5 })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.status).toBe(403)
    expect(result.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('never lets a weight on an item no register knows as weighed bypass the check', () => {
    // The caller read nothing from the database: no item may be weighed.
    const result = check({
      itemId: PLAIN_ITEM_ID,
      unitPrice: '5.000',
      weight: 0.5,
      weighableItemIds: new Set<string>(),
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('RATE_CHANGE_NOT_ALLOWED')
  })

  it('keeps the comparison of a line that carries modifiers', () => {
    // The price of a line that carries modifiers is the price of the item
    // plus the price of its modifiers: the weight does not price it.
    const refused = check({
      unitPrice: '5.000',
      weight: 0.5,
      cataloguePrice: '10.500',
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')

    const accepted = check({
      unitPrice: '10.500',
      weight: 0.5,
      cataloguePrice: '10.500',
    })
    expect(accepted.ok).toBe(true)
  })

  it('ignores a weight that is not a positive number', () => {
    for (const weight of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = check({ unitPrice: '10.000', weight })
      expect(result.ok).toBe(true)
    }
  })

  it('does not change anything when the register allows a price change', () => {
    const result = check({
      unitPrice: '4.000',
      weight: 0.5,
      rules: { allowRateChange: true },
    })
    expect(result.ok).toBe(true)
  })
})
