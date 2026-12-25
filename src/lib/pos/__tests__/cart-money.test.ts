import { parseMoneyInput } from '@/lib/money'
import { isUomError, type UomErrorCode } from '@/lib/uom/errors'
import {
  cartPricesEqual,
  computeMeasuredLineCharge,
  computePosTotal,
  computeUnitLineTotal,
  computeWeightedLinePrice,
  normalizeCartPrice,
  resolveSelectedUnitLinePricing,
  sumUnitCartTotals,
} from '../cart-money'

describe('POS cart money helpers', () => {
  it('rounds weighted line price with mulMoney so checkout passes currency decimal validation', () => {
    // 0.333 kg * 1.50 SAR = 0.4995 -> rounded once to '0.50' (not '0.4995')
    const price = computeWeightedLinePrice('1.50', 0.333, 'SAR')
    expect(price).toBe('0.50')
    expect(parseMoneyInput(price, 'SAR')).toEqual({ ok: true, value: '0.50' })
    expect(parseMoneyInput('0.4995', 'SAR')).toEqual({ ok: false, reason: 'too_many_decimals' })
  })

  it('adds exclusive tax to afterDiscount even when an inclusive tax is present in the cart', () => {
    // SAR 100.00 inclusive line + SAR 100.00 line with 5% exclusive tax = SAR 205.00
    const total = computePosTotal(
      '200.00',
      [
        { amount: '13.04', includedInPrice: true },
        { amount: '5.00', includedInPrice: false },
      ],
      'SAR',
    )
    expect(total).toBe('205.00')
  })

  it('normalizes legacy numeric and JSONB string held-sale prices and compares canonically', () => {
    const recalledFromJsonb = normalizeCartPrice('1.50', 'SAR')
    const recalledFromLegacyNumber = normalizeCartPrice(1.5, 'SAR')
    expect(recalledFromJsonb).toBe(1.5)
    expect(recalledFromLegacyNumber).toBe(1.5)
    expect(cartPricesEqual('1.50', 1.5, 'SAR')).toBe(true)
    expect(cartPricesEqual('1.500', 1.5, 'KWD')).toBe(true)
  })
})

