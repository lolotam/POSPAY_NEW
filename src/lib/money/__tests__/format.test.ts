import { formatMoney, formatMoneyPlain, moneyInputStep, parseMoneyInput } from '../format'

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
