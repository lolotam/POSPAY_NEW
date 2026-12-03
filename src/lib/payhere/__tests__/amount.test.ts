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
    { scenario: 'LKR differs by one minor unit', paid: '20.01', expected: '20.00', result: false },
    { scenario: 'LKR matches with trailing decimals omitted', paid: '20', expected: '20.00', result: true },
    { scenario: 'KWD differs by one minor unit', paid: '1.235', expected: '1.234', result: false },
    { scenario: 'KWD matches to 3 decimal places', paid: '1.234', expected: '1.234', result: true },
    { scenario: 'a trailing zero is the same amount', paid: '20.00', expected: '20.000', result: true },
    { scenario: 'a third decimal below the amount is a different amount', paid: '19.999', expected: '20.000', result: false },
    { scenario: 'a third decimal above the amount is a different amount', paid: '20.004', expected: '20.00', result: false },
    { scenario: 'a third decimal is not rounded away', paid: '20.001', expected: '20.00', result: false },
    { scenario: 'unparseable paid amount', paid: 'abc', expected: '20.00', result: false },
    { scenario: 'empty paid amount', paid: '', expected: '20.00', result: false },
  ])('$scenario (paid=$paid vs expected=$expected -> $result)', ({ paid, expected, result }) => {
    expect(isExactPaidAmount(paid, expected)).toBe(result)
  })
})
