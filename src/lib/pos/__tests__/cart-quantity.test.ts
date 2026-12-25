import { exactDecimalsEqual, parseExactDecimal } from '@/lib/uom/decimal'
import { isUomError, type UomErrorCode } from '@/lib/uom/errors'
import { isRepresentableQuantity } from '@/lib/utils/quantity-values'
import {
  addCartQuantity,
  assertScanEligibleForCart,
  canMergeCartLines,
  commercialCartLineKey,
  completeCommercialCartLineKey,
  computeScannedLineBaseQuantity,
  isNonBasePackagingScan,
  normalizeCartQuantity,
  refreshCartLineQuantity,
  stepCartLineQuantity,
  sumCartQuantities,
  validateMeasuredCartLine,
  type CompleteCartLineIdentity,
} from '../cart-quantity'

/**
 * Station 4.5, P2 (Codex review): the quantity of a cart line is adjusted in
 * integer thousandths, the scale of the numeric(12,3) column. A float addition
 * drifts: -1.100 + 1 is -0.10000000000000009, and the strict check of the
 * checkout refuses that quantity as "not storable", so a valid return is
 * blocked.
 */
describe('POS cart quantity arithmetic', () => {
  it('reproduces the drift the cart must not store', () => {
    // The float sum is the bug: it carries a digit beyond the third decimal.
    expect(-1.1 + 1).toBe(-0.10000000000000009)
    expect(isRepresentableQuantity(-1.1 + 1)).toBe(false)
  })

  it('adds a step to a return line exactly: -1.100 + 0.1 is -1.000', () => {
    expect(addCartQuantity(-1.1, 0.1)).toBe(-1)
  })

  it('adds the + button step to a return line exactly: -1.100 + 1 is -0.100 and storable', () => {
    const next = addCartQuantity(-1.1, 1)
    expect(next).toBe(-0.1)
    expect(isRepresentableQuantity(next as number)).toBe(true)
  })

  it('subtracts twice without drift: 0.300 - 0.1 - 0.1 is 0.100', () => {
    const once = addCartQuantity(0.3, -0.1)
    expect(once).toBe(0.2)
    const twice = addCartQuantity(once as number, -0.1)
    expect(twice).toBe(0.1)
    expect(isRepresentableQuantity(twice as number)).toBe(true)
  })

  it('adds a step to a sale line exactly: 0.300 + 1 is 1.300', () => {
    expect(addCartQuantity(0.3, 1)).toBe(1.3)
  })

  it('refuses an adjustment whose result cannot be stored', () => {
    // A quantity that already carries a fourth decimal is refused, not rounded.
    expect(addCartQuantity(-0.10000000000000009, 1)).toBeNull()
    expect(addCartQuantity(1, 0.0001)).toBeNull()
  })

  it('reads a quantity typed by the cashier without rounding it', () => {
    expect(normalizeCartQuantity(-1.1)).toBe(-1.1)
    expect(normalizeCartQuantity(0.3)).toBe(0.3)
    expect(normalizeCartQuantity(1.2345)).toBeNull()
    expect(normalizeCartQuantity(Number.NaN)).toBeNull()
  })

  it('sums the quantities of the cart exactly', () => {
    expect(sumCartQuantities([0.1, 0.2])).toBe(0.3)
    expect(sumCartQuantities([-1.1, 0.1, 1])).toBe(0)
    expect(sumCartQuantities([])).toBe(0)
  })

  it('refuses a sum that cannot be stored', () => {
    expect(sumCartQuantities([0.1, 0.10000000000000009])).toBeNull()
  })
})

