import { computeCalcNumerator } from './commission-calc';
import type { AmountTierStep, CommissionPricingLine } from './commission-types';
import { computeMarginalTierNumerator, findActiveTierStep } from './marginal-tiers';
import type { ResolvedCommissionPlan } from './plan-types';

function reachedNumerator(
  line: CommissionPricingLine,
  steps: readonly AmountTierStep[],
  x: bigint,
): bigint {
  const zero = BigInt(0);
  const active = findActiveTierStep(steps, x);
  return active === undefined ? zero : computeCalcNumerator(active.calc, line);
}

const evaluators = {
  AMOUNT: {
    MARGINAL: computeMarginalTierNumerator,
    WHOLE: reachedNumerator,
  },
  SESSIONS: {
    MARGINAL: reachedNumerator,
    WHOLE: reachedNumerator,
  },
};

/**
 * Computes the exact tier part with the strategies; sessions are not divided and
 * WHOLE reads the end of the period. Reusing MARGINAL from engine I keeps the rule
 * for touching a FIXED tier and the end bound of the line identical.
 *
 * @param line The share of the line and the performer share
 * @param tiers The resolved tiers or a disabled component
 * @param before The accumulator of the chosen type before the line in its own unit
 * @param final The accumulator of the chosen type at the end of the period in its own unit
 * @returns The numerator over the denominator 10000 multiplied by the threshold scale, without rounding
 */
export function computeTierNumerator(
  line: CommissionPricingLine,
  tiers: ResolvedCommissionPlan['tiers'],
  before: bigint,
  final: bigint,
): bigint {
  const one = BigInt(1);
  if (!tiers.enabled) return BigInt(0);
  const scale = tiers.thresholdScale ?? one;
  const scaledLine = { ...line, netShare: line.netShare * scale };
  const scaledSteps = tiers.steps.map((step) => ({
    ...step,
    calc: { ...step.calc, value: step.calc.value * (step.calc.kind === 'FIXED' ? scale : one) },
  }));
  const x = (tiers.mode === 'WHOLE' ? final : before) * scale;
  return evaluators[tiers.accumulator][tiers.mode](scaledLine, scaledSteps, x);
}
