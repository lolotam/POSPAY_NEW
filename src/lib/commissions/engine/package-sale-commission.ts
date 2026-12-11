import { roundMills } from './domain';

import type { CommissionLineResult } from './commission-types';
import type { CommissionPackageSale, CommissionPlan } from './plan-types';

const calculators = {
  PCT: (value: bigint, remaining: bigint) => ({
    numerator: remaining * value,
    denominator: BigInt(10000),
  }),
  FIXED: (value: bigint, remaining: bigint, paid: bigint) => ({
    numerator: remaining * value,
    denominator: paid,
  }),
};

/**
 * Computes the seller commission after the proportional refund; a sale does not
 * enter the service accumulator, per D-51. A disabled plan pays zero, but a missing
 * plan stays NO_PLAN even for a free sale.
 *
 * @param sale The paid price and the valid refund in 0…pricePaid; the caller picked the seller
 * @param plan A selected version, or null when the configuration is missing
 * @returns The sale commission rounded once, or the NO_PLAN error
 */
export function computePackageSaleCommission(
  sale: CommissionPackageSale,
  plan: CommissionPlan | null,
): CommissionLineResult {
  const zero = BigInt(0);
  if (plan === null) return { ok: false, code: 'NO_PLAN' };
  const remaining = sale.pricePaid - sale.refundedAmount;
  if (!plan.packageSale.enabled || sale.pricePaid === zero || remaining === zero) {
    return { ok: true, amount: roundMills(zero, BigInt(1)) };
  }
  const calc = plan.packageSale.calc;
  const exact = calculators[calc.kind](calc.value, remaining, sale.pricePaid);
  return { ok: true, amount: roundMills(exact.numerator, exact.denominator) };
}
