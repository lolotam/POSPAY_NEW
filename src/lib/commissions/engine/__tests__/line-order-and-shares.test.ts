import { orderCommissionLines } from '../line-order';
import { allocateLineShares } from '../line-shares';

it('CE1-ORDER sorts by occurred time, then recorded time, then id without mutation', () => {
  const lines = Object.freeze(
    [
      { lineId: 'd', occurredAt: BigInt(20), recordedAt: BigInt(1) },
      { lineId: 'c', occurredAt: BigInt(10), recordedAt: BigInt(3) },
      { lineId: 'b', occurredAt: BigInt(10), recordedAt: BigInt(2) },
      { lineId: 'a', occurredAt: BigInt(10), recordedAt: BigInt(2) },
    ].map((line) => Object.freeze(line)),
  );
  expect(orderCommissionLines(lines).map((line) => line.lineId)).toEqual(['a', 'b', 'c', 'd']);
  expect(lines.map((line) => line.lineId)).toEqual(['d', 'c', 'b', 'a']);
  expect(orderCommissionLines([...lines].reverse())).toEqual(orderCommissionLines(lines));
});

it('CE1-ORDER preserves microsecond precision and places late entries by occurrence', () => {
  const old = {
    lineId: 'old',
    occurredAt: BigInt(1_000_000_000_000_002),
    recordedAt: BigInt(2),
  };
  const late = {
    lineId: 'late',
    occurredAt: BigInt(1_000_000_000_000_001),
    recordedAt: BigInt(999),
  };
  expect(orderCommissionLines([old, late])).toEqual([late, old]);
  expect(orderCommissionLines([])).toEqual([]);
  expect(orderCommissionLines([old])).toEqual([old]);
  expect(orderCommissionLines([old, old])).toEqual([old, old]);
});

it.each([
  [BigInt(0), [BigInt(5000), BigInt(5000)], [BigInt(0), BigInt(0)]],
  [BigInt(1), [BigInt(5000), BigInt(5000)], [BigInt(1), BigInt(0)]],
  [BigInt(5), [BigInt(5000), BigInt(5000)], [BigInt(3), BigInt(2)]],
  [BigInt(7), [BigInt(2500), BigInt(7500)], [BigInt(2), BigInt(5)]],
  [
    BigInt(2),
    [BigInt(3333), BigInt(3333), BigInt(3334)],
    [BigInt(1), BigInt(1), BigInt(0)],
  ],
  [
    BigInt(1001),
    [BigInt(3333), BigInt(3333), BigInt(3334)],
    [BigInt(334), BigInt(334), BigInt(333)],
  ],
  [BigInt(1), [BigInt(0), BigInt(5000), BigInt(5000)], [BigInt(1), BigInt(0), BigInt(0)]],
  [
    BigInt(99_999_999_999_999),
    [BigInt(5000), BigInt(5000)],
    [BigInt(50_000_000_000_000), BigInt(49_999_999_999_999)],
  ],
] as const)('CE1-SHARES allocates %s minor units exactly by employee id', (net, bps, expected) => {
  const performers = bps.map((shareBps, index) => ({ employeeId: `employee-${index}`, shareBps }));
  const original = performers.map((performer) => Object.freeze(performer)).reverse();
  const shares = allocateLineShares(net, Object.freeze(original));
  expect([...shares.values()]).toEqual(expected);
  expect([...shares.values()].reduce((sum, value) => sum + value, BigInt(0))).toBe(net);
  expect(allocateLineShares(net, [...original].reverse())).toEqual(shares);
});

it('CE1-SHARES uses the supplied package slot value and preserves a solo share', () => {
  expect(allocateLineShares(BigInt(1234), [{ employeeId: 'a', shareBps: BigInt(10000) }])).toEqual(
    new Map([['a', BigInt(1234)]]),
  );
});
