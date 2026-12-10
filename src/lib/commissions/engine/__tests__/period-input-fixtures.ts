import type { ServiceCommissionOverride } from '../commission-types';
import type {
  CommissionPeriodProjection,
  ProjectedCommissionLine,
  ProjectedCommissionTip,
  ProjectedPackageSale,
  ReceivedCommissionCorrection,
} from '../period-input-types';
import type { CommissionSalary } from '../plan-types';
import { line, pct, sale, version } from './engine-ii-fixtures';

/**
 * Builds an artificial active line while keeping the original engine fields for the test.
 *
 * @param patch The line fields the test scenario changes
 * @returns An active line projection of one employee
 */
export function projectedLine(
  patch: Partial<ProjectedCommissionLine> = {},
): ProjectedCommissionLine {
  return { ...line(), status: 'ACTIVE', ...patch };
}

/**
 * Builds an artificial active package sale to test the assembly without new pricing.
 *
 * @param patch The sale values the test scenario changes
 * @returns An active package sale projection of the seller
 */
export function projectedSale(patch: Partial<ProjectedPackageSale> = {}): ProjectedPackageSale {
  return { ...sale(), status: 'ACTIVE', ...patch };
}

/**
 * Builds an artificial salary record for the selection tests of the last day.
 *
 * @param employeeId The employee who owns the artificial salary
 * @param effectiveFrom The salary effective date of the scenario
 * @param amount The salary amount in minor units
 * @returns A valid salary record as an input of the assembly
 */
export function salaryEntry(
  employeeId: string,
  effectiveFrom: string,
  amount: bigint,
): CommissionSalary {
  return { employeeId, effectiveFrom, amount };
}

/**
 * Builds an artificial service override to test the scope of the employee and the date.
 *
 * @param patch The override fields the test scenario changes
 * @returns A dated service override of an artificial employee and service
 */
export function serviceOverride(
  patch: Partial<ServiceCommissionOverride> = {},
): ServiceCommissionOverride {
  return {
    id: 'override-a',
    employeeId: 'employee-a',
    serviceId: 'service-a',
    effectiveFrom: '2026-10-01',
    createdAt: BigInt(1),
    rule: pct(BigInt(500)),
    ...patch,
  };
}

/**
 * Builds an artificial tip that stays outside the commission pricing.
 *
 * @param patch The tip fields the test scenario changes
 * @returns A card tip of an artificial employee and session
 */
export function tip(patch: Partial<ProjectedCommissionTip> = {}): ProjectedCommissionTip {
  return {
    sessionId: 'session-a',
    employeeId: 'employee-a',
    businessDate: '2026-10-10',
    method: 'CARD',
    amount: BigInt(5000),
    ...patch,
  };
}

/**
 * Builds an artificial received correction to test the target month and the pass through.
 *
 * @param patch The correction fields the test scenario changes
 * @returns A received commission correction with a moved difference and two amounts
 */
export function correction(
  patch: Partial<ReceivedCommissionCorrection> = {},
): ReceivedCommissionCorrection {
  return {
    employeeId: 'employee-a',
    sourcePeriod: '2026-09',
    targetPeriod: '2026-10',
    sourceRef: 'line:a',
    kind: 'COMMISSION',
    amount: BigInt(500),
    previousAmount: BigInt(1000),
    newAmount: BigInt(1500),
    generation: BigInt(1),
    ...patch,
  };
}

/**
 * Assembles the artificial October inputs so that the assembly scenarios repeat
 * without a database.
 *
 * @param patch The projection inputs the test scenario changes
 * @returns One employee period projection with artificial default values
 */
export function projection(
  patch: Partial<CommissionPeriodProjection> = {},
): CommissionPeriodProjection {
  return {
    employeeId: 'employee-a',
    period: '2026-10',
    lines: [],
    sales: [],
    salaries: [],
    versions: [version()],
    overrides: [],
    tips: [],
    corrections: [],
    ...patch,
  };
}
