import { computePeriod } from '../period-commission';
import { selectCommissionPlanVersion } from '../plan-version';
import {
  parseSalaryMultiple,
  resolveCommissionPlan,
  selectSalaryOnLastDay,
} from '../salary-thresholds';
import { fixed, line, pct, period, sale, version } from './engine-ii-fixtures';

const salaryPlan = version({
  base: { enabled: false },
  tiers: {
    enabled: true,
    accumulator: 'AMOUNT',
    mode: 'MARGINAL',
    steps: [{ from: { kind: 'SALARY_MULTIPLE', value: BigInt(125) }, calc: pct(BigInt(1000)) }],
  },
});

it.each([
  ['1', BigInt(100)],
  ['1.2', BigInt(120)],
  ['1.25', BigInt(125)],
  ['0.01', BigInt(1)],
  ['9007199254740993.25', BigInt('900719925474099325')],
] as const)('parses k=%s exactly into hundredths', (input, expected) => {
  // Every k is multiplied by 100; for example 1.25 × 100 = 125, with no floating point conversion.
  expect(parseSalaryMultiple(input)).toEqual({ ok: true, hundredths: expected });
});

it.each(['0', '0.00', '-1.25', '1.251', '1e2', 'NaN', '', ' 1.25', '.25', '1.'])(
  'rejects invalid salary multiple %s without rounding',
  (input) => {
    expect(parseSalaryMultiple(input)).toEqual({ ok: false, code: 'INVALID_THRESHOLD' });
  },
);

it('salary selection uses latest effective date through the last day, scoped by employee', () => {
  const salaries = [
    { employeeId: 'employee-a', effectiveFrom: '2026-10-01', amount: BigInt(500000) },
    { employeeId: 'employee-b', effectiveFrom: '2026-10-31', amount: BigInt(999999) },
    { employeeId: 'employee-a', effectiveFrom: '2026-11-01', amount: BigInt(900000) },
    { employeeId: 'employee-a', effectiveFrom: '2026-10-31', amount: BigInt(1001) },
  ];
  // The 31 October salary is 1001 minor units; the November salary and the other employee do not enter October.
  expect(selectSalaryOnLastDay('employee-a', '2026-10-31', salaries)).toBe(BigInt(1001));
  expect(selectSalaryOnLastDay('employee-a', '2026-09-30', salaries)).toBeNull();
  expect(
    selectSalaryOnLastDay('employee-a', '2026-10-31', [
      { employeeId: 'employee-a', effectiveFrom: '2026-10-31', amount: BigInt(0) },
    ]),
  ).toBe(BigInt(0));
});

it('fractional minor unit salary threshold stays exact through marginal pricing', () => {
  const input = period({
    lines: [line({ netShare: BigInt(2000) })],
    versions: [salaryPlan],
    salaries: [{ employeeId: 'employee-a', effectiveFrom: '2026-10-31', amount: BigInt(1001) }],
  });
  // 1.25 × 1001 = 1251.25; (2000 − 1251.25) × 10% = 74.875 → 75 minor units.
  expect(computePeriod(input)).toEqual({
    ok: true,
    perSource: new Map([['line:a', BigInt(75)]]),
    total: BigInt(75),
  });
  // The exact threshold on the scale of 100 is 125125; this is not 1251 rounded minor units.
  expect(resolveCommissionPlan(salaryPlan, BigInt(1001))).toEqual({
    ok: true,
    plan: {
      base: { enabled: false },
      tiers: {
        enabled: true,
        accumulator: 'AMOUNT',
        mode: 'MARGINAL',
        thresholdScale: BigInt(100),
        steps: [{ from: BigInt(125125), calc: pct(BigInt(1000)) }],
      },
    },
  });
});

it('WHOLE does not prematurely reach a fractional salary threshold', () => {
  const tiers = {
    enabled: true,
    accumulator: 'AMOUNT',
    mode: 'WHOLE',
    steps: [{ from: { kind: 'SALARY_MULTIPLE', value: BigInt(125) }, calc: fixed(BigInt(2000)) }],
  } as const;
  const input = period({
    lines: [line({ netShare: BigInt(1251) })],
    versions: [version({ base: { enabled: false }, tiers })],
    salaries: [{ employeeId: 'employee-a', effectiveFrom: '2026-10-01', amount: BigInt(1001) }],
  });
  // 1251 < 1251.25: zero; adding one minor unit lifts 1252 over the threshold and pays the fixed 2000.
  expect(computePeriod(input)).toEqual({
    ok: true,
    perSource: new Map([['line:a', BigInt(0)]]),
    total: BigInt(0),
  });
  expect(computePeriod({ ...input, lines: [line({ netShare: BigInt(1252) })] })).toEqual({
    ok: true,
    perSource: new Map([['line:a', BigInt(2000)]]),
    total: BigInt(2000),
  });
});

