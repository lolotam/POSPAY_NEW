import {
  buildPlanBody,
  draftFromBody,
  emptyDraft,
  planDraftEquals,
  type PlanBodyDraft,
  type WirePlanBody,
} from '@/components/commissions/plan-body'

function storedBody(lines?: unknown): WirePlanBody {
  const body: Record<string, unknown> = {
    base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
  }
  if (lines !== undefined) body.commissionableLines = lines
  return body as unknown as WirePlanBody
}

describe('the commissionable lines of the plan builder (station 4.5, decision A)', () => {
  it('starts a new plan on services', () => {
    expect(emptyDraft().commissionableLines).toBe('services')
    expect(buildPlanBody(emptyDraft()).commissionableLines).toBe('services')
  })

  it('writes the scope explicitly for every kind of rule', () => {
    const kinds = ['PER_ITEM_PCT', 'REVENUE_PCT', 'FIXED', 'TIERED'] as const
    for (const kind of kinds) {
      const draft: PlanBodyDraft = {
        ...emptyDraft(),
        kind,
        percent: '10',
        amount: '2.5',
        bands: [{ from: '0', calcKind: 'PCT', value: '5' }],
        commissionableLines: 'both',
      }
      expect(buildPlanBody(draft).commissionableLines).toBe('both')
    }
  })

  it('round-trips the three scopes through the editor', () => {
    for (const lines of ['services', 'products', 'both'] as const) {
      const draft = draftFromBody(storedBody(lines))
      expect(draft.commissionableLines).toBe(lines)
      expect(buildPlanBody(draft).commissionableLines).toBe(lines)
    }
  })

  it('opens a stored body of 4.4, which carries no scope, on services', () => {
    expect(draftFromBody(storedBody()).commissionableLines).toBe('services')
    expect(draftFromBody(undefined).commissionableLines).toBe('services')
  })

  it('reads a stored scope that is not one of the three as services', () => {
    expect(draftFromBody(storedBody('gift_cards')).commissionableLines).toBe('services')
    expect(draftFromBody(storedBody(null)).commissionableLines).toBe('services')
  })

  it('sees a change of the scope as an edit of the rule', () => {
    const opened = draftFromBody(storedBody('services'))
    expect(planDraftEquals(opened, draftFromBody(storedBody('services')))).toBe(true)
    expect(planDraftEquals(opened, draftFromBody(storedBody('products')))).toBe(false)
  })

  it('keeps the scope when the kind of the rule changes', () => {
    const draft: PlanBodyDraft = {
      ...draftFromBody(storedBody('products')),
      kind: 'REVENUE_PCT',
      percent: '20',
    }
    expect(buildPlanBody(draft).commissionableLines).toBe('products')
  })
})
