import type { CommissionPricingLine } from './commission-types';

/**
 * Adds the share of the participating line to the amount accumulator after it is
 * priced, regardless of its rule or of a plan change.
 *
 * @param before The previous period accumulator of the employee
 * @param line The share and the participation flag; an excluded line leaves the accumulator untouched
 * @returns The accumulator the employee uses for the next line
 */
export function advanceAmountAccumulator(before: bigint, line: CommissionPricingLine): bigint {
  const zero = BigInt(0);
  return before + (line.counts ? line.netShare : zero);
}
