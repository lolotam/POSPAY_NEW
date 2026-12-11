import type { CommissionPlan, CommissionSalary, ResolvedCommissionPlan } from './plan-types';

/**
 * Reads a salary multiple as integer hundredths; reading a value that is more
 * precise than two decimals does not change the bound through rounding.
 *
 * @param value A positive text with at most two decimals
 * @returns The hundredths of k, or a named bound error; the value never passes through number
 */
export function parseSalaryMultiple(
  value: string,
):
  | { readonly ok: true; readonly hundredths: bigint }
  | { readonly ok: false; readonly code: 'INVALID_THRESHOLD' } {
  const zero = BigInt(0);
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return { ok: false, code: 'INVALID_THRESHOLD' };
  const [integer = '0', fraction = ''] = value.split('.');
  const hundredths = BigInt(integer) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
  return hundredths > zero ? { ok: true, hundredths } : { ok: false, code: 'INVALID_THRESHOLD' };
}

/**
 * Picks the latest salary that is in force on the last day, not the salary in force
 * at the time of each session.
 *
 * @param employeeId The employee the period is calculated for
 * @param periodLastDay The last activity day of the period, decided by the caller
 * @param salaries The salary dates with one row per employee and date, per §4
 * @returns The salary in minor units, or null when it is missing; a zero salary is an existing value
 */
export function selectSalaryOnLastDay(
  employeeId: string,
  periodLastDay: string,
  salaries: readonly CommissionSalary[],
): bigint | null {
  return selectSalaryEntryOnLastDay(employeeId, periodLastDay, salaries)?.amount ?? null;
}

/**
 * Returns the salary record the month rules are decided from, not only its amount,
 * so that the fingerprint of the input carries the record itself. The selection takes
 * the latest effectiveFrom that does not pass the last day, and isolates the other
 * employees and the future salaries.
 *
 * @param employeeId The employee who owns the wanted salary
 * @param periodLastDay The last activity day of the period, decided by the caller
 * @param salaries The salary dates with one row per employee and date, per §4
 * @returns The selected salary record with its original reference, or null when no salary is in force
 */
export function selectSalaryEntryOnLastDay<Sal extends CommissionSalary>(
  employeeId: string,
  periodLastDay: string,
  salaries: readonly Sal[],
): Sal | null {
  let selected: Sal | undefined;
  for (const salary of salaries) {
    if (salary.employeeId !== employeeId || salary.effectiveFrom > periodLastDay) continue;
    if (selected === undefined || salary.effectiveFrom > selected.effectiveFrom) selected = salary;
  }
  return selected ?? null;
}

/**
 * Resolves the bounds of the plan on an exact scale; multiplying every amount by 100
 * keeps a fractional salary bound without rounding.
 *
 * @param plan A valid plan that passed the validator; disabled tiers need no salary
 * @param salaryOnLastDay The last day salary in minor units, or null when it is missing
 * @returns A plan with exact bounds on a shared scale, or NO_SALARY per D-57
 */
export function resolveCommissionPlan(
  plan: CommissionPlan,
  salaryOnLastDay: bigint | null,
):
  | { readonly ok: true; readonly plan: ResolvedCommissionPlan }
  | { readonly ok: false; readonly code: 'NO_SALARY' } {
  const zero = BigInt(0);
  if (!plan.tiers.enabled) return { ok: true, plan: { base: plan.base, tiers: plan.tiers } };
  const salaryMultiple = plan.tiers.steps[0]?.from.kind === 'SALARY_MULTIPLE';
  if (salaryMultiple && salaryOnLastDay === null) return { ok: false, code: 'NO_SALARY' };
  const scale = salaryMultiple ? BigInt(100) : BigInt(1);
  const steps = plan.tiers.steps.map((step) => ({
    from: salaryMultiple ? step.from.value * (salaryOnLastDay ?? zero) : step.from.value,
    calc: step.calc,
  }));
  return {
    ok: true,
    plan: { base: plan.base, tiers: { ...plan.tiers, steps, thresholdScale: scale } },
  };
}
