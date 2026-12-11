import { computePeriod } from '../period-commission';
import type { CommissionTierStep } from '../plan-types';
import { fixed, line, pct, period, version } from './engine-ii-fixtures';

const steps = (
  first: CommissionTierStep['calc'],
  second: CommissionTierStep['calc'],
): CommissionTierStep[] => [
  { from: { kind: 'AMOUNT', value: BigInt(0) }, calc: first },
  { from: { kind: 'AMOUNT', value: BigInt(50000) }, calc: second },
];

it.each([
  // PCT→PCT: 50000 × 5% + 50000 × 10% = 7500 minor units.
  [pct(BigInt(500)), pct(BigInt(1000)), 'MARGINAL', BigInt(7500)],
  // PCT→FIXED: touching the fixed tier keeps the old percentage, 100000 × 5% = 5000.
  [pct(BigInt(500)), fixed(BigInt(2000)), 'MARGINAL', BigInt(5000)],
  // FIXED→PCT: touching the fixed tier keeps the old percentage, 2000 × 100% = 2000.
  [fixed(BigInt(2000)), pct(BigInt(1000)), 'MARGINAL', BigInt(2000)],
  // WHOLE reaches the second percentage: 100000 × 10% = 10000.
  [pct(BigInt(500)), pct(BigInt(1000)), 'WHOLE', BigInt(10000)],
  // WHOLE reaches the second fixed tier: 2000 × 100% = 2000.
  [pct(BigInt(500)), fixed(BigInt(2000)), 'WHOLE', BigInt(2000)],
  // WHOLE replaces the fixed tier with the second percentage: 100000 × 10% = 10000.
  [fixed(BigInt(2000)), pct(BigInt(1000)), 'WHOLE', BigInt(10000)],
] as const)('crossing %o → %o in %s', (first, second, mode, expected) => {
  expect(
    computePeriod(
      period({
        lines: [line()],
        versions: [
          version({
            base: { enabled: false },
            tiers: { enabled: true, accumulator: 'AMOUNT', mode, steps: steps(first, second) },
          }),
        ],
      }),
    ),
  ).toEqual({ ok: true, perSource: new Map([['line:a', expected]]), total: expected });
});

it.each(['MARGINAL', 'WHOLE'] as const)(
  'counts=false earns without moving %s accumulator',
  (mode) => {
    const input = period({
      lines: [
        line({ lineId: 'a', ruleSnapshot: { kind: 'ZERO' } }),
        line({ lineId: 'b', occurredAt: BigInt(2), counts: false, netShare: BigInt(900000) }),
        line({ lineId: 'c', occurredAt: BigInt(3) }),
      ],
      versions: [
        version({
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode,
            accumulator: 'AMOUNT',
            steps: [
              { from: { kind: 'AMOUNT', value: BigInt(100000) }, calc: pct(BigInt(1000)) },
              { from: { kind: 'AMOUNT', value: BigInt(300000) }, calc: pct(BigInt(2000)) },
            ],
          },
        }),
      ],
    });
    // Only a and c accumulate 200000; the excluded b earns 900000 × 10% = 90000, and c earns 10000.
    expect(computePeriod(input)).toEqual({
      ok: true,
      perSource: new Map([
        ['line:a', BigInt(0)],
        ['line:b', BigInt(90000)],
        ['line:c', BigInt(10000)],
      ]),
      total: BigInt(100000),
    });
  },
);

