import {
  parseExactDecimal,
  parseConversionFactor,
  parseQuantityIncrement,
  exactDecimalToString,
  exactDecimalsEqual,
  formatConversionFactor,
  formatQuantityIncrement,
  DecimalParseError,
  MAX_FACTOR_SCALED9,
} from '../decimal'
import { isUomError } from '../errors'

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
    throw new Error('Expected refusal ' + code)
  } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
  }
}

describe('US1 FR-004 bounded exact decimal parsing', () => {
  it('parses signs, trailing zeros and exact decimal strings', () => {
    expect(exactDecimalToString(parseExactDecimal('24'))).toBe('24')
    expect(exactDecimalToString(parseExactDecimal('+0.350'))).toBe('0.35')
    expect(exactDecimalToString(parseExactDecimal('-12.5000'))).toBe('-12.5')
    expect(exactDecimalToString(parseExactDecimal('1.2300'))).toBe('1.23')
    expect(exactDecimalsEqual(parseExactDecimal('1.2300'), parseExactDecimal('1.23'))).toBe(true)
    expect(exactDecimalsEqual(parseExactDecimal('-0'), parseExactDecimal('0'))).toBe(true)
    expect(exactDecimalToString(parseExactDecimal('0.000'))).toBe('0')
  })

  it('rejects malformed, non-finite and oversized input', () => {
    for (const bad of ['', '   ', 'abc', '1.2.3', '1e3', '.5', '5.', '--1', '1,000', '9'.repeat(80)]) {
      try {
        parseExactDecimal(bad)
        throw new Error('accepted ' + JSON.stringify(bad))
      } catch (error) {
        expect(error).toBeInstanceOf(DecimalParseError)
      }
    }
    for (const bad of [NaN, Infinity, -Infinity, 'NaN', 'Infinity', '-Infinity']) {
      try {
        parseExactDecimal(bad)
        throw new Error('accepted ' + String(bad))
      } catch (error) {
        expect(error).toBeInstanceOf(DecimalParseError)
        expect((error as DecimalParseError).reason).toBe('NON_FINITE')
      }
    }
    try { parseExactDecimal('-1', { allowNegative: false }) }
    catch (error) { expect((error as DecimalParseError).reason).toBe('SIGN') }
  })

  it('enforces the numeric(20,9) conversion factor boundaries', () => {
    const max = parseConversionFactor('99999999999.999999999')
    expect(max.scaled9).toBe(MAX_FACTOR_SCALED9)
    expect(formatConversionFactor(max)).toBe('99999999999.999999999')
    const min = parseConversionFactor('0.000000001')
    expect(min.scaled9).toBe(BigInt(1))
    expect(formatConversionFactor(min)).toBe('0.000000001')
    expect(parseConversionFactor('24.0000000000').scaled9).toBe(parseConversionFactor('24').scaled9)
    expect(formatConversionFactor(parseConversionFactor('24'))).toBe('24.000000000')
    expectCode(() => parseConversionFactor('0.0000000001'), 'UOM_FACTOR_NOT_REPRESENTABLE')
    expectCode(() => parseConversionFactor('100000000000'), 'UOM_FACTOR_NOT_REPRESENTABLE')
    expectCode(() => parseConversionFactor('24.0000000001'), 'UOM_FACTOR_NOT_REPRESENTABLE')
    for (const bad of [undefined, null, '', 'abc', '0', '-1', '-0.5', NaN, Infinity]) {
      expectCode(() => parseConversionFactor(bad), 'UOM_FACTOR_INVALID')
    }
  })

  it('enforces the numeric(12,4) quantity increment boundaries', () => {
    expect(parseQuantityIncrement('0.001').scaled4).toBe(BigInt(10))
    expect(parseQuantityIncrement('0.0010').scaled4).toBe(BigInt(10))
    expect(parseQuantityIncrement('0.0001').scaled4).toBe(BigInt(1))
    expect(parseQuantityIncrement('1').scaled4).toBe(BigInt(10000))
    expect(parseQuantityIncrement('99999999.9999').scaled4).toBe(BigInt('999999999999'))
    expect(formatQuantityIncrement(parseQuantityIncrement('0.5'))).toBe('0.5000')
    for (const bad of [undefined, null, '', 'abc', '0', '-0.5', '0.00001', '100000000', NaN, Infinity]) {
      expectCode(() => parseQuantityIncrement(bad), 'UOM_INCREMENT_INVALID')
    }
  })
})
