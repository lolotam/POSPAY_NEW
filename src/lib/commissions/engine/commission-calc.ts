import type { CommissionCalc, CommissionPricingLine } from './commission-types';

const calculators = {
  PCT: (value: bigint, line: CommissionPricingLine): bigint => line.netShare * value,
  FIXED: (value: bigint, line: CommissionPricingLine): bigint => line.shareBps * value,
};

/**
 * Computes the exact numerator of a line commission over the denominator 10000;
 * deferring the rounding lets the base and the tiers be summed before rounding once.
 *
 * @param calc The percentage in basis points or the fixed amount in minor units
 * @param line The effective share and the performer share of the fixed amount
 * @returns The numerator in minor units over the denominator 10000, without rounding
 */
export function computeCalcNumerator(calc: CommissionCalc, line: CommissionPricingLine): bigint {
  return calculators[calc.kind](calc.value, line);
}
