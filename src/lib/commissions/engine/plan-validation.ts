import type { CommissionValidationError, CommissionValidationResult } from './errors';

type RecordValue = Record<string, unknown>;

const combinations: Readonly<Record<string, readonly string[]>> = {
  AMOUNT: ['AMOUNT', 'SALARY_MULTIPLE'],
  SESSIONS: ['SESSIONS'],
};
const modes = new Set(['MARGINAL', 'WHOLE']);
const thresholdChecks: Readonly<Record<string, (value: bigint) => boolean>> = {
  AMOUNT: (value) => value >= BigInt(0),
  SESSIONS: (value) => value >= BigInt(0),
  SALARY_MULTIPLE: (value) => value > BigInt(0),
};
const calcChecks: Readonly<Record<string, (value: bigint) => boolean>> = {
  PCT: (value) => value >= BigInt(0) && value <= BigInt(10000),
  FIXED: (value) => value >= BigInt(0),
};

function record(value: unknown): RecordValue | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as RecordValue)
    : null;
}

function validCalc(value: unknown): boolean {
  const calc = record(value);
  return (
    calc !== null &&
    typeof calc.kind === 'string' &&
    typeof calc.value === 'bigint' &&
    Object.hasOwn(calcChecks, calc.kind) &&
    (calcChecks[calc.kind]?.(calc.value) ?? false)
  );
}

function componentError(value: unknown): CommissionValidationError | null {
  const component = record(value);
  if (component === null || typeof component.enabled !== 'boolean') return 'INVALID_PLAN';
  if (component.enabled || component.calc !== undefined) {
    if (!validCalc(component.calc)) return 'INVALID_CALC';
  }
  return null;
}

function stepsError(tiers: RecordValue): CommissionValidationError | null {
  if (!Array.isArray(tiers.steps)) return 'INVALID_PLAN';
  if (tiers.enabled && tiers.steps.length === 0) return 'NO_STEPS';
  let kind: string | undefined;
  let previous: bigint | undefined;
  for (const value of tiers.steps) {
    const step = record(value);
    const from = record(step?.from);
    if (
      from === null ||
      typeof from.kind !== 'string' ||
      typeof from.value !== 'bigint' ||
      !Object.hasOwn(thresholdChecks, from.kind) ||
      !thresholdChecks[from.kind]?.(from.value)
    )
      return 'INVALID_THRESHOLD';
    if (kind !== undefined && from.kind !== kind) return 'MIXED_THRESHOLDS';
    if (!combinations[String(tiers.accumulator)]?.includes(from.kind)) return 'INVALID_COMBINATION';
    if (previous !== undefined && from.value <= previous) return 'STEPS_NOT_ASCENDING';
    if (!validCalc(step?.calc)) return 'INVALID_CALC';
    kind = from.kind;
    previous = from.value;
  }
  return null;
}

function tiersError(value: unknown): CommissionValidationError | null {
  const tiers = record(value);
  if (tiers === null || typeof tiers.enabled !== 'boolean') return 'INVALID_PLAN';
  if (
    !tiers.enabled &&
    tiers.mode === undefined &&
    tiers.accumulator === undefined &&
    tiers.steps === undefined
  )
    return null;
  if (
    typeof tiers.mode !== 'string' ||
    !modes.has(tiers.mode) ||
    typeof tiers.accumulator !== 'string' ||
    !Object.hasOwn(combinations, tiers.accumulator)
  ) {
    return 'INVALID_COMBINATION';
  }
  return stepsError(tiers);
}

/**
 * Validates the table of §5.7 as data; the same function fits the plan builder and
 * the API without a chain of conditions per combination. The threshold kind is one
 * per plan and the tiers ascend; a disabled component may drop its configuration.
 *
 * @param value An internal plan with bigint values; unknown allows rejecting inputs the types do not describe
 * @returns A success, or a named code that points at the invalid setting or combination
 */
export function validateCommissionPlan(value: unknown): CommissionValidationResult {
  const plan = record(value);
  if (plan === null) return { ok: false, code: 'INVALID_PLAN' };
  const code =
    componentError(plan.base) ?? tiersError(plan.tiers) ?? componentError(plan.packageSale);
  return code === null ? { ok: true } : { ok: false, code };
}
