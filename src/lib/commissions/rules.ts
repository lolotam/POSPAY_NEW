// The rules of the API of the commission plans (station 4.4).
//
// The engine owns the money rules: the API never decides what a plan means,
// it only asks the engine and reports the refusal with a stable code. The two
// rules of the owner that the engine does not know (Q3 and the packages of
// stage P4) are checked here, before the engine is asked.

import { NextResponse } from 'next/server'
import { resolveCommissionableLines, validateWireCommissionPlan } from '@/lib/commissions/engine'
import type { CommissionPlanWire } from '@/lib/commissions/engine'

/** The stable code of a plan body the rules refuse. */
export const COMMISSION_PLAN_INVALID = 'COMMISSION_PLAN_INVALID'

/** The answer of the validation of a plan body. */
export type PlanBodyResult =
  | { readonly ok: true; readonly plan: CommissionPlanWire }
  | { readonly ok: false; readonly reason: string }

/**
 * The threshold kinds of the tiers of a plan, so a body that asks for a
 * threshold the rules do not allow is found before the engine is asked.
 */
function thresholdKinds(plan: CommissionPlanWire): string[] {
  const steps = plan.tiers?.steps ?? []
  return steps
    .map((step) => step?.from?.kind)
    .filter((kind): kind is NonNullable<typeof kind> => typeof kind === 'string')
}

/**
 * The shape of the whole mode: one band of the revenue, from zero, in percent.
 *
 * The decision T1 keeps the tiers marginal: a band prices only the slice of
 * the sales inside it. The whole mode is the single percentage of the revenue
 * of the period that the salon offers, so it carries exactly one band, from
 * zero, measured by the amount, and its rate is a percentage. A body that
 * asks for anything else is refused before it reaches a column.
 *
 * The shape belongs to the tiers that are ON: a plan whose tiers are off
 * carries no bands, so there is nothing to shape. The database reads the
 * same way (the whole_shape_check of commission_plans and of
 * commission_plan_versions), so the API and the columns never disagree
 * about the bodies that are stored.
 *
 * @param plan The body of the plan
 * @returns True when the whole mode of the plan is the shape above
 */
function wholeTiersAreSingleBand(plan: CommissionPlanWire): boolean {
  const tiers = plan.tiers
  if (!tiers || tiers.enabled !== true || tiers.mode !== 'WHOLE') return true
  if (tiers.accumulator !== 'AMOUNT') return false

  const steps = tiers.steps ?? []
  if (steps.length !== 1) return false

  const step = steps[0]
  if (!step) return false
  if (step.from?.kind !== 'AMOUNT') return false
  if (Number(step.from.value) !== 0) return false
  return step.calc?.kind === 'PCT'
}

/**
 * Validates the body of a plan in the shape of the contract.
 *
 * The rules of the owner come first: a threshold of salary multiples is
 * refused until the payroll of 4.12 (Q3), and the package sale stays disabled
 * while the packages are a stage of their own. The engine then decides the
 * rest: the combinations of the components, the kinds of the thresholds, the
 * ascending steps and the bounds of the percentages.
 *
 * The scope of the lines (station 4.5, decision A) is decided here as well:
 * a body that carries a value which is not one of the three scopes is refused,
 * and a body that carries none is stored with services written explicitly, so
 * a head written from now on never asks the reader to guess.
 *
 * @param body The body of the plan, already parsed by the schema of the route
 * @returns The body to store, or the named reason of the refusal
 */
export function validatePlanBody(body: unknown): PlanBodyResult {
  const plan = body as CommissionPlanWire

  const commissionableLines = resolveCommissionableLines(plan)
  if (commissionableLines === null) {
    return { ok: false, reason: 'INVALID_COMMISSIONABLE_LINES' }
  }

  if (thresholdKinds(plan).includes('SALARY_MULTIPLE')) {
    return { ok: false, reason: 'SALARY_MULTIPLE_UNSUPPORTED' }
  }

  if (plan.package_sale?.enabled) {
    return { ok: false, reason: 'PACKAGE_SALE_DISABLED' }
  }

  // The whole mode of 4.4 is the single percentage of the revenue: a body
  // that asks for several bands in it is refused here, before the engine is
  // asked, so the stored body is always the shape the salon reads.
  if (!wholeTiersAreSingleBand(plan)) {
    return { ok: false, reason: 'INVALID_COMBINATION' }
  }

  try {
    const result = validateWireCommissionPlan(plan)
    if (!result.ok) return { ok: false, reason: result.code }
  } catch {
    // The engine refuses a body it cannot read with a named code; a body that
    // throws is refused as an invalid plan and never reaches a column.
    return { ok: false, reason: 'INVALID_PLAN' }
  }

  return { ok: true, plan: { ...plan, commissionableLines } }
}

/**
 * The body of a plan with its scope written explicitly, for the copy a version
 * freezes (station 4.5, decision A).
 *
 * The head of a plan written by station 4.4 carries no scope at all, and the
 * version that freezes it carries one: an absent field means services, but the
 * frozen copy is written explicitly so the posting of 4.5 never has to guess.
 * A head that carries a value which is not one of the three scopes is refused
 * instead of being frozen as services.
 *
 * @param body The body of the head, as the column holds it
 * @returns The body to freeze, or the named reason of the refusal
 */
export function freezePlanScope(body: unknown): PlanBodyResult {
  const plan = body as CommissionPlanWire

  const commissionableLines = resolveCommissionableLines(plan)
  if (commissionableLines === null) {
    return { ok: false, reason: 'INVALID_COMMISSIONABLE_LINES' }
  }

  return { ok: true, plan: { ...plan, commissionableLines } }
}

/**
 * The refusal of a plan body: 400 with the stable code of the rules and the
 * named reason of the engine.
 */
export function planInvalidResponse(reason: string): NextResponse {
  return NextResponse.json(
    {
      error: 'The plan body is not a valid commission plan',
      code: COMMISSION_PLAN_INVALID,
      reason,
    },
    { status: 400 },
  )
}

/**
 * A refusal of the API of the commissions: the stable code the screens read
 * and the message for the reader.
 */
export function commissionErrorResponse(
  code: string,
  error: string,
  status: number,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json({ error, code, ...extra }, { status })
}

/**
 * The minor units of the engine as the decimal text of the money columns:
 * the thousandth of a unit is never lost.
 *
 * @param minor The amount in minor units, a thousandth of a currency unit
 * @returns The amount as a decimal text with three decimals
 */
export function formatMinorUnits(minor: bigint): string {
  const negative = minor < BigInt(0)
  const absolute = negative ? -minor : minor
  const whole = absolute / BigInt(1000)
  const fraction = (absolute % BigInt(1000)).toString().padStart(3, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}
