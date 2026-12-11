import { computePeriod } from '../period-commission';
import { validateCommissionPlan } from '../plan-validation';
import type { CommissionPlanVersion, CommissionSalary } from '../plan-types';
import { line, pct, period, sale, version } from './engine-ii-fixtures';

// D-55 — the real hairdresser plan (2026-10-05): once the sales pass twice the salary
// she takes 5% on the part above the threshold only, and there is no base rate. The numbers are calculated by hand.
const salonPlan: CommissionPlanVersion = version({
  base: { enabled: false },
  tiers: {
    enabled: true,
    accumulator: 'AMOUNT',
    mode: 'MARGINAL',
    steps: [{ from: { kind: 'SALARY_MULTIPLE', value: BigInt(200) }, calc: pct(BigInt(500)) }],
  },
});

const salary500: CommissionSalary = {
  employeeId: 'employee-a',
  effectiveFrom: '2026-01-01',
  amount: BigInt(500000),
};

const lines = (shares: readonly bigint[]) =>
  shares.map((netShare, index) =>
    line({ lineId: String.fromCharCode(97 + index), occurredAt: BigInt(index + 1), netShare }),
  );

const expectPeriod = (
  shares: readonly bigint[],
  salaries: readonly CommissionSalary[],
  amounts: readonly bigint[],
  total: bigint,
) => {
  const result = computePeriod(
    period({ lines: lines(shares), versions: [salonPlan], salaries: [...salaries] }),
  );
  expect(result).toEqual({
    ok: true,
    perSource: new Map(
      amounts.map((amount, index) => [`line:${String.fromCharCode(97 + index)}`, amount]),
    ),
    total,
  });
};

describe('D-55 real salon plan — 5% above twice the salary', () => {
  it("owner's example: salary 500.000, sales 2,000.000 → 50.000", () => {
    // The threshold 2 × 500 = 1,000. The first line 0→600 is under the threshold: zero.
    // The second 600→1,200 crosses the threshold: 200 × 5% = 10.000. The third 1,200→2,000: 800 × 5% = 40.000.
    expectPeriod([BigInt(600000), BigInt(600000), BigInt(800000)], [salary500], [BigInt(0), BigInt(10000), BigInt(40000)], BigInt(50000));
  });

  it('sales that only reach the threshold pay nothing', () => {
    // 400 + 600 = 1,000 exactly; the second line stops at the threshold and does not touch the tier.
    expectPeriod([BigInt(400000), BigInt(600000)], [salary500], [BigInt(0), BigInt(0)], BigInt(0));
  });

  it('a line that starts exactly at the threshold pays on all of it', () => {
    // The second line starts at 1,000: 100 × 5% = 5.000.
    expectPeriod([BigInt(1000000), BigInt(100000)], [salary500], [BigInt(0), BigInt(5000)], BigInt(5000));
  });

  it('the real plan passes the §5.7 validator', () => {
    expect(validateCommissionPlan(salonPlan)).toEqual({ ok: true });
  });

  it('a fraction of a minor unit rounds to the nearest minor unit', () => {
    // 0.555 × 5% = 0.02775 currency unit = 27.75 minor units → 28 minor units.
    expectPeriod([BigInt(1000000), BigInt(555)], [salary500], [BigInt(0), BigInt(28)], BigInt(28));
  });

  it('exactly half a minor unit rounds away from zero', () => {
    // 10 minor units × 5% = 0.5 minor units exactly → 1 minor unit (half-even or floor would have given zero).
    expectPeriod([BigInt(1000000), BigInt(10)], [salary500], [BigInt(0), BigInt(1)], BigInt(1));
  });

  it('a raise during the month moves the threshold to the last-day salary', () => {
    // The last-day salary 600 → the threshold 1,200. The sale 2,000: (2,000 − 1,200) × 5% = 40.000, all of it on the second line.
    const raise: CommissionSalary = { ...salary500, effectiveFrom: '2026-10-20', amount: BigInt(600000) };
    expectPeriod([BigInt(1000000), BigInt(1000000)], [salary500, raise], [BigInt(0), BigInt(40000)], BigInt(40000));
  });

  it('no salary on record stops the statement instead of paying zero', () => {
    const result = computePeriod(period({ lines: lines([BigInt(2000000)]), versions: [salonPlan] }));
    expect(result).toMatchObject({ ok: false, code: 'NO_SALARY' });
  });

  it('a package session counts toward the threshold and a package sale pays nothing', () => {
    // The package session with a slot value of 300 and counts = true: 0→900 is under 1,000 at zero,
    // and 900→1,200 crosses the threshold: 200 × 5% = 10.000. The package sale is disabled so it pays zero.
    const result = computePeriod(
      period({
        lines: [
          line({ netShare: BigInt(900000) }),
          line({ lineId: 'b', occurredAt: BigInt(2), netShare: BigInt(300000), counts: true }),
        ],
        sales: [sale({ pricePaid: BigInt(300000) })],
        versions: [salonPlan],
        salaries: [salary500],
      }),
    );
    expect(result).toEqual({
      ok: true,
      perSource: new Map([
        ['line:a', BigInt(0)],
        ['line:b', BigInt(10000)],
        ['sale:sale-a', BigInt(0)],
      ]),
      total: BigInt(10000),
    });
  });
});
