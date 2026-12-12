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

const MIXED_TEMPLATE: ResolvedTaxTemplate = {
  id: 'template-3',
  name: 'VAT 5% included and 5% added',
  items: [
    { taxName: 'VAT', rate: 5, accountId: 'account-1', includedInPrice: true },
    { taxName: 'Surcharge', rate: 5, accountId: 'account-2', includedInPrice: false },
  ],
}

const THREE_TAXES: ResolvedTaxTemplate = {
  id: 'template-4',
  name: 'Two included taxes and one added tax',
  items: [
    { taxName: 'VAT', rate: 5, accountId: 'account-1', includedInPrice: true },
    { taxName: 'VAT2', rate: 5, accountId: 'account-2', includedInPrice: true },
    { taxName: 'Municipal', rate: 2, accountId: 'account-3', includedInPrice: false },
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

describe('a template that mixes an included tax and an added tax', () => {
  it('takes the included tax out of the price and adds the other one on top', () => {
    const result = calculateItemTaxForCurrency('10.999', 'KWD', MIXED_TEMPLATE)

    // The included 5 % is taken out of 10.999: the net is 10.475 and the tax 0.524.
    expect(result.baseAmount).toBe(10.475)
    // The added 5 % is 5 % of the net: 0.524.
    expect(result.totalTax).toBe(1.048)
    expect(result.totalAmount).toBe(11.523)
    expect(result.breakdown.map((item) => item.amount)).toEqual([0.524, 0.524])
    expect(result.breakdown.map((item) => item.includedInPrice)).toEqual([true, false])
  })

  it('rounds a mixed template at the decimals of a two-decimal currency', () => {
    const result = calculateItemTaxForCurrency('1.235', 'SAR', MIXED_TEMPLATE)

    // 1.235 is 1.24 in a two-decimal currency: the included 5 % leaves 1.18 and the
    // added 5 % is 0.06.
    expect(result.baseAmount).toBe(1.18)
    expect(result.totalTax).toBe(0.12)
    expect(result.totalAmount).toBe(1.3)
  })
})

describe('several taxes on one line', () => {
  it('shares the included taxes and adds the other one once', () => {
    const result = calculateItemTaxForCurrency('10.999', 'KWD', THREE_TAXES)

    // The two included 5 % taxes share one total: the net is 9.999 and the tax 1.000.
    expect(result.baseAmount).toBe(9.999)
    expect(result.breakdown.map((item) => item.amount)).toEqual([0.5, 0.5, 0.2])
    // The added 2 % is 2 % of the net: 0.200.
    expect(result.totalTax).toBe(1.2)
    expect(result.totalAmount).toBe(11.199)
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

describe('the stable id of a component', () => {
  // PM decision: every amount is keyed by the id of its row in
  // tax_template_items. Two components may share a taxName.
  const ID_INCLUDED = 'aaaa1111-1111-4111-8111-000000000001'
  const ID_EXCLUDED = 'aaaa1111-1111-4111-8111-000000000002'

  const TWO_VAT: ResolvedTaxTemplate = {
    id: 'template-5',
    name: 'VAT 10% included and VAT 5% added',
    items: [
      { taxComponentId: ID_INCLUDED, taxName: 'VAT', rate: 10, accountId: null, includedInPrice: true },
      { taxComponentId: ID_EXCLUDED, taxName: 'VAT', rate: 5, accountId: null, includedInPrice: false },
    ],
  }

  it('carries the id of every component into the breakdown', () => {
    const result = calculateItemTaxForCurrency('110.000', 'KWD', TWO_VAT)

    expect(result.breakdown.map((item) => item.taxComponentId)).toEqual([ID_INCLUDED, ID_EXCLUDED])
  })

  it('keeps the id in the stored JSONB and writes none for a legacy component', () => {
    const json = toTaxBreakdownJson(calculateItemTaxForCurrency('110.000', 'KWD', TWO_VAT).breakdown)
    expect(json?.map((item) => item.taxComponentId)).toEqual([ID_INCLUDED, ID_EXCLUDED])

    const legacy = toTaxBreakdownJson(calculateItemTaxForCurrency('10.999', 'KWD', MIXED_TEMPLATE).breakdown)
    expect(legacy?.every((item) => !('taxComponentId' in item))).toBe(true)
  })

  it('writes no id on the aggregate of a document and keeps it on the line', () => {
    // The aggregate sums components of several lines into one entry per
    // account: an entry has no component of its own, so it carries no id.
    const line = calculateItemTaxForCurrency('110.000', 'KWD', TWO_VAT)
    const aggregated = aggregateTaxBreakdownForCurrency([line.breakdown], 'KWD')

    expect(aggregated.every((item) => !('taxComponentId' in item))).toBe(true)
    expect(line.breakdown.map((item) => item.taxComponentId)).toEqual([ID_INCLUDED, ID_EXCLUDED])
  })
})
