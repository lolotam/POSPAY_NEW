/** @jest-environment node */

/**
 * Station 3.4 (attempt-backed sales): the terminal data of a protected attempt
 * is read by the index of the MONEY tender of the sale.
 *
 * The payment rows of a sale are written from the money tenders of its plan,
 * and a leg that puts the sale on the account of the customer is not one of
 * them. Reading the answer of the attempt by the index of the leg inside the
 * terms shifted every row after a credit leg: the row of the terminal carried
 * no terminal and no reference, and a cash row inherited the terminal of the
 * leg that followed the credit one.
 */

import { verifyPaymentAttempt } from '@/lib/pos/payment-attempts'
import type { posPaymentAttempts } from '@/lib/db/schema'

type AttemptRow = typeof posPaymentAttempts.$inferSelect

const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }

function attempt(payments: unknown[], results: Record<number, unknown>, total: string,
  depositApplied = '0'): AttemptRow {
  return {
    attemptKey: 'a0000000-0000-4000-8000-000000000001',
    version: 2,
    state: 'approved',
    currency: 'KWD',
    amount: total,
    saleId: null,
    terms: { payments, currency: 'KWD', creditAmount: '0', loyaltyPointsRedeemed: 0, depositApplied },
    results: { evidence: results },
  } as unknown as AttemptRow
}

const evidence = (reference: string, amount: string) => ({
  outcome: 'approved', reference, actualAmount: amount, currency: 'KWD',
})

describe('the terminal data of a protected attempt', () => {
  it('answers the money tenders of the sale when a leg puts the sale on account', () => {
    const row = attempt(
      [{ method: 'credit', amount: '4.000' }, { method: 'knet', amount: '6.000', ...identity }],
      { 1: evidence('REF-1', '6.000') },
      '10.000',
    )

    // The sale writes one payment row: the KNET tender.
    const tenders = verifyPaymentAttempt(row, {
      total: '10.000', depositApplied: '0', credit: '0', currency: 'KWD', points: 0,
      legs: [{ method: 'credit', amount: '4.000' }, { method: 'knet', amount: '6.000' }],
    })

    expect(tenders).toEqual([{ reference: 'REF-1', terminalId: identity.terminalId, terminalBusinessDate: identity.businessDate }])
  })

  it('never puts the terminal of a leg on the tender that follows a leg on account', () => {
    const row = attempt(
      [
        { method: 'credit', amount: '4.000' },
        { method: 'knet', amount: '3.000', ...identity },
        { method: 'cash', amount: '3.000' },
      ],
      { 1: evidence('REF-1', '3.000') },
      '10.000',
    )

    // The money tenders of the sale are the KNET tender and the cash tender.
    const tenders = verifyPaymentAttempt(row, {
      total: '10.000', depositApplied: '0', credit: '0', currency: 'KWD', points: 0,
      legs: [{ method: 'credit', amount: '4.000' }, { method: 'knet', amount: '3.000' }, { method: 'cash', amount: '3.000' }],
    })

    expect(tenders).toEqual([
      { reference: 'REF-1', terminalId: identity.terminalId, terminalBusinessDate: identity.businessDate },
      null,
    ])
  })

  it('still answers every leg when no leg puts the sale on account', () => {
    const row = attempt(
      [{ method: 'cash', amount: '4.000' }, { method: 'card', amount: '6.000', ...identity }],
      { 1: evidence('REF-2', '6.000') },
      '10.000',
    )

    expect(verifyPaymentAttempt(row, {
      total: '10.000', depositApplied: '0', credit: '0', currency: 'KWD', points: 0,
      legs: [{ method: 'cash', amount: '4.000' }, { method: 'card', amount: '6.000' }],
    })).toEqual([
      null,
      { reference: 'REF-2', terminalId: identity.terminalId, terminalBusinessDate: identity.businessDate },
    ])
  })

  it('still refuses a sale whose legs are not the legs of the terms', () => {
    const row = attempt(
      [{ method: 'credit', amount: '4.000' }, { method: 'knet', amount: '6.000', ...identity }],
      { 1: evidence('REF-1', '6.000') },
      '10.000',
    )

    expect(() => verifyPaymentAttempt(row, {
      total: '10.000', depositApplied: '0', credit: '0', currency: 'KWD', points: 0,
      legs: [{ method: 'credit', amount: '4.000' }, { method: 'knet', amount: '6.001' }],
    })).toThrow()
  })

  it('verifies a split sale against the amount due after the deposit of the appointment', () => {
    // Invoice 10.000, deposit 5.000: the attempt protects the due 5.000 with
    // the 2.000 cash and 3.000 card tenders that collect it.
    const row = attempt(
      [{ method: 'cash', amount: '2.000' }, { method: 'card', amount: '3.000', ...identity }],
      { 1: evidence('REF-3', '3.000') },
      '5.000',
      '5.000',
    )

    expect(verifyPaymentAttempt(row, {
      total: '10.000', depositApplied: '5.000', credit: '0', currency: 'KWD', points: 0,
      legs: [{ method: 'cash', amount: '2.000' }, { method: 'card', amount: '3.000' }],
    })).toEqual([
      null,
      { reference: 'REF-3', terminalId: identity.terminalId, terminalBusinessDate: identity.businessDate },
    ])

    // A sale that applies another deposit than the protected one is refused.
    expect(() => verifyPaymentAttempt(row, {
      total: '10.000', depositApplied: '0', credit: '0', currency: 'KWD', points: 0,
      legs: [{ method: 'cash', amount: '2.000' }, { method: 'card', amount: '3.000' }],
    })).toThrow()
  })
})