describe('POS exact unit-line money helpers (T116, FR-072)', () => {
  it('uses explicit unitPrice over baseUnitPrice * conversionFactor (WD 1 carton @ 7.800 KWD)', () => {
    const line = computeUnitLineTotal({
      unitPrice: '7.800',
      baseUnitPrice: '0.350',
      conversionFactor: '24',
      quantity: '1',
      currency: 'KWD',
    })
    expect(line.total).toBe('7.800')
    expect(line.totalMinor).toBe(BigInt(7800))

    const freeLine = computeUnitLineTotal({
      unitPrice: '0',
      baseUnitPrice: '0.350',
      conversionFactor: '24',
      quantity: '1',
      currency: 'KWD',
    })
    expect(freeLine.total).toBe('0.000')
    expect(freeLine.totalMinor).toBe(BigInt(0))
  })

  it('derives proportional unit total from baseUnitPrice * conversionFactor (0.350 * 24 = 8.400 KWD)', () => {
    const line = computeUnitLineTotal({
      baseUnitPrice: '0.350',
      conversionFactor: '24',
      quantity: '1',
      currency: 'KWD',
    })
    expect(line.total).toBe('8.400')
    expect(line.totalMinor).toBe(BigInt(8400))
  })

  it('rounds fractional quantities once half-up without premature unit rounding', () => {
    // 2.400 KWD/kg * 0.001 = 2.4 fils/g; 350 g -> 840 fils = 0.840 KWD (not 0.700 KWD).
    const gramsLine = computeUnitLineTotal({
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      quantity: '350',
      currency: 'KWD',
    })
    expect(gramsLine.total).toBe('0.840')
    expect(gramsLine.totalMinor).toBe(BigInt(840))

    // 1.50 SAR * 0.333 = 0.4995 -> single half-up step to 0.50 SAR.
    const sarLine = computeUnitLineTotal({
      baseUnitPrice: '1.50',
      conversionFactor: '1',
      quantity: '0.333',
      currency: 'SAR',
    })
    expect(sarLine.total).toBe('0.50')
    expect(sarLine.totalMinor).toBe(BigInt(50))

    // Return line stays exact negative minor units.
    const returnLine = computeUnitLineTotal({
      unitPrice: '7.800',
      conversionFactor: '24',
      quantity: '-1',
      currency: 'KWD',
    })
    expect(returnLine.total).toBe('-7.800')
    expect(returnLine.totalMinor).toBe(BigInt(-7800))
  })

  it('sums unit cart totals exactly in bigint minor units across mixed input shapes', () => {
    const wdCart = sumUnitCartTotals(
      [{ total: '7.800' }, { totalMinor: BigInt(350) }],
      'KWD',
    )
    expect(wdCart).toEqual({ total: '8.150', totalMinor: BigInt(8150) })

    const mixed = sumUnitCartTotals(
      [{ total: '7.800' }, { totalMinor: BigInt(350) }, '1.000', 0.25],
      'KWD',
    )
    expect(mixed).toEqual({ total: '9.400', totalMinor: BigInt(9400) })

    expect(sumUnitCartTotals([], 'KWD')).toEqual({ total: '0.000', totalMinor: BigInt(0) })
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

describe('POS weighted and measured cart money helpers (Wave-2 Slice 2O, T087/T088)', () => {
  it('accepts decimal string weights in computeWeightedLinePrice', () => {
    expect(computeWeightedLinePrice('1.50', '0.333', 'SAR')).toBe('0.50')
    expect(parseMoneyInput(computeWeightedLinePrice('1.50', '0.333', 'SAR'), 'SAR')).toEqual({
      ok: true,
      value: '0.50',
    })
    expect(computeWeightedLinePrice('2.400', '0.350', 'KWD')).toBe('0.840')
    expect(computeWeightedLinePrice('2.400', '1.250', 'KWD')).toBe('3.000')
  })

  it('computes measured line charge for 0.350 kg and 350 g without premature rounding', () => {
    const kgCharge = computeMeasuredLineCharge({
      baseUnitPrice: '2.400',
      measuredQuantity: '0.350',
      currency: 'KWD',
    })
    expect(kgCharge.priceSource).toBe('proportional')
    expect(kgCharge.pricingBaseAmount).toBe('2.400')
    expect(kgCharge.charge).toBe('0.840')
    expect(kgCharge.chargeMinor).toBe(BigInt(840))
    expect(kgCharge.unitPrice).toBe('0.840')

    const gramsCharge = computeMeasuredLineCharge({
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      measuredQuantity: '350',
      currency: 'KWD',
    })
    expect(gramsCharge.priceSource).toBe('proportional')
    expect(gramsCharge.pricingBaseAmount).toBe('2.400')
    expect(gramsCharge.charge).toBe('0.840')
    expect(gramsCharge.chargeMinor).toBe(BigInt(840))
    expect(gramsCharge.unitPrice).toBe('0.840')
    expect(gramsCharge.rate).toEqual({
      numerator: BigInt(12),
      denominator: BigInt(5),
    })
  })

  it('uses explicit unit price override including zero with null pricingBaseAmount', () => {
    const explicit = computeMeasuredLineCharge({
      baseUnitPrice: '2.400',
      explicitUnitPrice: '3.000',
      conversionFactor: '1',
      measuredQuantity: '0.350',
      currency: 'KWD',
    })
    expect(explicit.priceSource).toBe('explicit')
    expect(explicit.pricingBaseAmount).toBeNull()
    expect(explicit.charge).toBe('1.050')
    expect(explicit.chargeMinor).toBe(BigInt(1050))
    expect(explicit.unitPrice).toBe('1.050')

    const free = computeMeasuredLineCharge({
      baseUnitPrice: '2.400',
      explicitUnitPrice: '0',
      conversionFactor: '1',
      measuredQuantity: '0.350',
      currency: 'KWD',
    })
    expect(free.priceSource).toBe('explicit')
    expect(free.pricingBaseAmount).toBeNull()
    expect(free.charge).toBe('0.000')
    expect(free.chargeMinor).toBe(BigInt(0))
    expect(free.unitPrice).toBe('0.000')
  })

  it('negates chargeMinor on return lines and avoids -0.000 for free returns', () => {
    const returned = computeMeasuredLineCharge({
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      measuredQuantity: '350',
      currency: 'KWD',
      isReturn: true,
    })
    expect(returned.chargeMinor).toBe(BigInt(-840))
    expect(returned.charge).toBe('-0.840')
    expect(returned.unitPrice).toBe('-0.840')

    const freeReturn = computeMeasuredLineCharge({
      baseUnitPrice: '2.400',
      explicitUnitPrice: '0',
      measuredQuantity: '0.350',
      currency: 'KWD',
      isReturn: true,
    })
    expect(freeReturn.chargeMinor).toBe(BigInt(0))
    expect(freeReturn.charge).toBe('0.000')
    expect(freeReturn.unitPrice).toBe('0.000')
  })

  it.each(['0', '-0.350', '', 'abc', '1e-3', Number.NaN])(
    'throws UOM_MEASUREMENT_INVALID for invalid measuredQuantity %p',
    (badMeasurement) => {
      expectUomErrorCode(
        () =>
          computeMeasuredLineCharge({
            baseUnitPrice: '2.400',
            measuredQuantity: badMeasurement,
            currency: 'KWD',
          }),
        'UOM_MEASUREMENT_INVALID',
      )
    },
  )
})

describe('resolveSelectedUnitLinePricing (Wave-2 Slice 2O, T087/T088)', () => {
  it('prices WD explicit carton (7.800 KWD) and W proportional carton (8.400 KWD)', () => {
    const wd = resolveSelectedUnitLinePricing({
      baseUnitPrice: '0.350',
      explicitUnitPrice: '7.800',
      conversionFactor: '24',
      quantity: '1',
      currency: 'KWD',
    })
    expect(wd.priceSource).toBe('explicit')
    expect(wd.pricingBaseAmount).toBeNull()
    expect(wd.displayUnitPrice).toBe('7.800')
    expect(wd.lineSubtotal).toBe('7.800')
    expect(wd.lineSubtotalMinor).toBe(BigInt(7800))
    expect(wd.total).toBe('7.800')
    expect(wd.totalMinor).toBe(BigInt(7800))

    const w = resolveSelectedUnitLinePricing({
      baseUnitPrice: '0.350',
      conversionFactor: '24',
      quantity: '1',
      currency: 'KWD',
    })
    expect(w.priceSource).toBe('proportional')
    expect(w.pricingBaseAmount).toBe('0.350')
    expect(w.displayUnitPrice).toBe('8.400')
    expect(w.lineSubtotal).toBe('8.400')
    expect(w.lineSubtotalMinor).toBe(BigInt(8400))
    expect(w.total).toBe('8.400')
    expect(w.totalMinor).toBe(BigInt(8400))
  })

  it('prices 350 g proportional line and measured line at 0.840 without premature rounding', () => {
    const grams = resolveSelectedUnitLinePricing({
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      quantity: '350',
      currency: 'KWD',
    })
    expect(grams.priceSource).toBe('proportional')
    expect(grams.pricingBaseAmount).toBe('2.400')
    expect(grams.exactRate).toEqual({
      numerator: BigInt(12),
      denominator: BigInt(5),
    })
    expect(grams.lineSubtotal).toBe('0.840')
    expect(grams.lineSubtotalMinor).toBe(BigInt(840))
    expect(grams.total).toBe('0.840')
    expect(grams.totalMinor).toBe(BigInt(840))

    const measured = resolveSelectedUnitLinePricing({
      baseUnitPrice: '2.400',
      conversionFactor: '0.001',
      quantity: '1',
      measuredQuantity: '350',
      currency: 'KWD',
    })
    expect(measured.priceSource).toBe('proportional')
    expect(measured.pricingBaseAmount).toBe('2.400')
    expect(measured.lineSubtotal).toBe('0.840')
    expect(measured.lineSubtotalMinor).toBe(BigInt(840))
    expect(measured.total).toBe('0.840')
    expect(measured.totalMinor).toBe(BigInt(840))
  })

  it('applies modifiers, fixed discount, and exclusive tax accurately', () => {
    const priced = resolveSelectedUnitLinePricing({
      baseUnitPrice: '10.000',
      conversionFactor: '1',
      quantity: '1',
      modifiersTotal: '2.000',
      discount: '1.000',
      discountType: 'fixed',
      taxRate: '15',
      taxInclusive: false,
      currency: 'KWD',
    })
    expect(priced.lineSubtotal).toBe('10.000')
    expect(priced.lineSubtotalMinor).toBe(BigInt(10000))
    expect(priced.modifiersAmount).toBe('2.000')
    expect(priced.modifiersMinor).toBe(BigInt(2000))
    expect(priced.discountAmount).toBe('1.000')
    expect(priced.discountMinor).toBe(BigInt(1000))
    expect(priced.taxableAmount).toBe('11.000')
    expect(priced.taxableMinor).toBe(BigInt(11000))
    expect(priced.taxAmount).toBe('1.650')
    expect(priced.taxMinor).toBe(BigInt(1650))
    expect(priced.total).toBe('12.650')
    expect(priced.totalMinor).toBe(BigInt(12650))
  })

  it('applies modifiers, percentage discount, and inclusive tax with taxable + tax === afterDiscount', () => {
    const priced = resolveSelectedUnitLinePricing({
      baseUnitPrice: '100.00',
      conversionFactor: '1',
      quantity: '1',
      modifiersTotal: '20.00',
      discount: '10',
      discountType: 'percentage',
      taxRate: '15',
      taxInclusive: true,
      currency: 'SAR',
    })
    expect(priced.lineSubtotal).toBe('100.00')
    expect(priced.modifiersAmount).toBe('20.00')
    expect(priced.discountAmount).toBe('12.00')
    expect(priced.discountMinor).toBe(BigInt(1200))
    expect(priced.taxMinor).toBe(BigInt(1409))
    expect(priced.taxAmount).toBe('14.09')
    expect(priced.taxableMinor).toBe(BigInt(9391))
    expect(priced.taxableAmount).toBe('93.91')
    expect(priced.taxableMinor + priced.taxMinor).toBe(BigInt(10800))
    expect(priced.total).toBe('108.00')
    expect(priced.totalMinor).toBe(BigInt(10800))
  })

  it('handles explicit zero price and negative return lines', () => {
    const free = resolveSelectedUnitLinePricing({
      baseUnitPrice: '5.000',
      explicitUnitPrice: '0',
      conversionFactor: '1',
      quantity: '2',
      currency: 'KWD',
    })
    expect(free.priceSource).toBe('explicit')
    expect(free.pricingBaseAmount).toBeNull()
    expect(free.displayUnitPrice).toBe('0.000')
    expect(free.total).toBe('0.000')
    expect(free.totalMinor).toBe(BigInt(0))

    const returned = resolveSelectedUnitLinePricing({
      baseUnitPrice: '0.350',
      explicitUnitPrice: '7.800',
      conversionFactor: '24',
      quantity: '-1',
      currency: 'KWD',
    })
    expect(returned.lineSubtotal).toBe('-7.800')
    expect(returned.lineSubtotalMinor).toBe(BigInt(-7800))
    expect(returned.total).toBe('-7.800')
    expect(returned.totalMinor).toBe(BigInt(-7800))
  })

  it.each(['0', '2', '-2'])(
    'throws UOM_MEASUREMENT_INVALID for measured line with invalid quantity %p',
    (badQuantity) => {
      expectUomErrorCode(
        () =>
          resolveSelectedUnitLinePricing({
            baseUnitPrice: '2.400',
            conversionFactor: '0.001',
            measuredQuantity: '350',
            quantity: badQuantity,
            currency: 'KWD',
          }),
        'UOM_MEASUREMENT_INVALID',
      )
    },
  )

  it.each(['-1.000', 'bad', '0.1234'])(
    'throws UOM_PRICE_INVALID for invalid modifiersTotal %p in KWD',
    (badModifiers) => {
      expectUomErrorCode(
        () =>
          resolveSelectedUnitLinePricing({
            baseUnitPrice: '10.000',
            conversionFactor: '1',
            quantity: '1',
            modifiersTotal: badModifiers,
            currency: 'KWD',
          }),
        'UOM_PRICE_INVALID',
      )
    },
  )

  it.each(['0.1234', '-0.500'])(
    'throws UOM_PRICE_INVALID for invalid fixed discount %p in KWD',
    (badDiscount) => {
      expectUomErrorCode(
        () =>
          resolveSelectedUnitLinePricing({
            baseUnitPrice: '10.000',
            conversionFactor: '1',
            quantity: '1',
            discount: badDiscount,
            discountType: 'fixed',
            currency: 'KWD',
          }),
        'UOM_PRICE_INVALID',
      )
    },
  )
})
