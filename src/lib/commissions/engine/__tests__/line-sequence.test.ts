import { advanceAmountAccumulator } from '../amount-accumulator';
import type {
  CommissionLineOrder,
  CommissionPricingLine,
  MarginalAmountPlan,
  ServiceCommissionRule,
} from '../commission-types';
import { computeLineCommission } from '../line-commission';
import { orderCommissionLines } from '../line-order';
import { allocateLineShares } from '../line-shares';

type PricedLine = CommissionLineOrder &
  CommissionPricingLine & {
    readonly rule: ServiceCommissionRule;
    readonly plan: MarginalAmountPlan;
  };
const plan: MarginalAmountPlan = {
  base: { enabled: false },
  tiers: {
    enabled: true,
    mode: 'MARGINAL',
    accumulator: 'AMOUNT',
    steps: [{ from: BigInt(500000), calc: { kind: 'PCT', value: BigInt(500) } }],
  },
};
const row = (
  lineId: string,
  occurredAt: bigint,
  netShare: bigint,
  patch: Partial<PricedLine> = {},
): PricedLine => ({
  lineId,
  occurredAt,
  recordedAt: occurredAt,
  netShare,
  shareBps: BigInt(10000),
  counts: true,
  rule: { kind: 'FOLLOW_PLAN' },
  plan,
  ...patch,
});

// Simulates the composition of the functions only; the period selection, the version
// selection and computePeriod stay outside PR 29.
function priceSequence(lines: readonly PricedLine[]) {
  let accumulator = BigInt(0);
  const amounts = new Map<string, bigint>();
  for (const line of orderCommissionLines(lines)) {
    const result = computeLineCommission(line, line.rule, line.plan, accumulator);
    if (!result.ok) throw new Error(result.code);
    amounts.set(line.lineId, result.amount);
    accumulator = advanceAmountAccumulator(accumulator, line);
  }
  return {
    amounts,
    accumulator,
    total: [...amounts.values()].reduce((sum, amount) => sum + amount, BigInt(0)),
  };
}

it.each([
  { kind: 'ZERO' },
  { kind: 'PCT', value: BigInt(1000) },
  { kind: 'FIXED', value: BigInt(1000) },
] satisfies ServiceCommissionRule[])(
  'CE1-AMOUNT counted override %o still advances the next FOLLOW_PLAN tier',
  (rule) => {
    const result = priceSequence([
      row('a', BigInt(1), BigInt(600000), { rule }),
      row('b', BigInt(2), BigInt(400000)),
    ]);
    expect(result.amounts.get('b')).toBe(BigInt(20000));
    expect(result.accumulator).toBe(BigInt(1000000));
  },
);

it('CE1-AMOUNT excluded lines earn at position but do not move later tiers', () => {
  const result = priceSequence([
    row('a', BigInt(1), BigInt(600000)),
    row('excluded', BigInt(2), BigInt(400000), { counts: false }),
    row('b', BigInt(3), BigInt(400000)),
  ]);
  expect(result.amounts).toEqual(
    new Map([
      ['a', BigInt(5000)],
      ['excluded', BigInt(20000)],
      ['b', BigInt(20000)],
    ]),
  );
  expect(result.accumulator).toBe(BigInt(1000000));
});

it('CE1-AMOUNT keeps the period accumulator when the caller supplies a different plan', () => {
  const changed: MarginalAmountPlan = {
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [{ from: BigInt(500000), calc: { kind: 'PCT', value: BigInt(1000) } }],
    },
  };
  const result = priceSequence([
    row('a', BigInt(1), BigInt(600000)),
    row('b', BigInt(2), BigInt(400000), { plan: changed }),
  ]);
  expect(result.amounts).toEqual(
    new Map([
      ['a', BigInt(5000)],
      ['b', BigInt(40000)],
    ]),
  );
});

it('CE1-MARGINAL a FIXED crossing keeps old PCT; the next line uses FIXED', () => {
  const selected: MarginalAmountPlan = {
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [
        { from: BigInt(0), calc: { kind: 'PCT', value: BigInt(500) } },
        { from: BigInt(100000), calc: { kind: 'FIXED', value: BigInt(2000) } },
      ],
    },
  };
  const result = priceSequence([
    row('a', BigInt(1), BigInt(60000), { plan: selected }),
    row('b', BigInt(2), BigInt(60000), { plan: selected }),
    row('c', BigInt(3), BigInt(10000), { plan: selected }),
  ]);
  expect(result.amounts).toEqual(
    new Map([
      ['a', BigInt(3000)],
      ['b', BigInt(3000)],
      ['c', BigInt(2000)],
    ]),
  );
});

it('CE1-ORDER permutations converge and a late earlier insertion reprices later estimates', () => {
  const later = Object.freeze(row('b', BigInt(2), BigInt(400000)));
  const earlier = Object.freeze(row('a', BigInt(1), BigInt(600000), { recordedAt: BigInt(99) }));
  expect(priceSequence([later]).amounts.get('b')).toBe(BigInt(0));
  const result = priceSequence(Object.freeze([later, earlier]));
  expect(result.amounts).toEqual(
    new Map([
      ['a', BigInt(5000)],
      ['b', BigInt(20000)],
    ]),
  );
  expect(priceSequence([earlier, later])).toEqual(result);
});

it('CE1-SHARES amount thresholds use allocated net share; FIXED uses original performer bps', () => {
  const shares = allocateLineShares(BigInt(1), [
    { employeeId: 'a', shareBps: BigInt(5000) },
    { employeeId: 'b', shareBps: BigInt(5000) },
  ]);
  expect(
    computeLineCommission(
      row('a', BigInt(1), shares.get('a') ?? BigInt(0), { shareBps: BigInt(5000) }),
      { kind: 'PCT', value: BigInt(5000) },
      null,
      BigInt(0),
    ),
  ).toEqual({ ok: true, amount: BigInt(1) });
  expect(
    computeLineCommission(
      row('b', BigInt(1), shares.get('b') ?? BigInt(0), { shareBps: BigInt(5000) }),
      { kind: 'FIXED', value: BigInt(1) },
      null,
      BigInt(0),
    ),
  ).toEqual({ ok: true, amount: BigInt(1) });
});

it('CE1-ROUND totals sum rounded lines instead of rounding the raw period sum', () => {
  const tiny: MarginalAmountPlan = {
    base: { enabled: true, calc: { kind: 'PCT', value: BigInt(5000) } },
    tiers: { enabled: false },
  };
  expect(
    priceSequence([
      row('a', BigInt(1), BigInt(1), { plan: tiny }),
      row('b', BigInt(2), BigInt(1), { plan: tiny }),
    ]).total,
  ).toBe(BigInt(2));
});
