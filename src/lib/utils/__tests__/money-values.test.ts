/**
 * The screen money helper: the text a screen shows for a money value.
 *
 * The point of the helper is that the currency decides the decimals and that a
 * float with representation noise is still read as the amount it means.
 */

import { addMoney, formatMoneyPlain, sumMoney } from '@/lib/money'
import { displayMoney, proratedRefund, toAmountText } from '../money-values'

describe('toAmountText', () => {
  it('keeps a text amount as it is', () => {
    expect(toAmountText('12.500')).toBe('12.500')
  })

  it('drops the representation noise of a float', () => {
    expect(toAmountText(0.1 + 0.2)).toBe('0.3')
    expect(toAmountText(1234.5600000000001)).toBe('1234.56')
  })
})

describe('displayMoney', () => {
  it('shows the decimals of the currency', () => {
    expect(displayMoney('12.5', 'KWD')).toBe('12.500')
    expect(displayMoney('12.5', 'SAR')).toBe('12.50')
    expect(displayMoney('12.5', 'BHD')).toBe('12.500')
    expect(displayMoney('12.5', 'QAR')).toBe('12.50')
  })

  it('rounds half away from zero at the decimals of the currency', () => {
    expect(displayMoney('1.2345', 'KWD')).toBe('1.235')
    expect(displayMoney('1.235', 'SAR')).toBe('1.24')
  })

  it('groups the whole part', () => {
    expect(displayMoney('1234.5', 'KWD')).toBe('1,234.500')
  })

  it('reads a float with representation noise as the amount it means', () => {
    expect(displayMoney(0.1 + 0.2, 'KWD')).toBe('0.300')
    expect(displayMoney(1234.5600000000001, 'SAR')).toBe('1,234.56')
  })

  it('reads an empty amount as zero', () => {
    expect(displayMoney(null, 'KWD')).toBe('0.000')
    expect(displayMoney(undefined, 'KWD')).toBe('0.000')
    expect(displayMoney('', 'KWD')).toBe('0.000')
  })

  it('shows the symbol only when it is asked for', () => {
    expect(displayMoney('1.5', 'KWD', { symbol: true })).toBe('د.ك 1.500')
    expect(displayMoney('1.5', 'KWD', { symbol: false })).toBe('1.500')
    expect(displayMoney('1.5', 'KWD')).toBe('1.500')
  })

  it('shows the currency code when it is asked for', () => {
    expect(displayMoney('1.5', 'KWD', { symbol: 'code' })).toBe('KWD 1.500')
    expect(displayMoney('1.5', 'SAR', { symbol: 'code' })).toBe('SAR 1.50')
  })

  it('keeps a negative amount negative', () => {
    expect(displayMoney('-1.5', 'KWD')).toBe('-1.500')
  })
})

describe('the display policy of the money of the screen', () => {
  /** The three-minor-digit currencies keep the third decimal. */
  const THREE_DECIMALS = ['KWD', 'BHD', 'OMR']
  /** The two-minor-digit currencies round at their own minor unit. */
  const TWO_DECIMALS = ['SAR', 'AED', 'QAR']

  it.each(THREE_DECIMALS)('writes 1234.566 as 1,234.566 for %s', (currency) => {
    expect(displayMoney('1234.566', currency)).toBe('1,234.566')
  })

  it.each(TWO_DECIMALS)('writes 1234.566 as 1,234.57 for %s', (currency) => {
    expect(displayMoney('1234.566', currency)).toBe('1,234.57')
  })

  it('rounds half away from zero on both sides of the boundary', () => {
    // Below the half.
    expect(displayMoney('1234.564', 'SAR')).toBe('1,234.56')
    // The half itself.
    expect(displayMoney('1234.565', 'SAR')).toBe('1,234.57')
    // Above the half.
    expect(displayMoney('1234.566', 'SAR')).toBe('1,234.57')
    // A negative amount keeps its sign.
    expect(displayMoney('-1234.565', 'SAR')).toBe('-1,234.57')
  })

  it('writes the same amount in Arabic and in English', () => {
    expect(displayMoney('1234.500', 'KWD', { locale: 'ar-KW-u-nu-latn' })).toBe('1,234.500')
    expect(displayMoney('1234.500', 'KWD', { locale: 'en-US' })).toBe('1,234.500')
  })

  it('does not change the amount it is given', () => {
    const source = '1234.566'
    displayMoney(source, 'KWD')

    expect(source).toBe('1234.566')
  })

  it('keeps the plain serialization of the amount apart from the presentation', () => {
    expect(formatMoneyPlain('1234.500', 'KWD')).toBe('1234.500')
    expect(formatMoneyPlain('-1234.500', 'KWD')).toBe('-1234.500')
    expect(formatMoneyPlain('1234.566', 'SAR')).toBe('1234.57')
  })

  it('refuses an amount it cannot read, as it always did', () => {
    expect(() => displayMoney('abc', 'KWD')).toThrow(TypeError)
  })
})

describe('proratedRefund', () => {
  it('bounds intermediate refunds to remaining balance so the final return never goes negative', () => {
    const stored = '0.02'
    const sold = 7

    const r1 = proratedRefund(stored, sold, 2, '0', 0, 'SAR')
    const after1 = addMoney('0', r1, 'SAR')
    const r2 = proratedRefund(stored, sold, 2, after1, 2, 'SAR')
    const after2 = addMoney(after1, r2, 'SAR')
    const r3 = proratedRefund(stored, sold, 2, after2, 4, 'SAR')
    const after3 = addMoney(after2, r3, 'SAR')
    const r4 = proratedRefund(stored, sold, 1, after3, 6, 'SAR')

    expect([r1, r2, r3, r4]).toEqual(['0.01', '0.01', '0.00', '0.00'])
    expect(sumMoney([r1, r2, r3, r4], 'SAR')).toBe(stored)
  })
})
