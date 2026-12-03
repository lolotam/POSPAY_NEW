/**
 * The tax of a line, with the money module (owner decision 3).
 */

import {
  aggregateTaxBreakdownForCurrency,
  calculateItemTaxForCurrency,
  toTaxBreakdownJson,
  type ResolvedTaxTemplate,
} from '../tax-template'

const TWO_INCLUSIVE_TAXES: ResolvedTaxTemplate = {
  id: 'template-1',
  name: 'VAT 5% + VAT 5%',
  items: [
    { taxName: 'VAT', rate: 5, accountId: 'account-1', includedInPrice: true },
    { taxName: 'VAT2', rate: 5, accountId: 'account-2', includedInPrice: true },
  ],
}

const ONE_EXCLUSIVE_TAX: ResolvedTaxTemplate = {
  id: 'template-2',
  name: 'VAT 5%',
  items: [
    { taxName: 'VAT', rate: 5, accountId: 'account-1', includedInPrice: false },
  ],
}

describe('the inclusive taxes of a line', () => {
  it('shares the tax of two components instead of rounding them apart', () => {
    // 0.011 gross with two 5% inclusive taxes: the tax is one fil in total, not two.
    const result = calculateItemTaxForCurrency('0.011', 'KWD', TWO_INCLUSIVE_TAXES)

    expect(result.baseAmount).toBe(0.01)
    expect(result.totalTax).toBe(0.001)
    expect(result.breakdown.map((item) => item.amount)).toEqual([0.001, 0])
    expect(result.totalAmount).toBe(0.011)
  })

  it('adds up to the gross', () => {
    const result = calculateItemTaxForCurrency('10.999', 'KWD', TWO_INCLUSIVE_TAXES)

    expect(result.baseAmount + result.totalTax).toBeCloseTo(10.999, 9)
  })

  it('rounds a two-decimal currency at its own decimals', () => {
    const result = calculateItemTaxForCurrency('1.235', 'SAR', TWO_INCLUSIVE_TAXES)

    expect(result.baseAmount).toBe(1.13)
    expect(result.totalTax).toBe(0.11)
    expect(result.baseAmount + result.totalTax).toBeCloseTo(1.24, 9)
  })
})

describe('the exclusive taxes of a line', () => {
  it('adds the tax to the net, rounded once', () => {
    const result = calculateItemTaxForCurrency('10.999', 'KWD', ONE_EXCLUSIVE_TAX)

    expect(result.baseAmount).toBe(10.999)
    expect(result.totalTax).toBe(0.55)
    expect(result.totalAmount).toBe(11.549)
  })

  it('has no tax without a template', () => {
    const result = calculateItemTaxForCurrency('10.999', 'KWD', null)

    expect(result.baseAmount).toBe(10.999)
    expect(result.totalTax).toBe(0)
    expect(result.breakdown).toEqual([])
  })
})

describe('the tax breakdown of a document', () => {
  it('sums the components of every line by account', () => {
    const first = calculateItemTaxForCurrency('0.011', 'KWD', TWO_INCLUSIVE_TAXES)
    const second = calculateItemTaxForCurrency('0.011', 'KWD', TWO_INCLUSIVE_TAXES)

    const aggregated = aggregateTaxBreakdownForCurrency([first.breakdown, second.breakdown], 'KWD')

    expect(aggregated.map((item) => item.amount)).toEqual([0.002, 0])
  })

  it('is written as decimal text, so a reader gets the same value back', () => {
    const result = calculateItemTaxForCurrency('0.011', 'KWD', TWO_INCLUSIVE_TAXES)

    const json = toTaxBreakdownJson(result.breakdown)

    expect(json).toEqual([
      { taxName: 'VAT', rate: 5, amount: '0.001', accountId: 'account-1', includedInPrice: true },
      { taxName: 'VAT2', rate: 5, amount: '0', accountId: 'account-2', includedInPrice: true },
    ])
  })

  it('reads an older payload that holds numbers', () => {
    const json = toTaxBreakdownJson([
      { taxName: 'VAT', rate: 5, amount: 0.001, accountId: 'account-1', includedInPrice: true },
    ])

    expect(json?.[0].amount).toBe('0.001')
    expect(Number(json?.[0].amount)).toBe(0.001)
  })
})