describe('POS exact scan selection helpers (T116, FR-070..FR-076)', () => {
  it('keys distinct itemUnitId packagings separately while ignoring unitVersion', () => {
    const pieceKey = commercialCartLineKey({ itemId: 'ITEM-1', itemUnitId: 'UNIT-PCS', unitVersion: 1 })
    const cartonKeyV1 = commercialCartLineKey({ itemId: 'item-1', itemUnitId: 'unit-carton', unitVersion: 1 })
    const cartonKeyV2 = commercialCartLineKey({ itemId: '  ITEM-1  ', itemUnitId: '  UNIT-CARTON ', unitVersion: 2 })
    expect(pieceKey).not.toBe(cartonKeyV1)
    expect(cartonKeyV1).toBe(cartonKeyV2)
    expect(cartonKeyV1).toBe('u|item-1|unit-carton')
  })

  it('normalizes unitCode-only and legacy item-only keys', () => {
    expect(commercialCartLineKey({ itemId: ' ITEM-2 ', unitCode: ' Box ' })).toBe('c|item-2|box')
    expect(commercialCartLineKey({ itemId: ' ITEM-2 ', itemUnitId: '   ', unitCode: '   ' })).toBe('i|item-2')
    expect(commercialCartLineKey({ itemId: 'ITEM-2' })).toBe('i|item-2')
  })

  it('computes exact base quantity for 1 carton of 24 and enforces increment, invalid and whole-unit checks', () => {
    expect(computeScannedLineBaseQuantity({
      quantity: '1',
      conversionFactor: '24',
      quantityIncrement: '1.0000',
      wholeBaseUnits: true,
    })).toEqual({ baseQuantity: '24.000', baseMills: BigInt(24000) })

    expect(() => computeScannedLineBaseQuantity({
      quantity: '0',
      conversionFactor: '24',
    })).toThrow(expect.objectContaining({ code: 'UOM_QTY_INVALID' }))

    expect(() => computeScannedLineBaseQuantity({
      quantity: '1.5',
      conversionFactor: '24',
      quantityIncrement: '1.0000',
    })).toThrow(expect.objectContaining({ code: 'UOM_QTY_INCREMENT' }))

    expect(() => computeScannedLineBaseQuantity({
      quantity: '0.1',
      conversionFactor: '24',
      quantityIncrement: '0.1000',
      wholeBaseUnits: true,
    })).toThrow(expect.objectContaining({ code: 'UOM_QTY_NOT_DIVISIBLE' }))
  })

  it('assertScanEligibleForCart enforces visibility, activation, context, measurement and serial rules', () => {
    expect(() => assertScanEligibleForCart({
      item: { isActive: false },
    })).toThrow(expect.objectContaining({ code: 'UOM_BARCODE_NOT_FOUND', status: 404 }))

    expect(() => assertScanEligibleForCart({
      item: { isActive: true },
      mapping: { isActive: false, unitActive: true, allowSale: true },
    })).toThrow(expect.objectContaining({ code: 'UOM_UNIT_INACTIVE' }))

    expect(() => assertScanEligibleForCart({
      item: { isActive: true },
      mapping: { isActive: true, unitActive: false, allowSale: true },
    })).toThrow(expect.objectContaining({ code: 'UOM_UNIT_INACTIVE' }))

    expect(() => assertScanEligibleForCart({
      context: 'sale',
      item: { isActive: true },
      mapping: { isActive: true, unitActive: true, allowSale: false, allowPurchase: true },
    })).toThrow(expect.objectContaining({ code: 'UOM_CONTEXT_NOT_ALLOWED' }))

    expect(() => assertScanEligibleForCart({
      context: 'purchase',
      item: { isActive: true },
      mapping: { isActive: true, unitActive: true, allowSale: true, allowPurchase: false },
    })).toThrow(expect.objectContaining({ code: 'UOM_CONTEXT_NOT_ALLOWED' }))

    expect(() => assertScanEligibleForCart({
      item: { isActive: true, isWeighable: true },
      quantity: '1',
      measuredQuantity: null,
    })).toThrow(expect.objectContaining({ code: 'UOM_MEASUREMENT_INVALID' }))

    expect(() => assertScanEligibleForCart({
      item: { isActive: true, isWeighable: false },
      measuredQuantity: '0.5',
    })).toThrow(expect.objectContaining({ code: 'UOM_NOT_WEIGHABLE' }))

    expect(() => assertScanEligibleForCart({
      item: { isActive: true, isWeighable: true },
      measuredQuantity: '0',
    })).toThrow(expect.objectContaining({ code: 'UOM_MEASUREMENT_INVALID' }))

    expect(() => assertScanEligibleForCart({
      item: { isActive: true, trackSerialNumbers: true },
      mapping: { isActive: true, unitActive: true, allowSale: true, conversionFactor: '24', quantityIncrement: '0.1000' },
      quantity: '0.1',
    })).toThrow(expect.objectContaining({ code: 'UOM_QTY_NOT_DIVISIBLE' }))

    expect(() => assertScanEligibleForCart({
      item: { isActive: true, trackSerialNumbers: true, requiresWholeQuantity: true },
      mapping: { isActive: true, unitActive: true, allowSale: true, conversionFactor: '12', quantityIncrement: '1.0000' },
      quantity: '1',
      serialCount: 11,
    })).toThrow(expect.objectContaining({ code: 'UOM_SERIAL_COUNT_MISMATCH' }))

    expect(() => assertScanEligibleForCart({
      context: 'sale',
      item: { isActive: true, trackSerialNumbers: true, requiresWholeQuantity: true },
      mapping: { isActive: true, unitActive: true, allowSale: true, conversionFactor: '12', quantityIncrement: '1.0000' },
      quantity: '1',
      serialCount: 12,
    })).not.toThrow()
  })
})

