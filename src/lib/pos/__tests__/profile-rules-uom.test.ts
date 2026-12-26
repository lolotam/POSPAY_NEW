/**
 * Unit tests for UOM-aware POS profile rules and modifier price resolution
 * (Wave-2 Slice 2O, T088).
 */

import {
  checkPosProfileRules,
  resolveCartLinePrices,
  type PosProfileRules,
  type SaleRuleLine,
} from '@/lib/pos/profile-rules'

const KWD = 'KWD'
const ITEM_ID = 'item-1'
const WEIGHABLE_ITEM_ID = 'item-weighable'
const OTHER_ITEM_ID = 'item-2'

function rules(overrides: Partial<PosProfileRules> = {}): PosProfileRules {
  return {
    profileId: '11111111-1111-4111-8111-111111111111',
    name: 'Main POS',
    allowRateChange: false,
    allowDiscountChange: true,
    maxDiscountPercent: '10.00',
    ...overrides,
  }
}

function checkLines(input: {
  lines: readonly SaleRuleLine[]
  rules?: Partial<PosProfileRules>
  cataloguePrices?: ReadonlyMap<string, string>
  weighableItemIds?: ReadonlySet<string>
  headerDiscount?: string
  subtotal?: string
}) {
  return checkPosProfileRules({
    rules: rules(input.rules),
    currency: KWD,
    lines: input.lines,
    cataloguePrices:
      input.cataloguePrices
      ?? new Map([
        [ITEM_ID, '0.350'],
        [WEIGHABLE_ITEM_ID, '2.400'],
      ]),
    weighableItemIds: input.weighableItemIds ?? new Set([WEIGHABLE_ITEM_ID]),
    headerDiscount: input.headerDiscount ?? '0.000',
    subtotal: input.subtotal ?? '0.000',
  })
}

interface MockModifierRow {
  id: string
  price: string
  groupId: string
  isActive: boolean
  groupIsActive: boolean
  maxSelections: number | null
  itemId: string | null
}

interface MockQueryChain {
  select: () => MockQueryChain
  from: () => MockQueryChain
  innerJoin: () => MockQueryChain
  where: () => Promise<readonly MockModifierRow[]>
}

function createModifierDb(
  rows: readonly MockModifierRow[],
): Parameters<typeof resolveCartLinePrices>[0]['db'] {
  const chain: MockQueryChain = {
    select: () => chain,
    from: () => chain,
    innerJoin: () => chain,
    where: () => Promise.resolve(rows),
  }
  return chain as unknown as Parameters<typeof resolveCartLinePrices>[0]['db']
}

describe('checkPosProfileRules selected-unit pricing under allowRateChange: false (T088)', () => {
  it('accepts WD explicit carton price and refuses lower or base price', () => {
    const baseLine: SaleRuleLine = {
      itemId: ITEM_ID,
      name: 'Carton 24',
      unitPrice: '7.800',
      discount: '0.000',
      quantity: '1',
      selectedUnitPrice: '7.800',
      baseUnitPrice: '0.350',
      conversionFactor: '24',
    }
    expect(checkLines({ lines: [baseLine] }).ok).toBe(true)

    for (const badPrice of ['7.000', '0.350']) {
      const refused = checkLines({ lines: [{ ...baseLine, unitPrice: badPrice }] })
      expect(refused.ok).toBe(false)
      if (!refused.ok) {
        expect(refused.status).toBe(403)
        expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')
      }
    }
  })

  it('accepts W proportional carton price (0.350 * 24 = 8.400) and refuses mismatch', () => {
    const baseLine: SaleRuleLine = {
      itemId: ITEM_ID,
      name: 'Carton 24',
      unitPrice: '8.400',
      discount: '0.000',
      quantity: '1',
      selectedUnitPrice: null,
      baseUnitPrice: '0.350',
      conversionFactor: '24',
    }
    expect(checkLines({ lines: [baseLine] }).ok).toBe(true)

    const refused = checkLines({ lines: [{ ...baseLine, unitPrice: '7.000' }] })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.status).toBe(403)
      expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })

  it('accepts explicit 0.000 selected-unit price without falling back to base price', () => {
    const freeLine: SaleRuleLine = {
      itemId: ITEM_ID,
      name: 'Promo Carton',
      unitPrice: '0.000',
      discount: '0.000',
      quantity: '1',
      selectedUnitPrice: '0.000',
      baseUnitPrice: '0.350',
      conversionFactor: '24',
    }
    expect(checkLines({ lines: [freeLine] }).ok).toBe(true)

    const refused = checkLines({ lines: [{ ...freeLine, unitPrice: '8.400' }] })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.status).toBe(403)
      expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })

  it('accepts 350 g proportional lineTotal 0.840 and refuses prematurely rounded 0.700', () => {
    const gramsLine: SaleRuleLine = {
      itemId: WEIGHABLE_ITEM_ID,
      name: 'Cheese',
      unitPrice: '0.002',
      lineTotal: '0.840',
      discount: '0.000',
      quantity: '350',
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
    }
    expect(checkLines({ lines: [gramsLine] }).ok).toBe(true)

    const refused = checkLines({ lines: [{ ...gramsLine, lineTotal: '0.700' }] })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.status).toBe(403)
      expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })
})

