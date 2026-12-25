/** @jest-environment node */
/**
 * Schema contract tests for versioned UOM sale payloads (Wave-2 Slice 2O, T087/T088).
 *
 * Keeps legacy payloads byte- and fingerprint-identical while validating the
 * opt-in v1 exact-decimal evidence envelope and stable UOM_* refusal codes.
 */

import { saleFingerprint } from '@/lib/pos/offline/sale-fingerprint'
import { createSaleSchema } from '../sales'

const ITEM_ID = 'b0000000-0000-4000-8000-000000000001'
const UNIT_ID = 'c0000000-0000-4000-8000-000000000001'
const ORIG_LINE_ID = 'd0000000-0000-4000-8000-000000000001'

function issueCodesOf(result: ReturnType<typeof createSaleSchema.safeParse>): Array<string | undefined> {
  if (result.success) return []
  return result.error.issues.map((issue) => {
    if ('params' in issue && typeof issue.params === 'object' && issue.params !== null) {
      const code = (issue.params as { code?: unknown }).code
      return typeof code === 'string' ? code : undefined
    }
    return undefined
  })
}

function legacyPayload(overrides: Record<string, unknown> = {}) {
  return {
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Service',
        quantity: 1.5,
        unitPrice: '1.000',
        discount: '0',
      },
    ],
    subtotal: 1.5,
    discount: 0,
    tax: 0,
    total: 1.5,
    ...overrides,
  }
}

function v1Line(overrides: Record<string, unknown> = {}) {
  return {
    itemId: ITEM_ID,
    itemUnitId: UNIT_ID,
    unitVersion: 1,
    conversionFactor: '24',
    baseQuantity: '24.000',
    name: 'Carton 24',
    quantity: '1',
    unitPrice: '7.800',
    discount: '0',
    total: '7.800',
    ...overrides,
  }
}

function v1Payload(
  lineOverrides: Record<string, unknown> = {},
  rootOverrides: Record<string, unknown> = {},
) {
  return {
    uomContractVersion: 1,
    cartItems: [v1Line(lineOverrides)],
    subtotal: '7.800',
    discount: '0',
    tax: '0',
    total: '7.800',
    ...rootOverrides,
  }
}

describe('createSaleSchema legacy UOM parity (T087)', () => {
  it('omits uom property and keeps numeric quantity for legacy payloads', () => {
    const parsed = createSaleSchema.safeParse(legacyPayload())
    expect(parsed.success).toBe(true)
    if (!parsed.success) return

    expect('uom' in parsed.data).toBe(false)
    expect(typeof parsed.data.cartItems[0].quantity).toBe('number')
    expect(parsed.data.cartItems[0].quantity).toBe(1.5)
  })

  it('keeps refusing a fourth fractional decimal on legacy payloads', () => {
    const numResult = createSaleSchema.safeParse(
      legacyPayload({
        cartItems: [
          { itemId: ITEM_ID, name: 'Service', quantity: 0.0001, unitPrice: '1.000', discount: '0' },
        ],
      }),
    )
    const strResult = createSaleSchema.safeParse(
      legacyPayload({
        cartItems: [
          { itemId: ITEM_ID, name: 'Service', quantity: '0.0001', unitPrice: '1.000', discount: '0' },
        ],
      }),
    )
    expect(numResult.success).toBe(false)
    expect(strResult.success).toBe(false)
  })

  it('produces an identical saleFingerprint for equivalent legacy payloads', () => {
    const parsedA = createSaleSchema.safeParse(legacyPayload())
    const parsedB = createSaleSchema.safeParse(
      legacyPayload({
        cartItems: [
          { itemId: ITEM_ID, name: 'Service', quantity: '1.500', unitPrice: '1.000', discount: '0' },
        ],
      }),
    )
    expect(parsedA.success).toBe(true)
    expect(parsedB.success).toBe(true)
    if (!parsedA.success || !parsedB.success) return

    expect('uom' in parsedA.data).toBe(false)
    expect('uom' in parsedB.data).toBe(false)
    expect(saleFingerprint(parsedA.data)).toBe(saleFingerprint(parsedB.data))

    const withoutUomShape = { ...parsedA.data }
    expect(saleFingerprint(parsedA.data)).toBe(saleFingerprint(withoutUomShape))
  })
})

