import * as kernel from '../domain';

import { computePackageSaleCommission } from '../package-sale-commission';
import { computePeriod } from '../period-commission';
import { fixed, line, pct, period, sale, version } from './engine-ii-fixtures';

it.each([
  // (100000 − 25000) × 10% = 7500 minor units.
  [pct(BigInt(1000)), BigInt(100000), BigInt(25000), BigInt(7500)],
  // 10000 × (100000 − 25000) ÷ 100000 = 7500 minor units.
  [fixed(BigInt(10000)), BigInt(100000), BigInt(25000), BigInt(7500)],
  // One paid minor unit × 50% = half a minor unit → one minor unit.
  [pct(BigInt(5000)), BigInt(1), BigInt(0), BigInt(1)],
  // A fixed one minor unit × the remaining 1 ÷ the paid 2 = half a minor unit → one minor unit.
  [fixed(BigInt(1)), BigInt(2), BigInt(1), BigInt(1)],
  // A zero price: the percentage zero × 10% = zero.
  [pct(BigInt(1000)), BigInt(0), BigInt(0), BigInt(0)],
  // A zero price: the fixed zero without a division by zero.
  [fixed(BigInt(10000)), BigInt(0), BigInt(0), BigInt(0)],
  // The full refund: the remaining zero × 10% = zero.
  [pct(BigInt(1000)), BigInt(100000), BigInt(100000), BigInt(0)],
  // The full refund: 10000 × zero ÷ 100000 = zero.
  [fixed(BigInt(10000)), BigInt(100000), BigInt(100000), BigInt(0)],
] as const)('package %o paid=%s refund=%s', (calc, pricePaid, refundedAmount, expected) => {
  const spy = jest.spyOn(kernel, 'roundMills');
  try {
    expect(
      computePackageSaleCommission(
        sale({ pricePaid, refundedAmount }),
        version({ packageSale: { enabled: true, calc } }),
      ),
    ).toEqual({ ok: true, amount: expected });
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
});

it('disabled package sale pays zero while no plan is a named error', () => {
  // The disabled sale pays zero even when the price is 100000; a missing setup is not
  // a zero result.
  expect(computePackageSaleCommission(sale(), version())).toEqual({
    ok: true,
    amount: BigInt(0),
  });
  expect(computePackageSaleCommission(sale({ pricePaid: BigInt(0) }), null)).toEqual({
    ok: false,
    code: 'NO_PLAN',
  });
});

it('sales price for the seller by business date without advancing either accumulator', () => {
  const input = period({
    lines: [line(), line({ lineId: 'b', occurredAt: BigInt(2) })],
    sales: [
      sale(),
      sale({ saleId: 'sale-b', businessDate: '2026-10-25', refundedAmount: BigInt(25000) }),
      sale({ saleId: 'imported', sellerEmployeeId: null }),
      sale({ saleId: 'other', sellerEmployeeId: 'employee-b' }),
      sale({ saleId: 'november', businessDate: '2026-11-01' }),
    ],
    versions: [
      version({
        base: { enabled: false },
        packageSale: { enabled: true, calc: pct(BigInt(1000)) },
        tiers: {
          enabled: true,
          accumulator: 'SESSIONS',
          mode: 'WHOLE',
          steps: [{ from: { kind: 'SESSIONS', value: BigInt(3) }, calc: pct(BigInt(9000)) }],
        },
      }),
      version({
        effectiveFrom: '2026-10-25',
        createdAt: BigInt(2),
        version: BigInt(2),
        packageSale: { enabled: true, calc: fixed(BigInt(20000)) },
      }),
    ],
  });
  // Two sessions are below the threshold of 3: zero for the services; the first sale is
  // 10000 and the second 20000 × 75% = 15000.
  expect(computePeriod(input)).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(0)],
      ['line:b', BigInt(0)],
      ['sale:sale-a', BigInt(10000)],
      ['sale:sale-b', BigInt(15000)],
    ]),
    total: BigInt(25000),
  });
});

it('package paid value never raises WHOLE AMOUNT thresholds', () => {
  // The service 100000 is below 150000; the package 100000 does not add up, the sale is
  // 10% = 10000 alone.
  expect(
    computePeriod(
      period({
        lines: [line()],
        sales: [sale()],
        versions: [
          version({
            base: { enabled: false },
            packageSale: { enabled: true, calc: pct(BigInt(1000)) },
            tiers: {
              enabled: true,
              accumulator: 'AMOUNT',
              mode: 'WHOLE',
              steps: [{ from: { kind: 'AMOUNT', value: BigInt(150000) }, calc: pct(BigInt(1000)) }],
            },
          }),
        ],
      }),
    ),
  ).toEqual({
    ok: true,
    perSource: new Map([
      ['line:a', BigInt(0)],
      ['sale:sale-a', BigInt(10000)],
    ]),
    total: BigInt(10000),
  });
});
