/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'
import { depositLiability, type DepositFact } from '@/lib/appointments/deposits/liability'
import { depositCustomerLockMode } from '@/lib/appointments/deposits/customer-lock'
import { depositExcessChoices } from '@/lib/appointments/deposits/excess-choices'
import { depositPriorReturnedTotal } from '@/lib/appointments/deposits/return-share'

/**
 * Station 4.11 (Carbon round 4): the pure parts of the fixes.
 *
 *   #3  The liability of a deposit spends the receipt that the event names
 *       before the other receipts: a receipt that was never booked is never
 *       charged with the money of another receipt.
 *   #5  The row of the customer is taken FOR UPDATE when the money of the
 *       deposit may become the store credit of the customer.
 *   #6  The ways the excess may leave the salon are the ones of the receipts
 *       that are really left after the bill of the sale.
 */

/** One fact of the ledger of a deposit, with the fields the liability reads. */
function fact(fields: Partial<DepositFact> & { id: string; kind: string; amount: string; sequence: number }) {
  return { currency: 'KWD', postingState: 'disabled', ...fields } as unknown as DepositFact
}

it('spends the receipt that the event names before the other receipts (finding 3)', () => {
  // A deposit of two receipts: the first one was booked (the liability of the
  // customer exists), the second one never was (a payment link). The sale took
  // its money from the SECOND receipt, and the payout of the money reverses
  // the FIRST one.
  const facts = [
    fact({ id: 'receipt-1', kind: 'collect', amount: '4.000', sequence: 1, postingState: 'posted' }),
    fact({ id: 'receipt-2', kind: 'collect', amount: '6.000', sequence: 2 }),
    fact({ id: 'apply-1', kind: 'apply', amount: '6.000', sequence: 3, sourceEventId: 'receipt-2' }),
    fact({ id: 'refund-1', kind: 'refund', amount: '4.000', sequence: 4, sourceEventId: 'receipt-1' }),
  ]
  const liability = depositLiability(facts, 'KWD', BigInt(0))
  // Every receipt carries exactly the money it took: the receipt that was
  // booked gives back 4.000 and the receipt that was never booked gives back
  // the 6.000 the sale took from it.
  expect(liability.sources.map(source => source.used)).toEqual([BigInt(4000), BigInt(6000)])
  expect(liability.sources.map(source => source.free)).toEqual([BigInt(0), BigInt(0)])
  expect(liability.sources.map(source => source.spendable)).toEqual([BigInt(0), BigInt(0)])
  expect(liability.remaining).toBe(BigInt(0))
})

it('gives the money of a returned sale back to the receipt it was applied from (finding 3)', () => {
  const facts = [
    fact({ id: 'receipt-1', kind: 'collect', amount: '4.000', sequence: 1 }),
    fact({ id: 'receipt-2', kind: 'collect', amount: '6.000', sequence: 2 }),
    fact({ id: 'apply-1', kind: 'apply', amount: '6.000', sequence: 3, sourceEventId: 'receipt-2' }),
    fact({ id: 'unapply-1', kind: 'unapply', amount: '6.000', sequence: 4, sourceEventId: 'apply-1' }),
  ]
  const liability = depositLiability(facts, 'KWD', BigInt(0))
  // The money of the returned sale goes back to the receipt it came from: the
  // second one is free again, and it never gives back more than it took.
  expect(liability.sources.map(source => source.free)).toEqual([BigInt(4000), BigInt(6000)])
  expect(liability.sources.map(source => source.used)).toEqual([BigInt(0), BigInt(0)])
  expect(liability.remaining).toBe(BigInt(10000))
})

it('adds the totals of the returns that were already posted (finding 1)', () => {
  // The share of a return is a share of the goods that came back SO FAR: the
  // screen and the server add up the returns that were already posted
  // against the sale, the same way.
  expect(depositPriorReturnedTotal(['1.000'], 'KWD')).toBe(BigInt(1000))
  expect(depositPriorReturnedTotal(['1.000', '1.000'], 'KWD')).toBe(BigInt(2000))
  expect(depositPriorReturnedTotal([], 'KWD')).toBe(BigInt(0))
  // A return of the money of the customer is written with a negative total
  // by some screens: the money that came back is always positive.
  expect(depositPriorReturnedTotal(['-1.000'], 'KWD')).toBe(BigInt(1000))
})

it('takes the row of the customer FOR UPDATE when the money may become the credit of the customer (finding 5)', () => {
  // The money of a returned deposit may become the store credit of the
  // customer: the write of the credit takes the row of the customer FOR
  // UPDATE, and the lock may not be raised afterwards.
  expect(depositCustomerLockMode({ paying: true, method: 'credit' })).toBe('update')
  // A payout that leaves the salon in cash or in a transfer never writes the
  // balance of the customer: the row is only read.
  expect(depositCustomerLockMode({ paying: true, method: 'cash' })).toBe('share')
  expect(depositCustomerLockMode({ paying: true, method: 'bank_transfer' })).toBe('share')
  // A writer that does not pay anything out never converts the money.
  expect(depositCustomerLockMode({ paying: false, method: 'credit' })).toBe('share')
  expect(depositCustomerLockMode({ paying: true, method: null })).toBe('share')
})

it('takes the row of the deposit before the row of the customer (finding 5)', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/lib/appointments/deposits/refunds.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  const depositKey = source.indexOf('lockAppointmentDeposit(')
  const customer = source.indexOf('for(depositCustomerLockMode(')
  expect(depositKey).toBeGreaterThan(-1)
  expect(customer).toBeGreaterThan(-1)
  // The key of the deposit (slot 3) and then the customer (slot 8).
  expect(depositKey).toBeLessThan(customer)
})

it('offers the ways of the payment link only when a receipt of the link is left (finding 6)', () => {
  const sources = [{ method: 'online', spendable: '2.000' }]
  const allowed = ['cash', 'credit', 'bank_transfer', 'wamd'] as const
  // The bill took 1.500 of the 2.000 of the link: 0.500 is left, and the
  // money of the link may go back to the link.
  expect(depositExcessChoices({ sources, applied: '1.500', currency: 'KWD', payoutAllowed: true, allowed }))
    .toEqual(['cash', 'credit', 'bank_transfer', 'wamd'])
  // The bill took the whole receipt: nothing of the link is left, and the
  // money may only leave the salon in cash or as the credit of the customer.
  expect(depositExcessChoices({ sources, applied: '2.000', currency: 'KWD', payoutAllowed: true, allowed }))
    .toEqual(['cash', 'credit'])
  // A receipt of the drawer never opens the transfer of the link.
  expect(depositExcessChoices({ sources: [{ method: 'cash', spendable: '2.000' }], applied: '1.500', currency: 'KWD',
    payoutAllowed: true, allowed })).toEqual(['cash', 'credit'])
  // The person may not pay the excess out of that branch: no way at all.
  expect(depositExcessChoices({ sources, applied: '1.500', currency: 'KWD', payoutAllowed: false, allowed })).toEqual([])
  // The company may not pay by transfer at all.
  expect(depositExcessChoices({ sources, applied: '1.500', currency: 'KWD', payoutAllowed: true,
    allowed: ['cash', 'credit'] })).toEqual(['cash', 'credit'])
})
