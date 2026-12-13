/**
 * The totals of the work order the screen shows (review round 2, P2-7).
 *
 * A part that comes from a converted insurance estimate carries the approved
 * amount: a part of three pieces at 0.411 is 1.234 and not 1.233. The screen
 * used to multiply the price and the quantity again, so it showed 1.233 while
 * the work order carried 1.234. The total of the work order is the subtotal
 * and the tax that is not in the price, the way the route computes it.
 */

import { mulMoney } from '@/lib/money'
import { workOrderScreenTotals } from '@/lib/work-orders/screen-totals'
import type { ResolvedTaxTemplate } from '@/lib/utils/tax-template'

/** The template of the company: a 5% value added tax that is not in the price. */
const TEMPLATE: ResolvedTaxTemplate = {
  id: 'tt-vat',
  name: 'VAT 5%',
  items: [
    {
      taxComponentId: 'ttc-1',
      taxName: 'VAT',
      rate: 5,
      accountId: null,
      includedInPrice: false,
    },
  ],
}

const templates = new Map<string, ResolvedTaxTemplate>([[TEMPLATE.id, TEMPLATE]])

describe('the totals of the work order the screen shows', () => {
  it('keeps the total the server stored for a part that was not edited', () => {
    const totals = workOrderScreenTotals({
      services: [],
      parts: [
        {
          quantity: 3,
          unitPrice: 0.411,
          // The approved amount of the converted estimate.
          total: '1.234',
        },
      ],
      currency: 'KWD',
      templates,
      defaultTemplate: TEMPLATE,
    })

    // The price times the quantity is 1.233 and not the amount of the line:
    // the screen used to multiply again, so it showed 1.233 while the work
    // order carried 1.234.
    expect(mulMoney(0.411, 3, 'KWD')).toBe('1.233')
    expect(totals.partsTotal).toBe('1.234')
    expect(totals.subtotal).toBe('1.234')
  })

  it('prices a part that was edited again', () => {
    const totals = workOrderScreenTotals({
      services: [],
      parts: [
        {
          quantity: 3,
          unitPrice: 0.411,
          total: '1.234',
          isDirty: true,
        },
      ],
      currency: 'KWD',
      templates,
      defaultTemplate: TEMPLATE,
    })

    expect(totals.partsTotal).toBe('1.233')
  })

  it('keeps a saved discount when repricing an edited part with its own template', () => {
    const itemTemplate = { ...TEMPLATE, id: 'tt-item', items: [{ ...TEMPLATE.items[0], rate: 10 }] }
    const totals = workOrderScreenTotals({
      services: [],
      parts: [{ quantity: 2, unitPrice: 1, total: '0.800', discount: '0.200', isDirty: true, taxTemplateId: itemTemplate.id }],
      currency: 'KWD',
      templates: new Map([[itemTemplate.id, itemTemplate]]),
      defaultTemplate: TEMPLATE,
    })
    expect(totals.partsTotal).toBe('1.800')
    expect(totals.tax).toBe('0.180')
    expect(totals.total).toBe('1.980')
  })

  it('adds the tax that is not in the price to the total', () => {
    const totals = workOrderScreenTotals({
      services: [{ hours: 1, rate: 2, amount: '2.000' }],
      parts: [{ quantity: 3, unitPrice: 0.411, total: '1.234' }],
      currency: 'KWD',
      templates,
      defaultTemplate: TEMPLATE,
    })

    // The tax of the part is 5% of 1.234 and the tax of the labour is 5% of
    // 2.000.
    expect(totals.tax).toBe('0.162')
    expect(totals.exclusiveTax).toBe('0.162')
    expect(totals.subtotal).toBe('3.234')
    expect(totals.total).toBe('3.396')
  })

  it('carries no tax when the company has no template', () => {
    const totals = workOrderScreenTotals({
      services: [{ hours: 1, rate: 2, amount: '2.000' }],
      parts: [{ quantity: 3, unitPrice: 0.411, total: '1.234' }],
      currency: 'KWD',
    })

    expect(totals.tax).toBe('0.000')
    expect(totals.total).toBe('3.234')
  })
})
