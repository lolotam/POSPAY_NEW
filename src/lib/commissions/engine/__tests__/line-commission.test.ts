import * as kernel from '../domain';

import { advanceAmountAccumulator } from '../amount-accumulator';
import { computeCalcNumerator } from '../commission-calc';
import type {
  CommissionCalc,
  CommissionPricingLine,
  MarginalAmountPlan,
  ServiceCommissionRule,
} from '../commission-types';
import { computeFollowPlanLine, computeLineCommission } from '../line-commission';

const line = (
  netShare = BigInt(100000),
  shareBps = BigInt(10000),
  counts = true,
): CommissionPricingLine => ({
  netShare,
  shareBps,
  counts,
});
const pct = (value: bigint): CommissionCalc => ({ kind: 'PCT', value });
const fixed = (value: bigint): CommissionCalc => ({ kind: 'FIXED', value });
const plan: MarginalAmountPlan = {
  base: { enabled: true, calc: pct(BigInt(100)) },
  tiers: {
    enabled: true,
    mode: 'MARGINAL',
    accumulator: 'AMOUNT',
    steps: [{ from: BigInt(0), calc: pct(BigInt(500)) }],
  },
};

it.each([
  [false, false, BigInt(0)],
  [true, false, BigInt(1000)],
  [false, true, BigInt(5000)],
  [true, true, BigInt(6000)],
] as const)('CE1-PLAN independent switches base=%s tiers=%s', (base, tiers, expected) => {
  const selected: MarginalAmountPlan = {
    base: base ? plan.base : { enabled: false },
    tiers: tiers ? plan.tiers : { enabled: false },
  };
  expect(
    computeFollowPlanLine(Object.freeze(line()), Object.freeze(selected), BigInt(0)),
  ).toBe(expected);
});

it.each([
  [pct(BigInt(500)), BigInt(2500)],
  [fixed(BigInt(2000)), BigInt(1000)],
] as const)('CE1-PLAN base %o scales by the correct share', (calc, expected) => {
  expect(
    computeFollowPlanLine(
      line(BigInt(50000), BigInt(5000)),
      { base: { enabled: true, calc }, tiers: { enabled: false } },
      BigInt(0),
    ),
  ).toBe(expected);
});

it('CE1-ROUND adds exact base and tier fractions before rounding once', () => {
  // The base 0.25 minor units + the tier 0.25 minor units = half a minor unit, not the sum of two rounded zeros.
  const tiny: MarginalAmountPlan = {
    base: { enabled: true, calc: pct(BigInt(2500)) },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [{ from: BigInt(0), calc: pct(BigInt(2500)) }],
    },
  };
  expect(computeFollowPlanLine(line(BigInt(1)), tiny, BigInt(0))).toBe(BigInt(1));
});

it('CE1-ROUND accumulates multiple fractional tier parts before one rounding', () => {
  const tiny: MarginalAmountPlan = {
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [
        { from: BigInt(0), calc: pct(BigInt(2500)) },
        { from: BigInt(1), calc: pct(BigInt(2500)) },
      ],
    },
  };
  expect(computeFollowPlanLine(line(BigInt(2)), tiny, BigInt(0))).toBe(BigInt(1));
});

it.each([
  [{ kind: 'ZERO' }, BigInt(0)],
  [{ kind: 'PCT', value: BigInt(500) }, BigInt(2500)],
  [{ kind: 'FIXED', value: BigInt(2000) }, BigInt(1000)],
  [{ kind: 'FOLLOW_PLAN' }, BigInt(3000)],
] satisfies [ServiceCommissionRule, bigint][])(
  'CE1-RULE %o replaces both plan parts unless FOLLOW_PLAN',
  (rule, amount) => {
    expect(
      computeLineCommission(line(BigInt(50000), BigInt(5000)), rule, plan, BigInt(0)),
    ).toEqual({
      ok: true,
      amount,
    });
  },
);