describe('isNonBasePackagingScan (station 6.1 review fix, FR-073)', () => {
  it('treats isBase: false as a packaging scan even when conversionFactor is 1, null, or omitted', () => {
    expect(isNonBasePackagingScan({ isBase: false, conversionFactor: '1' })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: false, conversionFactor: null })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: false })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: false, conversionFactor: '24' })).toBe(true)
  })

  it('treats non-unit conversion factors such as 24 and 0.001 as packaging scans', () => {
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '24' })).toBe(true)
    expect(isNonBasePackagingScan({ conversionFactor: '24' })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '0.001' })).toBe(true)
    expect(isNonBasePackagingScan({ conversionFactor: '0.001' })).toBe(true)
  })

  it('allows base-unit scans with factor 1, 1.000000000, null, or omitted', () => {
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '1' })).toBe(false)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '1.000000000' })).toBe(false)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: null })).toBe(false)
    expect(isNonBasePackagingScan({ isBase: true })).toBe(false)
  })

  it('allows legacy lookups with neither isBase nor conversionFactor', () => {
    expect(isNonBasePackagingScan({})).toBe(false)
    expect(isNonBasePackagingScan({ isBase: null, conversionFactor: null })).toBe(false)
  })

  it('fails closed as a packaging scan for malformed or non-positive conversion factors', () => {
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: 'bad' })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '0' })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '-1' })).toBe(true)
  })

  it('fails closed as a packaging scan for blank, whitespace, or non-string conversion factors', () => {
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '' })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: '   ' })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: 1 as unknown as string })).toBe(true)
    expect(isNonBasePackagingScan({ isBase: true, conversionFactor: 24 as unknown as string })).toBe(true)
  })
})

function expectUomErrorCode(fn: () => unknown, code: UomErrorCode): void {
  let caught: unknown
  try {
    fn()
  } catch (err) {
    caught = err
  }
  expect(isUomError(caught)).toBe(true)
  if (isUomError(caught)) {
    expect(caught.code).toBe(code)
  }
}

function baseIdentity(overrides: Partial<CompleteCartLineIdentity> = {}): CompleteCartLineIdentity {
  return {
    itemId: 'item-1',
    itemUnitId: 'unit-carton',
    unitCode: 'CTN',
    conversionFactor: '24',
    unitVersion: 1,
    measuredQuantity: null,
    measurementUnitCode: null,
    weight: null,
    unitPrice: '7.800',
    pricingBaseAmount: null,
    modifiers: [{ id: 'mod-1', optionId: 'opt-1', name: 'Extra', price: '0.500', quantity: '1' }],
    discount: '0',
    discountType: 'fixed',
    isReturn: false,
    taxTemplateId: 'tax-1',
    taxRate: '5',
    taxInclusive: false,
    serialNumberIds: [],
    performers: [{ userId: 'user-1', shareBps: 5000 }, { userId: 'user-2', shareBps: 5000 }],
    restaurant: {
      restaurantOrderId: 'order-1',
      restaurantOrderItemId: 'order-item-1',
      restaurantBillPartId: 'part-1',
      restaurantBillPartLineId: 'part-line-1',
      quantityShare: '1/2',
    },
    originalSaleItemId: null,
    salesOrderItemId: null,
    lineKind: 'standard',
    ...overrides,
  }
}

