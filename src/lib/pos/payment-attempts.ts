import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { posPaymentAttempts } from '@/lib/db/schema'
import { AbortWrite } from '@/lib/idempotency'
import { compareMoneyExact } from '@/lib/money'
import { physical, protectionFields, terminalState, type Evidence, type Resolution } from './terminal-attempt-core'

export const posSaleProtection = z.object({
  ...protectionFields, operation: z.literal('pos_sale'), posOpeningEntryId: z.string().uuid(),
}).strict()

export type AttemptResults = {
  evidence?: Record<number, Evidence>
  commands?: Record<number, string>
  resolution?: Resolution
}

type AttemptRow = typeof posPaymentAttempts.$inferSelect

export const OPEN_PAYMENT_ATTEMPT_STATES = ['pending', 'review', 'approved']
export const openPaymentAttempt = (state: string) => OPEN_PAYMENT_ATTEMPT_STATES.includes(state)

export function attemptWhere(tenantId: string, attemptKey: string) {
  return and(eq(posPaymentAttempts.tenantId, tenantId), eq(posPaymentAttempts.attemptKey, attemptKey))
}

export function refuseAttempt(code: string, status = 400): never {
  throw new AbortWrite(NextResponse.json({ error: code, code }, { status }))
}

export function paymentAttemptView(row: AttemptRow, canResolve: boolean) {
  return {
    attemptKey: row.attemptKey,
    attemptRevision: row.version,
    state: row.state,
    terms: row.terms as z.infer<typeof posSaleProtection>,
    results: (row.results as AttemptResults).evidence ?? {},
    saleId: row.saleId,
    canResolve,
  }
}

export function verifyPaymentAttempt(row: AttemptRow, sale: {
  total: string
  credit: string
  currency: string
  points: number
  legs: readonly { method: string; amount: string | number; giftCardId?: string | null; reference?: string | null }[]
}) {
  const { terms, results } = paymentAttemptView(row, false)
  if (sale.currency !== row.currency || compareMoneyExact(sale.total, row.amount) !== 0 ||
    compareMoneyExact(sale.credit, terms.creditAmount) !== 0 || sale.points !== terms.loyaltyPointsRedeemed ||
    sale.legs.length !== terms.payments.length || terminalState(terms.payments, results, row.currency) !== 'approved' ||
    sale.legs.some((leg, index) => {
      const expected = terms.payments[index]
      return leg.method !== expected.method || compareMoneyExact(String(leg.amount), expected.amount) !== 0 ||
        (leg.giftCardId ?? null) !== (expected.giftCardId ?? null) ||
        (physical(leg) && leg.reference != null && leg.reference !== results[index]?.reference)
    })) refuseAttempt('POS_ATTEMPT_TERMS', 409)
  return terms.payments.flatMap((leg, index) => {
    if (leg.method === 'credit') return []
    return [physical(leg) ? {
      reference: results[index].reference,
      terminalId: leg.terminalId,
      terminalBusinessDate: leg.businessDate,
    } : null]
  })
}
