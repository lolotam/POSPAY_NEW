import { parseMoneyInput } from '@/lib/money'
import {
  cartPricesEqual,
  computePosTotal,
  computeWeightedLinePrice,
  normalizeCartPrice,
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
