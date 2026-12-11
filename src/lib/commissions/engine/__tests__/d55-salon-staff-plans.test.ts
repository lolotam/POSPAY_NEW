import { computePeriod } from '../period-commission';
import { validateCommissionPlan } from '../plan-validation';
import type { CommissionPlanVersion, CommissionSalary } from '../plan-types';
import { line, pct, period, version } from './engine-ii-fixtures';

// D-55 — the real salon plans of the nail specialist, the lash specialist and the massage therapist (2026-10-07).
// The numbers are calculated by hand. The commission is on the net after the discount, and the salary threshold comes from the last-day salary.

const salaryOn = (amount: bigint): CommissionSalary => ({
  employeeId: 'employee-a',
  effectiveFrom: '2026-01-01',
  amount,
});

const expectPeriod = (
  plan: CommissionPlanVersion,
  shares: readonly bigint[],
  salaries: readonly CommissionSalary[],
  amounts: readonly bigint[],
  total: bigint,
) => {
  const result = computePeriod(
    period({
      lines: shares.map((netShare, index) =>
        line({ lineId: String.fromCharCode(97 + index), occurredAt: BigInt(index + 1), netShare }),
      ),
      versions: [plan],
      salaries: [...salaries],
    }),
  );
  expect(result).toEqual({
    ok: true,
    perSource: new Map(
      amounts.map((amount, index) => [`line:${String.fromCharCode(97 + index)}`, amount]),
    ),
    total,
  });
};

// After three times the salary, 10% on all the sales, and nothing below that. The base is closed.
const nailsPlan: CommissionPlanVersion = version({
  base: { enabled: false },
  tiers: {
    enabled: true,
    accumulator: 'AMOUNT',
    mode: 'WHOLE',
    steps: [{ from: { kind: 'SALARY_MULTIPLE', value: BigInt(300) }, calc: pct(BigInt(1000)) }],
  },
});

// 20% on the part above 5,000 only. The salary is not part of the threshold because it is a literal amount.
const lashPlan: CommissionPlanVersion = version({
  base: { enabled: false },
  tiers: {
    enabled: true,
    accumulator: 'AMOUNT',
    mode: 'MARGINAL',
    steps: [{ from: { kind: 'AMOUNT', value: BigInt(5000000) }, calc: pct(BigInt(2000)) }],
  },
});

// 1% on every session. The tiers are closed, so the salary is not a requirement for the calculation.
const massagePlan: CommissionPlanVersion = version({
  base: { enabled: true, calc: pct(BigInt(100)) },
  tiers: { enabled: false },
});

const salary600 = salaryOn(BigInt(600000));
const salary400 = salaryOn(BigInt(400000));
const salary200 = salaryOn(BigInt(200000));

describe('D-55 nails specialist — 10% of all sales from 3× salary', () => {
  it("N1 owner's example: 1,200 + 800 = 2,000 ≥ 1,800 → 200.000", () => {
    // 3 × 600 = 1,800. WHOLE reached the tier so it pays 10% on every line: 120.000 + 80.000.
    expectPeriod(nailsPlan, [BigInt(1200000), BigInt(800000)], [salary600], [BigInt(120000), BigInt(80000)], BigInt(200000));
  });

  it('N2 below the threshold pays nothing', () => {
    // 1,000 + 700 = 1,700 which is less than 1,800. The tier was not reached so both are zero.
    expectPeriod(nailsPlan, [BigInt(1000000), BigInt(700000)], [salary600], [BigInt(0), BigInt(0)], BigInt(0));
  });

  it('N3 exactly 3× salary reaches the step', () => {
    // 900 + 900 = 1,800. The tier is reached when from ≤ X: 90.000 + 90.000.
    expectPeriod(nailsPlan, [BigInt(900000), BigInt(900000)], [salary600], [BigInt(90000), BigInt(90000)], BigInt(180000));
  });

  it('N4 a package session counts at its slot value', () => {
    // The service 1,500 and the package session 400 with counts = true: X = 1,900. 10% = 150.000 + 40.000.
    const lines = [
      line({ netShare: BigInt(1500000) }),
      line({ lineId: 'b', occurredAt: BigInt(2), netShare: BigInt(400000), counts: true }),
    ];
    expect(computePeriod(period({ lines, versions: [nailsPlan], salaries: [salary600] }))).toEqual({
      ok: true,
      perSource: new Map([
        ['line:a', BigInt(150000)],
        ['line:b', BigInt(40000)],
      ]),
      total: BigInt(190000),
    });
  });

  it('N5 no salary on record stops the statement', () => {
    // A salary multiple without a last-day salary is not a zero result — the statement stops.
    expect(
      computePeriod(period({ lines: [line({ netShare: BigInt(2000000) })], versions: [nailsPlan] })),
    ).toEqual({ ok: false, code: 'NO_SALARY' });
  });

  it('N6 the plan passes the §5.7 validator', () => {
    expect(validateCommissionPlan(nailsPlan)).toEqual({ ok: true });
  });
});

