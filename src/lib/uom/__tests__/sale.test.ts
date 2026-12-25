/** @jest-environment node */
import {
  areSaleCartLinesMergeable,
  calculateSaleLinePricing,
  prepareSaleUnits,
  saleBodyOptions,
  saleCartLineIdentity,
  saleLineCost,
  saleStockLine,
  saleUnitSnapshot,
  type PreparedSaleLine,
  type SaleLineInput,
  type SaleLinePricingInput,
} from '../sale'
import { parseConversionFactor } from '../decimal'
import { parseQuantity } from '../quantity'
import { isUomError } from '../errors'

const ITEM = '10000000-0000-4000-8000-000000000001'
const UNIT = '10000000-0000-4000-8000-000000000002'
const CARTON = '10000000-0000-4000-8000-000000000003'
const OTHER = '10000000-0000-4000-8000-000000000004'

function expectCode(action: () => unknown, code: string): void {
  try {
    action()
  } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
    return
  }
  throw new Error(`Expected UOM refusal ${code}`)
}

async function expectRejectedCode(action: () => Promise<unknown>, code: string): Promise<void> {
  await expect(action()).rejects.toMatchObject({ name: 'UomError', code })
}

async function expectRawCode(raw: unknown, code: string): Promise<void> {
  const response = saleBodyOptions.checkRaw(raw)
  expect(response).not.toBeNull()
  if (!response) return
  const body = await response.json() as { code?: string }
  expect(body.code).toBe(code)
}

function line(overrides: Record<string, unknown> = {}): SaleLineInput {
  const value: Record<string, unknown> = {
    itemId: ITEM,
    name: 'Fixture item',
    quantity: '1',
    unitPrice: '0.350',
    total: '0.350',
    ...overrides,
  }
  if (Array.isArray(value.modifiers)) {
    value.modifiers = value.modifiers.map((modifier: unknown) => {
      if (typeof modifier !== 'object' || modifier === null) return modifier
      return { name: 'Modifier', ...(modifier as Record<string, unknown>) }
    })
  }
  return value as unknown as SaleLineInput
}

function makePreparedLine(overrides: Partial<PreparedSaleLine> = {}): PreparedSaleLine {
  const base: PreparedSaleLine = {
    index: 0, itemId: ITEM, name: 'Fixture item', isLegacy: false, commercialQuantity: '1',
    unitPrice: '0.350', pricingBaseAmount: '0.350', baseMills: BigInt(1000), baseQuantity: '1.000',
    trackStock: true, itemUnitId: UNIT, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs',
    conversionFactor: '1', quantityIncrement: '1.0000', unitVersion: 1, measuredQuantity: null,
    measurementUnitCode: null, serialNumberIds: [], pricing: null,
    cost: { lineCogs: '0.000', returnedCogs: null, remainingCogs: null, minor: BigInt(0) },
    identityKey: '', snapshot: {
      itemUnitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1',
      quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: '1.000', pricingBaseAmount: '0.350',
      measuredQuantity: null, measurementUnitCode: null,
    },
    stockLine: { itemId: ITEM, name: 'Fixture item', quantity: 1, baseMills: BigInt(1000), baseQuantity: '1.000', trackStock: true },
    isReturn: false, savedSplitCost: null, originalSaleItemId: null, salesOrderItemId: null,
    modifiers: [], performers: [], restaurant: null, taxTemplateId: null, taxRate: '0', taxInclusive: false,
    discount: '0', discountType: null, lineKind: null,
  }
  return { ...base, ...overrides }
}

function priceInput(overrides: Record<string, unknown> = {}): SaleLinePricingInput {
  const raw = {
    baseUnitPrice: '0.350',
    currency: 'KWD',
    factor: '1',
    commercialQuantity: '1',
    ...overrides,
  }
  return {
    ...raw,
    factor: parseConversionFactor(String(raw.factor)),
    commercialQuantity: parseQuantity(String(raw.commercialQuantity)),
    ...(raw.pricingQuantity === undefined
      ? {}
      : { pricingQuantity: parseQuantity(String(raw.pricingQuantity)) }),
  } as SaleLinePricingInput
}

