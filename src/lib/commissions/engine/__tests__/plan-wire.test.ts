import { validateCommissionPlan } from '../plan-validation';
import { toEngineCommissionPlan, validateWireCommissionPlan } from '../plan-wire';

it('converts every wire value to the engine representation without numeric money', () => {
  expect(
    toEngineCommissionPlan({
      base: { enabled: true, calc: { kind: 'FIXED', amount: '1.250' } },
      tiers: {
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'AMOUNT',
        steps: [
          {
            from: { kind: 'SALARY_MULTIPLE', value: '2.05' },
            calc: { kind: 'PCT', bps: 500 },
          },
          {
            from: { kind: 'AMOUNT', value: '3000.000' },
            calc: { kind: 'FIXED', amount: '2.000' },
          },
        ],
      },
      package_sale: { enabled: false },
    }),
  ).toEqual({
    base: { enabled: true, calc: { kind: 'FIXED', value: BigInt(1250) } },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [
        { from: { kind: 'SALARY_MULTIPLE', value: BigInt(205) }, calc: { kind: 'PCT', value: BigInt(500) } },
        { from: { kind: 'AMOUNT', value: BigInt(3000000) }, calc: { kind: 'FIXED', value: BigInt(2000) } },
      ],
    },
    packageSale: { enabled: false, calc: undefined },
  });
});

it('converts sessions and preserves disabled component settings for the validator', () => {
  expect(
    toEngineCommissionPlan({
      base: { enabled: false, calc: { kind: 'PCT', bps: 10001 } },
      tiers: {
        enabled: false,
        mode: 'WHOLE',
        accumulator: 'SESSIONS',
        steps: [{ from: { kind: 'SESSIONS', value: 4 }, calc: { kind: 'PCT', bps: 100 } }],
      },
      package_sale: { enabled: false },
    }),
  ).toMatchObject({
    base: { enabled: false, calc: { kind: 'PCT', value: BigInt(10001) } },
    tiers: {
      steps: [{ from: { kind: 'SESSIONS', value: BigInt(4) }, calc: { kind: 'PCT', value: BigInt(100) } }],
    },
  });
});

it('validates the wire body exactly like the translate-then-validate call', () => {
  const accepted = {
    base: { enabled: true, calc: { kind: 'FIXED', amount: '1.250' } },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [
        {
          from: { kind: 'SALARY_MULTIPLE', value: '2.05' },
          calc: { kind: 'PCT', bps: 500 },
        },
        {
          from: { kind: 'SALARY_MULTIPLE', value: '2.50' },
          calc: { kind: 'FIXED', amount: '2.000' },
        },
      ],
    },
    package_sale: { enabled: false },
  } as const;
  const refused = {
    base: { enabled: true, calc: { kind: 'PCT', bps: 10001 } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
  } as const;
  expect(validateWireCommissionPlan(accepted)).toEqual({ ok: true });
  expect(validateWireCommissionPlan(accepted)).toEqual(
    validateCommissionPlan(toEngineCommissionPlan(accepted)),
  );
  expect(validateWireCommissionPlan(refused)).toEqual({ ok: false, code: 'INVALID_CALC' });
  expect(validateWireCommissionPlan(refused)).toEqual(
    validateCommissionPlan(toEngineCommissionPlan(refused)),
  );
});
