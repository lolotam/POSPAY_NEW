import type { CommissionCalc } from '../commission-types';
import type {
  CommissionPackageSale,
  CommissionPeriodInput,
  CommissionPlanVersion,
  PeriodCommissionLine,
} from '../plan-types';

/**
 * Builds an artificial percentage calc for the tests; the value is basis points and
 * not the shared Percentage unit.
 *
 * @param value The integer percentage of the test
 * @returns A calc that can be reused in the test inputs only
 */
export const pct = (value: bigint): CommissionCalc => ({ kind: 'PCT', value });

/**
 * Builds an artificial fixed calc that no expectation is derived from.
 *
 * @param value The test amount in minor units
 * @returns A fixed calc for the test inputs
 */
export const fixed = (value: bigint): CommissionCalc => ({ kind: 'FIXED', value });

/**
 * Builds an artificial version; the default is ten percent of the share with no
 * tiers and no package sale.
 *
 * @param patch The fields the test scenario sets
 * @returns A plan version input, not a calculated result
 */
export function version(patch: Partial<CommissionPlanVersion> = {}): CommissionPlanVersion {
  return {
    employeeId: 'employee-a',
    effectiveFrom: '2026-10-01',
    wholePeriod: false,
    createdAt: BigInt(1),
    version: BigInt(1),
    base: { enabled: true, calc: pct(BigInt(1000)) },
    tiers: { enabled: false },
    packageSale: { enabled: false },
    ...patch,
  };
}

/**
 * Builds an artificial line projection; the dates are decided and there is no real
 * person data.
 *
 * @param patch The changes the test scenario makes to the default line of a hundred currency units
 * @returns An active line of one employee
 */
export function line(patch: Partial<PeriodCommissionLine> = {}): PeriodCommissionLine {
  return {
    employeeId: 'employee-a',
    serviceId: 'service-a',
    lineId: 'a',
    occurredAt: BigInt(1),
    recordedAt: BigInt(1),
    businessDate: '2026-10-10',
    netShare: BigInt(100000),
    shareBps: BigInt(10000),
    counts: true,
    ruleSnapshot: { kind: 'FOLLOW_PLAN' },
    ...patch,
  };
}

/**
 * Builds an artificial sale input for a seller that does not enter the accumulator.
 *
 * @param patch The sale and refund values the test sets
 * @returns An active sale projection
 */
export function sale(patch: Partial<CommissionPackageSale> = {}): CommissionPackageSale {
  return {
    saleId: 'sale-a',
    sellerEmployeeId: 'employee-a',
    businessDate: '2026-10-10',
    pricePaid: BigInt(100000),
    refundedAmount: BigInt(0),
    ...patch,
  };
}

/**
 * Assembles the artificial October inputs; the expectations stay literal numbers in
 * the test files.
 *
 * @param patch Only the inputs the scenarios disagree on
 * @returns One employee period without a database
 */
export function period(patch: Partial<CommissionPeriodInput> = {}): CommissionPeriodInput {
  return {
    employeeId: 'employee-a',
    period: '2026-10',
    periodLastDay: '2026-10-31',
    lines: [],
    sales: [],
    versions: [version()],
    overrides: [],
    salaries: [],
    ...patch,
  };
}