describe('sale UOM adapter: cart identity and pricing', () => {
  it('makes identity independent of modifier and performer ordering', () => {
    const original = line({
      modifiers: [
        { id: 'm2', optionId: 'o2', price: '0.200', quantity: '1' },
        { id: 'm1', optionId: 'o1', price: '0.100', quantity: '2' },
      ],
      performers: [
        { userId: OTHER, shareBps: 2500 },
        { userId: UNIT, shareBps: 7500 },
      ],
    })
    const reordered = line({
      modifiers: [
        { id: 'm1', optionId: 'o1', price: '0.100', quantity: '2' },
        { id: 'm2', optionId: 'o2', price: '0.200', quantity: '1' },
      ],
      performers: [
        { userId: UNIT, shareBps: 7500 },
        { userId: OTHER, shareBps: 2500 },
      ],
    })
    expect(saleCartLineIdentity(original)).toBe(saleCartLineIdentity(reordered))
    expect(areSaleCartLinesMergeable(original, reordered)).toBe(true)
  })

  it.each([
    ['mapping', { itemUnitId: UNIT }, { itemUnitId: CARTON }],
    ['factor', { conversionFactor: '24' }, { conversionFactor: '20' }],
    ['version', { unitVersion: 1 }, { unitVersion: 2 }],
    ['price', { unitPrice: '0.350' }, { unitPrice: '0.300' }],
    ['pricing base', { pricingBaseAmount: '0.350' }, { pricingBaseAmount: '0.300' }],
    ['measurement', { measuredQuantity: '0.350' }, { measuredQuantity: '0.351' }],
    ['measurement unit', { measurementUnitCode: 'kg' }, { measurementUnitCode: 'g' }],
    ['modifier id', { modifiers: [{ id: 'a', optionId: 'x', price: '0', quantity: '1' }] }, { modifiers: [{ id: 'b', optionId: 'x', price: '0', quantity: '1' }] }],
    ['modifier option', { modifiers: [{ id: 'a', optionId: 'x', price: '0', quantity: '1' }] }, { modifiers: [{ id: 'a', optionId: 'y', price: '0', quantity: '1' }] }],
    ['modifier price', { modifiers: [{ id: 'a', optionId: 'x', price: '0.1', quantity: '1' }] }, { modifiers: [{ id: 'a', optionId: 'x', price: '0.2', quantity: '1' }] }],
    ['modifier quantity', { modifiers: [{ id: 'a', optionId: 'x', price: '0', quantity: '1' }] }, { modifiers: [{ id: 'a', optionId: 'x', price: '0', quantity: '2' }] }],
    ['performer share', { performers: [{ userId: UNIT, shareBps: 1000 }] }, { performers: [{ userId: UNIT, shareBps: 1001 }] }],
    ['performer identity', { performers: [{ userId: UNIT, shareBps: 1000 }] }, { performers: [{ userId: OTHER, shareBps: 1000 }] }],
    ['tax template', { taxTemplateId: UNIT }, { taxTemplateId: OTHER }],
    ['tax rate', { taxRate: '5' }, { taxRate: '6' }],
    ['tax inclusive', { taxInclusive: false }, { taxInclusive: true }],
    ['discount amount', { discount: '0.100' }, { discount: '0.200' }],
    ['discount type', { discountType: 'fixed' }, { discountType: 'percentage' }],
    ['serials', { serialNumberIds: [UNIT] }, { serialNumberIds: [OTHER] }],
    ['restaurant order', { restaurant: { restaurantOrderId: UNIT } }, { restaurant: { restaurantOrderId: OTHER } }],
    ['restaurant order item', { restaurant: { restaurantOrderItemId: UNIT } }, { restaurant: { restaurantOrderItemId: OTHER } }],
    ['bill part', { restaurant: { restaurantBillPartId: UNIT } }, { restaurant: { restaurantBillPartId: OTHER } }],
    ['bill part line', { restaurant: { restaurantBillPartLineId: UNIT } }, { restaurant: { restaurantBillPartLineId: OTHER } }],
    ['quantity share', { restaurant: { quantityShare: '0.5' } }, { restaurant: { quantityShare: '0.6' } }],
    ['original sale line', { originalSaleItemId: UNIT }, { originalSaleItemId: OTHER }],
    ['sales order line', { salesOrderItemId: UNIT }, { salesOrderItemId: OTHER }],
    ['line kind', { lineKind: 'item' }, { lineKind: 'service' }],
  ])('keeps otherwise identical lines separate when %s differs', (_name, left, right) => {
    expect(areSaleCartLinesMergeable(line(left), line(right))).toBe(false)
    expect(saleCartLineIdentity(line(left))).not.toBe(saleCartLineIdentity(line(right)))
  })

  it('keeps real line price and conversion snapshots distinct in the FR-035 examples', () => {
    const carton = line({ itemUnitId: CARTON, conversionFactor: '24', unitPrice: '7.800', quantity: '1' })
    const pieces = line({ itemUnitId: UNIT, conversionFactor: '1', unitPrice: '0.350', quantity: '5' })
    expect(areSaleCartLinesMergeable(carton, pieces)).toBe(false)
    expect(saleCartLineIdentity(carton)).not.toBe(saleCartLineIdentity(pieces))
    expect(carton.conversionFactor).not.toBe(pieces.conversionFactor)
    expect(carton.unitPrice).not.toBe(pieces.unitPrice)
    expect(areSaleCartLinesMergeable(line({ unitPrice: '0.350' }), line({ unitPrice: '0.300' }))).toBe(false)
    expect(areSaleCartLinesMergeable(
      line({ itemUnitId: CARTON, conversionFactor: '24', unitPrice: '8.400' }),
      line({ itemUnitId: OTHER, conversionFactor: '20', unitPrice: '7.000' }),
    )).toBe(false)
  })

  it('keeps return and raw-discount variants separate in cart identity', async () => {
    expect(areSaleCartLinesMergeable(line({ isReturn: false }), line({ isReturn: true }))).toBe(false)
    const catalogue = {
      items: [{ id: ITEM, name: 'Fixture item', sellingPrice: '1.000', costPrice: '0.250', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
      mappings: [{ id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1', quantityIncrement: '1.0000', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true }],
    }
    const prepared = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue,
      lines: [
        line({ itemUnitId: UNIT, unitVersion: 1, quantity: '2', unitPrice: '1.000', total: '1.800', discount: '10', discountType: 'percentage' }),
        line({ itemUnitId: UNIT, unitVersion: 1, quantity: '1', unitPrice: '1.000', total: '0.800', discount: '20', discountType: 'percentage' }),
      ],
    })
    const [first, second] = prepared.lines
    expect(first?.pricing?.discountAmount).toBe('0.200')
    expect(second?.pricing?.discountAmount).toBe('0.200')
    expect(areSaleCartLinesMergeable(first!, second!)).toBe(false)
    expect(first?.identityKey).not.toBe(second?.identityKey)
  })

  it('derives proportional carton price from base rate and preserves explicit WD price', () => {
    const proportional = calculateSaleLinePricing(priceInput({ factor: '24', commercialQuantity: '1' }))
    expect(proportional).toMatchObject({ priceSource: 'proportional', unitPrice: '8.400', pricingBaseAmount: '0.350' })
    const explicit = calculateSaleLinePricing(priceInput({ factor: '24', commercialQuantity: '1', explicitMappingPrice: '7.800', allowPriceChange: false }))
    expect(explicit).toMatchObject({ priceSource: 'explicit', unitPrice: '7.800', pricingBaseAmount: null })
  })

  it.each([
    ['unauthorized override', { submittedUnitPrice: '7.000', allowPriceChange: false }, 'RATE_CHANGE_NOT_ALLOWED'],
    ['negative price', { submittedUnitPrice: '-0.001' }, 'UOM_PRICE_INVALID'],
    ['malformed price', { submittedUnitPrice: 'oops' }, 'UOM_PRICE_INVALID'],
    ['invalid modifiers', { modifiers: [{ id: 'm', optionId: 'o', price: '0.125', quantity: '1', serverPrice: '0.125', name: 'Modifier' }], modifiersValid: false }, 'MODIFIER_SELECTION_INVALID'],
    ['disallowed discount', { discount: '0.400', discountType: 'fixed', allowDiscount: false }, 'DISCOUNT_NOT_ALLOWED'],
    ['discount above gross', { discount: '8.401', discountType: 'fixed', allowDiscount: true }, 'UOM_PRICE_INVALID'],
    ['wrong submitted total', { submittedTotal: '8.399' }, 'UOM_TOTAL_MISMATCH'],
  ])('refuses %s with the stable error code', (_scenario, options, code) => {
    expectCode(() => calculateSaleLinePricing(priceInput({ factor: '24', ...options })), code)
  })

  it('accepts authorized and zero price overrides without rounding away the override', () => {
    expect(calculateSaleLinePricing(priceInput({ factor: '24', submittedUnitPrice: '7.000', allowPriceChange: true })))
      .toMatchObject({ unitPrice: '7.000', total: '7.000', pricingBaseAmount: null })
    expect(calculateSaleLinePricing(priceInput({ submittedUnitPrice: '0.000', allowPriceChange: true })).unitPrice).toBe('0.000')
  })

  it('accepts only exact proportional rates when catalogue price changes are disabled', () => {
    const valid = calculateSaleLinePricing(priceInput({
      baseUnitPrice: '2.400', factor: '0.001', commercialQuantity: '350',
      submittedUnitPrice: '0.0024', allowPriceChange: false,
    }))
    expect(valid).toMatchObject({ priceSource: 'proportional', pricingBaseAmount: '2.400', total: '0.840' })
    expectCode(() => calculateSaleLinePricing(priceInput({
      baseUnitPrice: '2.400', factor: '0.001', commercialQuantity: '350',
      submittedUnitPrice: '0.002', allowPriceChange: false,
    })), 'RATE_CHANGE_NOT_ALLOWED')
  })

  it('adds verified modifier prices and rejects client-only modifier prices', () => {
    const modifier = { id: 'm', optionId: 'o', price: '0.001', quantity: '2', serverPrice: '0.125', name: 'Modifier' }
    expect(calculateSaleLinePricing(priceInput({ modifiersValid: true, modifiers: [modifier] })).modifiersMinor).toBe(BigInt(250))
    expectCode(() => calculateSaleLinePricing(priceInput({ modifiers: [modifier] })), 'MODIFIER_SELECTION_INVALID')
    expectCode(() => calculateSaleLinePricing(priceInput({ modifiersValid: true, modifiers: [{ ...modifier, serverPrice: undefined }] })), 'MODIFIER_SELECTION_INVALID')
    expectCode(() => calculateSaleLinePricing(priceInput({ modifiersValid: true, modifiers: [{ ...modifier, quantity: '0' }] })), 'MODIFIER_SELECTION_INVALID')
  })

  it('adds valid modifier minor units and computes fixed/percentage exclusive discount and tax', () => {
    const modified = calculateSaleLinePricing(priceInput({
      modifiersValid: true,
      modifiers: [{ id: 'm', optionId: 'o', price: '0.125', quantity: '2', serverPrice: '0.125', name: 'Modifier' }],
    }))
    expect(modified.modifiersMinor).toBe(BigInt(250))
    const fixed = calculateSaleLinePricing(priceInput({
      factor: '24', discount: '0.400', discountType: 'fixed', allowDiscount: true, taxRate: '5', taxInclusive: false,
    }))
    expect(fixed).toMatchObject({ discountAmount: '0.400', taxableAmount: '8.000', taxAmount: '0.400', total: '8.400' })
    const percent = calculateSaleLinePricing(priceInput({ discount: '10', discountType: 'percentage', allowDiscount: true }))
    expect(percent.discountAmount).toBe('0.035')
  })

  it('uses half-up rounding for inclusive tax', () => {
    const result = calculateSaleLinePricing(priceInput({ baseUnitPrice: '0.015', taxRate: '5', taxInclusive: true }))
    expect(result.totalMinor).toBe(BigInt(15))
    expect(result.taxMinor).toBe(BigInt(1))
  })

  it('prepares mixed commercial lines without merging differently priced physical demand', async () => {
    const result = await prepareSaleUnits({
      tenantId: ITEM,
      currency: 'KWD',
      uomContractVersion: 1,
      lines: [
        line({ itemUnitId: CARTON, unitVersion: 1, conversionFactor: '24', baseQuantity: '24', quantity: '1', unitPrice: '7.800', total: '7.800' }),
        line({ itemUnitId: UNIT, unitVersion: 1, conversionFactor: '1', baseQuantity: '5', quantity: '5', unitPrice: '0.350', total: '1.750' }),
      ],
      catalogue: {
        items: [{ id: ITEM, name: 'Fixture item', sellingPrice: '0.350', costPrice: '0.250', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
        mappings: [
          { id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1', quantityIncrement: '1.0000', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true },
          { id: CARTON, tenantId: ITEM, itemId: ITEM, unitId: OTHER, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24', quantityIncrement: '1.0000', version: 1, isBase: false, allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: '7.800', isActive: true, unitActive: true },
        ],
      },
    })
    expect(result.lines).toHaveLength(2)
    expect(result.subtotal).toBe('9.550')
    expect(result.groupedDemandByItem.get(ITEM)).toBe(BigInt(29000))
    expect(result.lines[0]?.stockLine).toEqual(saleStockLine(result.lines[0]!))
    expect(result.lines[0]?.stockLine).toMatchObject({ quantity: 24, baseMills: BigInt(24000) })
  })
})

function measuredCatalogue(isWeighable = true) {
  return {
    items: [{ id: ITEM, name: 'Measured item', sellingPrice: '2.400', costPrice: '1.200', isActive: true, trackStock: true, isWeighable, requiresWholeQuantity: false, trackSerialNumbers: false }],
    mappings: [
      { id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'kg', baseUnitCode: 'kg', conversionFactor: '1', quantityIncrement: '0.0010', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true },
      { id: CARTON, tenantId: ITEM, itemId: ITEM, unitId: OTHER, unitCode: 'g', baseUnitCode: 'kg', conversionFactor: '0.001', quantityIncrement: '0.0010', version: 1, isBase: false, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true },
    ],
  }
}

describe('sale UOM adapter: measurements, serials, snapshots and cost', () => {
  it('prices one measured kg or 350 g exactly once and freezes weighted COGS', async () => {
    const kg = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(),
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, quantity: '1', unitPrice: undefined, total: '0.840', measuredQuantity: '0.350', measurementUnitCode: 'kg' })],
    })
    expect(kg.lines[0]).toMatchObject({ baseMills: BigInt(350), pricingBaseAmount: '2.400', cost: { lineCogs: '0.420' } })
    expect(kg.lines[0]?.stockLine).toEqual(saleStockLine(kg.lines[0]!))
    expect(kg.lines[0]?.stockLine).toMatchObject({ quantity: 0.35, baseMills: BigInt(350) })
    expect(kg).toMatchObject({ subtotal: '0.840', total: '0.840' })
    const grams = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(),
      lines: [line({ itemUnitId: CARTON, unitVersion: 1, quantity: '1', unitPrice: undefined, total: '0.840', measuredQuantity: '350', measurementUnitCode: 'g' })],
    })
    expect(grams.lines[0]).toMatchObject({ baseMills: BigInt(350), pricingBaseAmount: '2.400', cost: { lineCogs: '0.420' } })
    expect(grams.lines[0]?.stockLine).toEqual(saleStockLine(grams.lines[0]!))
    expect(grams.lines[0]?.stockLine).toMatchObject({ quantity: 0.35, baseMills: BigInt(350) })
    expect(grams.total).toBe('0.840')
  })

  it.each([
    ['premature rounded total', '0.700'],
    ['double-weighted total', '0.294'],
  ])('rejects %s for the same measured quantity', async (_name, total) => {
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(),
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, quantity: '1', unitPrice: undefined, total, measuredQuantity: '0.350', measurementUnitCode: 'kg' })],
    }), 'UOM_TOTAL_MISMATCH')
  })

  it.each([
    ['non-weighable measurement', false, '0.350', 'kg', 'UOM_NOT_WEIGHABLE'],
    ['zero measurement', true, '0', 'kg', 'UOM_MEASUREMENT_INVALID'],
    ['negative measurement', true, '-1', 'kg', 'UOM_MEASUREMENT_INVALID'],
    ['missing measurement unit', true, '0.350', undefined, 'UOM_MEASUREMENT_INVALID'],
    ['missing measured quantity', true, undefined, 'kg', 'UOM_MEASUREMENT_INVALID'],
    ['unmapped measurement unit', true, '0.350', 'lb', 'UOM_MEASUREMENT_INVALID'],
  ])('rejects %s', async (_scenario, isWeighable, measuredQuantity, measurementUnitCode, code) => {
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(isWeighable),
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, quantity: '1', unitPrice: undefined, total: '0.840', measuredQuantity, measurementUnitCode })],
    }), code)
  })

  it('keeps stock projections aligned for untracked and return lines', async () => {
    const catalogue = {
      items: [{ id: ITEM, name: 'Fixture item', sellingPrice: '0.350', costPrice: '0.250', isActive: true, trackStock: false, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
      mappings: [{ id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1', quantityIncrement: '1.0000', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true }],
    }
    const untracked = await prepareSaleUnits({ tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, lines: [line({ itemUnitId: UNIT, unitVersion: 1, quantity: '2', unitPrice: '0.350', total: '0.700' })] })
    expect(untracked.lines[0]?.stockLine).toEqual(saleStockLine(untracked.lines[0]!))
    expect(untracked.lines[0]?.stockLine).toMatchObject({ quantity: 0, baseMills: BigInt(0), trackStock: false })
  })

  it('rejects weighable measurements without a valid measured quantity and commercial quantity one', async () => {
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(),
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, quantity: '1', unitPrice: undefined, total: '2.400' })],
    }), 'UOM_MEASUREMENT_INVALID')
    for (const measuredQuantity of ['0.700', '2.000']) {
      await expectRejectedCode(() => prepareSaleUnits({
        tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(),
        lines: [line({ itemUnitId: UNIT, unitVersion: 1, quantity: '2', unitPrice: undefined, total: '4.800', measuredQuantity, measurementUnitCode: 'kg' })],
      }), 'UOM_MEASUREMENT_INVALID')
    }
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(),
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, requiresMeasurement: false, quantity: '1', unitPrice: '2.400', total: '2.400' })],
    }), 'UOM_MEASUREMENT_INVALID')
    const ordinaryCatalogue = {
      ...measuredCatalogue(),
      mappings: measuredCatalogue().mappings.map((mapping) => ({ ...mapping, allowOrdinarySale: true })),
    }
    const ordinaryUnit = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: ordinaryCatalogue,
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, requiresMeasurement: false, quantity: '1', unitPrice: '2.400', total: '2.400' })],
    })
    expect(ordinaryUnit.total).toBe('2.400')
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue: measuredCatalogue(false),
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, requiresMeasurement: true, quantity: '1', measuredQuantity: '0.350', measurementUnitCode: 'kg' })],
    }), 'UOM_NOT_WEIGHABLE')
  })

  it('validates serial count, uniqueness, and whole-device divisibility', async () => {
    const serials = Array.from({ length: 12 }, (_, index) => `10000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`)
    const catalogue = {
      items: [{ id: ITEM, name: 'Serial item', sellingPrice: '6.000', costPrice: '6.000', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: true, trackSerialNumbers: true }],
      mappings: [
        { id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1', quantityIncrement: '1.0000', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true },
        { id: CARTON, tenantId: ITEM, itemId: ITEM, unitId: OTHER, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '12', quantityIncrement: '0.1000', version: 1, isBase: false, allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: '120.000', isActive: true, unitActive: true },
      ],
    }
    const prepare = (overrides: Record<string, unknown>) => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue,
      lines: [line({ itemUnitId: CARTON, unitVersion: 1, quantity: '1', baseQuantity: '12', ...overrides })],
    })
    await expect(prepare({ serialNumberIds: serials })).resolves.toBeDefined()
    await expectRejectedCode(() => prepare({ serialNumberIds: serials.slice(1) }), 'UOM_SERIAL_COUNT_MISMATCH')
    await expectRejectedCode(() => prepare({ serialNumberIds: [serials[0], serials[0], ...serials.slice(2)] }), 'UOM_SERIAL_INVALID')
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue,
      lines: [
        line({ itemUnitId: UNIT, unitVersion: 1, quantity: '1', baseQuantity: '1', serialNumberIds: [serials[0]] }),
        line({ itemUnitId: UNIT, unitVersion: 1, quantity: '1', baseQuantity: '1', serialNumberIds: [serials[0]] }),
      ],
    }), 'UOM_SERIAL_INVALID')
    await expectRejectedCode(() => prepare({ quantity: '1.2', serialNumberIds: serials.slice(0, 14) }), 'UOM_QTY_NOT_DIVISIBLE')
  })

  it('conserves split-bill physical allocation while preserving each commercial money share', async () => {
    const splitCatalogue = {
      items: [{ id: ITEM, name: 'Split item', sellingPrice: '6.000', costPrice: '0.250', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: true, trackSerialNumbers: false }],
      mappings: [{ id: CARTON, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '5', quantityIncrement: '1.0000', version: 1, isBase: false, allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: null, isActive: true, unitActive: true }],
    }
    const splitLine = (allocated: string, savedSplitCost: string | undefined, expectedSplitCost?: string) => line({
      itemUnitId: CARTON, unitVersion: 1, conversionFactor: '5', quantity: '0.5', unitPrice: '6.000', total: '3.000',
      acceptedSnapshot: {
        itemId: ITEM, itemUnitId: CARTON, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '5',
        quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: allocated, pricingBaseAmount: null, unitPrice: '6.000',
        parentTotalBaseQuantity: '5.000', allocatedBaseQuantity: allocated, savedSplitCost, expectedSplitCost,
      },
      restaurant: { restaurantOrderItemId: OTHER, quantityShare: '0.5' },
    })
    const createInput = (lines: SaleLineInput[], costPrice = '0.250') => ({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1 as const, splitValidationMode: 'create' as const, lines,
      catalogue: { ...splitCatalogue, items: [{ ...splitCatalogue.items[0], costPrice }] },
    })
    const created = await prepareSaleUnits(createInput([splitLine('2.000', '0.500'), splitLine('3.000', '0.750')]))
    expect(created.lines.map((entry) => entry.pricing?.total)).toEqual(['3.000', '3.000'])
    expect(created.lines.map((entry) => entry.baseMills)).toEqual([BigInt(2000), BigInt(3000)])
    expect(created.lines.map((entry) => entry.cost.lineCogs)).toEqual(['0.500', '0.750'])
    for (const [a, b] of [['2.000', '2.000'], ['3.000', '3.000']]) {
      await expectRejectedCode(() => prepareSaleUnits(createInput([splitLine(a, '0.500'), splitLine(b, '0.500')])), 'UOM_BASE_QTY_MISMATCH')
    }
    await expectRejectedCode(() => prepareSaleUnits(createInput([splitLine('2.000', '0.500'), splitLine('3.000', '0.500')])), 'UOM_SNAPSHOT_INVALID')
    await expectRejectedCode(() => prepareSaleUnits({
      ...createInput([splitLine('2.500', '0.625')]),
    }), 'UOM_QTY_NOT_DIVISIBLE')

    const issued = await prepareSaleUnits({
      ...createInput([splitLine('2.000', '0.500')], '0.400'), splitValidationMode: 'issue',
    })
    expect(issued.lines[0]).toMatchObject({ pricing: { total: '3.000' }, stockLine: { quantity: 2 }, cost: { lineCogs: '0.500' } })
    await expectRejectedCode(() => prepareSaleUnits({
      ...createInput([splitLine('2.000', undefined)], '0.400'), splitValidationMode: 'issue',
    }), 'UOM_SNAPSHOT_INVALID')
    await expectRejectedCode(() => prepareSaleUnits({
      ...createInput([splitLine('2.000', '0.500', '0.600')], '0.400'), splitValidationMode: 'issue',
    }), 'UOM_SNAPSHOT_INVALID')
  })

  it('accepts historical snapshots and conserves split-bill base allocations without live mappings', async () => {
    const accepted = (allocated: string) => ({
      itemId: ITEM, itemUnitId: CARTON, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1',
      quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: allocated, pricingBaseAmount: '0.350',
      parentTotalBaseQuantity: '5.000', allocatedBaseQuantity: allocated,
    })
    const base = {
      tenantId: ITEM, currency: 'KWD', catalogue: {
        items: [{ id: ITEM, name: 'Historical item', sellingPrice: '0.350', costPrice: '0.250', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
        mappings: [],
      },
    }
    const split = await prepareSaleUnits({
      ...base,
      splitValidationMode: 'create',
      lines: [
        line({ quantity: '2', unitPrice: '0.350', total: '0.700', acceptedSnapshot: accepted('2.000') }),
        line({ quantity: '3', unitPrice: '0.350', total: '1.050', acceptedSnapshot: accepted('3.000') }),
      ],
    })
    expect(split.lines.map((entry) => entry.baseMills)).toEqual([BigInt(2000), BigInt(3000)])
    await expectRejectedCode(() => prepareSaleUnits({
      ...base, lines: [line({ quantity: '2', unitPrice: '0.350', total: '0.700', acceptedSnapshot: { ...accepted('2.000'), allocatedBaseQuantity: null } })],
    }), 'UOM_SNAPSHOT_INVALID')
    for (const allocations of [['2.000', '2.000'], ['3.000', '3.000']]) {
      await expectRejectedCode(() => prepareSaleUnits({
        ...base,
        splitValidationMode: 'create',
        lines: allocations.map((qty) => line({
          quantity: qty,
          total: undefined,
          restaurant: { restaurantOrderItemId: OTHER },
          acceptedSnapshot: accepted(qty),
        })),
      }), 'UOM_BASE_QTY_MISMATCH')
    }
    await expectRejectedCode(() => prepareSaleUnits({
      ...base,
      splitValidationMode: 'create',
      catalogue: {
        ...base.catalogue,
        items: [{ ...base.catalogue.items[0], requiresWholeQuantity: true }],
      },
      lines: [line({
        quantity: '2.5',
        total: undefined,
        restaurant: { restaurantOrderItemId: OTHER },
        acceptedSnapshot: accepted('2.500'),
      })],
    }), 'UOM_QTY_NOT_DIVISIBLE')
  })

  it('distributes create-mode split COGS with an exact final-part remainder', async () => {
    const catalogue = {
      items: [{ id: ITEM, name: 'Split item', sellingPrice: '0.000', costPrice: '0.001', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
      mappings: [{ id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1', quantityIncrement: '0.0010', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true }],
    }
    const splitPart = () => line({
      itemUnitId: UNIT, unitVersion: 1, quantity: '0.500', unitPrice: '0.000', total: '0.000',
      acceptedSnapshot: {
        itemId: ITEM, itemUnitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1',
        quantityIncrement: '0.0010', unitVersion: 1, baseQuantity: '0.500', pricingBaseAmount: null, unitPrice: '0.000',
        parentTotalBaseQuantity: '1.000', allocatedBaseQuantity: '0.500',
      },
      restaurant: { restaurantOrderItemId: OTHER, quantityShare: '0.5' },
    })
    const created = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', splitValidationMode: 'create', catalogue,
      lines: [splitPart(), splitPart()],
    })
    expect(created.lines.map((entry) => entry.cost.lineCogs)).toEqual(['0.001', '0.000'])
    expect(created.totalCogs).toBe('0.001')
  })

  it('preserves accepted historical explicit price after the live catalogue price changes', async () => {
    const historical = {
      itemId: ITEM, itemUnitId: CARTON, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24',
      quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: '24.000', pricingBaseAmount: null, unitPrice: '7.800',
    }
    const catalogue = {
      items: [{ id: ITEM, name: 'Historical item', sellingPrice: '0.350', costPrice: '0.250', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
      mappings: [{ id: CARTON, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24', quantityIncrement: '1.0000', version: 1, isBase: false, allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: '7.000', isActive: true, unitActive: true }],
    }
    const accepted = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, allowPriceChange: false,
      lines: [line({ itemUnitId: CARTON, unitVersion: 1, quantity: '1', unitPrice: '7.800', total: '7.800', acceptedSnapshot: historical })],
    })
    expect(accepted.lines[0]).toMatchObject({ unitPrice: '7.800', pricing: { total: '7.800' } })
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, allowPriceChange: true,
      lines: [line({ itemUnitId: CARTON, unitVersion: 1, quantity: '1', unitPrice: '7.000', total: '7.000', acceptedSnapshot: historical })],
    }), 'RATE_CHANGE_NOT_ALLOWED')
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue,
      lines: [line({ itemUnitId: CARTON, unitVersion: 1, quantity: '1', unitPrice: '7.000', total: '7.000', acceptedSnapshot: historical })],
    }), 'RATE_CHANGE_NOT_ALLOWED')
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, allowPriceChange: false,
      lines: [line({ itemUnitId: CARTON, unitVersion: 1, quantity: '1', unitPrice: '7.800', total: '7.800', acceptedSnapshot: { ...historical, unitPrice: undefined } })],
    }), 'UOM_SNAPSHOT_INVALID')
  })

  it('resumes proportional measured snapshots with a projected display rate only', async () => {
    const acceptedSnapshot = {
      itemId: ITEM, itemUnitId: CARTON, unitCode: 'g', baseUnitCode: 'kg', conversionFactor: '0.001',
      quantityIncrement: '0.0010', unitVersion: 1, baseQuantity: '0.350', pricingBaseAmount: '2.400',
      measuredQuantity: '350', measurementUnitCode: 'g',
    }
    const catalogue = measuredCatalogue()
    const resumedLine = (overrides: Record<string, unknown> = {}) => line({
      itemUnitId: CARTON, unitVersion: 1, quantity: '1', unitPrice: '0.002', total: '0.840', acceptedSnapshot,
      ...overrides,
    })
    const resumed = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, allowPriceChange: false,
      lines: [resumedLine()],
    })

    expect(resumed.total).toBe('0.840')
    expect(resumed.lines[0]?.pricing?.total).toBe('0.840')
    expect(resumed.lines[0]?.pricingBaseAmount).toBe('2.400')
    expect(resumed.lines[0]?.baseMills).toBe(BigInt(350))
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, allowPriceChange: false,
      lines: [resumedLine({ total: '0.700' })],
    }), 'UOM_TOTAL_MISMATCH')
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, allowPriceChange: false,
      lines: [resumedLine({ unitPrice: '0.003' })],
    }), 'RATE_CHANGE_NOT_ALLOWED')
  })

  it('writes all structured snapshot fields, paired measurement fields, and nulls for legacy lines', () => {
    const structured = makePreparedLine({
      itemUnitId: CARTON, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24',
      quantityIncrement: '1.0000', unitVersion: 3, baseQuantity: '24.000', pricingBaseAmount: '0.350',
      measuredQuantity: '0.350', measurementUnitCode: 'kg',
      snapshot: {
        itemUnitId: CARTON, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24',
        quantityIncrement: '1.0000', unitVersion: 3, baseQuantity: '24.000', pricingBaseAmount: '0.350',
        measuredQuantity: '0.350', measurementUnitCode: 'kg',
      },
    })
    expect(saleUnitSnapshot(structured)).toMatchObject({
      itemUnitId: CARTON, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24',
      quantityIncrement: '1.0000', unitVersion: 3, baseQuantity: '24.000', pricingBaseAmount: '0.350',
      measuredQuantity: '0.350', measurementUnitCode: 'kg',
    })
    expect(saleUnitSnapshot({ ...structured, itemUnitId: null, unitCode: null, baseUnitCode: null, conversionFactor: null, quantityIncrement: null, unitVersion: null, baseQuantity: '0.000', pricingBaseAmount: null, measuredQuantity: null, measurementUnitCode: null })).toEqual({
      itemUnitId: null, unitCode: null, baseUnitCode: null, conversionFactor: null, quantityIncrement: null,
      unitVersion: null, baseQuantity: null, pricingBaseAmount: null, measuredQuantity: null, measurementUnitCode: null,
    })
    expect(() => saleUnitSnapshot({ ...structured, measuredQuantity: '1', measurementUnitCode: null }))
      .toThrow(expect.objectContaining({ name: 'UomError', code: 'UOM_SNAPSHOT_INVALID' }))
  })

  it.each([
    ['carton', { quantity: '1', conversionFactor: '24' }, BigInt(24000), 24],
    ['weighed', { quantity: '0.350', conversionFactor: '1' }, BigInt(350), 0.35],
    ['untracked', { quantity: '0', trackStock: false }, BigInt(0), 0],
    ['return', { quantity: '-1', conversionFactor: '24', isReturn: true, serialNumberIds: [UNIT] }, BigInt(-24000), -24],
  ])('projects %s line to physical stock quantity and mills', (_name, fields, baseMills, quantity) => {
    const values = fields as Record<string, unknown>
    const baseQuantity = _name === 'carton' || _name === 'return' ? '24.000' : String(values.quantity)
    const prepared = makePreparedLine({
      commercialQuantity: String(values.quantity ?? '1'), baseMills, baseQuantity,
      trackStock: values.trackStock !== false, conversionFactor: String(values.conversionFactor ?? '1'),
      isReturn: values.isReturn === true, serialNumberIds: (values.serialNumberIds as string[] | undefined) ?? [],
    })
    expect(saleStockLine(prepared)).toMatchObject({ itemId: ITEM, quantity, baseMills })
    if (_name === 'return') expect(saleStockLine(prepared).serialNumberIds).toEqual([UNIT])
  })

  it('allocates structured return COGS from the original sale snapshot, not current cost', async () => {
    const catalogue = {
      items: [{ id: ITEM, name: 'Fixture item', sellingPrice: '0.350', costPrice: '0.400', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
      mappings: [
        { id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1', quantityIncrement: '1.0000', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true },
        { id: CARTON, tenantId: ITEM, itemId: ITEM, unitId: OTHER, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24', quantityIncrement: '1.0000', version: 1, isBase: false, allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: null, isActive: true, unitActive: true },
      ],
    }
    const returnLine = (originalLineCogs?: string, originalBaseQuantity?: string) => line({
      itemUnitId: UNIT, unitVersion: 1, isReturn: true, quantity: '-3', unitPrice: '0.350', total: '-1.050',
      originalLineCogs, originalBaseQuantity,
    })
    const returned = await prepareSaleUnits({ tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, lines: [returnLine('6.000', '24.000')] })
    expect(returned.lines[0]?.cost).toMatchObject({ returnedCogs: '0.750', remainingCogs: '5.250' })
    expect(returned.lines[0]?.stockLine).toEqual(saleStockLine(returned.lines[0]!))
    expect(returned.lines[0]?.stockLine).toMatchObject({ quantity: -3, baseMills: BigInt(-3000) })
    await expectRejectedCode(() => prepareSaleUnits({ tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue, lines: [returnLine()] }), 'UOM_SNAPSHOT_INVALID')
    const cartonReturn = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue,
      lines: [line({ itemUnitId: CARTON, unitVersion: 1, conversionFactor: '24', isReturn: true, quantity: '-1', unitPrice: '8.400', total: '-8.400', originalLineCogs: '6.000', originalBaseQuantity: '24.000' })],
    })
    expect(cartonReturn.lines[0]?.stockLine).toEqual(saleStockLine(cartonReturn.lines[0]!))
    expect(cartonReturn.lines[0]?.stockLine).toMatchObject({ quantity: -24, baseMills: BigInt(-24000) })
  })

  it('allocates structured return COGS when current stock tracking is disabled', async () => {
    const catalogue = measuredCatalogue(false)
    catalogue.items[0] = { ...catalogue.items[0], trackStock: false }
    const prepared = await prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue,
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, isReturn: true, quantity: '-3', unitPrice: '2.400', total: '-7.200', originalLineCogs: '6.000', originalBaseQuantity: '24.000' })],
    })
    expect(prepared.lines[0]?.trackStock).toBe(false)
    expect(prepared.lines[0]?.cost).toMatchObject({ returnedCogs: '0.750', remainingCogs: '5.250' })
    expect(saleLineCost({
      mode: 'return', currency: 'KWD', baseMills: BigInt(3000), trackStock: false,
      hasUnitSnapshot: true, originalLineCogs: '6.000', originalBaseMills: BigInt(24000),
    })).toMatchObject({ returnedCogs: '0.750', remainingCogs: '5.250' })
    expectCode(() => saleLineCost({
      mode: 'return', currency: 'KWD', baseMills: BigInt(3000), trackStock: false, hasUnitSnapshot: true,
    }), 'UOM_SNAPSHOT_INVALID')
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1, catalogue,
      lines: [line({ itemUnitId: UNIT, unitVersion: 1, isReturn: true, quantity: '-3', unitPrice: '2.400', total: '-7.200' })],
    }), 'UOM_SNAPSHOT_INVALID')
  })

  it('calculates issue, split allocation, and cumulative return COGS with exact residuals', () => {
    expect(saleLineCost({ mode: 'issue', currency: 'KWD', baseMills: BigInt(24000), baseCost: '0.250' })).toMatchObject({ lineCogs: '6.000' })
    expect(saleLineCost({ mode: 'issue', currency: 'KWD', baseMills: BigInt(29000), baseCost: '0.250' })).toMatchObject({ lineCogs: '7.250' })
    expect(saleLineCost({ mode: 'issue', currency: 'KWD', baseMills: BigInt(350), baseCost: '1.200' })).toMatchObject({ lineCogs: '0.420' })
    expect(saleLineCost({ mode: 'issue', currency: 'KWD', baseMills: BigInt(1000), baseCost: '0', hasUnitSnapshot: true })).toMatchObject({ lineCogs: '0.000' })
    expect(saleLineCost({ mode: 'issue', currency: 'KWD', baseMills: BigInt(1000), trackStock: false, hasUnitSnapshot: true })).toMatchObject({ lineCogs: '0.000' })
    expect(saleLineCost({ mode: 'issue', currency: 'KWD', baseMills: BigInt(2000), savedSplitCost: '0.500', hasUnitSnapshot: true })).toMatchObject({ lineCogs: '0.500' })
    expectCode(() => saleLineCost({ mode: 'issue', currency: 'KWD', baseMills: BigInt(2000), savedSplitCost: '0.500', verifySplitCost: true, baseCost: '0.600' }), 'UOM_SNAPSHOT_INVALID')
    expect(saleLineCost({
      mode: 'return', currency: 'KWD', baseMills: BigInt(3000), originalLineCogs: '6.000',
      originalBaseMills: BigInt(24000), baseCost: '0.400',
    })).toMatchObject({ returnedCogs: '0.750', remainingCogs: '5.250' })
    expectCode(() => saleLineCost({
      mode: 'return', currency: 'KWD', baseMills: BigInt(3000), baseCost: '0.400', hasUnitSnapshot: true,
    }), 'UOM_SNAPSHOT_INVALID')
    expect(saleLineCost({
      mode: 'return', currency: 'KWD', baseMills: BigInt(1000), originalLineCogs: '1.000',
      originalBaseMills: BigInt(3000), cumulativeReturnedBaseMills: BigInt(2000), previouslyAllocatedCogs: '0.334',
    })).toMatchObject({ returnedCogs: '0.333', remainingCogs: '0.333' })
  })
})

