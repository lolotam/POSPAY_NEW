import { formatMoney, formatMoneyPlain, moneyInputStep, parseMoneyInput } from '../format'

/**
 * The amount matrix of the station (spec.md — Test plan, 2. Money and ordinary
 * numbers): the canonical KWD decimal string and the grouped amount-only text
 * a cashier reads. The last fixture is the `numeric(16,3)` stress case and is
 * never written to `sales.total`.
 */
const AMOUNT_MATRIX: ReadonlyArray<readonly [string, string]> = [
  ['0.000', '0.000'],
  ['0.001', '0.001'],
  ['12.500', '12.500'],
  ['1234.500', '1,234.500'],
  ['-1234.500', '-1,234.500'],
  ['99999999999.999', '99,999,999,999.999'],
  ['9999999999999.999', '9,999,999,999,999.999'],
]

/** The tag of the production Arabic formatter (decision D1: Latin digits). */
const PRODUCTION_ARABIC = 'ar-KW-u-nu-latn'

describe('formatMoney', () => {
  it('groups the amount and prefixes it with the currency code', () => {
    expect(formatMoney('12.5', 'KWD')).toBe('KWD 12.500')
    expect(formatMoney(1234.5, 'SAR')).toBe('SAR 1,234.50')
    expect(formatMoney('1234567.891', 'KWD')).toBe('KWD 1,234,567.891')
  })

  it('leaves the prefix out when it is asked to', () => {
    expect(formatMoney(1234.5, 'SAR', { symbol: false })).toBe('1,234.50')
    expect(formatMoney('12.5', 'KWD', { symbol: false })).toBe('12.500')
  })

  it('uses the currency symbol when it is asked to', () => {
    expect(formatMoney('12.5', 'KWD', { symbol: true })).toBe('د.ك 12.500')
  })

  it.each([
    ['KWD', 'KWD 12.500', 'د.ك 12.500'],
    ['SAR', 'SAR 12.50', '﷼ 12.50'],
  ])('localizes the %s prefix', (currency, english, arabic) => {
    expect(formatMoney('12.5', currency, { symbol: true, locale: 'en' })).toBe(english)
    expect(formatMoney('12.5', currency, { symbol: true, locale: PRODUCTION_ARABIC })).toBe(arabic)
  })

  it('groups for the locale it is given', () => {
    expect(formatMoney('1234.5', 'KWD', { locale: 'de-DE', symbol: false })).toBe('1.234,500')
  })

  it('reads an empty, null or undefined value as zero', () => {
    expect(formatMoney(null, 'KWD')).toBe('KWD 0.000')
    expect(formatMoney(undefined, 'KWD')).toBe('KWD 0.000')
    expect(formatMoney('', 'KWD')).toBe('KWD 0.000')
  })

  it('refuses an input that is not a number', () => {
    expect(() => formatMoney('abc', 'KWD')).toThrow(TypeError)
  })
})

describe('the amount matrix of the station', () => {
  it.each(AMOUNT_MATRIX)('writes %s as %s in English', (input, expected) => {
    expect(formatMoney(input, 'KWD', { symbol: false, locale: 'en-US' })).toBe(expected)
  })

  it.each(AMOUNT_MATRIX)('writes %s as %s in Arabic with Latin digits', (input, expected) => {
    expect(formatMoney(input, 'KWD', { symbol: false, locale: PRODUCTION_ARABIC })).toBe(expected)
  })

  it('keeps the sign, the fraction and the grouping of every fixture', () => {
    expect(formatMoney('-1234.500', 'KWD', { symbol: false })).toBe('-1,234.500')
    expect(formatMoney('0.001', 'KWD', { symbol: false })).toBe('0.001')
    expect(formatMoney('0.000', 'KWD', { symbol: false })).toBe('0.000')
    expect(formatMoney('99999999999.999', 'KWD', { symbol: false })).toBe('99,999,999,999.999')
    expect(formatMoney('9999999999999.999', 'KWD', { symbol: false })).toBe('9,999,999,999,999.999')
  })

  it('keeps the code, the symbol and the amount-only text apart', () => {
    expect(formatMoney('1234.500', 'KWD')).toBe('KWD 1,234.500')
    expect(formatMoney('1234.500', 'KWD', { symbol: true })).toBe('د.ك 1,234.500')
    expect(formatMoney('1234.500', 'KWD', { symbol: false })).toBe('1,234.500')
  })

  it('keeps the plain serialization of every fixture', () => {
    expect(formatMoneyPlain('1234.500', 'KWD')).toBe('1234.500')
    expect(formatMoneyPlain('-1234.500', 'KWD')).toBe('-1234.500')
    expect(formatMoneyPlain('0.001', 'KWD')).toBe('0.001')
    expect(formatMoneyPlain('9999999999999.999', 'KWD')).toBe('9999999999999.999')
  })

  it('rounds at the decimals of the currency and keeps the source apart from the text', () => {
    expect(formatMoney('1234.566', 'KWD', { symbol: false })).toBe('1,234.566')
    expect(formatMoney('1234.566', 'SAR', { symbol: false })).toBe('1,234.57')
    // The source is not changed by the presentation.
    const source = '1234.566'
    formatMoney(source, 'KWD', { symbol: false })
    expect(source).toBe('1234.566')
  })
})