describe('completeCommercialCartLineKey and canMergeCartLines (Wave-2 Slice 2O, T087/T088)', () => {
  it.each<[string, Partial<CompleteCartLineIdentity>]>([
    ['itemUnitId', { itemUnitId: 'unit-pcs' }],
    ['unitCode', { unitCode: 'BOX' }],
    ['conversionFactor', { conversionFactor: '12' }],
    ['unitVersion', { unitVersion: 2 }],
    ['unitPrice', { unitPrice: '8.400' }],
    ['pricingBaseAmount', { pricingBaseAmount: '0.350' }],
    ['modifiers', { modifiers: [{ id: 'mod-2', optionId: 'opt-2', name: 'Other', price: '0.250', quantity: '1' }] }],
    ['discount', { discount: '0.500' }],
    ['discountType', { discountType: 'percentage' }],
    ['isReturn', { isReturn: true }],
    ['taxTemplateId', { taxTemplateId: 'tax-2' }],
    ['taxRate', { taxRate: '15' }],
    ['taxInclusive', { taxInclusive: true }],
    ['performers', { performers: [{ userId: 'user-1', shareBps: 6000 }, { userId: 'user-2', shareBps: 4000 }] }],
    ['restaurant', { restaurant: { restaurantOrderId: 'order-2', restaurantOrderItemId: 'order-item-1', restaurantBillPartId: 'part-1', restaurantBillPartLineId: 'part-line-1', quantityShare: '1/2' } }],
    ['originalSaleItemId', { originalSaleItemId: 'orig-line-1' }],
    ['salesOrderItemId', { salesOrderItemId: 'so-line-1' }],
    ['lineKind', { lineKind: 'combo' }],
  ])('separates lines that differ in %s', (_label, override) => {
    const left = baseIdentity()
    const right = baseIdentity(override)
    expect(completeCommercialCartLineKey(left)).not.toBe(completeCommercialCartLineKey(right))
    expect(canMergeCartLines(left, right)).toBe(false)
  })

  it('merges equivalent lines regardless of modifier/performer order, decimal trailing zeros, or id case/whitespace', () => {
    const left = baseIdentity({
      itemId: '  ITEM-1  ',
      itemUnitId: '  UNIT-CARTON ',
      conversionFactor: '24',
      unitPrice: '7.8',
      modifiers: [
        { id: ' MOD-A ', name: 'Sauce', price: '0.5', quantity: '1' },
        { id: ' MOD-B ', name: 'Cheese', price: '0.250', quantity: '2.0' },
      ],
      performers: [
        { userId: ' USER-1 ', shareBps: 4000 },
        { userId: ' USER-2 ', shareBps: 6000 },
      ],
    })
    const right = baseIdentity({
      itemId: 'item-1',
      itemUnitId: 'unit-carton',
      conversionFactor: '24.000000000',
      unitPrice: '7.800',
      modifiers: [
        { id: 'mod-b', name: 'Cheese', price: '0.25', quantity: '2' },
        { id: 'mod-a', name: 'Sauce', price: '0.500', quantity: '1.000' },
      ],
      performers: [
        { userId: 'user-2', shareBps: 6000 },
        { userId: 'user-1', shareBps: 4000 },
      ],
    })
    expect(completeCommercialCartLineKey(left)).toBe(completeCommercialCartLineKey(right))
    expect(canMergeCartLines(left, right)).toBe(true)
  })

  it('never merges lines carrying serialNumberIds, measuredQuantity, or weight', () => {
    const plain = baseIdentity()
    const withSerial = baseIdentity({ serialNumberIds: ['sn-1'] })
    const withMeasured = baseIdentity({ measuredQuantity: '0.350', measurementUnitCode: 'kg' })
    const withWeight = baseIdentity({ weight: '0.350' })

    expect(canMergeCartLines(withSerial, withSerial)).toBe(false)
    expect(canMergeCartLines(withSerial, plain)).toBe(false)
    expect(canMergeCartLines(plain, withSerial)).toBe(false)

    expect(canMergeCartLines(withMeasured, withMeasured)).toBe(false)
    expect(canMergeCartLines(withMeasured, plain)).toBe(false)
    expect(canMergeCartLines(plain, withMeasured)).toBe(false)

    expect(canMergeCartLines(withWeight, withWeight)).toBe(false)
    expect(canMergeCartLines(withWeight, plain)).toBe(false)
    expect(canMergeCartLines(plain, withWeight)).toBe(false)
  })
})

