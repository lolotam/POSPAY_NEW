import type { ServiceCommissionOverride, ServiceCommissionRule } from '../commission-types';
import { computePeriod } from '../period-commission';
import { validateCommissionPlan } from '../plan-validation';
import type {
  CommissionPackageSale,
  CommissionPlanVersion,
  PeriodCommissionLine,
} from '../plan-types';
import { fixed, line, pct, period, sale, version } from './engine-ii-fixtures';

// Suggestions for the owner, not the salon plans. Every scenario shows one capability the engine supports and that is not chosen yet.
// The numbers are calculated by hand.

const sessions = (count: number, netShare: bigint): PeriodCommissionLine[] =>
  Array.from({ length: count }, (_, index) =>
    line({ lineId: String(index + 1), occurredAt: BigInt(index + 1), netShare }),
  );

const expectSources = (
  plan: CommissionPlanVersion,
  input: {
    readonly lines?: readonly PeriodCommissionLine[];
    readonly sales?: readonly CommissionPackageSale[];
    readonly overrides?: readonly ServiceCommissionOverride[];
  },
  entries: readonly (readonly [string, bigint])[],
  total: bigint,
) => {
  expect(
    computePeriod(
      period({
        lines: input.lines ?? [],
        sales: input.sales ?? [],
        overrides: input.overrides ?? [],
        versions: [plan],
      }),
    ),
  ).toEqual({ ok: true, perSource: new Map(entries), total });
};

const accepts = (plan: CommissionPlanVersion) => {
  expect(validateCommissionPlan(plan)).toEqual({ ok: true });
};

const override = (serviceId: string, rule: ServiceCommissionRule): ServiceCommissionOverride => ({
  id: `override-${serviceId}`,
  employeeId: 'employee-a',
  serviceId,
  effectiveFrom: '2026-10-01',
  createdAt: BigInt(1),
  rule,
});

describe('S1 fixed amount per session', () => {
  // A fixed amount on the share, without tiers: the full session takes the whole amount.
  const plan = version({ base: { enabled: true, calc: fixed(BigInt(2000)) }, tiers: { enabled: false } });

  it('pays 2.000 on each of three full sessions', () => {
    // 2.000 × a full share × 3 = 6.000. The session value is not part of the fixed amount.
    const lines = sessions(3, BigInt(10000));
    expectSources(
      plan,
      { lines },
      lines.map((row): [string, bigint] => [`line:${row.lineId}`, BigInt(2000)]),
      BigInt(6000),
    );
  });

  it('pays half the fixed amount on a 50/50 share', () => {
    // shareBps 5000: 2.000 × 50% = 1.000.
    expectSources(
      plan,
      { lines: [line({ shareBps: BigInt(5000), netShare: BigInt(50000) })] },
      [['line:a', BigInt(1000)]],
      BigInt(1000),
    );
  });

  it('passes the §5.7 validator', () => {
    accepts(plan);
  });
});

describe('S2 bonus per session after a session count', () => {
  // The bonus is fixed on the session whose preceding count reached 40, not on the session value.
  const plan = version({
    base: { enabled: false },
    tiers: {
      enabled: true,
      accumulator: 'SESSIONS',
      mode: 'MARGINAL',
      steps: [{ from: { kind: 'SESSIONS', value: BigInt(40) }, calc: fixed(BigInt(3000)) }],
    },
  });

  it('pays 3.000 only on the 41st and 42nd sessions', () => {
    // The session is priced by the count that precedes it: sessions 1–40 have x from 0 to 39 and pay zero,
    // and sessions 41 and 42 have x = 40 and 41 so they pay 3.000. The total 6.000.
    const lines = sessions(42, BigInt(10000));
    expectSources(
      plan,
      { lines },
      lines.map((row, index): [string, bigint] => [
        `line:${row.lineId}`,
        index < 40 ? BigInt(0) : BigInt(3000),
      ]),
      BigInt(6000),
    );
  });

  it('passes the §5.7 validator', () => {
    accepts(plan);
  });
});

describe('S3 two marginal amount tiers', () => {
  // Two marginal tiers: 5% from 1,000 and then 10% from 2,000. The base is closed.
  const plan = version({
    base: { enabled: false },
    tiers: {
      enabled: true,
      accumulator: 'AMOUNT',
      mode: 'MARGINAL',
      steps: [
        { from: { kind: 'AMOUNT', value: BigInt(1000000) }, calc: pct(BigInt(500)) },
        { from: { kind: 'AMOUNT', value: BigInt(2000000) }, calc: pct(BigInt(1000)) },
      ],
    },
  });

  it('splits 1,500 then 1,000 across 5% and 10%', () => {
    // 0→1,500: 500 × 5% = 25.000. 1,500→2,500: 500 × 5% + 500 × 10% = 75.000. The total 100.000.
    const lines = [
      line({ netShare: BigInt(1500000) }),
      line({ lineId: 'b', occurredAt: BigInt(2), netShare: BigInt(1000000) }),
    ];
    expectSources(
      plan,
      { lines },
      [
        ['line:a', BigInt(25000)],
        ['line:b', BigInt(75000)],
      ],
      BigInt(100000),
    );
  });

  it('passes the §5.7 validator', () => {
    accepts(plan);
  });
});

