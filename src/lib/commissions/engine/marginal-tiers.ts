import { computeCalcNumerator } from './commission-calc';
import type { AmountTierStep, CommissionPricingLine } from './commission-types';

/**
 * Picks the last bound that does not exceed the accumulator; the definition of the
 * active tier is shared between MARGINAL, WHOLE and the sessions.
 *
 * @param steps The resolved bounds sorted ascending on the accumulator scale
 * @param x The accumulator value on the plan scale
 * @returns The active tier, or undefined below the first bound
 */
export function findActiveTierStep(
  steps: readonly AmountTierStep[],
  x: bigint,
): AmountTierStep | undefined {
  let active: AmountTierStep | undefined;
  for (const step of steps) {
    if (step.from > x) break;
    active = step;
  }
  return active;
}

/**
 * Computes the MARGINAL tier parts for an amount; touching a positive-length FIXED
 * tier pins the previous tier for the whole line. The half-open range stops the
 * end bound of the line from turning it wrongly into a FIXED path.
 *
 * @param line The share of the line, its performer share and its participation flag
 * @param steps The literal bounds sorted ascending from a valid plan
 * @param before The employee accumulator before this line
 * @returns The numerator of the tier part over the denominator 10000, without rounding
 */
export function computeMarginalTierNumerator(
  line: CommissionPricingLine,
  steps: readonly AmountTierStep[],
  before: bigint,
): bigint {
  const zero = BigInt(0);
  const previous = findActiveTierStep(steps, before);
  const whole = (): bigint =>
    previous === undefined ? zero : computeCalcNumerator(previous.calc, line);
  if (!line.counts || line.netShare === zero) return whole();
  const end = before + line.netShare;
  const boundaries = steps
    .filter((step) => step.from > before && step.from < end)
    .map((step) => step.from);
  let numerator = zero;
  let start = before;
  for (const endpoint of [...boundaries, end]) {
    const length = endpoint - start;
    const step = findActiveTierStep(steps, start);
    if (step?.calc.kind === 'FIXED') return whole();
    if (step !== undefined)
      numerator += computeCalcNumerator(step.calc, { ...line, netShare: length });
    start = endpoint;
  }
  return numerator;
}
