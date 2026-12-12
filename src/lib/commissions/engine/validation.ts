// The plan builder screen in the admin runs the same plan validator the API runs, and the
// plan body in the contract shape passes through validateWireCommissionPlan in both
// of them (D-17, CM-06).
export { validateCommissionPlan } from './plan-validation';
export {
  COMMISSIONABLE_LINES_VALUES,
  isCommissionableLines,
  resolveCommissionableLines,
  validateWireCommissionPlan,
  type CommissionableLines,
  type CommissionPlanWire,
} from './plan-wire';
export type { CommissionValidationError, CommissionValidationResult } from './errors';
export type {
  CommissionComponent,
  CommissionPackageSale,
  CommissionPeriodInput,
  CommissionPeriodResult,
  CommissionPlan,
  CommissionPlanVersion,
  CommissionSalary,
  CommissionTierStep,
  CommissionThreshold,
  CommissionTiers,
  PeriodCommissionLine,
  ResolvedCommissionPlan,
} from './plan-types';