it('SESSIONS MARGINAL uses the step before a half-share line; all rules advance counted lines', () => {
  const selected = version({
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'SESSIONS',
      steps: [
        { from: { kind: 'SESSIONS', value: BigInt(1) }, calc: fixed(BigInt(2000)) },
        { from: { kind: 'SESSIONS', value: BigInt(2) }, calc: pct(BigInt(2000)) },
      ],
    },
  });
  // a counts a session despite ZERO; b at 1 pays 2000 × half = 1000; c at 2 pays 50000 × 20% = 10000.
  const lines = [
    line({ ruleSnapshot: { kind: 'ZERO' } }),
    line({ lineId: 'b', occurredAt: BigInt(2), netShare: BigInt(50000), shareBps: BigInt(5000) }),
    line({ lineId: 'c', occurredAt: BigInt(3), netShare: BigInt(50000), shareBps: BigInt(5000) }),
  ];
  expect(computePeriod(period({ lines, versions: [selected] }))).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(0)],
      ['line:b', BigInt(1000)],
      ['line:c', BigInt(10000)],
    ]),
    total: BigInt(11000),
  });
});

it('WHOLE reaches x=from exactly and scales FIXED by a half share', () => {
  // The final two sessions meet the threshold; the fixed 2000 × half = 1000 per line, total 2000.
  expect(
    computePeriod(
      period({
        lines: [
          line({ shareBps: BigInt(5000) }),
          line({ lineId: 'b', occurredAt: BigInt(2), shareBps: BigInt(5000) }),
        ],
        versions: [
          version({
            base: { enabled: false },
            tiers: {
              enabled: true,
              mode: 'WHOLE',
              accumulator: 'SESSIONS',
              steps: [{ from: { kind: 'SESSIONS', value: BigInt(2) }, calc: fixed(BigInt(2000)) }],
            },
          }),
        ],
      }),
    ),
  ).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(1000)],
      ['line:b', BigInt(1000)],
    ]),
    total: BigInt(2000),
  });
});

it('WHOLE below its first step pays no tiers', () => {
  // One session is below the two-session threshold: the tier is zero, the base is 100000 × 10% = 10000.
  expect(
    computePeriod(
      period({
        lines: [line()],
        versions: [
          version({
            tiers: {
              enabled: true,
              accumulator: 'SESSIONS',
              mode: 'WHOLE',
              steps: [{ from: { kind: 'SESSIONS', value: BigInt(2) }, calc: fixed(BigInt(2000)) }],
            },
          }),
        ],
      }),
    ),
  ).toEqual({ ok: true, perSource: new Map([['line:a', BigInt(10000)]]), total: BigInt(10000) });
});

it.each([
  // The excluded b does not count a session: at x=1 the fixed 2000 × half = 1000 is paid, and c pays the same fixed; the total is 2000.
  ['MARGINAL', BigInt(1000), BigInt(2000)],
  // The final two sessions come from a and c only: WHOLE pays 50000 × 20% = 10000 for each of b and c; the total is 20000.
  ['WHOLE', BigInt(10000), BigInt(20000)],
] as const)(
  'SESSIONS counts=false stays eligible without advancing %s',
  (mode, expected, total) => {
    expect(
      computePeriod(
        period({
          lines: [
            line({ ruleSnapshot: { kind: 'ZERO' } }),
            line({
              lineId: 'b',
              occurredAt: BigInt(2),
              counts: false,
              netShare: BigInt(50000),
              shareBps: BigInt(5000),
            }),
            line({
              lineId: 'c',
              occurredAt: BigInt(3),
              netShare: BigInt(50000),
              shareBps: BigInt(5000),
            }),
          ],
          versions: [
            version({
              base: { enabled: false },
              tiers: {
                enabled: true,
                accumulator: 'SESSIONS',
                mode,
                steps: [
                  { from: { kind: 'SESSIONS', value: BigInt(1) }, calc: fixed(BigInt(2000)) },
                  { from: { kind: 'SESSIONS', value: BigInt(2) }, calc: pct(BigInt(2000)) },
                  { from: { kind: 'SESSIONS', value: BigInt(3) }, calc: fixed(BigInt(90000)) },
                ],
              },
            }),
          ],
        }),
      ),
    ).toEqual({
      ok: true,
      perSource: new Map([
        ['line:a', BigInt(0)],
        ['line:b', expected],
        ['line:c', expected],
      ]),
      total,
    });
  },
);