describe('sale request contract', () => {
  const v1Catalogue = (mappingOverrides: Record<string, unknown> = {}, itemOverrides: Record<string, unknown> = {}) => ({
    items: [{ id: ITEM, name: 'Fixture item', sellingPrice: '0.350', costPrice: '0.250', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false, ...itemOverrides }],
    mappings: [{ id: CARTON, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '24', quantityIncrement: '1.0000', version: 1, isBase: false, allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: '8.400', isActive: true, unitActive: true, ...mappingOverrides }],
  })

  it.each([
    ['foreign mapping', { itemUnitId: OTHER }, {}, 'UOM_REFERENCE_INVALID'],
    ['mapping belongs to another item', { itemUnitId: CARTON }, { mapping: { itemId: OTHER } }, 'UOM_ITEM_MISMATCH'],
    ['inactive mapping', { itemUnitId: CARTON }, { mapping: { isActive: false } }, 'UOM_UNIT_INACTIVE'],
    ['inactive unit', { itemUnitId: CARTON }, { mapping: { unitActive: false } }, 'UOM_UNIT_INACTIVE'],
    ['purchase-only mapping', { itemUnitId: CARTON }, { mapping: { allowSale: false } }, 'UOM_CONTEXT_NOT_ALLOWED'],
    ['stale version', { itemUnitId: CARTON, unitVersion: 2 }, {}, 'UOM_CONFIG_STALE'],
    ['wrong conversion factor', { itemUnitId: CARTON, conversionFactor: '12' }, {}, 'UOM_FACTOR_MISMATCH'],
    ['wrong base quantity', { itemUnitId: CARTON, baseQuantity: '23' }, {}, 'UOM_BASE_QTY_MISMATCH'],
    ['quantity increment', { itemUnitId: CARTON, quantity: '1.5' }, { mapping: { quantityIncrement: '1.0000' } }, 'UOM_QTY_INCREMENT'],
  ])('rejects v1 %s with its contract error', async (_scenario, lineOverrides, options, code) => {
    const opts = options as { mapping?: Record<string, unknown>; itemId?: string }
    const requestLine = line({
      itemId: opts.itemId ?? ITEM,
      itemUnitId: CARTON,
      unitVersion: 1,
      ...lineOverrides,
    })
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM,
      currency: 'KWD',
      uomContractVersion: 1,
      lines: [requestLine],
      catalogue: v1Catalogue(opts.mapping ?? {}, opts.itemId === OTHER ? { id: OTHER } : {}),
    }), code)
  })

  it('requires an explicit mapping in v1 and accepts legacy factor-one catalogue lines', async () => {
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', uomContractVersion: 1,
      lines: [line({ itemUnitId: undefined, unitVersion: undefined })],
      catalogue: v1Catalogue(),
    }), 'UOM_UNIT_REQUIRED')
    const legacy = await prepareSaleUnits({
      tenantId: ITEM,
      currency: 'KWD',
      lines: [line({ quantity: '2', unitPrice: '0.350', total: '0.700' })],
      catalogue: {
        items: [{ id: ITEM, name: 'Fixture item', sellingPrice: '0.350', costPrice: '0.250', isActive: true, trackStock: true, isWeighable: false, requiresWholeQuantity: false, trackSerialNumbers: false }],
        mappings: [{ id: UNIT, tenantId: ITEM, itemId: ITEM, unitId: UNIT, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1', quantityIncrement: '1.0000', version: 1, isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true, sellingPrice: null, isActive: true, unitActive: true }],
      },
    })
    expect(legacy.lines[0]).toMatchObject({ baseMills: BigInt(2000) })
    expect(legacy.subtotal).toBe('0.700')
  })

  it('rejects an unversioned known tenant mapping but preserves invalid-reference precedence', async () => {
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', lines: [line({ itemUnitId: CARTON })], catalogue: v1Catalogue(),
    }), 'UOM_SNAPSHOT_INVALID')
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM, currency: 'KWD', lines: [line({ itemUnitId: OTHER })], catalogue: v1Catalogue(),
    }), 'UOM_REFERENCE_INVALID')
  })

  it('keeps identifier fields in validation and rejects server-owned root data', async () => {
    expect(saleBodyOptions.preserveIdentifierFields).toContain('itemUnitId')
    await expectRawCode({ itemUnitId: UNIT }, 'UOM_REFERENCE_INVALID')
    await expectRawCode({ uomContractVersion: 1, items: [{ itemId: ITEM }] }, 'UOM_UNIT_REQUIRED')
    await expectRawCode({ uomContractVersion: 1, items: [{ itemId: ITEM, unitCode: 'pcs' }] }, 'UOM_SNAPSHOT_INVALID')
    await expectRawCode({ items: [{ uomContractVersion: 1 }] }, 'UOM_SNAPSHOT_INVALID')
  })

  it('accepts legacy factor-one lines and refuses unknown legacy mapping references', async () => {
    await expect(prepareSaleUnits({ tenantId: ITEM, currency: 'KWD', lines: [line({ itemId: null, quantity: '2', unitPrice: '0.350', total: '0.700' })] }))
      .resolves.toMatchObject({ subtotal: '0.700' })
    await expectRejectedCode(() => prepareSaleUnits({
      tenantId: ITEM,
      currency: 'KWD',
      lines: [line({ itemUnitId: OTHER })],
      catalogue: { items: [], mappings: [] },
    }), 'UOM_REFERENCE_INVALID')
  })
})
