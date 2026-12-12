/**
 * Station 4.6: the preparation and the refresh of a salon commission statement
 * draft (specs/003-salon-commission-statement/contracts/api.md section 5,
 * data-model.md sections 2, 3 and 5).
 *
 * The draft is prepared from the authoritative station 4.5 evidence and from
 * the outstanding carry of the same employee and currency. Nothing of the
 * request is trusted beyond the three facts it carries: the employee, the
 * attribution month and the currency.
 *
 * The function runs inside the tenant transaction of the route and takes the
 * advisory lock of its stream, so two prepares of the same employee, currency
 * and month wait for each other instead of fighting over the one active draft.
 * An amount that leaves the supported range is refused before a single row is
 * written.
 */

import type { TenantDb } from '@/lib/db/tenant-context'
import { statementTotalsOf, sumThousandths } from './money'
import {
  findActiveDraft,
  findStatementEmployee,
  insertDraftHeader,
  lockStatementStream,
  nextEditionOf,
  refreshDraftHeader,
  replacePreviewLines,
  selectCandidateEvents,
  selectOutstandingCarry,
  type SalonStatementStream,
} from './repository'
import { salonStatementReviewDigest } from './review'

/** The last calendar day of a `YYYY-MM` month. */
export function lastDayOfMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
}

/** The summary of a prepared or refreshed draft (contracts/api.md section 5). */
export interface SalonStatementSummary {
  id: string
  number: string
  status: 'DRAFT'
  edition: number
  month: string
  currency: string
  eventCount: number
  gross: string
  deductions: string
  net: string
  carryIn: string
  due: string
  reviewDigest: string
}

export type PrepareSalonStatementResult =
  | { kind: 'employee_not_found' }
  | {
      kind: 'no_activity'
      body: { result: 'NO_ACTIVITY'; month: string; currency: string; outstandingCarry: string }
    }
  | { kind: 'statement'; created: boolean; body: SalonStatementSummary }

export interface PrepareSalonStatementInput {
  tenantId: string
  /** The tenant user of the actor; the created by of a new draft. */
  actorId: string
  userId: string
  /** The attribution month, `YYYY-MM`. */
  month: string
  currency: string
}

/**
 * Prepares the draft of an employee for one month and one currency, or
 * refreshes the active draft of that stream.
 */
export async function prepareSalonStatement(
  db: TenantDb,
  input: PrepareSalonStatementInput,
): Promise<PrepareSalonStatementResult> {
  const { tenantId, actorId, userId, month, currency } = input
  const periodStart = `${month}-01`
  const periodEnd = lastDayOfMonth(month)
  const stream: SalonStatementStream = { tenantId, userId, currency, periodStart }

  const employee = await findStatementEmployee(db, tenantId, userId)
  if (!employee) return { kind: 'employee_not_found' }

  await lockStatementStream(db, stream)

  const events = await selectCandidateEvents(db, stream)

  // The edition of the statement the evidence is imported into is decided
  // BEFORE the carry is selected: the sources of a carry are ordered by
  // (period_start, edition), so the supplement of a month imports the
  // balance an earlier edition of the SAME month carried forward
  // (data-model.md section 3.1).
  const draft = await findActiveDraft(db, stream)
  const edition = draft ? draft.edition : await nextEditionOf(db, stream)

  const carrySources = await selectOutstandingCarry(db, stream, edition)

  if (events.length === 0) {
    // No event to report: no payout is created and no carry is claimed.
    return {
      kind: 'no_activity',
      body: {
        result: 'NO_ACTIVITY',
        month,
        currency,
        outstandingCarry: sumThousandths(carrySources.map((source) => source.amount)),
      },
    }
  }

  // The exact totals of the evidence, refused before any write when an amount
  // leaves the supported range of data-model.md section 5.1.
  const totals = statementTotalsOf(
    events.map((event) => ({ kind: event.kind, amount: event.amount })),
    carrySources.map((source) => source.amount),
  )

  let statementId: string
  let number: string
  let created = false

  if (draft) {
    statementId = draft.id
    number = draft.number
    await refreshDraftHeader(db, {
      stream,
      draftId: draft.id,
      employeeName: employee.name,
      eventCount: events.length,
      totalAmount: totals.due,
    })
  } else {
    // A new edition of the month: the primary one, or a supplement when the
    // earlier editions are frozen.
    const inserted = await insertDraftHeader(db, {
      stream,
      employeeName: employee.name,
      edition,
      periodEnd,
      actorId,
      eventCount: events.length,
      totalAmount: totals.due,
    })
    statementId = inserted.id
    number = inserted.number
    created = true
  }

  await replacePreviewLines(db, {
    tenantId,
    payoutId: statementId,
    eventIds: events.map((event) => event.id),
    carrySourceIds: carrySources.map((source) => source.id),
  })

  const reviewDigest = salonStatementReviewDigest({
    tenantId,
    statementId,
    employeeId: employee.id,
    employeeName: employee.name,
    currency,
    periodStart,
    periodEnd,
    edition,
    events: events.map((event) => ({
      id: event.id,
      amount: event.amount,
      postingZone: event.postingZone,
    })),
    carrySources: carrySources.map((source) => ({ id: source.id, amount: source.amount })),
    totals,
  })

  return {
    kind: 'statement',
    created,
    body: {
      id: statementId,
      number,
      status: 'DRAFT',
      edition,
      month,
      currency,
      eventCount: events.length,
      gross: totals.gross,
      deductions: totals.deductions,
      net: totals.net,
      carryIn: totals.carryIn,
      due: totals.due,
      reviewDigest,
    },
  }
}
