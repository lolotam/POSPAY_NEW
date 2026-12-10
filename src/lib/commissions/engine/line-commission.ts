import { roundMills } from './domain';

import { computeCalcNumerator } from './commission-calc';
import type {
  CommissionLineResult,
  CommissionPricingLine,
  ServiceCommissionRule,
} from './commission-types';
import type { ResolvedCommissionPlan } from './plan-types';
import { computeTierNumerator } from './tier-evaluators';

/**
 * Computes the FOLLOW_PLAN commission from the exact base and tiers, then rounds once
 * per ADR-0005. The choice of the plan version is decided outside this function, and
 * the accumulator does not follow the age of the version.
 *
 * @param line The share, the performer share and the participation flag of the line
 * @param plan A selected plan with exact resolved bounds and no rounding
 * @param before The accumulator of the chosen type before this line
 * @param final The final accumulator for WHOLE pricing; the default keeps the engine I callers working
 * @returns The commission in minor units after a single rounding away from zero at the half
 */
export function computeFollowPlanLine(
  line: CommissionPricingLine,
  plan: ResolvedCommissionPlan,
  before: bigint,
  final: bigint = before,
): bigint {
  const one = BigInt(1);
  const tenThousand = BigInt(10000);
  const scale = plan.tiers.enabled ? (plan.tiers.thresholdScale ?? one) : one;
  const base = plan.base.enabled ? computeCalcNumerator(plan.base.calc, line) * scale : BigInt(0);
  const tiers = computeTierNumerator(line, plan.tiers, before, final);
  return roundMills(base + tiers, tenThousand * scale);
}

/**
 * Prices the line with the selected rule; an override replaces the plan, and a
 * missing plan for FOLLOW_PLAN is an error and not a zero. Every successful path
 * ends with a single rounding for the line, ZERO included, so that half a minor unit is
 * handled the same way everywhere.
 *
 * @param line The effective share, the performer share and the participation flag
 * @param rule The rule decided by the override or by the service snapshot
 * @param plan A plan selected beforehand, or null when there is none; it is only needed with FOLLOW_PLAN
 * @param before The accumulator of the chosen type before the line; it is not changed here
 * @param final The final accumulator of the period for WHOLE
 * @returns The commission in minor units, or NO_PLAN; the accumulator and the commission parts are never rounded on their own
 */
export function computeLineCommission(
  line: CommissionPricingLine,
  rule: ServiceCommissionRule,
  plan: ResolvedCommissionPlan | null,
  before: bigint,
  final: bigint = before,
): CommissionLineResult {
  if (rule.kind === 'FOLLOW_PLAN') {
    return plan === null
      ? { ok: false, code: 'NO_PLAN' }
      : { ok: true, amount: computeFollowPlanLine(line, plan, before, final) };
  }
  const zero = BigInt(0);
  const numerator = rule.kind === 'ZERO' ? zero : computeCalcNumerator(rule, line);
  return { ok: true, amount: roundMills(numerator, BigInt(10000)) };
}
