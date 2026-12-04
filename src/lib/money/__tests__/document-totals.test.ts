/** @jest-environment node */

/**
 * The totals of a document: its lines, its taxes, its discounts and the total they
 * add up to (FR-012, FR-013, SC-003).
 *
 * The document total is the production one. `recalculateDocumentTax` is the shared
 * path that sales, purchases, work orders, insurance estimates and restaurant orders
 * use, so the scenarios below are the ones the product actually runs on, and the
 * helpers the POS client and the sale route use for the same arithmetic.
 */

import { addMoney, allocate, mulMoney, percentOf, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { computePosTotal, computeWeightedLinePrice } from '@/lib/pos/cart-money'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'

type RawTaxTemplate = {
  id: string
  name: string
  items: Array<{
    taxName: string
    rate: string
    accountId: string | null
    includedInPrice: boolean
  }>
}

const EXCLUSIVE_VAT: RawTaxTemplate = {
  id: 'template-exclusive',
  name: 'VAT 5%',
  items: [{ taxName: 'VAT', rate: '5', accountId: 'account-vat', includedInPrice: false }],
}

const INCLUSIVE_VAT: RawTaxTemplate = {
  id: 'template-inclusive',
  name: 'VAT 5% included',
  items: [{ taxName: 'VAT', rate: '5', accountId: 'account-vat', includedInPrice: true }],
}

const MIXED_TEMPLATE: RawTaxTemplate = {
  id: 'template-mixed',
  name: 'VAT 5% included and 5% added',
  items: [
    { taxName: 'VAT', rate: '5', accountId: 'account-vat', includedInPrice: true },
    { taxName: 'Surcharge', rate: '5', accountId: 'account-surcharge', includedInPrice: false },
  ],
}

const TWO_EXCLUSIVE_TAXES: RawTaxTemplate = {
  id: 'template-two-exclusive',
  name: 'VAT 5% and municipal 2%',
  items: [
    { taxName: 'VAT', rate: '5', accountId: 'account-vat', includedInPrice: false },
    { taxName: 'Municipal', rate: '2', accountId: 'account-municipal', includedInPrice: false },
  ],
}

const TWO_EQUAL_EXCLUSIVE_TAXES: RawTaxTemplate = {
  id: 'template-two-equal-exclusive',
  name: 'VAT 5% and municipal 5%',
  items: [
    { taxName: 'VAT', rate: '5', accountId: 'account-vat', includedInPrice: false },
    { taxName: 'Municipal', rate: '5', accountId: 'account-municipal', includedInPrice: false },
  ],
}

/**
 * The database the document calculator reads: the currency of the tenant and the
 * default tax template of the tenant. A document without a template has no tax.
 */
function documentDb(currency: string, template: RawTaxTemplate | null) {
  return {
    query: {
      tenants: {
        findFirst: jest.fn().mockResolvedValue({ currency }),
      },
      accountingSettings: {
        findFirst: jest.fn().mockResolvedValue(
          template ? { defaultTaxTemplateId: template.id, defaultPurchaseTaxTemplateId: null } : null,
        ),
      },
      taxTemplates: {
        findFirst: jest.fn().mockResolvedValue(template ? { ...template, isActive: true } : null),
        findMany: jest.fn().mockResolvedValue([]),
      },
    },
    select: jest.fn().mockReturnValue({
      from: jest.fn().mockReturnValue({
        where: jest.fn().mockResolvedValue([]),
      }),
    }),
  }
}

const THREE_FIL_LINES = [
  { itemId: null, lineTotal: '0.005' },
  { itemId: null, lineTotal: '1.235' },
  { itemId: null, lineTotal: '10.999' },
]

describe('the lines of a document', () => {
  it('sums the lines to the subtotal the document is stored with', async () => {
    const result = await recalculateDocumentTax(documentDb('KWD', null), 'tenant-1', THREE_FIL_LINES, {
      type: 'sales',
    })

    expect(result.currency).toBe('KWD')
    expect(result.subtotal).toBe(12.239)
    expect(result.totalTax).toBe(0)
    expect(result.total).toBe(12.239)
  })

  it('makes the document total the sum of the stored lines and the exclusive tax', async () => {
    const result = await recalculateDocumentTax(
      documentDb('KWD', EXCLUSIVE_VAT),
      'tenant-1',
      THREE_FIL_LINES,
      { type: 'sales' },
    )

    // 0.005 + 1.235 + 10.999 = 12.239, and each line carries its own 5 % tax.
    expect(result.subtotal).toBe(12.239)
    expect(result.exclusiveTax).toBe(0.612)
    expect(result.totalTax).toBe(0.612)
    expect(result.total).toBe(12.851)

    const lineTotals = result.perItemTax.map((line) => line.totalAmount)
    expect(lineTotals).toEqual([0.005, 1.297, 11.549])
    expect(sumMoney(lineTotals.map(String), 'KWD')).toBe('12.851')
  })

  it('keeps every fil of a wide document total', () => {
    // Two totals that both fit numeric(16,3) and that are one fil apart.
    const wide = computePosTotal('9999999999999.999', [], 'KWD')
    const wideByAFil = computePosTotal('9999999999999.998', [], 'KWD')

    // The totals reach the money column as decimal text, so not one digit is lost on
    // the way. A float would collapse the two into the same number and the money
    // module would refuse it, because it is no longer exact.
    expect(toDbAmount(wide, 'KWD', { integerDigits: 13 })).toBe('9999999999999.999')
    expect(toDbAmount(wideByAFil, 'KWD', { integerDigits: 13 })).toBe('9999999999999.998')
    expect(subMoney(wide, wideByAFil, 'KWD')).toBe('0.001')
  })

  it('keeps every fil of a wide document total through the document calculator', async () => {
    const wide = await recalculateDocumentTax(
      documentDb('KWD', null),
      'tenant-1',
      [{ itemId: null, lineTotal: '98765432109.876' }],
      { type: 'sales' },
    )
    const wideByAFil = await recalculateDocumentTax(
      documentDb('KWD', null),
      'tenant-1',
      [{ itemId: null, lineTotal: '98765432109.875' }],
      { type: 'sales' },
    )

    // Both totals fit numeric(14,3) and they reach the column with every digit.
    expect(toDbAmount(wide.subtotal, 'KWD', { integerDigits: 11 })).toBe('98765432109.876')
    expect(toDbAmount(wideByAFil.subtotal, 'KWD', { integerDigits: 11 })).toBe('98765432109.875')
    expect(subMoney(wide.subtotal, wideByAFil.subtotal, 'KWD')).toBe('0.001')
  })

  it('adds the lines of a wide document to the fil', async () => {
    const result = await recalculateDocumentTax(
      documentDb('KWD', null),
      'tenant-1',
      [
        { itemId: null, lineTotal: '98765432109.876' },
        { itemId: null, lineTotal: '0.005' },
      ],
      { type: 'sales' },
    )

    // 98,765,432,109.876 + 0.005 is 98,765,432,109.881. Added as floats the two
    // lines give 98,765,432,109.88101, so the sum is exact only when it is decimal.
    expect(result.subtotal).toBe(98765432109.881)
    expect(result.total).toBe(98765432109.881)
  })
})

describe('the taxes of a document', () => {
  it('leaves an inclusive tax inside the line and does not add it to the total again', async () => {
    const result = await recalculateDocumentTax(
      documentDb('KWD', INCLUSIVE_VAT),
      'tenant-1',
      [{ itemId: null, lineTotal: '10.999' }],
      { type: 'sales' },
    )

    expect(result.perItemTax[0].baseAmount).toBe(10.475)
    expect(result.totalTax).toBe(0.524)
    expect(result.exclusiveTax).toBe(0)
    expect(result.total).toBe(10.999)
  })

  it('adds only the exclusive tax of a mixed template to the total', async () => {
    const result = await recalculateDocumentTax(
      documentDb('KWD', MIXED_TEMPLATE),
      'tenant-1',
      [{ itemId: null, lineTotal: '10.999' }],
      { type: 'sales' },
    )

    // The inclusive 5 % is taken out of the price; the exclusive 5 % is added on top.
    expect(result.perItemTax[0].baseAmount).toBe(10.475)
    expect(result.totalTax).toBe(1.048)
    expect(result.exclusiveTax).toBe(0.524)
    expect(result.total).toBe(11.523)
  })

  it('rounds each of several exclusive taxes on its own, not their sum', async () => {
    const result = await recalculateDocumentTax(
      documentDb('KWD', TWO_EQUAL_EXCLUSIVE_TAXES),
      'tenant-1',
      [{ itemId: null, lineTotal: '0.050' }],
      { type: 'sales' },
    )

    // Each 5 % of 0.050 is 0.0025 and is rounded on its own: 0.003 and 0.003.
    // Their sum rounded once would be 0.005, so the two ways of rounding the same
    // taxes are told apart here.
    expect(result.taxBreakdown?.map((item) => item.amount)).toEqual([0.003, 0.003])
    expect(result.totalTax).toBe(0.006)
    expect(result.exclusiveTax).toBe(0.006)
    expect(result.total).toBe(0.056)
  })

  it('adds the exclusive taxes of a wide line and rounds each of them once', async () => {
    const result = await recalculateDocumentTax(
      documentDb('KWD', TWO_EXCLUSIVE_TAXES),
      'tenant-1',
      [{ itemId: null, lineTotal: '10.999' }],
      { type: 'sales' },
    )

    // 5 % of 10.999 is 0.54995 and 2 % is 0.21998: each is rounded on its own.
    expect(result.totalTax).toBe(0.77)
    expect(result.total).toBe(11.769)
  })

  it('drops the tax of a line that is worth less than a fil of tax', async () => {
    const result = await recalculateDocumentTax(
      documentDb('KWD', EXCLUSIVE_VAT),
      'tenant-1',
      [{ itemId: null, lineTotal: '0.005' }],
      { type: 'sales' },
    )

    // 5 % of 0.005 is 0.00025, which is half a fil and rounds away.
    expect(result.totalTax).toBe(0)
    expect(result.total).toBe(0.005)
  })

  it('adds the exclusive tax of a cart to the payable total and leaves the inclusive tax out', () => {
    const total = computePosTotal(
      '12.239',
      [
        { amount: '0.524', includedInPrice: true },
        { amount: '0.550', includedInPrice: false },
      ],
      'KWD',
    )

    expect(total).toBe('12.789')
  })
})

describe('the discounts of a document', () => {
  it('rounds a percentage discount on a line once', () => {
    // 10 % of 10.999 is 1.0999, which is a whole fil and a half.
    const discount = percentOf('10.999', 10, 'KWD')

    expect(discount).toBe('1.100')
    expect(subMoney('10.999', discount, 'KWD')).toBe('9.899')
  })

  it('takes a fixed discount from the line as it is', () => {
    expect(subMoney('10.999', '0.005', 'KWD')).toBe('10.994')
    expect(subMoney('10.999', '1.100', 'KWD')).toBe('9.899')
  })

  it('shares a document discount across the lines so the parts sum to the whole', async () => {
    const document = await recalculateDocumentTax(
      documentDb('KWD', null),
      'tenant-1',
      [
        { itemId: null, lineTotal: '1.000' },
        { itemId: null, lineTotal: '1.000' },
        { itemId: null, lineTotal: '1.000' },
      ],
      { type: 'sales' },
    )

    // The discount of the document is shared over its three equal lines.
    const parts = allocate(
      '1.000',
      document.perItemTax.map((line) => String(line.totalAmount)),
      'KWD',
    )

    // The largest remainder gives the extra fil to the first line, and the parts add
    // up to the whole: rounding each share on its own would lose that fil.
    expect(parts).toEqual(['0.334', '0.333', '0.333'])
    expect(sumMoney(parts, 'KWD')).toBe('1.000')
  })
})

describe('the decimals of a two-decimal currency', () => {
  it('rounds every line of a document to the two decimals of the currency', async () => {
    const result = await recalculateDocumentTax(documentDb('SAR', null), 'tenant-1', THREE_FIL_LINES, {
      type: 'sales',
    })

    // 0.005 becomes 0.01, 1.235 becomes 1.24 and 10.999 becomes 11.00.
    expect(result.subtotal).toBe(12.25)
    expect(result.total).toBe(12.25)
  })

  it('stores a two-decimal amount with a zero third decimal', () => {
    expect(toDbAmount('1.235', 'SAR', { integerDigits: 11 })).toBe('1.240')
    expect(toDbAmount('0.005', 'SAR', { integerDigits: 11 })).toBe('0.010')
  })
})

describe('a unit price below a fil', () => {
  it('multiplies the price before it rounds, once, at the decimals of the currency', () => {
    // 1.235 for half a unit is 0.6175: it is rounded once, not twice.
    expect(computeWeightedLinePrice('1.235', 0.5, 'KWD')).toBe('0.618')
    expect(computeWeightedLinePrice('1.235', 0.5, 'SAR')).toBe('0.62')
  })

  it('multiplies a quantity before it rounds, once, at the decimals of the currency', () => {
    expect(mulMoney('0.005', 3, 'KWD')).toBe('0.015')
    expect(mulMoney('0.005', 3, 'SAR')).toBe('0.02')
    expect(addMoney('0.015', '0.000', 'KWD')).toBe('0.015')
  })
})