it.each([BigInt(0), BigInt(1), BigInt(100000)])(
  'CE1-PLAN missing plan for share %s is NO_PLAN',
  (netShare) => {
    expect(
      computeLineCommission(line(netShare), { kind: 'FOLLOW_PLAN' }, null, BigInt(0)),
    ).toEqual({
      ok: false,
      code: 'NO_PLAN',
    });
  },
);

it.each([
  [{ kind: 'ZERO' }, BigInt(0)],
  [{ kind: 'PCT', value: BigInt(5000) }, BigInt(1)],
  [{ kind: 'FIXED', value: BigInt(1) }, BigInt(1)],
] satisfies [ServiceCommissionRule, bigint][])(
  'CE1-ROUND override %o needs no plan, including half minor units',
  (rule, amount) => {
    expect(
      computeLineCommission(line(BigInt(1), BigInt(5000)), rule, null, BigInt(0)),
    ).toEqual({ ok: true, amount });
  },
);

it.each([
  [BigInt(1), BigInt(4999), BigInt(0)],
  [BigInt(1), BigInt(5000), BigInt(1)],
  [BigInt(1), BigInt(5001), BigInt(1)],
  [-BigInt(1), BigInt(4999), BigInt(0)],
  [-BigInt(1), BigInt(5000), -BigInt(1)],
  [-BigInt(1), BigInt(5001), -BigInt(1)],
] as const)('CE1-ROUND signed PCT %s × %s bps', (netShare, bps, amount) => {
  expect(computeLineCommission(line(netShare), pct(bps), null, BigInt(0))).toEqual({
    ok: true,
    amount,
  });
  expect(
    computeFollowPlanLine(
      line(netShare),
      { base: { enabled: true, calc: pct(bps) }, tiers: { enabled: false } },
      BigInt(0),
    ),
  ).toBe(amount);
});

it.each(['ZERO', 'PCT', 'FIXED', 'FOLLOW_PLAN'] as const)(
  'CE1-ROUND %s calls shared roundMills exactly once',
  (kind) => {
    const spy = jest.spyOn(kernel, 'roundMills');
    try {
      const rule: ServiceCommissionRule =
        kind === 'PCT' || kind === 'FIXED' ? { kind, value: BigInt(1) } : { kind };
      computeLineCommission(line(BigInt(1), BigInt(5000)), rule, plan, BigInt(0));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  },
);

it('CE1-PLAN adds a FIXED base to the active FIXED tier without intermediate rounding', () => {
  const selected: MarginalAmountPlan = {
    base: { enabled: true, calc: fixed(BigInt(1)) },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [{ from: BigInt(0), calc: fixed(BigInt(1)) }],
    },
  };
  expect(computeFollowPlanLine(line(BigInt(0), BigInt(5000)), selected, BigInt(0))).toBe(
    BigInt(1),
  );
});

it('CE1-AMOUNT advances only counted shares after pricing, never mutating input', () => {
  expect(
    advanceAmountAccumulator(BigInt(100), Object.freeze(line(BigInt(50), BigInt(5000), true))),
  ).toBe(BigInt(150));
  expect(
    advanceAmountAccumulator(BigInt(100), Object.freeze(line(BigInt(50), BigInt(5000), false))),
  ).toBe(BigInt(100));
  expect(advanceAmountAccumulator(BigInt(100), line(BigInt(0)))).toBe(BigInt(100));
  expect(
    advanceAmountAccumulator(
      BigInt(99_999_999_999_999),
      line(BigInt(99_999_999_999_999)),
    ),
  ).toBe(BigInt(199_999_999_999_998));
});

it('CE1-ROUND computes exact bigint numerators without losing large values', () => {
  expect(computeCalcNumerator(pct(BigInt(5000)), line(BigInt(99_999_999_999_999)))).toBe(
    BigInt('499999999999995000'),
  );
  expect(computeCalcNumerator(fixed(BigInt(2001)), line(BigInt(10000), BigInt(5000)))).toBe(
    BigInt(10_005_000),
  );
});
