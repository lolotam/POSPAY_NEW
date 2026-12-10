import { validateCommissionPlan } from '../plan-validation';
import { fixed, pct, version } from './engine-ii-fixtures';

const allowed = [
  ['AMOUNT', 'AMOUNT', BigInt(0)],
  ['AMOUNT', 'SALARY_MULTIPLE', BigInt(1)],
  ['SESSIONS', 'SESSIONS', BigInt(0)],
] as const;

const combinations = allowed.flatMap(([accumulator, kind, from]) =>
  ['MARGINAL', 'WHOLE'].flatMap((mode) =>
    [false, true].flatMap((base) =>
      [false, true].flatMap((tiers) =>
        [false, true].flatMap((packageSale) =>
          [pct(BigInt(0)), pct(BigInt(10000)), fixed(BigInt(0)), fixed(BigInt(2000))].map((calc) => ({
            accumulator,
            kind,
            from,
            mode,
            base,
            tiers,
            packageSale,
            calc,
          })),
        ),
      ),
    ),
  ),
);

it.each(combinations)(
  'accepts §5.7 $accumulator/$kind/$mode switches $base/$tiers/$packageSale/$calc.kind',
  (row) => {
    expect(
      validateCommissionPlan({
        base: { enabled: row.base, calc: row.calc },
        packageSale: { enabled: row.packageSale, calc: row.calc },
        tiers: {
          enabled: row.tiers,
          mode: row.mode,
          accumulator: row.accumulator,
          steps: [
            { from: { kind: row.kind, value: row.from }, calc: pct(BigInt(1000)) },
            { from: { kind: row.kind, value: row.from + BigInt(1) }, calc: fixed(BigInt(2000)) },
            { from: { kind: row.kind, value: row.from + BigInt(2) }, calc: pct(BigInt(10000)) },
          ],
        },
      }),
    ).toEqual({ ok: true });
  },
);

const invalidPairs = ['AMOUNT', 'SESSIONS', 'OTHER'].flatMap((accumulator) =>
  ['AMOUNT', 'SALARY_MULTIPLE', 'SESSIONS']
    .filter((kind) => !allowed.some(([a, k]) => a === accumulator && k === kind))
    .map((kind) => ({ accumulator, kind })),
);

it.each(invalidPairs)(
  'rejects forbidden $accumulator/$kind combination',
  ({ accumulator, kind }) => {
    expect(
      validateCommissionPlan({
        ...version(),
        tiers: {
          enabled: true,
          mode: 'WHOLE',
          accumulator,
          steps: [{ from: { kind, value: BigInt(1) }, calc: pct(BigInt(1000)) }],
        },
      }),
    ).toEqual({ ok: false, code: 'INVALID_COMBINATION' });
  },
);

const validTiers = {
  enabled: true,
  accumulator: 'AMOUNT',
  mode: 'MARGINAL',
  steps: [{ from: { kind: 'AMOUNT', value: BigInt(0) }, calc: pct(BigInt(1000)) }],
};

it.each([
  [null, 'INVALID_PLAN'],
  [{}, 'INVALID_PLAN'],
  [{ ...version(), base: { enabled: 'true' } }, 'INVALID_PLAN'],
  [{ ...version(), base: { enabled: true } }, 'INVALID_CALC'],
  [
    { ...version(), packageSale: { enabled: true, calc: { kind: 'OTHER', value: BigInt(1) } } },
    'INVALID_CALC',
  ],
  [{ ...version(), tiers: { ...validTiers, mode: 'OTHER' } }, 'INVALID_COMBINATION'],
  [{ ...version(), tiers: { ...validTiers, accumulator: 'toString' } }, 'INVALID_COMBINATION'],
  [{ ...version(), tiers: { ...validTiers, steps: [] } }, 'NO_STEPS'],
  [{ ...version(), tiers: { ...validTiers, steps: null } }, 'INVALID_PLAN'],
  [
    {
      ...version(),
      tiers: {
        ...validTiers,
        steps: [{ from: { kind: 'OTHER', value: BigInt(1) }, calc: pct(BigInt(1)) }],
      },
    },
    'INVALID_THRESHOLD',
  ],
  [
    {
      ...version(),
      tiers: {
        ...validTiers,
        steps: [{ from: { kind: 'SALARY_MULTIPLE', value: BigInt(0) }, calc: pct(BigInt(1)) }],
      },
    },
    'INVALID_THRESHOLD',
  ],
  [
    {
      ...version(),
      tiers: {
        ...validTiers,
        steps: [{ from: { kind: 'AMOUNT', value: -BigInt(1) }, calc: pct(BigInt(1)) }],
      },
    },
    'INVALID_THRESHOLD',
  ],
  [
    {
      ...version(),
      tiers: {
        ...validTiers,
        accumulator: 'SESSIONS',
        steps: [{ from: { kind: 'SESSIONS', value: 1.5 }, calc: pct(BigInt(1)) }],
      },
    },
    'INVALID_THRESHOLD',
  ],
  [
    {
      ...version(),
      tiers: {
        ...validTiers,
        steps: [
          validTiers.steps[0],
          { from: { kind: 'SALARY_MULTIPLE', value: BigInt(1) }, calc: pct(BigInt(1)) },
        ],
      },
    },
    'MIXED_THRESHOLDS',
  ],
  [
    { ...version(), tiers: { ...validTiers, steps: [validTiers.steps[0], validTiers.steps[0]] } },
    'STEPS_NOT_ASCENDING',
  ],
  [
    {
      ...version(),
      tiers: {
        ...validTiers,
        steps: [
          { from: { kind: 'AMOUNT', value: BigInt(1) }, calc: pct(BigInt(1)) },
          validTiers.steps[0],
        ],
      },
    },
    'STEPS_NOT_ASCENDING',
  ],
] as const)('rejects invalid plan %o with %s', (plan, code) => {
  expect(validateCommissionPlan(plan)).toEqual({ ok: false, code });
});

it.each([
  { kind: 'PCT', value: -BigInt(1) },
  { kind: 'PCT', value: BigInt(10001) },
  { kind: 'PCT', value: 0.5 },
  { kind: 'FIXED', value: -BigInt(1) },
  { kind: 'FIXED', value: 1000 },
  { kind: 'OTHER', value: BigInt(1) },
  { kind: 'toString', value: BigInt(1) },
  null,
])('rejects invalid calc %o in every component and step', (calc) => {
  for (const key of ['base', 'packageSale']) {
    expect(validateCommissionPlan({ ...version(), [key]: { enabled: true, calc } })).toEqual({
      ok: false,
      code: 'INVALID_CALC',
    });
  }
  expect(
    validateCommissionPlan({
      ...version(),
      tiers: { ...validTiers, steps: [{ from: { kind: 'AMOUNT', value: BigInt(0) }, calc }] },
    }),
  ).toEqual({ ok: false, code: 'INVALID_CALC' });
});

it('allows disabled omitted components and disabled empty tiers, validates retained configuration', () => {
  expect(
    validateCommissionPlan({
      base: { enabled: false },
      tiers: { enabled: false },
      packageSale: { enabled: false },
    }),
  ).toEqual({ ok: true });
  expect(
    validateCommissionPlan({ ...version(), tiers: { ...validTiers, enabled: false, steps: [] } }),
  ).toEqual({ ok: true });
  expect(
    validateCommissionPlan({ ...version(), base: { enabled: false, calc: pct(BigInt(10001)) } }),
  ).toEqual({ ok: false, code: 'INVALID_CALC' });
});
