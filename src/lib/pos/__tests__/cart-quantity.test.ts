import { isRepresentableQuantity } from '@/lib/utils/quantity-values'
import {
  addCartQuantity,
  assertScanEligibleForCart,
  commercialCartLineKey,
  computeScannedLineBaseQuantity,
  isNonBasePackagingScan,
  normalizeCartQuantity,
  sumCartQuantities,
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
