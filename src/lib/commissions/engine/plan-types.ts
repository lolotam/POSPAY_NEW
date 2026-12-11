import type {
  AmountTierStep,
  CommissionCalc,
  CommissionLineOrder,
  CommissionPricingLine,
  CommissionRuleLine,
  ServiceCommissionOverride,
} from './commission-types';
import type { CommissionConfigurationError } from './errors';

/** A bound value: literal minor units, a number of sessions, or integer hundredths of the salary multiplier k. */
export interface CommissionThreshold {
  readonly kind: 'AMOUNT' | 'SESSIONS' | 'SALARY_MULTIPLE';
  readonly value: bigint;
}

/** Bounds of one kind; a different calculation per tier is allowed per §5.7. */
export interface CommissionTierStep {
  readonly from: CommissionThreshold;
  readonly calc: CommissionCalc;
}

/** A disabled component needs no calculation setting; enabling it requires a valid calculation. */
export type CommissionComponent =
  { readonly enabled: false } | { readonly enabled: true; readonly calc: CommissionCalc };

/** The tier setup before the salary multipliers are turned into exact bounds. */
export type CommissionTiers =
  | { readonly enabled: false }
  | {
      readonly enabled: true;
      readonly mode: 'MARGINAL' | 'WHOLE';
      readonly accumulator: 'AMOUNT' | 'SESSIONS';
      readonly steps: readonly CommissionTierStep[];
    };

/** The base always adds and the tiers replace each other; the package sale is independent of the accumulator. */
export interface CommissionPlan {
  readonly base: CommissionComponent;
  readonly tiers: CommissionTiers;
  readonly packageSale: CommissionComponent;
}

/** The business date decides the eligibility; the creation time then the version number decide the priority. */
export interface CommissionPlanVersion extends CommissionPlan {
  readonly employeeId: string;
  readonly effectiveFrom: string;
  readonly wholePeriod: boolean;
  readonly createdAt: bigint;
  readonly version: bigint;
}

/** A step resolved on a shared scale that keeps the fractions of a minor unit at the salary multipliers without rounding. */
export interface ResolvedCommissionPlan {
  readonly base: CommissionComponent;
  readonly tiers:
    | { readonly enabled: false }
    | {
        readonly enabled: true;
        readonly mode: 'MARGINAL' | 'WHOLE';
        readonly accumulator: 'AMOUNT' | 'SESSIONS';
        readonly steps: readonly AmountTierStep[];
        readonly thresholdScale?: bigint;
      };
}

/** A salary record settled beforehand; §4 guarantees one row per employee and date. */
export interface CommissionSalary {
  readonly employeeId: string;
  readonly effectiveFrom: string;
  readonly amount: bigint;
}

/** An active projection row for one performer; netShare includes the remaining minor units settled in engine I. */
export interface PeriodCommissionLine
  extends CommissionPricingLine, CommissionLineOrder, CommissionRuleLine {}

/** The sale belongs to the selling employee only; an imported package has no seller. */
export interface CommissionPackageSale {
  readonly saleId: string;
  readonly sellerEmployeeId: string | null;
  readonly businessDate: string;
  readonly pricePaid: bigint;
  readonly refundedAmount: bigint;
}

/** The input of one employee period with decided business dates; the engine never enters a time zone conversion. */
export interface CommissionPeriodInput {
  readonly employeeId: string;
  readonly period: string;
  readonly periodLastDay: string;
  readonly lines: readonly PeriodCommissionLine[];
  readonly sales: readonly CommissionPackageSale[];
  readonly versions: readonly CommissionPlanVersion[];
  readonly overrides: readonly ServiceCommissionOverride[];
  readonly salaries: readonly CommissionSalary[];
}

/** Every source amount is rounded once; a configuration error prevents a partial result for the period. */
export type CommissionPeriodResult =
  | { readonly ok: true; readonly perSource: Map<string, bigint>; readonly total: bigint }
  | { readonly ok: false; readonly code: CommissionConfigurationError };
