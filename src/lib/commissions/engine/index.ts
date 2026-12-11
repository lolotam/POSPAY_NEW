// The pure commissions engine: the API and the worker share it without copying
// the money rules (ADR-0054).
export { advanceAmountAccumulator } from './amount-accumulator';
export { computeCalcNumerator } from './commission-calc';
// The money primitives of the engine: the API reads the amounts of the database
// and the screens of the builder show them at the same scale (thousandths).
export { assertMoney, MINOR_PER_UNIT, parseMoney, roundMills } from './domain';
export type {
  AmountTierStep,
  CommissionCalc,
  CommissionLineOrder,
  CommissionLineResult,
  CommissionPricingLine,
  CommissionRuleLine,
  LinePerformerShare,
  MarginalAmountPlan,
  ServiceCommissionOverride,
  ServiceCommissionRule,
} from './commission-types';
export {
  addComparison,
  addUnmarkedPage,
  appendCapped,
  emptyCappedList,
  emptyCoverageTotals,
  emptyUnmarkedTotals,
} from './coverage-accumulation';
export type {
  CappedList,
  CoverageTotals,
  UnmarkedTotals,
} from './coverage-accumulation';
export {
  compareCoverage,
  coverageKey,
  findUnmarkedEventIds,
} from './coverage-comparison';
export type { CoverageComparison, CoverageRow } from './coverage-comparison';
export type {
  CommissionConfigurationError,
  CommissionValidationError,
  CommissionValidationResult,
} from './errors';
export { allocateInvoiceDiscount, type InvoiceDiscountLine } from './invoice-discount';
export {
  CommissionBasisError,
  computeCommissionBasis,
  type BasisLineInput,
  type BasisLineResult,
  type BasisTaxComponent,
  type BasisTaxFacts,
  type ClientTaxComponent,
  type ClientTaxEvidence,
  type CommissionBasis,
  type CommissionBasisErrorCode,
} from './posting-basis';
export { computeFollowPlanLine, computeLineCommission } from './line-commission';
export { orderCommissionLines } from './line-order';
export { allocateLineShares } from './line-shares';
export { computeMarginalTierNumerator, findActiveTierStep } from './marginal-tiers';
export { computePackageSaleCommission } from './package-sale-commission';
export { computePeriod } from './period-commission';
export { assembleCommissionPeriodInput } from './period-input-assembly';
export type {
  AssembledCommissionPeriod,
  CommissionPeriodProjection,
  CommissionProjectionStatus,
  ProjectedCommissionLine,
  ProjectedCommissionTip,
  ProjectedPackageSale,
  ReceivedCommissionCorrection,
} from './period-input-types';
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
export { validateCommissionPlan } from './plan-validation';
export { selectCommissionPlanVersion } from './plan-version';
export {
  COMMISSIONABLE_LINES_VALUES,
  isCommissionableLines,
  resolveCommissionableLines,
  validateWireCommissionPlan,
} from './plan-wire';
export type { CommissionableLines, CommissionPlanWire } from './plan-wire';
export {
  parseSalaryMultiple,
  resolveCommissionPlan,
  selectSalaryEntryOnLastDay,
  selectSalaryOnLastDay,
} from './salary-thresholds';
export { resolveServiceCommissionRule } from './service-rule';
export { computeTierNumerator } from './tier-evaluators';