describe('S4 base plus a marginal tier', () => {
  // 2% on every line, and 5% extra on the part above 1,000. The base adds up and does not replace.
  const plan = version({
    base: { enabled: true, calc: pct(BigInt(200)) },
    tiers: {
      enabled: true,
      accumulator: 'AMOUNT',
      mode: 'MARGINAL',
      steps: [{ from: { kind: 'AMOUNT', value: BigInt(1000000) }, calc: pct(BigInt(500)) }],
    },
  });

  it('adds 2% on both lines and 5% only on the part above 1,000', () => {
    // The first line 800 × 2% = 16.000. The second 700 × 2% = 14.000 plus (1,500 − 1,000) × 5% = 25.000.
    // 14.000 + 25.000 = 39.000. The total 55.000.
    const lines = [
      line({ netShare: BigInt(800000) }),
      line({ lineId: 'b', occurredAt: BigInt(2), netShare: BigInt(700000) }),
    ];
    expectSources(
      plan,
      { lines },
      [
        ['line:a', BigInt(16000)],
        ['line:b', BigInt(39000)],
      ],
      BigInt(55000),
    );
  });

  it('passes the §5.7 validator', () => {
    accepts(plan);
  });
});

describe('S5 package-sale commission', () => {
  const paid = sale({ pricePaid: BigInt(300000), refundedAmount: BigInt(100000) });

  it('pays 3% of the price still paid', () => {
    // (300.000 − 100.000) × 3% = 6.000. The sale is not part of the session accumulator.
    const plan = version({
      base: { enabled: false },
      packageSale: { enabled: true, calc: pct(BigInt(300)) },
    });
    accepts(plan);
    expectSources(plan, { sales: [paid] }, [['sale:sale-a', BigInt(6000)]], BigInt(6000));
  });

  it('scales a fixed sale amount by the share of the price still paid', () => {
    // 5.000 × 200/300 = 3.3333… and the third is not half, so the rounding to the nearest minor unit = 3.333.
    const plan = version({
      base: { enabled: false },
      packageSale: { enabled: true, calc: fixed(BigInt(5000)) },
    });
    accepts(plan);
    expectSources(plan, { sales: [paid] }, [['sale:sale-a', BigInt(3333)]], BigInt(3333));
  });
});

describe('S6 per-service exception', () => {
  // The override replaces the plan for that service only; a service without an override stays on 1%.
  const plan = version({ base: { enabled: true, calc: pct(BigInt(100)) }, tiers: { enabled: false } });

  it('pays the override instead of 1%, including a zero exception', () => {
    // The fixed 10.000 on a full share instead of 1.500. ZERO pays zero instead of 1%. And the third 150.000 × 1% = 1.500.
    const lines = [
      line({ serviceId: 'service-fixed', netShare: BigInt(150000) }),
      line({ lineId: 'b', occurredAt: BigInt(2), serviceId: 'service-zero', netShare: BigInt(150000) }),
      line({ lineId: 'c', occurredAt: BigInt(3), serviceId: 'service-plan', netShare: BigInt(150000) }),
    ];
    expectSources(
      plan,
      {
        lines,
        overrides: [
          override('service-fixed', fixed(BigInt(10000))),
          override('service-zero', { kind: 'ZERO' }),
        ],
      },
      [
        ['line:a', BigInt(10000)],
        ['line:b', BigInt(0)],
        ['line:c', BigInt(1500)],
      ],
      BigInt(11500),
    );
  });

  it('passes the §5.7 validator', () => {
    accepts(plan);
  });
});

describe('S7 whole session tiers', () => {
  // WHOLE reprices every session by the step the final count reached, not by the count at the time of the session.
  const plan = version({
    base: { enabled: false },
    tiers: {
      enabled: true,
      accumulator: 'SESSIONS',
      mode: 'WHOLE',
      steps: [
        { from: { kind: 'SESSIONS', value: BigInt(0) }, calc: fixed(BigInt(1000)) },
        { from: { kind: 'SESSIONS', value: BigInt(30) }, calc: fixed(BigInt(1500)) },
      ],
    },
  });

  it('pays 1.000 each when the month ends on 29 sessions', () => {
    // X = 29 is less than 30, so the step from 0: 1.000 × 29 = 29.000.
    const lines = sessions(29, BigInt(10000));
    expectSources(
      plan,
      { lines },
      lines.map((row): [string, bigint] => [`line:${row.lineId}`, BigInt(1000)]),
      BigInt(29000),
    );
  });

  it('reprices every session at 1.500 once the month reaches 30', () => {
    // X = 30 reaches the second step, so every session including the first becomes 1.500. The total 45.000.
    const lines = sessions(30, BigInt(10000));
    expectSources(
      plan,
      { lines },
      lines.map((row): [string, bigint] => [`line:${row.lineId}`, BigInt(1500)]),
      BigInt(45000),
    );
  });

  it('passes the §5.7 validator', () => {
    accepts(plan);
  });
});
