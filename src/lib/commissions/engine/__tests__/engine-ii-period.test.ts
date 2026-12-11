import * as kernel from '../domain';

import { allocateLineShares } from '../line-shares';
import { computePeriod } from '../period-commission';
import type { ServiceCommissionRule } from '../commission-types';
import { fixed, line, pct, period, sale, version } from './engine-ii-fixtures';

it.each([
  // ZERO replaces the base and the tier: zero.
  [{ kind: 'ZERO' }, BigInt(0)],
  // Half the share 50000 × 5% = 2500 minor units.
  [pct(BigInt(500)), BigInt(2500)],
  // The fixed 2000 × half of the performer share = 1000 minor units.
  [fixed(BigInt(2000)), BigInt(1000)],
  // Without an override: the base 50000 × 10% = 5000 and the fixed tier 2000 × half =
  // 1000; 6000.
  [null, BigInt(6000)],
] satisfies [ServiceCommissionRule | null, bigint][])(
  'override %o on a half share',
  (rule, expected) => {
    const input = period({
      lines: [line({ netShare: BigInt(50000), shareBps: BigInt(5000) })],
      versions: [
        version({
          tiers: {
            enabled: true,
            mode: 'WHOLE',
            accumulator: 'SESSIONS',
            steps: [{ from: { kind: 'SESSIONS', value: BigInt(1) }, calc: fixed(BigInt(2000)) }],
          },
        }),
      ],
      overrides:
        rule === null
          ? []
          : [
              {
                id: 'override-a',
                employeeId: 'employee-a',
                serviceId: 'service-a',
                effectiveFrom: '2026-10-10',
                createdAt: BigInt(1),
                rule,
              },
            ],
    });
    expect(computePeriod(input)).toEqual({
      ok: true,
      perSource: new Map([['line:a', expected]]),
      total: expected,
    });
  },
);

it('ties, permutation and late insertion change only chronological pricing, never inputs', () => {
  const selected = version({
    base: { enabled: false },
    tiers: {
      enabled: true,
      accumulator: 'SESSIONS',
      mode: 'MARGINAL',
      steps: [{ from: { kind: 'SESSIONS', value: BigInt(1) }, calc: pct(BigInt(1000)) }],
    },
  });
  const a = Object.freeze(
    line({ netShare: BigInt(10000), occurredAt: BigInt(2), recordedAt: BigInt(2) }),
  );
  const b = Object.freeze(
    line({ lineId: 'b', netShare: BigInt(20000), occurredAt: BigInt(2), recordedAt: BigInt(2) }),
  );
  const c = Object.freeze(
    line({ lineId: 'c', netShare: BigInt(30000), occurredAt: BigInt(2), recordedAt: BigInt(1) }),
  );
  // When the service time ties: c is recorded first so it earns zero; a before b by
  // identity: 1000 then 2000; the total is 3000.
  const expected = {
    ok: true,
    perSource: new Map([
      ['line:c', BigInt(0)],
      ['line:a', BigInt(1000)],
      ['line:b', BigInt(2000)],
    ]),
    total: BigInt(3000),
  };
  for (const lines of [
    [a, b, c],
    [c, a, b],
    [b, c, a],
    [c, b, a],
    [a, c, b],
    [b, a, c],
  ]) {
    expect(computePeriod(period({ lines: Object.freeze(lines), versions: [selected] }))).toEqual(
      expected,
    );
  }
  // Before the late insertion: a is zero and b = 2000; the late one 5000 × no tier =
  // zero and opens the tier for every later line.
  expect(computePeriod(period({ lines: [a, b], versions: [selected] }))).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(0)],
      ['line:b', BigInt(2000)],
    ]),
    total: BigInt(2000),
  });
  expect(
    computePeriod(
      period({
        lines: [
          a,
          b,
          line({ lineId: 'late', occurredAt: BigInt(1), recordedAt: BigInt(99), netShare: BigInt(5000) }),
        ],
        versions: [selected],
      }),
    ),
  ).toEqual({
    ok: true,
    perSource: new Map([
      ['line:late', BigInt(0)],
      ['line:a', BigInt(1000)],
      ['line:b', BigInt(2000)],
    ]),
    total: BigInt(3000),
  });
});

