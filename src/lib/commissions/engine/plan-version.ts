import type { CommissionPlanVersion } from './plan-types';

/**
 * Picks the version of the employee by business date; wholePeriod only reaches back
 * to the first day of the month of its effective date. The latest creation then the
 * greatest version wins, even when its effective date is older.
 *
 * @param employeeId The employee who owns the plan
 * @param businessDate The decided local date of the line or of the sale
 * @param versions The candidate versions; they do not need to be sorted
 * @returns The winning version, or null for the NO_PLAN error when a plan is needed
 */
export function selectCommissionPlanVersion(
  employeeId: string,
  businessDate: string,
  versions: readonly CommissionPlanVersion[],
): CommissionPlanVersion | null {
  let selected: CommissionPlanVersion | null = null;
  for (const candidate of versions) {
    if (candidate.employeeId !== employeeId) continue;
    const applies =
      candidate.effectiveFrom <= businessDate ||
      (candidate.wholePeriod && candidate.effectiveFrom.slice(0, 7) === businessDate.slice(0, 7));
    if (!applies) continue;
    if (
      selected === null ||
      candidate.createdAt > selected.createdAt ||
      (candidate.createdAt === selected.createdAt && candidate.version > selected.version)
    ) {
      selected = candidate;
    }
  }
  return selected;
}
