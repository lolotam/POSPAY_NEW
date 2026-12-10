/** A percentage in basis points or a fixed amount in minor units; the shared exact denominator is 10000. */
export interface CommissionCalc {
  readonly kind: 'PCT' | 'FIXED';
  /** value is basis points for PCT and a bigint minor-unit amount for FIXED; not the shared Percentage unit. */
  readonly value: bigint;
}

/** A service rule replaces the plan for the line; only FOLLOW_PLAN uses the base and the tiers. */
export type ServiceCommissionRule =
  CommissionCalc | { readonly kind: 'ZERO' } | { readonly kind: 'FOLLOW_PLAN' };

/** The employee's share after the remaining minor units are distributed; counts tells whether the line value enters the accumulator. */
export interface CommissionPricingLine {
  readonly netShare: bigint;
  readonly shareBps: bigint;
  readonly counts: boolean;
}

/** One performer share; the validity of the list and the sum of 10000 belong to the line registration slice. */
export interface LinePerformerShare {
  readonly employeeId: string;
  readonly shareBps: bigint;
}

/** UTC times in microseconds so the ordering of late lines keeps the precision of the database. */
export interface CommissionLineOrder {
  readonly lineId: string;
  readonly occurredAt: bigint;
  readonly recordedAt: bigint;
}

/** The business date is decided beforehand in YYYY-MM-DD; the engine never infers a time zone. */
export interface CommissionRuleLine {
  readonly employeeId: string;
  readonly serviceId: string;
  readonly businessDate: string;
  readonly ruleSnapshot: ServiceCommissionRule;
}

/** An override is chosen by business date, then createdAt in UTC microseconds, then id. */
export interface ServiceCommissionOverride {
  readonly id: string;
  readonly employeeId: string;
  readonly serviceId: string;
  readonly effectiveFrom: string;
  readonly createdAt: bigint;
  readonly rule: ServiceCommissionRule;
}

/** An exact threshold on the plan scale; the validator guarantees ascending bounds before they are resolved. */
export interface AmountTierStep {
  readonly from: bigint;
  readonly calc: CommissionCalc;
}

/** The engine I compatible shape; public plan pricing accepts this literal plan too. */
export interface MarginalAmountPlan {
  readonly base:
    { readonly enabled: false } | { readonly enabled: true; readonly calc: CommissionCalc };
  readonly tiers:
    | { readonly enabled: false }
    | {
        readonly enabled: true;
        readonly mode: 'MARGINAL';
        readonly accumulator: 'AMOUNT';
        readonly steps: readonly AmountTierStep[];
      };
}

/** A missing plan is a named error, even when the net of the line is zero. */
export type CommissionLineResult =
  { readonly ok: true; readonly amount: bigint } | { readonly ok: false; readonly code: 'NO_PLAN' };