describe('createSaleSchema v1 exact UOM evidence (T087)', () => {
  it('accepts a WD carton v1 payload and preserves exact uncoerced strings', () => {
    const parsed = createSaleSchema.safeParse(
      v1Payload(
        { taxAmount: '0.000' },
        { amountPaid: '10.000', creditAmount: '0.000' },
      ),
    )
    expect(parsed.success).toBe(true)
    if (!parsed.success) return

    expect(parsed.data.uom).toBeDefined()
    expect(parsed.data.uom?.uomContractVersion).toBe(1)
    expect(parsed.data.uom?.subtotal).toBe('7.800')
    expect(parsed.data.uom?.discount).toBe('0')
    expect(parsed.data.uom?.tax).toBe('0')
    expect(parsed.data.uom?.total).toBe('7.800')
    expect(parsed.data.uom?.amountPaid).toBe('10.000')
    expect(parsed.data.uom?.creditAmount).toBe('0.000')
    expect(parsed.data.uom?.lines).toHaveLength(1)
    expect(parsed.data.uom?.lines[0]).toMatchObject({
      index: 0,
      itemId: ITEM_ID,
      itemUnitId: UNIT_ID,
      unitVersion: 1,
      conversionFactor: '24',
      baseQuantity: '24.000',
      quantity: '1',
      unitPrice: '7.800',
      discount: '0',
      taxAmount: '0.000',
      total: '7.800',
    })
  })

  it('accepts a 4dp commercial quantity in v1 payloads without coercion', () => {
    const parsed = createSaleSchema.safeParse(
      v1Payload(
        {
          name: 'Spool slice',
          quantity: '0.0025',
          conversionFactor: '400',
          baseQuantity: '1.000',
          unitPrice: '1.200',
          total: '0.003',
        },
        { subtotal: '0.003', total: '0.003' },
      ),
    )
    expect(parsed.success).toBe(true)
    if (!parsed.success) return

    expect(parsed.data.uom?.lines[0].quantity).toBe('0.0025')
    expect(parsed.data.uom?.lines[0].conversionFactor).toBe('400')
    expect(parsed.data.uom?.lines[0].baseQuantity).toBe('1.000')
  })

  it('accepts a measured 350 g line in v1 payloads', () => {
    const parsed = createSaleSchema.safeParse(
      v1Payload(
        {
          name: 'Cheese',
          quantity: '1',
          measuredQuantity: '350',
          measurementUnitCode: 'g',
          conversionFactor: '0.001',
          baseQuantity: '0.350',
          unitPrice: '0.840',
          total: '0.840',
        },
        { subtotal: '0.840', total: '0.840' },
      ),
    )
    expect(parsed.success).toBe(true)
    if (!parsed.success) return

    expect(parsed.data.uom?.lines[0]).toMatchObject({
      quantity: '1',
      measuredQuantity: '350',
      measurementUnitCode: 'g',
      conversionFactor: '0.001',
      baseQuantity: '0.350',
      unitPrice: '0.840',
      total: '0.840',
    })
  })

  it('accepts a v1 return line with originalSaleItemId and negative quantity', () => {
    const line: Record<string, unknown> = v1Line({
      quantity: '-1',
      baseQuantity: '-24.000',
      total: '-7.800',
      originalSaleItemId: ORIG_LINE_ID,
    })
    delete line.unitVersion

    const parsed = createSaleSchema.safeParse({
      uomContractVersion: 1,
      isReturn: true,
      cartItems: [line],
      subtotal: '-7.800',
      discount: '0',
      tax: '0',
      total: '-7.800',
      refundAmount: '7.800',
    })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return

    expect(parsed.data.uom?.subtotal).toBe('-7.800')
    expect(parsed.data.uom?.total).toBe('-7.800')
    expect(parsed.data.uom?.refundAmount).toBe('7.800')
    expect(parsed.data.uom?.lines[0].quantity).toBe('-1')
    expect(parsed.data.uom?.lines[0].baseQuantity).toBe('-24.000')
  })
})