describe('validateMeasuredCartLine (Wave-2 Slice 2O, T087/T088)', () => {
  it('validates 0.350 kg and 350 g measured lines to baseQuantity 0.350 and commercial quantity 1', () => {
    const kg = validateMeasuredCartLine({
      isWeighable: true,
      measuredQuantity: '0.350',
      measurementUnitCode: 'kg',
      conversionFactor: '1',
    })
    expect(kg.quantity).toBe('1')
    expect(kg.measurementUnitCode).toBe('kg')
    expect(kg.baseQuantity).toBe('0.350')
    expect(kg.baseMills).toBe(BigInt(350))
    expect(exactDecimalsEqual(parseExactDecimal(kg.measuredQuantity), parseExactDecimal('0.350'))).toBe(true)

    const grams = validateMeasuredCartLine({
      isWeighable: true,
      measuredQuantity: '350',
      measurementUnitCode: 'g',
      conversionFactor: '0.001',
    })
    expect(grams.quantity).toBe('1')
    expect(grams.measurementUnitCode).toBe('g')
    expect(grams.baseQuantity).toBe('0.350')
    expect(grams.baseMills).toBe(BigInt(350))
    expect(exactDecimalsEqual(parseExactDecimal(grams.measuredQuantity), parseExactDecimal('350'))).toBe(true)
  })

  it('supports measured return lines with quantity -1 and negative base mills', () => {
    const returned = validateMeasuredCartLine({
      isWeighable: true,
      measuredQuantity: '350',
      measurementUnitCode: 'g',
      commercialQuantity: '-1',
      conversionFactor: '0.001',
      isReturn: true,
    })
    expect(returned.quantity).toBe('-1')
    expect(returned.baseQuantity).toBe('-0.350')
    expect(returned.baseMills).toBe(BigInt(-350))
  })

  it('refuses non-weighable items with UOM_NOT_WEIGHABLE', () => {
    expectUomErrorCode(
      () =>
        validateMeasuredCartLine({
          isWeighable: false,
          measuredQuantity: '0.350',
          measurementUnitCode: 'kg',
        }),
      'UOM_NOT_WEIGHABLE',
    )
  })

  it('refuses non-unit commercial quantity and invalid or missing measurement fields with UOM_MEASUREMENT_INVALID', () => {
    expectUomErrorCode(
      () =>
        validateMeasuredCartLine({
          isWeighable: true,
          measuredQuantity: '350',
          measurementUnitCode: 'g',
          commercialQuantity: '2',
          conversionFactor: '0.001',
        }),
      'UOM_MEASUREMENT_INVALID',
    )
    expectUomErrorCode(
      () =>
        validateMeasuredCartLine({
          isWeighable: true,
          measuredQuantity: '350',
          measurementUnitCode: '   ',
          conversionFactor: '0.001',
        }),
      'UOM_MEASUREMENT_INVALID',
    )
    expectUomErrorCode(
      () =>
        validateMeasuredCartLine({
          isWeighable: true,
          measuredQuantity: '350',
          measurementUnitCode: 'a'.repeat(51),
          conversionFactor: '0.001',
        }),
      'UOM_MEASUREMENT_INVALID',
    )
    expectUomErrorCode(
      () =>
        validateMeasuredCartLine({
          isWeighable: true,
          measuredQuantity: '0',
          measurementUnitCode: 'kg',
        }),
      'UOM_MEASUREMENT_INVALID',
    )
  })
})