describe('checkPosProfileRules measured lines under allowRateChange: false (T088)', () => {
  it('accepts 0.350 kg and 350 g measured lines at 0.840 and refuses 0.700', () => {
    const kgLine: SaleRuleLine = {
      itemId: WEIGHABLE_ITEM_ID,
      name: 'Cheese kg',
      unitPrice: '0.840',
      discount: '0.000',
      quantity: '1',
      baseUnitPrice: '2.400',
      conversionFactor: '1',
      measuredQuantity: '0.350',
      measurementUnitCode: 'kg',
    }
    const gLine: SaleRuleLine = {
      itemId: WEIGHABLE_ITEM_ID,
      name: 'Cheese g',
      unitPrice: '0.840',
      discount: '0.000',
      quantity: '1',
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      measuredQuantity: '350',
      measurementUnitCode: 'g',
    }
    expect(checkLines({ lines: [kgLine] }).ok).toBe(true)
    expect(checkLines({ lines: [gLine] }).ok).toBe(true)

    for (const line of [kgLine, gLine]) {
      const refused = checkLines({ lines: [{ ...line, unitPrice: '0.700' }] })
      expect(refused.ok).toBe(false)
      if (!refused.ok) {
        expect(refused.status).toBe(403)
        expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')
      }
    }
  })

  it('refuses a non-weighable item carrying measuredQuantity when price does not match catalogue', () => {
    const refused = checkLines({
      lines: [
        {
          itemId: ITEM_ID,
          name: 'Plain item',
          unitPrice: '0.840',
          discount: '0.000',
          quantity: '1',
          baseUnitPrice: '2.400',
          conversionFactor: '0.001',
          measuredQuantity: '350',
          measurementUnitCode: 'g',
        },
      ],
      cataloguePrices: new Map([[ITEM_ID, '2.400']]),
      weighableItemIds: new Set([WEIGHABLE_ITEM_ID]),
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.status).toBe(403)
      expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })

  it('includes modifiersPrice when validating a measured line', () => {
    const measuredWithModifiers: SaleRuleLine = {
      itemId: WEIGHABLE_ITEM_ID,
      name: 'Cheese plate',
      unitPrice: '1.090',
      discount: '0.000',
      quantity: '1',
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      measuredQuantity: '350',
      measurementUnitCode: 'g',
      modifiersPrice: '0.250',
    }
    expect(checkLines({ lines: [measuredWithModifiers] }).ok).toBe(true)

    const missingModifierCharge = checkLines({
      lines: [{ ...measuredWithModifiers, unitPrice: '0.840' }],
    })
    expect(missingModifierCharge.ok).toBe(false)
    if (!missingModifierCharge.ok) {
      expect(missingModifierCharge.status).toBe(403)
      expect(missingModifierCharge.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })

  it('honours historical authorisedUnitPrice exactly and refuses mismatch', () => {
    const authorisedLine: SaleRuleLine = {
      itemId: ITEM_ID,
      name: 'Historic carton',
      unitPrice: '7.250',
      discount: '0.000',
      quantity: '1',
      selectedUnitPrice: '7.800',
      authorisedUnitPrice: '7.250',
    }
    expect(checkLines({ lines: [authorisedLine] }).ok).toBe(true)

    const refused = checkLines({ lines: [{ ...authorisedLine, unitPrice: '7.000' }] })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.status).toBe(403)
      expect(refused.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })

  it('does not invent modifiers from cataloguePrice on selected-unit carton without modifiersPrice', () => {
    const cartonLine: SaleRuleLine = {
      itemId: ITEM_ID,
      name: 'Carton 24',
      unitPrice: '7.800',
      discount: '0.000',
      quantity: '1',
      selectedUnitPrice: '7.800',
      conversionFactor: '24',
      cataloguePrice: '7.800',
    }
    expect(checkLines({ lines: [cartonLine] }).ok).toBe(true)
  })

  it('adds explicit modifiersPrice on top of selectedUnitPrice even when cataloguePrice is present', () => {
    const cartonWithModifiers: SaleRuleLine = {
      itemId: ITEM_ID,
      name: 'Carton 24 with add-on',
      unitPrice: '8.300',
      discount: '0.000',
      quantity: '1',
      selectedUnitPrice: '7.800',
      baseUnitPrice: '0.350',
      conversionFactor: '24',
      cataloguePrice: '8.300',
      modifiersPrice: '0.500',
    }
    expect(checkLines({ lines: [cartonWithModifiers] }).ok).toBe(true)

    const missingModifiers = checkLines({
      lines: [{ ...cartonWithModifiers, unitPrice: '7.800' }],
    })
    expect(missingModifiers.ok).toBe(false)
    if (!missingModifiers.ok) {
      expect(missingModifiers.status).toBe(403)
      expect(missingModifiers.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })

  it('adds explicit modifiersPrice on a measured 350 g line even when cataloguePrice is present', () => {
    const measuredWithCatalogueAndModifiers: SaleRuleLine = {
      itemId: WEIGHABLE_ITEM_ID,
      name: 'Cheese plate',
      unitPrice: '1.090',
      discount: '0.000',
      quantity: '1',
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      measuredQuantity: '350',
      measurementUnitCode: 'g',
      cataloguePrice: '1.090',
      modifiersPrice: '0.250',
    }
    expect(checkLines({ lines: [measuredWithCatalogueAndModifiers] }).ok).toBe(true)

    const missingModifiers = checkLines({
      lines: [{ ...measuredWithCatalogueAndModifiers, unitPrice: '0.840' }],
    })
    expect(missingModifiers.ok).toBe(false)
    if (!missingModifiers.ok) {
      expect(missingModifiers.status).toBe(403)
      expect(missingModifiers.code).toBe('RATE_CHANGE_NOT_ALLOWED')
    }
  })
})

describe('checkPosProfileRules retained discount policies with UOM quantities (T088)', () => {
  it('enforces DISCOUNT_NOT_ALLOWED and DISCOUNT_OVER_LIMIT even when allowRateChange is true', () => {
    const noDiscount = checkLines({
      rules: { allowRateChange: true, allowDiscountChange: false },
      lines: [
        {
          itemId: ITEM_ID,
          name: 'Carton 24',
          unitPrice: '7.800',
          discount: '0.100',
          quantity: '1.500',
        },
      ],
      subtotal: '11.600',
    })
    expect(noDiscount.ok).toBe(false)
    if (!noDiscount.ok) {
      expect(noDiscount.status).toBe(403)
      expect(noDiscount.code).toBe('DISCOUNT_NOT_ALLOWED')
    }

    const overLimit = checkLines({
      rules: { allowRateChange: true, allowDiscountChange: true, maxDiscountPercent: '10.00' },
      lines: [
        {
          itemId: ITEM_ID,
          name: 'Spool slice',
          unitPrice: '400.000',
          discount: '0.101',
          quantity: '0.0025',
        },
      ],
      subtotal: '0.899',
    })
    expect(overLimit.ok).toBe(false)
    if (!overLimit.ok) {
      expect(overLimit.status).toBe(400)
      expect(overLimit.code).toBe('DISCOUNT_OVER_LIMIT')
    }
  })

  it('uses exact 0.840 discount base for 350 g line (10% max = 0.084 passes, 0.085 refused)', () => {
    const gramsBase: SaleRuleLine = {
      itemId: WEIGHABLE_ITEM_ID,
      name: 'Cheese',
      unitPrice: '0.002',
      lineTotal: '0.840',
      discount: '0.084',
      quantity: '350',
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
    }
    const atLimit = checkLines({
      rules: { allowRateChange: false, allowDiscountChange: true, maxDiscountPercent: '10.00' },
      lines: [gramsBase],
      subtotal: '0.756',
    })
    expect(atLimit.ok).toBe(true)

    const overLimit = checkLines({
      rules: { allowRateChange: false, allowDiscountChange: true, maxDiscountPercent: '10.00' },
      lines: [{ ...gramsBase, discount: '0.085' }],
      subtotal: '0.755',
    })
    expect(overLimit.ok).toBe(false)
    if (!overLimit.ok) {
      expect(overLimit.status).toBe(400)
      expect(overLimit.code).toBe('DISCOUNT_OVER_LIMIT')
    }
  })

  it('ignores forged lineTotal under allowRateChange: true when enforcing maxDiscountPercent', () => {
    const refused = checkLines({
      rules: { allowRateChange: true, allowDiscountChange: true, maxDiscountPercent: '10.00' },
      lines: [
        {
          itemId: ITEM_ID,
          name: 'Tampered line',
          unitPrice: '1.000',
          quantity: 1,
          lineTotal: '100.000',
          discount: '0.500',
        },
      ],
      subtotal: '0.500',
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.status).toBe(400)
      expect(refused.code).toBe('DISCOUNT_OVER_LIMIT')
    }
  })

  it('allows exact 0.084 discount and refuses 0.085 on 350 g proportional line under allowRateChange: true', () => {
    const gramsBase: SaleRuleLine = {
      itemId: WEIGHABLE_ITEM_ID,
      name: 'Cheese',
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      quantity: '350',
      unitPrice: '0.002',
      lineTotal: '0.840',
      discount: '0.084',
    }
    const atLimit = checkLines({
      rules: { allowRateChange: true, allowDiscountChange: true, maxDiscountPercent: '10.00' },
      lines: [gramsBase],
      subtotal: '0.756',
    })
    expect(atLimit.ok).toBe(true)

    const overLimit = checkLines({
      rules: { allowRateChange: true, allowDiscountChange: true, maxDiscountPercent: '10.00' },
      lines: [{ ...gramsBase, discount: '0.085' }],
      subtotal: '0.755',
    })
    expect(overLimit.ok).toBe(false)
    if (!overLimit.ok) {
      expect(overLimit.status).toBe(400)
      expect(overLimit.code).toBe('DISCOUNT_OVER_LIMIT')
    }
  })
})

describe('resolveCartLinePrices with selected-unit basePrice (T088)', () => {
  it('sums modifiers on top of basePrice and returns modifiersTotal', async () => {
    const prices = await resolveCartLinePrices({
      db: createModifierDb([
        {
          id: 'mod-1',
          price: '0.500',
          groupId: 'group-1',
          isActive: true,
          groupIsActive: true,
          maxSelections: 2,
          itemId: ITEM_ID,
        },
        {
          id: 'mod-2',
          price: '0.250',
          groupId: 'group-1',
          isActive: true,
          groupIsActive: true,
          maxSelections: 2,
          itemId: ITEM_ID,
        },
      ]),
      tenantId: 'tenant-1',
      currency: KWD,
      cataloguePrices: new Map([[ITEM_ID, '0.350']]),
      lines: [
        {
          cartIndex: 0,
          itemId: ITEM_ID,
          name: 'Carton',
          basePrice: '7.800',
          modifiers: [{ id: 'mod-1' }, { id: 'mod-2' }],
        },
      ],
    })

    expect(prices.get(0)).toEqual({
      price: '8.550',
      modifiersTotal: '0.750',
    })
  })

  it('refuses inactive modifier, unassigned item modifier, and maxSelections exceeded', async () => {
    const prices = await resolveCartLinePrices({
      db: createModifierDb([
        {
          id: 'mod-inactive',
          price: '0.500',
          groupId: 'group-1',
          isActive: false,
          groupIsActive: true,
          maxSelections: null,
          itemId: ITEM_ID,
        },
        {
          id: 'mod-other',
          price: '0.500',
          groupId: 'group-2',
          isActive: true,
          groupIsActive: true,
          maxSelections: null,
          itemId: OTHER_ITEM_ID,
        },
        {
          id: 'mod-a',
          price: '0.500',
          groupId: 'group-limit',
          isActive: true,
          groupIsActive: true,
          maxSelections: 1,
          itemId: ITEM_ID,
        },
        {
          id: 'mod-b',
          price: '0.250',
          groupId: 'group-limit',
          isActive: true,
          groupIsActive: true,
          maxSelections: 1,
          itemId: ITEM_ID,
        },
      ]),
      tenantId: 'tenant-1',
      currency: KWD,
      cataloguePrices: new Map([[ITEM_ID, '0.350']]),
      lines: [
        {
          cartIndex: 0,
          itemId: ITEM_ID,
          name: 'Carton',
          basePrice: '7.800',
          modifiers: [{ id: 'mod-inactive' }],
        },
        {
          cartIndex: 1,
          itemId: ITEM_ID,
          name: 'Carton',
          basePrice: '7.800',
          modifiers: [{ id: 'mod-other' }],
        },
        {
          cartIndex: 2,
          itemId: ITEM_ID,
          name: 'Carton',
          basePrice: '7.800',
          modifiers: [{ id: 'mod-a' }, { id: 'mod-b' }],
        },
      ],
    })

    expect(prices.get(0)?.error).toBe('The modifier "mod-inactive" is not available for "Carton"')
    expect(prices.get(1)?.error).toBe('The modifier "mod-other" is not available for "Carton"')
    expect(prices.get(2)?.error).toBe('Too many modifiers of the same group on "Carton"')
  })
})
