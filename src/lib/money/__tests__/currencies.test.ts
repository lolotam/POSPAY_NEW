import {
  CURRENCIES,
  DEFAULT_CURRENCY_CODE,
  DEFAULT_TIMEZONE,
  PLATFORM_BILLING_CURRENCY,
  SUPPORTED_CURRENCY_CODES,
  currencyDecimals,
  getCurrencyInfo,
  getCurrencySymbol,
  isSupportedCurrency,
} from '../currencies'

describe('supported currencies', () => {
  it('offers exactly the six GCC currencies in display order', () => {
    expect(SUPPORTED_CURRENCY_CODES).toEqual(['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'])
    expect(CURRENCIES.map((currency) => currency.code)).toEqual([...SUPPORTED_CURRENCY_CODES])
  })

  it('gives every currency a name in both languages and a symbol', () => {
    for (const currency of CURRENCIES) {
      expect(currency.nameEn.length).toBeGreaterThan(0)
      expect(currency.nameAr.length).toBeGreaterThan(0)
      expect(currency.symbol.length).toBeGreaterThan(0)
    }
  })
})

describe('defaults', () => {
  it('defaults to the Kuwaiti dinar', () => {
    expect(DEFAULT_CURRENCY_CODE).toBe('KWD')
  })

  it('defaults to the Kuwait time zone', () => {
    expect(DEFAULT_TIMEZONE).toBe('Asia/Kuwait')
  })

  it('bills the platform in one fixed currency, independent of the display preference', () => {
    expect(PLATFORM_BILLING_CURRENCY).toBe('KWD')
    expect(currencyDecimals(PLATFORM_BILLING_CURRENCY)).toBe(3)
  })
})

describe('isSupportedCurrency', () => {
  it.each([...SUPPORTED_CURRENCY_CODES])('accepts %s', (code) => {
    expect(isSupportedCurrency(code)).toBe(true)
  })

  it.each([
    { code: 'kwd', why: 'the match is case-sensitive' },
    { code: 'LKR', why: 'the old platform billing currency is not a company currency' },
    { code: 'USD', why: 'only the GCC currencies are supported' },
    { code: '', why: 'an empty code is not a currency' },
  ])('rejects $code ($why)', ({ code }) => {
    expect(isSupportedCurrency(code)).toBe(false)
  })
})

describe('getCurrencyInfo', () => {
  it('returns the full descriptor of a supported currency', () => {
    expect(getCurrencyInfo('KWD')).toEqual({
      code: 'KWD',
      decimals: 3,
      nameEn: 'Kuwaiti Dinar',
      nameAr: 'دينار كويتي',
      symbol: 'د.ك',
    })
  })

  it('describes an unsupported code without throwing, so a screen survives stray data', () => {
    expect(getCurrencyInfo('LKR')).toEqual({
      code: 'LKR',
      decimals: 2,
      nameEn: 'LKR',
      nameAr: 'LKR',
      symbol: 'LKR',
      supported: false,
    })
  })
})

describe('currencyDecimals', () => {
  it.each([
    { code: 'KWD', decimals: 3 },
    { code: 'BHD', decimals: 3 },
    { code: 'OMR', decimals: 3 },
    { code: 'SAR', decimals: 2 },
    { code: 'AED', decimals: 2 },
    { code: 'QAR', decimals: 2 },
    { code: 'LKR', decimals: 2 },
    { code: 'USD', decimals: 2 },
  ])('$code has $decimals decimals', ({ code, decimals }) => {
    expect(currencyDecimals(code)).toBe(decimals)
  })
})

describe('getCurrencySymbol', () => {
  it.each([
    { code: 'KWD', symbol: 'د.ك' },
    { code: 'BHD', symbol: '.د.ب' },
    { code: 'OMR', symbol: 'ر.ع.' },
    { code: 'SAR', symbol: '﷼' },
    { code: 'AED', symbol: 'د.إ' },
    { code: 'QAR', symbol: 'ر.ق' },
  ])('$code is shown as $symbol', ({ code, symbol }) => {
    expect(getCurrencySymbol(code)).toBe(symbol)
    expect(getCurrencySymbol(code, 'ar')).toBe(symbol)
    expect(getCurrencySymbol(code, 'en')).toBe(code)
  })

  it('falls back to the code itself for an unsupported currency', () => {
    expect(getCurrencySymbol('LKR')).toBe('LKR')
  })
})
