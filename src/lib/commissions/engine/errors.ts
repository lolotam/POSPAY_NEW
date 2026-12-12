/** A missing configuration blocks any partial payout for the employee, per D-57. */
export type CommissionConfigurationError = 'NO_PLAN' | 'NO_SALARY';

/** Named errors so the plan builder and the API reject the same combinations and values. */
export type CommissionValidationError =
  | 'INVALID_PLAN'
  | 'INVALID_COMBINATION'
  | 'INVALID_CALC'
  | 'INVALID_THRESHOLD'
  | 'MIXED_THRESHOLDS'
  | 'STEPS_NOT_ASCENDING'
  | 'NO_STEPS'
  | 'INVALID_COMMISSIONABLE_LINES';

/** A pure validation result that carries no display text and no HTTP exception. */
export type CommissionValidationResult =
  { readonly ok: true } | { readonly ok: false; readonly code: CommissionValidationError };