it.each([
  // 5 ÷ 2 floors to 2 per employee; the remaining minor unit goes to the first one: 3 + 2 = 5.
  { net: BigInt(5), bps: [BigInt(5000), BigInt(5000)], shares: [BigInt(3), BigInt(2)] },
  // 7 × [3333,3333,3334] ÷ 10000 floors to [2,2,2]; the remainder goes to the first one:
  // 3 + 2 + 2 = 7.
  {
    net: BigInt(7),
    bps: [BigInt(3333), BigInt(3333), BigInt(3334)],
    shares: [BigInt(3), BigInt(2), BigInt(2)],
  },
] as const)('remainder shares sum to literal net $net', (fixture) => {
  const ids = ['employee-a', 'employee-b', 'employee-c'];
  const performers = fixture.bps.map((shareBps, index) => ({
    employeeId: ids[index] ?? '',
    shareBps,
  }));
  const actual = allocateLineShares(fixture.net, [...performers].reverse());
  expect([...actual.values()]).toEqual(fixture.shares);
  expect([...actual.values()].reduce((sum, share) => sum + share, BigInt(0))).toBe(fixture.net);
});

it('package redemption prices literal slot unit values and sums rounded lines', () => {
  // A package of 10001 is distributed into slots 3333, 3334, 3334; at 10%: 333, 333,
  // 333; the total is 999 and not 1000.
  const lines = [
    line({ netShare: BigInt(3333) }),
    line({ lineId: 'b', occurredAt: BigInt(2), netShare: BigInt(3334) }),
    line({ lineId: 'c', occurredAt: BigInt(3), netShare: BigInt(3334) }),
  ];
  expect(computePeriod(period({ lines }))).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(333)],
      ['line:b', BigInt(333)],
      ['line:c', BigInt(333)],
    ]),
    total: BigInt(999),
  });
});

it('tiny base plus WHOLE tier rounds once per line; total is the sum of rounded lines', () => {
  const spy = jest.spyOn(kernel, 'roundMills');
  try {
    const selected = version({
      base: { enabled: true, calc: pct(BigInt(2500)) },
      tiers: {
        enabled: true,
        accumulator: 'SESSIONS',
        mode: 'WHOLE',
        steps: [{ from: { kind: 'SESSIONS', value: BigInt(1) }, calc: pct(BigInt(2500)) }],
      },
    });
    // Each minor unit × (25% + 25%) = half a minor unit → 1; the two lines add up to 2 and not 1.
    expect(
      computePeriod(
        period({
          lines: [line({ netShare: BigInt(1) }), line({ lineId: 'b', occurredAt: BigInt(2), netShare: BigInt(1) })],
          versions: [selected],
        }),
      ),
    ).toEqual({
      ok: true,
      perSource: new Map([
        ['line:a', BigInt(1)],
        ['line:b', BigInt(1)],
      ]),
      total: BigInt(2),
    });
    expect(spy).toHaveBeenCalledTimes(2);
  } finally {
    spy.mockRestore();
  }
});

it('missing plans reject FOLLOW_PLAN and any seller sale, but standalone rules need no plan', () => {
  expect(
    computePeriod(period({ lines: [line({ netShare: BigInt(0) })], versions: [] })),
  ).toEqual({
    ok: false,
    code: 'NO_PLAN',
  });
  expect(computePeriod(period({ sales: [sale()], versions: [] }))).toEqual({
    ok: false,
    code: 'NO_PLAN',
  });
  // Zero + the percentage 50000 × 10% + the fixed 2000 × half = 6000 without a plan.
  expect(
    computePeriod(
      period({
        versions: [],
        lines: [
          line({ ruleSnapshot: { kind: 'ZERO' } }),
          line({ lineId: 'b', ruleSnapshot: pct(BigInt(1000)), netShare: BigInt(50000) }),
          line({ lineId: 'c', ruleSnapshot: fixed(BigInt(2000)), shareBps: BigInt(5000) }),
        ],
      }),
    ),
  ).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(0)],
      ['line:b', BigInt(5000)],
      ['line:c', BigInt(1000)],
    ]),
    total: BigInt(6000),
  });
});

it('empty period and out-of-scope sources have literal zero total', () => {
  // No eligible sources: an empty sum = zero without asking for a setup.
  expect(
    computePeriod(
      period({
        versions: [],
        lines: [
          line({ employeeId: 'employee-b' }),
          line({ lineId: 'november', businessDate: '2026-11-01' }),
        ],
        sales: [sale({ sellerEmployeeId: null })],
      }),
    ),
  ).toEqual({ ok: true, perSource: new Map(), total: BigInt(0) });
});
