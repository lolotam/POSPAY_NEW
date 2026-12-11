import { computeMarginalTierNumerator } from '../marginal-tiers';
import type { CommissionCalc, CommissionPricingLine, AmountTierStep } from '../commission-types';

const pct = (value: bigint): CommissionCalc => ({ kind: 'PCT', value });
const fixed = (value: bigint): CommissionCalc => ({ kind: 'FIXED', value });
const step = (from: bigint, calc: CommissionCalc): AmountTierStep => ({ from, calc });
const line = (netShare: bigint, counts = true, shareBps = BigInt(10000)): CommissionPricingLine => ({
  netShare,
  counts,
  shareBps,
});

it.each([
  ['no steps', BigInt(0), BigInt(100), [], BigInt(0)],
  ['below first', BigInt(0), BigInt(499999), [step(BigInt(500000), pct(BigInt(500)))], BigInt(0)],
  ['ends at first', BigInt(0), BigInt(500000), [step(BigInt(500000), pct(BigInt(500)))], BigInt(0)],
  [
    'owner C7',
    BigInt(0),
    BigInt(1000000),
    [step(BigInt(500000), pct(BigInt(500)))],
    BigInt(250000000),
  ],
  [
    'starts at first',
    BigInt(500000),
    BigInt(100000),
    [step(BigInt(500000), pct(BigInt(500)))],
    BigInt(50000000),
  ],
  [
    'crosses two PCT steps',
    BigInt(0),
    BigInt(300),
    [step(BigInt(100), pct(BigInt(500))), step(BigInt(200), pct(BigInt(1000)))],
    BigInt(150000),
  ],
  [
    'replaces previous PCT',
    BigInt(200),
    BigInt(100),
    [step(BigInt(0), pct(BigInt(500))), step(BigInt(100), pct(BigInt(1000))), step(BigInt(200), pct(BigInt(2000)))],
    BigInt(200000),
  ],
  [
    'zero net at active FIXED',
    BigInt(100),
    BigInt(0),
    [step(BigInt(0), pct(BigInt(500))), step(BigInt(100), fixed(BigInt(2000)))],
    BigInt(20000000),
  ],
] as const)('CE1-MARGINAL %s', (_name, x, share, steps, expected) => {
  expect(computeMarginalTierNumerator(line(share), steps, x)).toBe(expected);
});

const endpointSteps = [
  step(BigInt(0), pct(BigInt(500))),
  step(BigInt(50000), pct(BigInt(1000))),
  step(BigInt(100000), fixed(BigInt(2000))),
];

it.each([
  [BigInt(59999), BigInt(54_999_000)],
  [BigInt(60000), BigInt(55_000_000)],
  [BigInt(60001), BigInt(30_000_500)],
] as const)('CE1-MARGINAL half-open FIXED endpoint, share %s', (share, expected) => {
  expect(computeMarginalTierNumerator(line(share), endpointSteps, BigInt(40000))).toBe(expected);
});

it.each([
  ['PCT to FIXED', [step(BigInt(0), pct(BigInt(500))), step(BigInt(100), fixed(BigInt(2000)))], BigInt(50), BigInt(100), BigInt(50000)],
  ['FIXED to PCT', [step(BigInt(0), fixed(BigInt(2000))), step(BigInt(100), pct(BigInt(1000)))], BigInt(50), BigInt(100), BigInt(20000000)],
  ['below first FIXED', [step(BigInt(100), fixed(BigInt(2000)))], BigInt(50), BigInt(100), BigInt(0)],
  ['starts at FIXED', [step(BigInt(100), fixed(BigInt(2000)))], BigInt(100), BigInt(1), BigInt(20000000)],
  ['FIXED ends at PCT', [step(BigInt(0), fixed(BigInt(2000))), step(BigInt(100), pct(BigInt(1000)))], BigInt(50), BigInt(50), BigInt(20000000)],
  [
    'FIXED in middle',
    [step(BigInt(0), pct(BigInt(500))), step(BigInt(100), fixed(BigInt(2000))), step(BigInt(200), pct(BigInt(1000)))],
    BigInt(50),
    BigInt(250),
    BigInt(125000),
  ],
] as const)(
  'CE1-MARGINAL %s keeps the previous step for this whole line',
  (_name, steps, x, share, expected) => {
    expect(computeMarginalTierNumerator(line(share), steps, x)).toBe(expected);
  },
);

it('CE1-MARGINAL an excluded line uses only the step before it', () => {
  expect(computeMarginalTierNumerator(line(BigInt(60000), false), endpointSteps, BigInt(40000))).toBe(
    BigInt(30000000),
  );
  expect(
    computeMarginalTierNumerator(line(BigInt(1000000), false), [step(BigInt(500000), pct(BigInt(500)))], BigInt(0)),
  ).toBe(BigInt(0));
});

it('CE1-MARGINAL scales a FIXED step by performer bps, even with zero net', () => {
  const steps = Object.freeze([Object.freeze(step(BigInt(0), Object.freeze(fixed(BigInt(2001)))))]);
  expect(
    computeMarginalTierNumerator(Object.freeze(line(BigInt(0), true, BigInt(5000))), steps, BigInt(0)),
  ).toBe(BigInt(10005000));
});