describe('refreshCartLineQuantity and stepCartLineQuantity (Wave-2 Slice 2O, T087/T088)', () => {
  it('computes exact base quantity for cartons and 4dp commercial quantities', () => {
    const cartons = refreshCartLineQuantity({
      quantity: '2',
      conversionFactor: '24',
      quantityIncrement: '1.0000',
    })
    expect(cartons.baseQuantity).toBe('48.000')
    expect(cartons.baseMills).toBe(BigInt(48000))
    expect(cartons.measuredQuantity).toBeNull()
    expect(cartons.measurementUnitCode).toBeNull()
    expect(cartons.requiredSerialCount).toBeNull()
    expect(cartons.exceedsAvailability).toBe(false)

    const fractional = refreshCartLineQuantity({
      quantity: '0.0025',
      conversionFactor: '400',
      quantityIncrement: '0.0025',
    })
    expect(exactDecimalsEqual(parseExactDecimal(fractional.quantity), parseExactDecimal('0.0025'))).toBe(true)
    expect(fractional.baseQuantity).toBe('1.000')
    expect(fractional.baseMills).toBe(BigInt(1000))
  })

  it('enforces quantityIncrement, wholeBaseUnits, serial counts, availability, and returns', () => {
    expectUomErrorCode(
      () =>
        refreshCartLineQuantity({
          quantity: '1.5',
          conversionFactor: '24',
          quantityIncrement: '1.0000',
        }),
      'UOM_QTY_INCREMENT',
    )
    expectUomErrorCode(
      () =>
        refreshCartLineQuantity({
          quantity: '0.1',
          conversionFactor: '24',
          quantityIncrement: '0.1000',
          wholeBaseUnits: true,
        }),
      'UOM_QTY_NOT_DIVISIBLE',
    )

    const serials = refreshCartLineQuantity({
      quantity: '2',
      conversionFactor: '12',
      quantityIncrement: '1.0000',
      trackSerialNumbers: true,
      availableBaseMills: BigInt(23000),
    })
    expect(serials.requiredSerialCount).toBe(24)
    expect(serials.exceedsAvailability).toBe(true)

    const withinStock = refreshCartLineQuantity({
      quantity: '2',
      conversionFactor: '12',
      quantityIncrement: '1.0000',
      trackSerialNumbers: true,
      availableBaseMills: BigInt(24000),
    })
    expect(withinStock.requiredSerialCount).toBe(24)
    expect(withinStock.exceedsAvailability).toBe(false)

    const returned = refreshCartLineQuantity({
      quantity: '-2',
      conversionFactor: '24',
      allowNegative: true,
    })
    expect(returned.baseQuantity).toBe('-48.000')
    expect(returned.baseMills).toBe(BigInt(-48000))
    expect(returned.exceedsAvailability).toBe(false)
  })

  it('steps quantities without float drift, returns null at zero, and supports 4dp increments', () => {
    const returnStep = stepCartLineQuantity({
      currentQuantity: '-1.100',
      delta: '1',
      allowNegative: true,
    })
    expect(returnStep).not.toBeNull()
    if (returnStep) {
      expect(exactDecimalsEqual(parseExactDecimal(returnStep.quantity), parseExactDecimal('-0.100'))).toBe(true)
      expect(returnStep.baseQuantity).toBe('-0.100')
      expect(returnStep.baseMills).toBe(BigInt(-100))
    }

    expect(stepCartLineQuantity({ currentQuantity: '1', delta: '-1' })).toBeNull()
    expect(stepCartLineQuantity({ currentQuantity: '-0.100', delta: '0.100', allowNegative: true })).toBeNull()

    const fractionalStep = stepCartLineQuantity({
      currentQuantity: '0.0025',
      delta: '0.0025',
      conversionFactor: '400',
      quantityIncrement: '0.0025',
    })
    expect(fractionalStep).not.toBeNull()
    if (fractionalStep) {
      expect(exactDecimalsEqual(parseExactDecimal(fractionalStep.quantity), parseExactDecimal('0.005'))).toBe(true)
      expect(fractionalStep.baseQuantity).toBe('2.000')
      expect(fractionalStep.baseMills).toBe(BigInt(2000))
    }
  })
})
