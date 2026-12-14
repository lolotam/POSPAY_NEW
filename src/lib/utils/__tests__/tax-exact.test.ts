import * as tax from '../tax-template'

const included = { taxComponentId: 'a', taxName: 'VAT', rate: 5, includedInPrice: true, accountId: null }
const exclusive = { ...included, taxComponentId: 'b', includedInPrice: false }
const template = { id: 'mixed', name: 'Mixed', items: [included, exclusive] }

it('keeps the numeric contract of existing callers', () => {
  const result = tax.calculateItemTaxForCurrency('1.050', 'KWD', template)
  expect(result).toMatchObject({ baseAmount: 1, totalTax: 0.1, totalAmount: 1.1 })
  expect(result.breakdown.map(component => component.amount)).toEqual([0.05, 0.05])
  expect(tax.aggregateTaxBreakdownForCurrency([result.breakdown], 'KWD').map(row => row.amount)).toEqual([0.05, 0.05])
})

it('returns exact text for mixed line taxes and aggregates independently by inclusion', () => {
  const result = Reflect.apply(tax.calculateItemTaxForCurrency, undefined, ['1.050', 'KWD', template, false, 'exact'])
  expect(result).toMatchObject({
    baseAmount: '1.000', totalTax: '0.100', exclusiveTax: '0.050', totalAmount: '1.100',
    breakdown: [{ ...included, amount: '0.050' }, { ...exclusive, amount: '0.050' }],
  })
  const totals = Reflect.apply(tax.aggregateTaxBreakdownForCurrency, undefined,
    [[result.breakdown, result.breakdown], 'KWD', 'exact'])
  expect(totals).toMatchObject([{ includedInPrice: true, amount: '0.100' }, { includedInPrice: false, amount: '0.100' }])
})

it.each([
  ['KWD', '0.010', false, '0.001', '0.011'],
  ['AED', '0.10', false, '0.01', '0.11'],
  ['KWD', '0.000', false, '0.000', '0.000'],
  ['KWD', '1.000', true, '0.000', '1.000'],
] as const)('rounds %s %s half-up and preserves exemption %s', (currency, amount, exempt, totalTax, totalAmount) => {
  const line = Reflect.apply(tax.calculateItemTaxForCurrency, undefined,
    [amount, currency, { ...template, items: [exclusive] }, exempt, 'exact'])
  expect(line).toMatchObject({ baseAmount: amount, totalTax, exclusiveTax: totalTax, totalAmount })
})
