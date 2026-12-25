/** @jest-environment node */

import { findInvalidMoneyInput } from '../helpers'

describe('findInvalidMoneyInput (station layaway-cash, R02/P8)', () => {
  it('accepts an absent field: only an absent property qualifies for omission', () => {
    expect(findInvalidMoneyInput({ other: 1 }, ['amount'])).toBeNull()
  })

  it('accepts a finite JSON number whose text has at most three decimals', () => {
    expect(findInvalidMoneyInput({ amount: 4 }, ['amount'])).toBeNull()
    expect(findInvalidMoneyInput({ amount: 1.5 }, ['amount'])).toBeNull()
    expect(findInvalidMoneyInput({ amount: 1.234 }, ['amount'])).toBeNull()
    expect(findInvalidMoneyInput({ amount: 0 }, ['amount'])).toBeNull()
  })

  it('accepts a decimal string of that shape', () => {
    expect(findInvalidMoneyInput({ amount: '10' }, ['amount'])).toBeNull()
    expect(findInvalidMoneyInput({ amount: '10.5' }, ['amount'])).toBeNull()
    expect(findInvalidMoneyInput({ amount: '4.000' }, ['amount'])).toBeNull()
  })

  it('refuses more precision than the money columns hold instead of rounding it', () => {
    expect(findInvalidMoneyInput({ amount: 1.2345 }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: '1.2345' }, ['amount'])).toBe('amount')
  })

  it('refuses exponent notation, a non-finite number and a float that carries noise', () => {
    expect(findInvalidMoneyInput({ amount: '1e5' }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: 1e21 }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: Number.NaN }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: Number.POSITIVE_INFINITY }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: 0.1 + 0.2 }, ['amount'])).toBe('amount')
  })

  it('refuses an explicit null, an empty string, padded text and a leading plus', () => {
    expect(findInvalidMoneyInput({ amount: null }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: '' }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: ' 1' }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: '1 ' }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: '+1' }, ['amount'])).toBe('amount')
  })

  it('refuses another type', () => {
    expect(findInvalidMoneyInput({ amount: true }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: {} }, ['amount'])).toBe('amount')
    expect(findInvalidMoneyInput({ amount: [] }, ['amount'])).toBe('amount')
  })

  it('walks a nested path through an array and names the field that is wrong', () => {
    const body = {
      depositAmount: '1.000',
      items: [{ unitPrice: '10.000' }, { unitPrice: '10.1234' }],
    }

    expect(findInvalidMoneyInput(body, ['depositAmount', 'items[].unitPrice'])).toBe(
      'items[].unitPrice'
    )
  })

  it('reports the first field that is wrong', () => {
    expect(
      findInvalidMoneyInput({ depositAmount: 'x', taxAmount: 'y' }, ['depositAmount', 'taxAmount'])
    ).toBe('depositAmount')
  })
})
