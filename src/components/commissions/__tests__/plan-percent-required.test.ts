/**
 * The percentage of a commission plan is required (QA, station 4.4).
 *
 * A plan that pays nothing is not a plan: the percentage of the rule is asked
 * for, and a plan without one is refused instead of being stored as a zero.
 */

import {
  buildPlanBody,
  emptyDraft,
  firstDraftError,
  validatePlanDraft,
} from '@/components/commissions/plan-body'

describe('the percentage of a commission plan', () => {
  it('is asked for: a new plan starts without one', () => {
    expect(emptyDraft().percent).toBe('')
  })

  it('is refused when it is not there', () => {
    const errors = validatePlanDraft(emptyDraft())

    expect(errors.percent).toBe('percentRequired')
    expect(firstDraftError(errors)).toBe('percentRequired')
  })

  it('is never written as a silent zero', () => {
    const body = buildPlanBody({ ...emptyDraft(), kind: 'PER_ITEM_PCT', percent: '' })

    // The body carries no percentage at all: the API refuses it, and it never
    // becomes a plan that pays nothing.
    expect(body.base).toEqual({ enabled: true, calc: { kind: 'PCT' } })
  })

  it('is written as the basis points of the percentage the person typed', () => {
    const body = buildPlanBody({ ...emptyDraft(), kind: 'PER_ITEM_PCT', percent: '12.5' })

    expect(body.base).toEqual({ enabled: true, calc: { kind: 'PCT', bps: 1250 } })
  })
})