it('ordinary and whole-period versions use createdAt then version, with accumulators spanning changes', () => {
  const tiers = {
    enabled: true,
    accumulator: 'AMOUNT',
    mode: 'MARGINAL',
    steps: [{ from: { kind: 'AMOUNT', value: BigInt(100000) }, calc: pct(BigInt(1000)) }],
  } as const;
  const old = version({ base: { enabled: false }, tiers });
  const whole = version({
    effectiveFrom: '2026-10-20',
    wholePeriod: true,
    createdAt: BigInt(2),
    version: BigInt(2),
    base: { enabled: true, calc: pct(BigInt(100)) },
    tiers,
  });
  const ordinary = version({
    effectiveFrom: '2026-10-25',
    createdAt: BigInt(3),
    version: BigInt(3),
    base: { enabled: true, calc: pct(BigInt(200)) },
    tiers,
  });
  const versions = Object.freeze([ordinary, old, whole]);
  expect(selectCommissionPlanVersion('employee-a', '2026-10-10', versions)).toBe(whole);
  expect(selectCommissionPlanVersion('employee-a', '2026-10-25', versions)).toBe(ordinary);
  expect(selectCommissionPlanVersion('employee-a', '2026-09-30', versions)).toBeNull();
  expect(selectCommissionPlanVersion('employee-b', '2026-10-25', versions)).toBeNull();
  // Before the threshold: 100000 × 1% = 1000; the later version does not zero the threshold: 2% + 10% = 12000.
  expect(
    computePeriod(
      period({
        versions,
        lines: [
          line(),
          line({ lineId: 'b', occurredAt: BigInt(2), businessDate: '2026-10-25' }),
        ],
      }),
    ),
  ).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(1000)],
      ['line:b', BigInt(12000)],
    ]),
    total: BigInt(13000),
  });
});

it('equal createdAt picks greatest version, and whole-period does not reach the previous month', () => {
  const first = version({ version: BigInt(1), createdAt: BigInt(10) });
  const winner = version({ version: BigInt(3), createdAt: BigInt(10) });
  expect(selectCommissionPlanVersion('employee-a', '2026-10-01', [winner, first])).toBe(winner);
  expect(
    selectCommissionPlanVersion('employee-a', '2026-10-31', [
      version({
        effectiveFrom: '2026-11-20',
        wholePeriod: true,
      }),
    ]),
  ).toBeNull();
});

it('business date at 21:30 UTC uses the next Kuwait date for version eligibility', () => {
  // 30 September 21:30 UTC = 1 October 00:30 in Kuwait; 100000 × 10% = 10000.
  expect(
    computePeriod(
      period({
        lines: [
          line({
            occurredAt: BigInt(1790803800000000),
            businessDate: '2026-10-01',
          }),
        ],
      }),
    ),
  ).toEqual({ ok: true, perSource: new Map([['line:a', BigInt(10000)]]), total: BigInt(10000) });
});

it.each(['line', 'sale'] as const)(
  'D-57 missing salary rejects a %s even when its value is zero',
  (kind) => {
    const input = period({
      versions: [salaryPlan],
      lines: kind === 'line' ? [line({ netShare: BigInt(0) })] : [],
      sales: kind === 'sale' ? [sale({ pricePaid: BigInt(0) })] : [],
    });
    expect(computePeriod(input)).toEqual({ ok: false, code: 'NO_SALARY' });
    expect(resolveCommissionPlan(salaryPlan, null)).toEqual({ ok: false, code: 'NO_SALARY' });
  },
);

it('a zero salary exists and disabled tiers do not require salary', () => {
  // A zero salary makes the threshold zero; 100000 × 10% = 10000.
  expect(
    computePeriod(
      period({
        versions: [salaryPlan],
        lines: [line()],
        salaries: [{ employeeId: 'employee-a', effectiveFrom: '2026-10-01', amount: BigInt(0) }],
      }),
    ),
  ).toEqual({ ok: true, perSource: new Map([['line:a', BigInt(10000)]]), total: BigInt(10000) });
  expect(resolveCommissionPlan(version(), null).ok).toBe(true);
});
