/** @jest-environment node */
import { allocateDepositSources, depositLiability, type DepositFact } from '@/lib/appointments/deposits/liability'

/**
 * Station 4.11 (Carbon round 5, finding 2): a refund or credit that is funded
 * by several receipts is written as ONE event per receipt, and every event
 * names the receipt its money came from.
 *
 *   R0  collect 1.000, never booked (disabled)
 *   R1  adjust_in 1.000, never booked (disabled)
 *   R2  adjust_in 1.000, booked (posted)
 *   open adjustment of 1.000 reserves R0
 *   sale of 0.500 with 1.500 excess: apply 0.500 from R1, refund 0.500 from R1
 *   and 1.000 from R2
 *
 *   The payout of the adjustment is then funded by R0 (never booked), not by
 *   R2 (booked): the Customer Advances account is never debited twice.
 */

function fact(fields: Partial<DepositFact> & { id: string; kind: string; amount: string; sequence: number }) {
  return { currency: 'KWD', postingState: 'disabled', ...fields } as unknown as DepositFact
}

it('replays a multi-receipt refund on the receipts that funded it, so an unbooked receipt pays the reserved payout (finding 2)', () => {
  const facts = [
    fact({ id: 'r0', kind: 'collect', amount: '1.000', sequence: 1 }),
    fact({ id: 'approve-1', kind: 'approve', amount: '0.000', sequence: 2 }),
    fact({ id: 'r1', kind: 'adjust_in', amount: '1.000', sequence: 3, sourceEventId: 'approve-1' }),
    fact({ id: 'approve-2', kind: 'approve', amount: '0.000', sequence: 4 }),
    fact({ id: 'r2', kind: 'adjust_in', amount: '1.000', sequence: 5, sourceEventId: 'approve-2', postingState: 'posted' }),
    fact({ id: 'apply-1', kind: 'apply', amount: '0.500', sequence: 6, sourceEventId: 'r1' }),
    fact({ id: 'refund-r1', kind: 'refund', amount: '0.500', sequence: 7, sourceEventId: 'r1' }),
    fact({ id: 'refund-r2', kind: 'refund', amount: '1.000', sequence: 8, sourceEventId: 'r2' }),
  ]
  // The open adjustment (1.000) reserves the oldest receipt, R0.
  const open = depositLiability(facts, 'KWD', BigInt(1000))
  expect(open.sources.map(source => source.spendable)).toEqual([BigInt(0), BigInt(0), BigInt(0)])
  expect(open.sources.map(source => source.reserved)).toEqual([BigInt(1000), BigInt(0), BigInt(0)])
  // When the adjustment is confirmed, its own reservation is excluded from
  // the money that is still promised: the only receipt left to pay it is R0,
  // the unbooked receipt, and NEVER R2 (posted).
  const confirmed = depositLiability(facts, 'KWD', BigInt(0))
  expect(confirmed.sources.map(source => source.spendable)).toEqual([BigInt(1000), BigInt(0), BigInt(0)])
  expect(allocateDepositSources(confirmed.sources, BigInt(1000)).map(part => part.event.id)).toEqual(['r0'])
})

it('shows why one merged refund event would leave the booked receipt free to be paid again (finding 2)', () => {
  // The shape the old writer produced: ONE refund of 1.500 that names only
  // the first receipt (R1). The replay spends R1 (0.500) and then R0
  // (1.000), and lets the booked receipt R2 stay free: the confirmation of
  // the adjustment would pay R2 out and debit Customer Advances a second
  // time. Writing one event per receipt is what removes that ambiguity.
  const merged = [
    fact({ id: 'r0', kind: 'collect', amount: '1.000', sequence: 1 }),
    fact({ id: 'r1', kind: 'adjust_in', amount: '1.000', sequence: 3 }),
    fact({ id: 'r2', kind: 'adjust_in', amount: '1.000', sequence: 5, postingState: 'posted' }),
    fact({ id: 'apply-1', kind: 'apply', amount: '0.500', sequence: 6, sourceEventId: 'r1' }),
    fact({ id: 'refund-1', kind: 'refund', amount: '1.500', sequence: 7, sourceEventId: 'r1' }),
  ]
  const liability = depositLiability(merged, 'KWD', BigInt(0))
  expect(liability.sources.map(source => source.spendable)).toEqual([BigInt(0), BigInt(0), BigInt(1000)])
  expect(allocateDepositSources(liability.sources, BigInt(1000)).map(part => part.event.id)).toEqual(['r2'])
})
