/**
 * The compatibility layer over the shared money module.
 *
 * The export names and their argument order are kept, so the files that import them
 * keep compiling; the behaviour behind them is the money module's.
 */

import {
  addCurrency,
  commonCurrencies,
  compareCurrency,
  currencyEquals,
  currencyGte,
  currencyLte,
  formatCurrency,
  formatCurrencyAuto,
  formatCurrencyLocale,
  formatCurrencyWithSymbol,
  getCurrencyConfig,
  getCurrencySymbol,
  multiplyCurrency,
  parseCurrency,
  roundCurrency,
  subtractCurrency,
  toDecimalString,
} from '../currency'

describe('roundCurrency', () => {
  it('rounds with the default currency decimals when no precision is given', () => {
    expect(roundCurrency(1.2345)).toBe(1.235)
    expect(roundCurrency('1.2345')).toBe(1.235)
  })

  it('honours an explicit precision', () => {
    expect(roundCurrency(1.2345, 2)).toBe(1.23)
    expect(roundCurrency(1.235, 2)).toBe(1.24)
  })

  it('still rounds a value that went through float arithmetic', () => {
    expect(roundCurrency(0.1 + 0.2)).toBe(0.3)
  })
})

describe('parseCurrency', () => {
  it('reads a money value with the default currency decimals', () => {
    expect(parseCurrency('12.5')).toBe(12.5)
    expect(parseCurrency('1.2345')).toBe(1.235)
    expect(parseCurrency(null)).toBe(0)
    expect(parseCurrency('')).toBe(0)
    expect(parseCurrency('abc')).toBe(0)
  })
})

describe('formatCurrency', () => {
  it('shows the currency symbol and the currency decimals', () => {
    expect(formatCurrency(1234.5, 'KWD')).toBe('د.ك 1,234.500')
    expect(formatCurrency(1234.5, 'SAR')).toBe('﷼ 1,234.50')
  })

  it('falls back to the default currency without a symbol', () => {
    expect(formatCurrency(1234.5)).toBe('1,234.500')
    expect(formatCurrency(null)).toBe('0.000')
  })
})

describe('the other formatters', () => {
  it('show the currency symbol', () => {
    expect(formatCurrencyWithSymbol(1234.5, 'KWD')).toBe('د.ك 1,234.500')
  })

  it('show the currency code for a locale', () => {
    expect(formatCurrencyLocale(1234.5, 'KWD')).toBe('KWD 1,234.500')
  })

  it('show the currency code when a symbol is asked for', () => {
    expect(formatCurrencyAuto(1234.5, 'KWD')).toBe('KWD 1,234.500')
    expect(formatCurrencyAuto(1234.5, 'KWD', { showSymbol: false })).toBe('1,234.500')
  })

  it('take the decimals from the currency', () => {
    expect(getCurrencyConfig('KWD').decimalDigits).toBe(3)
    expect(getCurrencyConfig('SAR').decimalDigits).toBe(2)
    expect(getCurrencyConfig('KWD').symbol).toBe('د.ك')
  })
})

describe('the arithmetic helpers', () => {
  it('compute exactly', () => {
    expect(addCurrency(0.1, 0.2)).toBe(0.3)
    expect(subtractCurrency('10.999', '0.005')).toBe(10.994)
    expect(multiplyCurrency('1.235', 3)).toBe(3.705)
  })

  it('compare', () => {
    expect(compareCurrency('1.235', '1.235')).toBe(0)
    expect(compareCurrency('1.234', '1.235')).toBe(-1)
    expect(compareCurrency('1.236', '1.235')).toBe(1)
    expect(currencyEquals('1.235', '1.235')).toBe(true)
    expect(currencyGte('1.235', '1.235')).toBe(true)
    expect(currencyLte('1.234', '1.235')).toBe(true)
  })
})

describe('toDecimalString', () => {
  it('writes a fixed scale, three decimals by default', () => {
    expect(toDecimalString(1.5)).toBe('1.500')
    expect(toDecimalString(1.5, 2)).toBe('1.50')
  })
})

describe('the currency list', () => {
  it('holds the six supported currencies', () => {
    expect(commonCurrencies.map((currency) => currency.code)).toEqual([
      'KWD',
      'BHD',
      'OMR',
      'SAR',
      'AED',
      'QAR',
    ])
    expect(getCurrencySymbol('KWD')).toBe('د.ك')
  })
})