describe('D-55 lash specialist — 20% above 5,000.000', () => {
  it("L1 owner's example: 4,000 then 2,000 → 200.000 on the part above 5,000", () => {
    // 0→4,000 is under the threshold: zero. 4,000→6,000 crosses the threshold: 1,000 × 20% = 200.000.
    expectPeriod(lashPlan, [BigInt(4000000), BigInt(2000000)], [salary400], [BigInt(0), BigInt(200000)], BigInt(200000));
  });

  it('L2 below 5,000 pays nothing', () => {
    // 3,000 + 1,500 = 4,500 which is under 5,000. Both are zero.
    expectPeriod(lashPlan, [BigInt(3000000), BigInt(1500000)], [salary400], [BigInt(0), BigInt(0)], BigInt(0));
  });

  it('L3 a line that starts exactly at 5,000 pays on all of it', () => {
    // The first line stops at 5,000 and does not touch the tier. The second: 500 × 20% = 100.000.
    expectPeriod(lashPlan, [BigInt(5000000), BigInt(500000)], [salary400], [BigInt(0), BigInt(100000)], BigInt(100000));
  });

  it('L4 no salary on record still pays a literal threshold', () => {
    // The threshold is a literal amount, so a missing salary is not NO_SALARY. The same owner example: 200.000.
    expectPeriod(lashPlan, [BigInt(4000000), BigInt(2000000)], [], [BigInt(0), BigInt(200000)], BigInt(200000));
  });

  it('L5 the plan passes the §5.7 validator', () => {
    expect(validateCommissionPlan(lashPlan)).toEqual({ ok: true });
  });
});

describe('D-55 massage therapist — 1% of every session', () => {
  it('M1 150.000 and 50.500 → 1.500 and 0.505', () => {
    // 150.000 × 1% = 1.500 and 50.500 × 1% = 0.505. The total 2.005.
    expectPeriod(massagePlan, [BigInt(150000), BigInt(50500)], [salary200], [BigInt(1500), BigInt(505)], BigInt(2005));
  });

  it('M2 a discount is already taken out of netShare', () => {
    // A service of 20.000 with a discount of 5.000 arrives with netShare 15.000. 15.000 × 1% = 0.150.
    expectPeriod(massagePlan, [BigInt(15000)], [salary200], [BigInt(150)], BigInt(150));
  });

  it('M3 rounds each line to the nearest minor unit, and an exact half away from zero', () => {
    // 12.345 × 1% = 123.45 minor units → 123. And 0.050 × 1% = 0.5 minor units exactly → 1.
    expectPeriod(massagePlan, [BigInt(12345), BigInt(50)], [salary200], [BigInt(123), BigInt(1)], BigInt(124));
  });

  it('M4 a shared session pays 1% of her half', () => {
    // A net of 200.000 was split 50/50 before the engine: netShare 100.000 and shareBps 5000. 100.000 × 1% = 1.000.
    expect(
      computePeriod(
        period({
          lines: [line({ netShare: BigInt(100000), shareBps: BigInt(5000) })],
          versions: [massagePlan],
          salaries: [salary200],
        }),
      ),
    ).toEqual({ ok: true, perSource: new Map([['line:a', BigInt(1000)]]), total: BigInt(1000) });
  });

  it('M5 no salary on record still pays the base', () => {
    // The base is not a salary multiple. 150.000 × 1% = 1.500 without a salary.
    expectPeriod(massagePlan, [BigInt(150000)], [], [BigInt(1500)], BigInt(1500));
  });

  it('M6 the plan passes the §5.7 validator', () => {
    expect(validateCommissionPlan(massagePlan)).toEqual({ ok: true });
  });
});
