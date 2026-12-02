/** @jest-environment node */
import { currencyDecimals, isExactPaidAmount } from '../amount'

describe('currencyDecimals', () => {
  test.each([
    { currency: 'KWD', expected: 3 },
    { currency: 'BHD', expected: 3 },
    { currency: 'OMR', expected: 3 },
    { currency: 'LKR', expected: 2 },
    { currency: 'SAR', expected: 2 },
    { currency: 'AED', expected: 2 },
  ])('returns $expected decimals for $currency', ({ currency, expected }) => {
    expect(currencyDecimals(currency)).toBe(expected)
  })
})

describe('isExactPaidAmount', () => {
  test.each([
    { scenario: 'LKR differs by one minor unit', paid: '20.01', expected: '20.00', currency: 'LKR', result: false },
    { scenario: 'LKR matches with trailing decimals omitted', paid: '20', expected: '20.00', currency: 'LKR', result: true },
    { scenario: 'KWD differs by one minor unit', paid: '1.235', expected: '1.234', currency: 'KWD', result: false },
    { scenario: 'KWD matches to 3 decimal places', paid: '1.234', expected: '1.234', currency: 'KWD', result: true },
    { scenario: 'unparseable paid amount', paid: 'abc', expected: '20.00', currency: 'LKR', result: false },
    { scenario: 'empty paid amount', paid: '', expected: '20.00', currency: 'LKR', result: false },
  ])('$scenario ($currency: paid=$paid vs expected=$expected -> $result)', ({ paid, expected, currency, result }) => {
    expect(isExactPaidAmount(paid, expected, currency)).toBe(result)
  })
})