describe('the low-level Arabic-Indic compatibility of the money formatter', () => {
  it('writes the whole fraction in the numbering system it is asked for', () => {
    expect(
      formatMoney('1234.500', 'KWD', {
        locale: 'ar-KW-u-nu-arab',
        symbol: false,
      }),
    ).toBe('١٬٢٣٤٫٥٠٠')
  })

  it('keeps the production Arabic and English amount-only text in Latin digits', () => {
    expect(formatMoney('1234.500', 'KWD', { locale: PRODUCTION_ARABIC, symbol: false })).toBe(
      '1,234.500',
    )
    expect(formatMoney('1234.500', 'KWD', { locale: 'en-US', symbol: false })).toBe('1,234.500')
  })
})

describe('formatMoneyPlain', () => {
  it('writes the amount without grouping and without a prefix', () => {
    expect(formatMoneyPlain('1234.5', 'KWD')).toBe('1234.500')
    expect(formatMoneyPlain(1234.5, 'SAR')).toBe('1234.50')
    expect(formatMoneyPlain(null, 'KWD')).toBe('0.000')
  })
})

describe('parseMoneyInput', () => {
  it('reads a decimal the currency can hold', () => {
    expect(parseMoneyInput('1.235', 'KWD')).toEqual({ ok: true, value: '1.235' })
    expect(parseMoneyInput('12', 'KWD')).toEqual({ ok: true, value: '12.000' })
    expect(parseMoneyInput('1.23', 'SAR')).toEqual({ ok: true, value: '1.23' })
  })

  it('refuses more decimals than the currency has instead of rounding them', () => {
    expect(parseMoneyInput('1.235', 'SAR')).toEqual({ ok: false, reason: 'too_many_decimals' })
    expect(parseMoneyInput('1.2345', 'KWD')).toEqual({ ok: false, reason: 'too_many_decimals' })
  })

  it('accepts grouping and Arabic-Indic digits', () => {
    expect(parseMoneyInput('1,234.5', 'KWD')).toEqual({ ok: true, value: '1234.500' })
    expect(parseMoneyInput('١٢٣٤.٥', 'KWD')).toEqual({ ok: true, value: '1234.500' })
  })

  it('reports an empty value', () => {
    expect(parseMoneyInput('', 'KWD')).toEqual({ ok: false, reason: 'empty' })
    expect(parseMoneyInput('   ', 'KWD')).toEqual({ ok: false, reason: 'empty' })
  })

  it('reports a value that is not a number', () => {
    expect(parseMoneyInput('abc', 'KWD')).toEqual({ ok: false, reason: 'not_a_number' })
    expect(parseMoneyInput('1e5', 'KWD')).toEqual({ ok: false, reason: 'not_a_number' })
    expect(parseMoneyInput('1.2.3', 'KWD')).toEqual({ ok: false, reason: 'not_a_number' })
  })

  it('reports a value that does not fit the widest money column', () => {
    expect(parseMoneyInput('999999999999999', 'KWD')).toEqual({ ok: false, reason: 'out_of_range' })
    expect(parseMoneyInput('9999999999999.999', 'KWD')).toEqual({ ok: true, value: '9999999999999.999' })
  })
})

describe('moneyInputStep', () => {
  it('is a fil for the three-decimal currencies and a halala for the others', () => {
    expect(moneyInputStep('KWD')).toBe('0.001')
    expect(moneyInputStep('BHD')).toBe('0.001')
    expect(moneyInputStep('OMR')).toBe('0.001')
    expect(moneyInputStep('SAR')).toBe('0.01')
    expect(moneyInputStep('AED')).toBe('0.01')
    expect(moneyInputStep('QAR')).toBe('0.01')
  })
})
