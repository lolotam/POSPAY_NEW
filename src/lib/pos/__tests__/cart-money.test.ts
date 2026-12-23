import { parseMoneyInput } from '@/lib/money'
import {
  cartPricesEqual,
  computePosTotal,
  computeUnitLineTotal,
  computeWeightedLinePrice,
  normalizeCartPrice,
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
