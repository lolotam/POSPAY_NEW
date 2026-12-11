/** @jest-environment node */

import {
  MAX_PERFORMERS_PER_LINE,
  PERFORMER_SHARE_TOTAL_BPS,
  allocatePerformerShares,
  normalizePerformers,
  performersSignature,
  sortPerformersForDisplay,
  splitPerformersEvenly,
  toLinePerformerShares,
  validatePerformerShares,
  type DisplayPerformer,
  type PerformerShare,
} from '@/lib/sales/performers'

describe('src/lib/sales/performers', () => {
  describe('validatePerformerShares', () => {
    it('accepts null, undefined, and empty arrays as unassigned', () => {
      expect(validatePerformerShares(null)).toEqual({ ok: true })
      expect(validatePerformerShares(undefined)).toEqual({ ok: true })
      expect(validatePerformerShares([])).toEqual({ ok: true })
    })

    it('accepts a single performer with 10000 bps and multi-performer sums equal to 10000', () => {
      expect(validatePerformerShares([{ userId: 'u1', shareBps: 10000 }])).toEqual({ ok: true })
      expect(
        validatePerformerShares([
          { userId: 'u1', shareBps: 3334 },
          { userId: 'u2', shareBps: 3333 },
          { userId: 'u3', shareBps: 3333 },
        ]),
      ).toEqual({ ok: true })
    })

    it('rejects more than MAX_PERFORMERS_PER_LINE (10) performers with reason SUM', () => {
      const eleven: PerformerShare[] = Array.from({ length: 11 }, (_, idx) => ({
        userId: `u-${idx}`,
        shareBps: idx === 0 ? 9000 : 100,
      }))
      const result = validatePerformerShares(eleven)
      expect(result.ok).toBe(false)
      expect(result.reason).toBe('SUM')
      expect(MAX_PERFORMERS_PER_LINE).toBe(10)

      const ten: PerformerShare[] = Array.from({ length: 10 }, (_, idx) => ({
        userId: `u-${idx}`,
        shareBps: 1000,
      }))
      expect(validatePerformerShares(ten)).toEqual({ ok: true })
    })

    it.each([
      { label: 'zero shareBps', shareBps: 0 },
      { label: 'negative shareBps', shareBps: -100 },
      { label: 'shareBps above 10000', shareBps: 10001 },
      { label: 'fractional shareBps', shareBps: 5000.5 },
      { label: 'NaN shareBps', shareBps: Number.NaN },
    ])('rejects out-of-range or non-integer share ($label) with reason SUM', ({ shareBps }) => {
      const res = validatePerformerShares([{ userId: 'u1', shareBps }])
      expect(res.ok).toBe(false)
      expect(res.reason).toBe('SUM')
    })

    it('rejects duplicate userId with reason DUPLICATE', () => {
      const res = validatePerformerShares([
        { userId: 'u1', shareBps: 5000 },
        { userId: 'u1', shareBps: 5000 },
      ])
      expect(res.ok).toBe(false)
      expect(res.reason).toBe('DUPLICATE')
    })

    it('rejects sums that do not equal 10000 with reason SUM', () => {
      const under = validatePerformerShares([
        { userId: 'u1', shareBps: 5000 },
        { userId: 'u2', shareBps: 4999 },
      ])
      expect(under.ok).toBe(false)
      expect(under.reason).toBe('SUM')

      const over = validatePerformerShares([
        { userId: 'u1', shareBps: 6000 },
        { userId: 'u2', shareBps: 5000 },
      ])
      expect(over.ok).toBe(false)
      expect(over.reason).toBe('SUM')
    })
  })

  describe('allocatePerformerShares', () => {
    it('returns empty array for empty or null performers', () => {
      expect(allocatePerformerShares(BigInt(5000), null)).toEqual([])
      expect(allocatePerformerShares(BigInt(5000), [])).toEqual([])
    })

    it('allocates full amount to a single performer', () => {
      expect(
        allocatePerformerShares(BigInt(12345), [{ userId: 'u1', shareBps: PERFORMER_SHARE_TOTAL_BPS }]),
      ).toEqual([
        { userId: 'u1', employeeId: 'u1', shareBps: 10000, amountMinor: BigInt(12345) },
      ])
    })

    it('distributes 1-fils remainder in userId order regardless of input order and preserves exact sum', () => {
      // 10 fils split evenly across 3 performers (3334 / 3333 / 3333):
      // base floors: u-c: 3, u-a: 3, u-b: 3 => sum 9, remainder 1 fils -> goes to u-a (lowest userId).
      const input: PerformerShare[] = [
        { userId: 'u-c', shareBps: 3333 },
        { userId: 'u-a', shareBps: 3333 },
        { userId: 'u-b', shareBps: 3334 },
      ]
      const res = allocatePerformerShares(BigInt(10), input)
      expect(res.map((r) => ({ userId: r.userId, amountMinor: r.amountMinor }))).toEqual([
        { userId: 'u-a', amountMinor: BigInt(4) },
        { userId: 'u-b', amountMinor: BigInt(3) },
        { userId: 'u-c', amountMinor: BigInt(3) },
      ])
      expect(res.reduce((acc, r) => acc + r.amountMinor, BigInt(0))).toBe(BigInt(10))
    })

    it('splits 1000 minor units 3-way (3334/3333/3333) with exact sum and 1-fils remainder to earliest userId', () => {
      // 1000 * 3334 / 10000 = 333, 1000 * 3333 / 10000 = 333 -> sum 999, remainder 1 -> first in userId order.
      const performers: PerformerShare[] = [
        { userId: 'u-3', shareBps: 3333 },
        { userId: 'u-1', shareBps: 3333 },
        { userId: 'u-2', shareBps: 3334 },
      ]
      const res = allocatePerformerShares(BigInt(1000), performers)
      expect(res.map((r) => [r.userId, r.amountMinor])).toEqual([
        ['u-1', BigInt(334)],
        ['u-2', BigInt(333)],
        ['u-3', BigInt(333)],
      ])
      expect(res.reduce((acc, r) => acc + r.amountMinor, BigInt(0))).toBe(BigInt(1000))
    })

    it('splits negative net symmetrically to positive net', () => {
      const performers: PerformerShare[] = [
        { userId: 'u-z', shareBps: 3334 },
        { userId: 'u-a', shareBps: 3333 },
        { userId: 'u-m', shareBps: 3333 },
      ]
      const pos = allocatePerformerShares(BigInt(1000), performers)
      const neg = allocatePerformerShares(BigInt(-1000), performers)

      expect(neg.map((r) => r.amountMinor)).toEqual(pos.map((r) => -r.amountMinor))
      expect(neg.reduce((acc, r) => acc + r.amountMinor, BigInt(0))).toBe(BigInt(-1000))
    })

    it('handles multi-fils remainder (e.g. 2 fils remainder over 3 performers)', () => {
      const performers: PerformerShare[] = [
        { userId: 'u-3', shareBps: 3333 },
        { userId: 'u-1', shareBps: 3333 },
        { userId: 'u-2', shareBps: 3334 },
      ]
      // 2 fils over 3333/3334/3333 -> floors are all 0, remainder 2 -> 1 to u-1, 1 to u-2, 0 to u-3.
      const res = allocatePerformerShares(BigInt(2), performers)
      expect(res.map((r) => [r.userId, r.amountMinor])).toEqual([
        ['u-1', BigInt(1)],
        ['u-2', BigInt(1)],
        ['u-3', BigInt(0)],
      ])
    })
  })

  describe('splitPerformersEvenly', () => {
    it('returns empty array for empty or null input', () => {
      expect(splitPerformersEvenly(null)).toEqual([])
      expect(splitPerformersEvenly([])).toEqual([])
    })

    it('preserves cashier order and gives all remainder bps to the first performer', () => {
      const res = splitPerformersEvenly([
        { userId: 'z-first', shareBps: 0 },
        { userId: 'a-second', shareBps: 0 },
        { userId: 'm-third', shareBps: 0 },
      ])
      expect(res).toEqual([
        { userId: 'z-first', shareBps: 3334 },
        { userId: 'a-second', shareBps: 3333 },
        { userId: 'm-third', shareBps: 3333 },
      ])
    })

    it('splits n=6 as 1670 and 1666x5 with exact sum 10000', () => {
      const input = ['u6', 'u2', 'u5', 'u1', 'u4', 'u3'].map((userId) => ({ userId, shareBps: 0 }))
      const res = splitPerformersEvenly(input)
      expect(res.map((r) => r.userId)).toEqual(['u6', 'u2', 'u5', 'u1', 'u4', 'u3'])
      expect(res.map((r) => r.shareBps)).toEqual([1670, 1666, 1666, 1666, 1666, 1666])
      expect(res.reduce((acc, r) => acc + r.shareBps, 0)).toBe(PERFORMER_SHARE_TOTAL_BPS)
    })

    it('gives 10000 to a single performer', () => {
      expect(splitPerformersEvenly([{ userId: 'only', shareBps: 50 }])).toEqual([
        { userId: 'only', shareBps: 10000 },
      ])
    })
  })

  describe('normalizePerformers, performersSignature, toLinePerformerShares', () => {
    it('canonicalizes order for signature and commission mapping', () => {
      const a = [
        { userId: 'u2', shareBps: 4000 },
        { userId: 'u1', shareBps: 6000 },
      ]
      const b = [
        { userId: 'u1', shareBps: 6000 },
        { userId: 'u2', shareBps: 4000 },
      ]
      expect(performersSignature(a)).toBe(performersSignature(b))
      expect(performersSignature([])).toBe('')
      expect(performersSignature(undefined)).toBe('')
      expect(normalizePerformers(a)).toEqual(b)
      expect(toLinePerformerShares(a)).toEqual([
        { employeeId: 'u1', shareBps: 6000 },
        { employeeId: 'u2', shareBps: 4000 },
      ])
    })
  })

  describe('sortPerformersForDisplay', () => {
    it('returns an empty array for empty input', () => {
      expect(sortPerformersForDisplay([])).toEqual([])
    })

    it('sorts by share descending and breaks ties by display name case-insensitively', () => {
      const input: DisplayPerformer[] = [
        { userId: 'u3', shareBps: 2500, fullName: 'Zara' },
        { userId: 'u2', shareBps: 5000, fullName: 'Basma' },
        { userId: 'u1', shareBps: 2500, fullName: 'amina' },
      ]

      const sorted = sortPerformersForDisplay(input)
      expect(sorted.map((p) => p.userId)).toEqual(['u2', 'u1', 'u3'])
    })

    it('reads user.fullName when fullName is absent and falls back to userId when both are null', () => {
      const input: DisplayPerformer[] = [
        { userId: 'u-b', shareBps: 3333, user: { id: 'u-b', fullName: 'Sara' } },
        { userId: 'u-a', shareBps: 3333, fullName: null, user: null },
        { userId: 'u-c', shareBps: 3334, user: { id: 'u-c', fullName: 'Mona' } },
      ]

      const sorted = sortPerformersForDisplay(input)
      // 3334 first ('Mona'), then 3333 tied: 'Sara' < 'u-a'
      expect(sorted.map((p) => p.userId)).toEqual(['u-c', 'u-b', 'u-a'])
    })

    it('does not mutate the input array', () => {
      const input = Object.freeze([
        Object.freeze({ userId: 'u1', shareBps: 2000, fullName: 'Zara' }),
        Object.freeze({ userId: 'u2', shareBps: 8000, fullName: 'Amina' }),
      ])

      const sorted = sortPerformersForDisplay(input)
      expect(sorted.map((p) => p.userId)).toEqual(['u2', 'u1'])
      expect(input.map((p) => p.userId)).toEqual(['u1', 'u2'])
    })
  })
})
