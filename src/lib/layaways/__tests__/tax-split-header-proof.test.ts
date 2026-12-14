import { planLayawayLineTax, type LayawayTaxBreakdown } from '../tax-split'

const INSIDE: LayawayTaxBreakdown = {
  taxName: 'VAT (inside)',
  rate: 10,
  amount: '1.000',
  includedInPrice: true,
}
const ADDED: LayawayTaxBreakdown = {
  taxName: 'VAT',
  rate: 10,
  amount: '1.000',
  includedInPrice: false,
}

describe('planLayawayLineTax: the header is proven against the lines', () => {
  // Review round 5 (Codex, P1-a): lines that add up to the TOTAL hold the
  // prices with the tax inside them, so a tax ADDED on top of a price can
  // never be part of them. A header that says so contradicts itself.
  it('refuses lines that add up to the total when the contract adds a tax on top', () => {
    const plan = planLayawayLineTax({
      lines: [
        { total: '11.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [INSIDE] },
        { total: '10.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [ADDED] },
      ],
      subtotal: '19.000',
      taxAmount: '2.000',
      total: '21.000',
      taxBreakdown: [INSIDE, ADDED],
      currency: 'KWD',
    })

    expect(plan.ok).toBe(false)
  })

  it('accepts lines that add up to the total when every tax is inside the prices', () => {
    const plan = planLayawayLineTax({
      lines: [
        { total: '11.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [INSIDE] },
        { total: '11.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [INSIDE] },
      ],
      subtotal: '20.000',
      taxAmount: '2.000',
      total: '22.000',
      taxBreakdown: [{ ...INSIDE, amount: '2.000' }],
      currency: 'KWD',
    })

    expect(plan.ok).toBe(true)
  })
})

describe('planLayawayLineTax: round 6 of the header proof', () => {
  it('refuses lines that add up to the total when a line adds a tax on top and the header has no breakdown', () => {
    const plan = planLayawayLineTax({
      lines: [
        { total: '11.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [INSIDE] },
        { total: '10.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [ADDED] },
      ],
      subtotal: '19.000',
      taxAmount: '2.000',
      total: '21.000',
      taxBreakdown: null,
      currency: 'KWD',
    })

    expect(plan.ok).toBe(false)
  })

  it('accepts lines that add up to the total when the tax added on top is 0.000', () => {
    const zeroAdded = { ...ADDED, amount: '0.000' }
    const plan = planLayawayLineTax({
      lines: [
        { total: '11.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [INSIDE, zeroAdded] },
        { total: '11.000', taxAmount: '1.000', taxRate: '10', taxBreakdown: [INSIDE] },
      ],
      subtotal: '20.000',
      taxAmount: '2.000',
      total: '22.000',
      taxBreakdown: [{ ...INSIDE, amount: '2.000' }, zeroAdded],
      currency: 'KWD',
    })

    expect(plan.ok).toBe(true)
  })
})
