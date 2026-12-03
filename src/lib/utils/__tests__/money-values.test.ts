/**
 * The screen money helper: the text a screen shows for a money value.
 *
 * The point of the helper is that the currency decides the decimals and that a
 * float with representation noise is still read as the amount it means.
 */

import { displayMoney, toAmountText } from '../money-values'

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
