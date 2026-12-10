import type { ServiceCommissionOverride } from './commission-types';
import type {
  CommissionPackageSale,
  CommissionPeriodInput,
  CommissionPlanVersion,
  CommissionSalary,
  PeriodCommissionLine,
} from './plan-types';

/** The projection status is kept on the row so that a cancelled line does not enter the money calculation. */
export type CommissionProjectionStatus = 'ACTIVE' | 'CANCELLED';

/** Adds the projection status to a line snapshot without changing the input the engine understands. */
export interface ProjectedCommissionLine extends PeriodCommissionLine {
  readonly status: CommissionProjectionStatus;
}

/** Marks the cancelled sale before the assembly, keeping the original pricing data as it is. */
export interface ProjectedPackageSale extends CommissionPackageSale {
  readonly status: CommissionProjectionStatus;
}

/** The tip stays outside the engine input so that it cannot affect the bounds or the commission. */
export interface ProjectedCommissionTip {
  readonly sessionId: string;
  readonly employeeId: string;
  readonly businessDate: string;
  readonly method: 'CARD' | 'CASH';
  readonly amount: bigint;
}

/** Carries the difference of a closed month to a received month without repricing its source. */
export interface ReceivedCommissionCorrection {
  readonly employeeId: string;
  readonly sourcePeriod: string;
  readonly targetPeriod: string;
  readonly sourceRef: string;
  readonly kind: 'COMMISSION' | 'SALE' | 'TIP_CARD' | 'TIP_CASH';
  readonly amount: bigint;
  readonly previousAmount: bigint;
  readonly newAmount: bigint;
  readonly generation: bigint;
}

/** Keeps the caller fields such as revision and branchId for the fingerprint and the branch filter instead of losing them during the assembly. */
export interface CommissionPeriodProjection<
  L extends ProjectedCommissionLine = ProjectedCommissionLine,
  S extends ProjectedPackageSale = ProjectedPackageSale,
  Sal extends CommissionSalary = CommissionSalary,
  T extends ProjectedCommissionTip = ProjectedCommissionTip,
  C extends ReceivedCommissionCorrection = ReceivedCommissionCorrection,
> {
  readonly employeeId: string;
  readonly period: string;
  readonly lines: readonly L[];
  readonly sales: readonly S[];
  readonly salaries: readonly Sal[];
  /** It stays with the engine type because version and createdAt identify it; it only widens when the fingerprint needs it. */
  readonly versions: readonly CommissionPlanVersion[];
  /** It stays with the engine type because id and createdAt identify it; it only widens when the fingerprint needs it. */
  readonly overrides: readonly ServiceCommissionOverride[];
  readonly tips: readonly T[];
  readonly corrections: readonly C[];
}

/** Keeps the row fields for the fingerprint and the branch filter while the engine reads the pricing input alone. */
export interface AssembledCommissionPeriod<
  L extends ProjectedCommissionLine = ProjectedCommissionLine,
  S extends ProjectedPackageSale = ProjectedPackageSale,
  Sal extends CommissionSalary = CommissionSalary,
  T extends ProjectedCommissionTip = ProjectedCommissionTip,
  C extends ReceivedCommissionCorrection = ReceivedCommissionCorrection,
> {
  readonly input: CommissionPeriodInput;
  readonly lines: readonly L[];
  readonly sales: readonly S[];
  /** The selected salary keeps the type of the caller record because its fingerprint needs the extra fields. */
  readonly salary: Sal | null;
  readonly tips: readonly T[];
  readonly corrections: readonly C[];
}