describe('createSaleSchema UOM refusal codes (T087)', () => {
  it.each([null, '1', 2, 1.5])(
    'refuses invalid root uomContractVersion %p with UOM_SNAPSHOT_INVALID',
    (badVersion) => {
      const result = createSaleSchema.safeParse(v1Payload({}, { uomContractVersion: badVersion }))
      expect(result.success).toBe(false)
      expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
    },
  )

  it('refuses line-level uomContractVersion with UOM_SNAPSHOT_INVALID', () => {
    const result = createSaleSchema.safeParse(v1Payload({ uomContractVersion: 1 }))
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it('refuses root non-itemUnitId UOM metadata with UOM_SNAPSHOT_INVALID', () => {
    const result = createSaleSchema.safeParse(legacyPayload({ unitCode: 'CTN' }))
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it('refuses unversioned line carrying UOM metadata without itemUnitId', () => {
    const result = createSaleSchema.safeParse(
      legacyPayload({
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Carton',
            quantity: 1,
            unitPrice: '7.800',
            discount: '0',
            conversionFactor: '24',
          },
        ],
      }),
    )
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it.each([
    ['unitCode', 'CTN'],
    ['baseUnitCode', 'PCS'],
    ['quantityIncrement', '1.0000'],
    ['pricingBaseAmount', '0.350'],
  ])('refuses server-owned field %s on v1 line with UOM_SNAPSHOT_INVALID', (field, value) => {
    const result = createSaleSchema.safeParse(v1Payload({ [field]: value }))
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it('refuses missing unitVersion without originalSaleItemId with UOM_SNAPSHOT_INVALID', () => {
    const line: Record<string, unknown> = v1Line()
    delete line.unitVersion
    const result = createSaleSchema.safeParse({
      uomContractVersion: 1,
      cartItems: [line],
      subtotal: '7.800',
      discount: '0',
      tax: '0',
      total: '7.800',
    })
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it('refuses missing unitVersion on non-return v1 sale even with valid UUID originalSaleItemId', () => {
    const line: Record<string, unknown> = v1Line({
      originalSaleItemId: ORIG_LINE_ID,
    })
    delete line.unitVersion
    const result = createSaleSchema.safeParse({
      uomContractVersion: 1,
      isReturn: false,
      cartItems: [line],
      subtotal: '7.800',
      discount: '0',
      tax: '0',
      total: '7.800',
    })
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it('refuses missing unitVersion on return v1 sale with non-UUID originalSaleItemId', () => {
    const line: Record<string, unknown> = v1Line({
      quantity: '-1',
      baseQuantity: '-24.000',
      total: '-7.800',
      originalSaleItemId: 'not-a-uuid',
    })
    delete line.unitVersion
    const result = createSaleSchema.safeParse({
      uomContractVersion: 1,
      isReturn: true,
      cartItems: [line],
      subtotal: '-7.800',
      discount: '0',
      tax: '0',
      total: '-7.800',
    })
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it('refuses negative unitPrice on non-return v1 sale with UOM_PRICE_INVALID', () => {
    const result = createSaleSchema.safeParse(
      v1Payload({ unitPrice: '-1.000' }, { isReturn: false }),
    )
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_PRICE_INVALID')
  })

  it('refuses negative line total on non-return v1 sale with UOM_TOTAL_MISMATCH', () => {
    const result = createSaleSchema.safeParse(
      v1Payload({ total: '-1.000' }, { isReturn: false }),
    )
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_TOTAL_MISMATCH')
  })

  it.each([
    { conversionFactor: '' },
    { conversionFactor: '0' },
    { conversionFactor: '-1' },
    { conversionFactor: 24 },
    { conversionFactor: 'abc' },
    { baseQuantity: '' },
    { baseQuantity: 24 },
    { baseQuantity: 'abc' },
  ])('refuses invalid snapshot field %p with UOM_SNAPSHOT_INVALID', (override) => {
    const result = createSaleSchema.safeParse(v1Payload(override))
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_SNAPSHOT_INVALID')
  })

  it('refuses root itemUnitId and bad unversioned itemUnitId with UOM_REFERENCE_INVALID', () => {
    const rootRef = createSaleSchema.safeParse(legacyPayload({ itemUnitId: UNIT_ID }))
    expect(rootRef.success).toBe(false)
    expect(issueCodesOf(rootRef)).toContain('UOM_REFERENCE_INVALID')

    for (const badId of ['not-a-uuid', '', null]) {
      const unversioned = createSaleSchema.safeParse(
        legacyPayload({
          cartItems: [
            {
              itemId: ITEM_ID,
              itemUnitId: badId,
              name: 'Carton',
              quantity: 1,
              unitPrice: '7.800',
              discount: '0',
            },
          ],
        }),
      )
      expect(unversioned.success).toBe(false)
      expect(issueCodesOf(unversioned)).toContain('UOM_REFERENCE_INVALID')
    }
  })

  it.each([null, '', '   ', 'not-a-uuid'])(
    'refuses malformed v1 itemUnitId %p with UOM_REFERENCE_INVALID',
    (badId) => {
      const result = createSaleSchema.safeParse(v1Payload({ itemUnitId: badId }))
      expect(result.success).toBe(false)
      expect(issueCodesOf(result)).toContain('UOM_REFERENCE_INVALID')
    },
  )

  it('refuses v1 line with valid itemId missing itemUnitId with UOM_UNIT_REQUIRED', () => {
    const line: Record<string, unknown> = v1Line()
    delete line.itemUnitId
    const result = createSaleSchema.safeParse({
      uomContractVersion: 1,
      cartItems: [line],
      subtotal: '7.800',
      discount: '0',
      tax: '0',
      total: '7.800',
    })
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_UNIT_REQUIRED')
  })

  it.each([
    { measuredQuantity: '350' },
    { measurementUnitCode: 'g' },
    { measuredQuantity: '0', measurementUnitCode: 'g' },
    { measuredQuantity: '-10', measurementUnitCode: 'g' },
    { measuredQuantity: '', measurementUnitCode: 'g' },
    { measuredQuantity: '   ', measurementUnitCode: 'g' },
    { measuredQuantity: '350', measurementUnitCode: '' },
    { measuredQuantity: '350', measurementUnitCode: '   ' },
    { measuredQuantity: '350', measurementUnitCode: 'a'.repeat(51) },
    { quantity: '2', measuredQuantity: '350', measurementUnitCode: 'g' },
  ])('refuses invalid measurement payload %p with UOM_MEASUREMENT_INVALID', (override) => {
    const result = createSaleSchema.safeParse(v1Payload(override))
    expect(result.success).toBe(false)
    expect(issueCodesOf(result)).toContain('UOM_MEASUREMENT_INVALID')
  })

  it.each(['1e-4', '', '   ', 'NaN', 'Infinity'])(
    'refuses non-decimal string %p on v1 commercial decimal fields',
    (badDecimal) => {
      expect(createSaleSchema.safeParse(v1Payload({ quantity: badDecimal })).success).toBe(false)
      expect(createSaleSchema.safeParse(v1Payload({ unitPrice: badDecimal })).success).toBe(false)
      expect(createSaleSchema.safeParse(v1Payload({ discount: badDecimal })).success).toBe(false)
      expect(createSaleSchema.safeParse(v1Payload({}, { subtotal: badDecimal })).success).toBe(false)
      expect(createSaleSchema.safeParse(v1Payload({}, { total: badDecimal })).success).toBe(false)
    },
  )
})
