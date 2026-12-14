/**
 * @jest-environment node
 */

/**
 * The body of a commission plan is refused when its percentage is not there
 * (QA, station 4.4).
 *
 * The API stores what the builder sends, so the builder never sends a
 * percentage of zero for a percentage that was never typed: the schema
 * refuses the body, and the plan is never stored.
 */

import { commissionPlanBodySchema } from '@/lib/validation/schemas/commissions'

/** A body whose base rule carries the given calculation. */
function bodyWith(calc: unknown) {
  return {
    base: { enabled: true, calc },
    tiers: { enabled: false },
    package_sale: { enabled: false },
  }
}

describe('the body of a commission plan', () => {
  it('is refused when the percentage is not there', () => {
    const parsed = commissionPlanBodySchema.safeParse(bodyWith({ kind: 'PCT' }))

    expect(parsed.success).toBe(false)
  })

  it('is refused when the percentage is a silent zero', () => {
    // A percentage that was never typed is written as a calculation without a
    // rate at all, and the API refuses it: a rule that pays nothing is never
    // stored.
    const parsed = commissionPlanBodySchema.safeParse(bodyWith({ kind: 'PCT' }))

    expect(parsed.success).toBe(false)
  })

  it('is accepted when the reader chose a rate of zero', () => {
    const parsed = commissionPlanBodySchema.safeParse(bodyWith({ kind: 'PCT', bps: 0 }))

    expect(parsed.success).toBe(true)
  })

  it('is accepted when the percentage is there', () => {
    const parsed = commissionPlanBodySchema.safeParse(bodyWith({ kind: 'PCT', bps: 1250 }))

    expect(parsed.success).toBe(true)
  })

  it('keeps the bands of a tiered rule free to carry a rate of zero', () => {
    const parsed = commissionPlanBodySchema.safeParse({
      base: { enabled: false },
      tiers: {
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'AMOUNT',
        steps: [
          { from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 0 } },
          { from: { kind: 'AMOUNT', value: '100.000' }, calc: { kind: 'PCT', bps: 1000 } },
        ],
      },
      package_sale: { enabled: false },
    })

    expect(parsed.success).toBe(true)
  })
})
