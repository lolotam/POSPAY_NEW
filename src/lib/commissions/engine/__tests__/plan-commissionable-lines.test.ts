import { validateCommissionPlan } from '../plan-validation';
import {
  COMMISSIONABLE_LINES_VALUES,
  isCommissionableLines,
  resolveCommissionableLines,
  toEngineCommissionPlan,
  validateWireCommissionPlan,
} from '../plan-wire';

function body(lines?: unknown) {
  const plan: Record<string, unknown> = {
    base: { enabled: true, calc: { kind: 'PCT', bps: 1500 } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
  }
  if (lines !== undefined) plan.commissionableLines = lines
  return plan
}

describe('the commissionable lines of a plan (station 4.5, decision A)', () => {
  it('offers exactly the three scopes of the decision', () => {
    expect(COMMISSIONABLE_LINES_VALUES).toEqual(['services', 'products', 'both'])
    for (const value of COMMISSIONABLE_LINES_VALUES) {
      expect(isCommissionableLines(value)).toBe(true)
    }
  })

  it('reads an absent scope as services', () => {
    expect(resolveCommissionableLines(body())).toBe('services')
    expect(resolveCommissionableLines({ commissionableLines: undefined })).toBe('services')
    expect(validateWireCommissionPlan(body() as never)).toEqual({ ok: true })
  })

  it('accepts every scope of the decision', () => {
    for (const value of ['services', 'products', 'both'] as const) {
      expect(resolveCommissionableLines(body(value))).toBe(value)
      expect(validateWireCommissionPlan(body(value) as never)).toEqual({ ok: true })
    }
  })

  it('refuses an explicit null and every value that is not a scope', () => {
    const refused = [null, 'Services', 'SERVICES', 'gift_cards', '', 1, true, ['services'], { kind: 'services' }]
    for (const value of refused) {
      expect(resolveCommissionableLines(body(value))).toBeNull()
      expect(validateWireCommissionPlan(body(value) as never)).toEqual({
        ok: false,
        code: 'INVALID_COMMISSIONABLE_LINES',
      })
    }
  })

  it('keeps the engine representation free of the scope', () => {
    const translated = toEngineCommissionPlan(body('both') as never) as Record<string, unknown>
    expect(translated).toEqual(toEngineCommissionPlan(body() as never))
    expect(Object.keys(translated).sort()).toEqual(['base', 'packageSale', 'tiers'])
    expect(Object.keys(translated.tiers as Record<string, unknown>)).not.toContain(
      'commissionableLines',
    )
  })

  it('still refuses an invalid body with the code of the engine', () => {
    const invalid = {
      base: { enabled: true, calc: { kind: 'PCT', bps: 10001 } },
      tiers: { enabled: false },
      package_sale: { enabled: false },
      commissionableLines: 'both',
    }
    expect(validateWireCommissionPlan(invalid as never)).toEqual({ ok: false, code: 'INVALID_CALC' })
    expect(validateWireCommissionPlan(invalid as never)).toEqual(
      validateCommissionPlan(toEngineCommissionPlan(invalid as never)),
    )
  })
})
