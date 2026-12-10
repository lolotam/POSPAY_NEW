import { parseMoney } from './domain';

import type { CommissionValidationResult } from './errors';
import { validateCommissionPlan } from './plan-validation';

interface WireCalc {
  readonly kind: 'PCT' | 'FIXED';
  readonly bps?: number;
  readonly amount?: string;
}

interface WireComponent {
  readonly enabled: boolean;
  readonly calc?: WireCalc | undefined;
}

interface WireThreshold {
  readonly kind: 'AMOUNT' | 'SESSIONS' | 'SALARY_MULTIPLE';
  readonly value: string | number;
}

interface WireStep {
  readonly from: WireThreshold;
  readonly calc: WireCalc;
}

interface WireTiers {
  readonly enabled: boolean;
  readonly mode?: 'MARGINAL' | 'WHOLE' | undefined;
  readonly accumulator?: 'AMOUNT' | 'SESSIONS' | undefined;
  readonly steps?: readonly WireStep[] | undefined;
}

/** The shape of the plan as it arrives from the contract, before it is translated into the shape the engine understands; it is the boundary between what is stored and what is calculated. */
export interface CommissionPlanWire {
  readonly base: WireComponent;
  readonly tiers: WireTiers;
  readonly package_sale: WireComponent;
}

function calc(value: WireCalc | undefined) {
  if (value === undefined) return undefined;
  return value.kind === 'PCT'
    ? { kind: value.kind, value: BigInt(value.bps ?? 0) }
    : { kind: value.kind, value: parseMoney(value.amount ?? '0.000') };
}

function component(value: WireComponent) {
  return { enabled: value.enabled, calc: calc(value.calc) };
}

function salaryHundredths(value: string): bigint {
  const [integer = '0', fraction = ''] = value.split('.');
  return BigInt(integer) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
}

function threshold(value: WireThreshold) {
  return {
    kind: value.kind,
    value:
      value.kind === 'AMOUNT'
        ? parseMoney(String(value.value))
        : value.kind === 'SALARY_MULTIPLE'
          ? salaryHundredths(String(value.value))
          : BigInt(value.value),
  };
}

/**
 * Translates the contract shape of a plan into the internal shape the commission
 * engine understands, keeping the money as bigint and the bounds without a
 * conversion through number. This is a representation translation only; accepting
 * the plan semantically is the job of validateCommissionPlan.
 *
 * @param plan The components and the tiers of the plan in the snake_case contract shape
 * @returns A plan with bigint values and the packageSale name the engine expects
 */
export function toEngineCommissionPlan(plan: CommissionPlanWire): unknown {
  return {
    base: component(plan.base),
    tiers: {
      ...plan.tiers,
      steps: plan.tiers.steps?.map((step) => ({
        from: threshold(step.from),
        calc: calc(step.calc),
      })),
    },
    packageSale: component(plan.package_sale),
  };
}

/**
 * Validates the plan body in the contract shape as it is, without a manual
 * translation at the caller; the API and the plan builder in the admin both go
 * through this function so they reject the same combinations with the same named
 * code (ADR-0054 §1, CM-06).
 *
 * @param plan The request body in the snake_case contract shape before any conversion
 * @returns A success, or a named code taken from the engine codes themselves
 */
export function validateWireCommissionPlan(plan: CommissionPlanWire): CommissionValidationResult {
  return validateCommissionPlan(toEngineCommissionPlan(plan));
}
