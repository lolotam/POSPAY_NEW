import { computePeriod } from '../period-commission';
import type { CommissionThreshold } from '../plan-types';
import { line, pct, period, version } from './engine-ii-fixtures';

const thresholdRows = [
  { accumulator: 'AMOUNT', kind: 'AMOUNT', value: BigInt(100000) },
  { accumulator: 'AMOUNT', kind: 'SALARY_MULTIPLE', value: BigInt(100) },
  { accumulator: 'SESSIONS', kind: 'SESSIONS', value: BigInt(1) },
] as const;

const expectations = [
  // Without base and without tiers: zero + zero = zero in every type and every mode.
  { mode: 'MARGINAL', base: false, tiers: false, amounts: [BigInt(0), BigInt(0)], total: BigInt(0) },
  // The base 100000 × 1% = 1000 per line; the total is 2000 minor units.
  {
    mode: 'MARGINAL',
    base: true,
    tiers: false,
    amounts: [BigInt(1000), BigInt(1000)],
    total: BigInt(2000),
  },
  // The threshold is one hundred currency units or one session or one salary: the first is
  // zero and the second 100000 × 10% = 10000.
  {
    mode: 'MARGINAL',
    base: false,
    tiers: true,
    amounts: [BigInt(0), BigInt(10000)],
    total: BigInt(10000),
  },
  // The base 1000 per line is added to zero and then to 10000; the total is 12000.
  {
    mode: 'MARGINAL',
    base: true,
    tiers: true,
    amounts: [BigInt(1000), BigInt(11000)],
    total: BigInt(12000),
  },
  // Both components are disabled: zero + zero = zero even in WHOLE.
  { mode: 'WHOLE', base: false, tiers: false, amounts: [BigInt(0), BigInt(0)], total: BigInt(0) },
  // The base alone is 1000 per line, the total is 2000 minor units.
  {
    mode: 'WHOLE',
    base: true,
    tiers: false,
    amounts: [BigInt(1000), BigInt(1000)],
    total: BigInt(2000),
  },
  // The final passes the threshold: each line 100000 × 10% = 10000; the total is 20000.
  {
    mode: 'WHOLE',
    base: false,
    tiers: true,
    amounts: [BigInt(10000), BigInt(10000)],
    total: BigInt(20000),
  },
  // The base 1000 + the tier 10000 = 11000 per line, the total is 22000.
  {
    mode: 'WHOLE',
    base: true,
    tiers: true,
    amounts: [BigInt(11000), BigInt(11000)],
    total: BigInt(22000),
  },
] as const;

const cases = thresholdRows.flatMap((row) =>
  expectations.map((expected) => ({ ...row, ...expected })),
);

it.each(cases)('§5.8 $kind/$mode base=$base tiers=$tiers', (fixture) => {
  const from: CommissionThreshold = { kind: fixture.kind, value: fixture.value };
  const selected = version({
    base: fixture.base ? { enabled: true, calc: pct(BigInt(100)) } : { enabled: false },
    tiers: fixture.tiers
      ? {
          enabled: true,
          accumulator: fixture.accumulator,
          mode: fixture.mode,
          steps: [{ from, calc: pct(BigInt(1000)) }],
        }
      : { enabled: false },
  });
  const result = computePeriod(
    period({
      lines: [line(), line({ lineId: 'b', occurredAt: BigInt(2) })],
      versions: [selected],
      salaries: [{ employeeId: 'employee-a', effectiveFrom: '2026-10-01', amount: BigInt(100000) }],
    }),
  );
  expect(result).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', fixture.amounts[0]],
      ['line:b', fixture.amounts[1]],
    ]),
    total: fixture.total,
  });
});
