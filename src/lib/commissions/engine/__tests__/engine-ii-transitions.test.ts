import * as kernel from '../domain';

import { computeFollowPlanLine } from '../line-commission';
import { allocateLineShares } from '../line-shares';
import { computePeriod } from '../period-commission';
import { selectCommissionPlanVersion } from '../plan-version';
import { resolveCommissionPlan } from '../salary-thresholds';
import { fixed, line, pct, period, sale, version } from './engine-ii-fixtures';

it('changing accumulator type uses the whole period history, including standalone rules', () => {
  const amount = version({
    base: { enabled: false },
    tiers: {
      enabled: true,
      accumulator: 'AMOUNT',
      mode: 'MARGINAL',
      steps: [{ from: { kind: 'AMOUNT', value: BigInt(100000) }, calc: pct(BigInt(1000)) }],
    },
  });
  const sessions = version({
    effectiveFrom: '2026-10-20',
    createdAt: BigInt(2),
    version: BigInt(2),
    base: { enabled: false },
    tiers: {
      enabled: true,
      accumulator: 'SESSIONS',
      mode: 'MARGINAL',
      steps: [{ from: { kind: 'SESSIONS', value: BigInt(2) }, calc: fixed(BigInt(2000)) }],
    },
  });
  // The standalone a earns 100000 × 5% = 5000; b at 100000 gives 10000; c at two sessions gives 2000.
  const lines = [
    line({ ruleSnapshot: pct(BigInt(500)) }),
    line({ lineId: 'b', occurredAt: BigInt(2) }),
    line({ lineId: 'c', occurredAt: BigInt(3), businessDate: '2026-10-20' }),
  ];
  expect(computePeriod(period({ lines, versions: [amount, sessions] }))).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(5000)],
      ['line:b', BigInt(10000)],
      ['line:c', BigInt(2000)],
    ]),
    total: BigInt(17000),
  });
});

it('WHOLE final accumulator spans versions but each source retains its selected version calc', () => {
  const tiers = {
    enabled: true,
    accumulator: 'SESSIONS',
    mode: 'WHOLE',
    steps: [{ from: { kind: 'SESSIONS', value: BigInt(2) }, calc: pct(BigInt(1000)) }],
  } as const;
  const changed = version({
    effectiveFrom: '2026-10-20',
    createdAt: BigInt(2),
    version: BigInt(2),
    base: { enabled: false },
    tiers: {
      ...tiers,
      steps: [{ from: { kind: 'SESSIONS', value: BigInt(2) }, calc: pct(BigInt(2000)) }],
    },
  });
  // The final is two sessions; the old pays 100000 × 10% = 10000 and the new pays 100000 × 20% = 20000.
  expect(
    computePeriod(
      period({
        lines: [line(), line({ lineId: 'b', occurredAt: BigInt(2), businessDate: '2026-10-20' })],
        versions: [version({ base: { enabled: false }, tiers }), changed],
      }),
    ),
  ).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(10000)],
      ['line:b', BigInt(20000)],
    ]),
    total: BigInt(30000),
  });
});

it('a shared line contributes one session independently to each performer', () => {
  // The net is 7: the shares are 4 and 3; at WHOLE with a one-session threshold and 100%, each performer earns their full share.
  const shares = allocateLineShares(BigInt(7), [
    { employeeId: 'employee-b', shareBps: BigInt(5000) },
    { employeeId: 'employee-a', shareBps: BigInt(5000) },
  ]);
  for (const [employeeId, expected] of [
    ['employee-a', BigInt(4)],
    ['employee-b', BigInt(3)],
  ] as const) {
    const result = computePeriod(
      period({
        employeeId,
        lines: [
          line({
            employeeId,
            netShare: shares.get(employeeId) ?? BigInt(0),
            shareBps: BigInt(5000),
          }),
        ],
        versions: [
          version({
            employeeId,
            base: { enabled: false },
            tiers: {
              enabled: true,
              accumulator: 'SESSIONS',
              mode: 'WHOLE',
              steps: [{ from: { kind: 'SESSIONS', value: BigInt(1) }, calc: pct(BigInt(10000)) }],
            },
          }),
        ],
      }),
    );
    expect(result).toEqual({
      ok: true,
      perSource: new Map([['line:a', expected]]),
      total: expected,
    });
  }
});

it('createdAt outranks effectiveFrom rather than treating plan versions as date-sorted', () => {
  const latestDate = version({ effectiveFrom: '2026-10-15', createdAt: BigInt(1) });
  const latestCreation = version({ effectiveFrom: '2026-10-05', createdAt: BigInt(2) });
  expect(
    selectCommissionPlanVersion('employee-a', '2026-10-20', [latestDate, latestCreation]),
  ).toBe(latestCreation);
});

it('missing plan after successfully priced sources returns no partial payout', () => {
  const input = period({
    versions: [],
    lines: [line({ ruleSnapshot: pct(BigInt(1000)) })],
    sales: [sale()],
  });
  expect(computePeriod(input)).toEqual({ ok: false, code: 'NO_PLAN' });
});

it.each([
  // From x=11: (1251.25 − 11) × 5% + (2011 − 1251.25) × 10% = 137.9875 → 138.
  [pct(BigInt(500)), pct(BigInt(1000)), BigInt(138)],
  // Touching the new FIXED keeps the old percentage for the whole line: 2000 × 5% = 100.
  [pct(BigInt(500)), fixed(BigInt(500)), BigInt(100)],
  // Touching the old FIXED keeps the fixed: 500 × half the share = 250.
  [fixed(BigInt(500)), pct(BigInt(1000)), BigInt(250)],
] as const)('salary-scaled MARGINAL crossing %o → %o rounds once', (first, second, expected) => {
  const plan = version({
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [
        { from: { kind: 'SALARY_MULTIPLE', value: BigInt(1) }, calc: first },
        { from: { kind: 'SALARY_MULTIPLE', value: BigInt(125) }, calc: second },
      ],
    },
  });
  const resolved = resolveCommissionPlan(plan, BigInt(1001));
  expect(resolved.ok).toBe(true);
  if (!resolved.ok) return;
  const spy = jest.spyOn(kernel, 'roundMills');
  try {
    expect(
      computeFollowPlanLine(
        line({ netShare: BigInt(2000), shareBps: BigInt(5000) }),
        resolved.plan,
        BigInt(11),
      ),
    ).toBe(expected);
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
});

it('WHOLE signed half minor units mirror each other through the selected-plan seam', () => {
  const plan = {
    base: { enabled: true, calc: pct(BigInt(2500)) },
    tiers: {
      enabled: true,
      mode: 'WHOLE',
      accumulator: 'SESSIONS',
      steps: [{ from: BigInt(1), calc: pct(BigInt(2500)) }],
    },
  } as const;
  // ±1 × (25% + 25%) = ±0.5; rounding away from zero gives ±1 minor unit.
  expect(computeFollowPlanLine(line({ netShare: BigInt(1) }), plan, BigInt(0), BigInt(1))).toBe(
    BigInt(1),
  );
  expect(computeFollowPlanLine(line({ netShare: -BigInt(1) }), plan, BigInt(0), BigInt(1))).toBe(
    -BigInt(1),
  );
});
