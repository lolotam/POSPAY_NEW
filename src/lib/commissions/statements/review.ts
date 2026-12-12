/**
 * Station 4.6: the deterministic review digest of a salon commission statement
 * (specs/003-salon-commission-statement/data-model.md section 6).
 *
 * The digest covers the reviewed evidence and nothing else: the identity of the
 * statement, the snapshot of the employee, the ordered events and carry sources
 * with their exact signed amounts, the recorded earning timezones and the
 * derived totals. No display preference, no request instant and no client
 * metadata ever reaches it, so the same evidence always hashes to the same
 * 64 hexadecimal characters.
 */

import { createHash } from 'node:crypto'
import { fromThousandths, toThousandths, type SalonStatementTotals } from './money'

/** One included event of the ledger, as the digest reads it. */
export interface SalonStatementReviewedEvent {
  id: string
  amount: string
  postingZone: string
}

/** One incoming carried source, as the digest reads it. */
export interface SalonStatementReviewedCarry {
  id: string
  amount: string
}

/** The canonical input of the digest. */
export interface SalonStatementReviewInput {
  tenantId: string
  statementId: string
  employeeId: string
  employeeName: string
  currency: string
  periodStart: string
  periodEnd: string
  edition: number
  events: readonly SalonStatementReviewedEvent[]
  carrySources: readonly SalonStatementReviewedCarry[]
  totals: SalonStatementTotals
}

/** The exact decimal text of an amount, whatever scale the column gave back. */
function canonicalAmount(value: string): string {
  return fromThousandths(toThousandths(value))
}

function byId(left: { id: string }, right: { id: string }): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

/** The SHA-256 digest of the reviewed evidence, as 64 lowercase hex characters. */
export function salonStatementReviewDigest(input: SalonStatementReviewInput): string {
  const canonical = {
    tenantId: input.tenantId,
    statementId: input.statementId,
    employee: { id: input.employeeId, name: input.employeeName },
    currency: input.currency,
    period: { start: input.periodStart, end: input.periodEnd },
    edition: input.edition,
    eventCount: input.events.length,
    events: [...input.events]
      .sort(byId)
      .map((event) => ({
        id: event.id,
        amount: canonicalAmount(event.amount),
        postingZone: event.postingZone,
      })),
    carrySources: [...input.carrySources]
      .sort(byId)
      .map((source) => ({ id: source.id, amount: canonicalAmount(source.amount) })),
    totals: {
      gross: canonicalAmount(input.totals.gross),
      deductions: canonicalAmount(input.totals.deductions),
      net: canonicalAmount(input.totals.net),
      carryIn: canonicalAmount(input.totals.carryIn),
      due: canonicalAmount(input.totals.due),
    },
  }

  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex')
}
