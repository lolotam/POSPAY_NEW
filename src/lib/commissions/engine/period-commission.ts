import { advanceAmountAccumulator } from './amount-accumulator';
import { computeLineCommission } from './line-commission';
import { orderCommissionLines } from './line-order';
import { computePackageSaleCommission } from './package-sale-commission';
import type {
  CommissionPeriodInput,
  CommissionPeriodResult,
  CommissionPlanVersion,
  PeriodCommissionLine,
  ResolvedCommissionPlan,
} from './plan-types';
import { selectCommissionPlanVersion } from './plan-version';
import { resolveCommissionPlan, selectSalaryOnLastDay } from './salary-thresholds';
import { resolveServiceCommissionRule } from './service-rule';

type Accumulators = { AMOUNT: bigint; SESSIONS: bigint };

function advance(before: Accumulators, line: PeriodCommissionLine): Accumulators {
  const one = BigInt(1);
  return {
    AMOUNT: advanceAmountAccumulator(before.AMOUNT, line),
    SESSIONS: before.SESSIONS + (line.counts ? one : BigInt(0)),
  };
}

function resolveForSource(
  input: CommissionPeriodInput,
  date: string,
  salary: bigint | null,
):
  | { ok: true; version: CommissionPlanVersion; plan: ResolvedCommissionPlan }
  | { ok: false; code: 'NO_PLAN' | 'NO_SALARY' } {
  const version = selectCommissionPlanVersion(input.employeeId, date, input.versions);
  if (version === null) return { ok: false, code: 'NO_PLAN' };
  const resolved = resolveCommissionPlan(version, salary);
  return resolved.ok ? { ok: true, version, plan: resolved.plan } : resolved;
}

function priceLines(
  input: CommissionPeriodInput,
  lines: readonly PeriodCommissionLine[],
  salary: bigint | null,
  perSource: Map<string, bigint>,
): { ok: true } | { ok: false; code: 'NO_PLAN' | 'NO_SALARY' } {
  const final = lines.reduce(advance, { AMOUNT: BigInt(0), SESSIONS: BigInt(0) });
  let before = { AMOUNT: BigInt(0), SESSIONS: BigInt(0) };
  for (const line of lines) {
    const rule = resolveServiceCommissionRule(line, input.overrides);
    let plan: ResolvedCommissionPlan | null = null;
    if (rule.kind === 'FOLLOW_PLAN') {
      const selected = resolveForSource(input, line.businessDate, salary);
      if (!selected.ok) return selected;
      plan = selected.plan;
    }
    const accumulator = plan?.tiers.enabled ? plan.tiers.accumulator : 'AMOUNT';
    const priced = computeLineCommission(line, rule, plan, before[accumulator], final[accumulator]);
    if (!priced.ok) return priced;
    perSource.set(`line:${line.lineId}`, priced.amount);
    before = advance(before, line);
  }
  return { ok: true };
}

/**
 * Recalculates a clean employee period; the sale is independent and the accumulator
 * continues across the versions and the service rules. The named errors prevent a
 * partial commission from being returned, and WHOLE reads the final accumulator of
 * each selected plan.
 *
 * @param input The active projections with decided business dates for one employee period
 * @returns An amount per source and the sum of the rounded amounts, or NO_PLAN and NO_SALARY per D-57
 */
export function computePeriod(input: CommissionPeriodInput): CommissionPeriodResult {
  const lines = orderCommissionLines(
    input.lines.filter(
      (line) =>
        line.employeeId === input.employeeId && line.businessDate.slice(0, 7) === input.period,
    ),
  );
  const salary = selectSalaryOnLastDay(input.employeeId, input.periodLastDay, input.salaries);
  const perSource = new Map<string, bigint>();
  const pricedLines = priceLines(input, lines, salary, perSource);
  if (!pricedLines.ok) return pricedLines;
  for (const sale of input.sales) {
    if (
      sale.sellerEmployeeId !== input.employeeId ||
      sale.businessDate.slice(0, 7) !== input.period
    )
      continue;
    const selected = resolveForSource(input, sale.businessDate, salary);
    if (!selected.ok) return selected;
    const priced = computePackageSaleCommission(sale, selected.version);
    if (!priced.ok) return priced;
    perSource.set(`sale:${sale.saleId}`, priced.amount);
  }
  const total = [...perSource.values()].reduce((sum, amount) => sum + amount, BigInt(0));
  return { ok: true, perSource, total };
}
