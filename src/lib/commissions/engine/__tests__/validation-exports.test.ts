import * as validation from '../validation';

describe('the validation entry of the commissions engine', () => {
  it('does not export computePeriod', () => {
    expect('computePeriod' in validation).toBe(false);
    expect((validation as Record<string, unknown>).computePeriod).toBeUndefined();
  });

  it('exports the plan validators the admin screen and the API share', () => {
    expect(typeof validation.validateCommissionPlan).toBe('function');
    expect(typeof validation.validateWireCommissionPlan).toBe('function');
  });

  it('accepts a valid plan through the exported validator', () => {
    expect(
      validation.validateCommissionPlan({
        base: { enabled: false },
        tiers: { enabled: false },
        packageSale: { enabled: false },
      }),
    ).toEqual({ ok: true });
  });
});
