/**
 * Station 4.6: the persistence seam of the salon commission statement
 * (specs/003-salon-commission-statement/data-model.md sections 2, 3 and 4).
 *
 * Every read and every write of a statement goes through this module, inside the
 * tenant transaction of its route, with the tenant of the actor on every
 * predicate and on top of the row level security of the tables (WSR-012).
 *
 * The station 4.5 ledger stays authoritative: a statement reads its events and
 * never writes them.
 */

import { and, eq, sql, type SQL } from 'drizzle-orm'
import { commissionPayouts, salonStatementLines } from '@/lib/db/schema'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The rows a raw statement returns. */
export async function rowsOf<T>(db: TenantDb, query: SQL): Promise<T[]> {
  const result = await db.execute(query)
  return ((result as { rows?: unknown[] }).rows ?? []) as T[]
}

/** The stream of a statement: one employee, one currency, one attribution month. */
export interface SalonStatementStream {
  tenantId: string
  userId: string
  currency: string
  /** The first day of the attribution month, `YYYY-MM-01`. */
  periodStart: string
}

/** The employee a statement may be prepared for. */
export interface SalonStatementEmployee {
  id: string
  name: string
}

/**
 * The employee of the company of the actor, whatever the state of the account:
 * a deactivated person keeps the earnings they recorded (FR-040). A person of
 * another company is answered like a person who does not exist.
 */
export async function findStatementEmployee(
  db: TenantDb,
  tenantId: string,
  userId: string,
): Promise<SalonStatementEmployee | null> {
  const [employee] = await rowsOf<{ id: string; full_name: string }>(
    db,
    sql`SELECT id, full_name FROM users WHERE tenant_id = ${tenantId} AND id = ${userId} LIMIT 1`,
  )
  return employee ? { id: employee.id, name: employee.full_name } : null
}

/**
 * The advisory lock of one stream, for the rest of the transaction: two
 * operations of the same employee and currency wait for each other instead
 * of fighting over the one active draft or over the same carried balance.
 *
 * The key carries the company, the employee and the currency, never the
 * month: the months of one employee compete for the same carried balance,
 * so they have to wait for each other. The unique index of the claim
 * (data-model.md section 3.1) stays the last line of defence.
 */
export async function lockStatementStream(
  db: TenantDb,
  stream: SalonStatementStream,
): Promise<void> {
  const key = `salon_statement_${stream.tenantId}_${stream.userId}_${stream.currency}`
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`)
}

/** One unclaimed event of the attribution month of the stream. */
export interface SalonStatementCandidateEvent {
  id: string
  kind: string
  amount: string
  postingZone: string
}

/**
 * The events a statement of this stream may include: the recorded events of the
 * attribution month that no approved statement claimed yet.
 */
export async function selectCandidateEvents(
  db: TenantDb,
  stream: SalonStatementStream,
): Promise<SalonStatementCandidateEvent[]> {
  const rows = await rowsOf<{
    id: string
    kind: string
    commission_amount: string
    posting_zone: string
  }>(
    db,
    sql`
      SELECT e.id, e.kind, e.commission_amount::text AS commission_amount, e.posting_zone
        FROM salon_commission_entries e
       WHERE e.tenant_id = ${stream.tenantId}
         AND e.user_id = ${stream.userId}
         AND e.currency = ${stream.currency}
         AND e.statement_month = ${stream.periodStart}::date
         AND NOT EXISTS (
               SELECT 1 FROM salon_statement_lines l
                WHERE l.tenant_id = e.tenant_id AND l.event_id = e.id AND l.claimed
             )
       ORDER BY e.posted_at, e.id
    `,
  )

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    amount: row.commission_amount,
    postingZone: row.posting_zone,
  }))
}

/** One outstanding carried source of the stream. */
export interface SalonStatementCarrySource {
  id: string
  amount: string
}

/**
 * The outstanding carry of the stream: an approved statement that was
 * carried forward and that no approved statement consumed yet.
 *
 * The sources of a carry are ordered by (period_start, edition), exactly
 * like the data model (data-model.md section 3.1) and like the guard of the
 * membership table, which refuses a source that is not strictly earlier than
 * its destination: the supplement of a month imports the balance an EARLIER
 * EDITION OF THE SAME MONTH carried forward.
 *
 * @param destinationEdition - The edition of the statement the carry is imported into
 */
export async function selectOutstandingCarry(
  db: TenantDb,
  stream: SalonStatementStream,
  destinationEdition: number,
): Promise<SalonStatementCarrySource[]> {
  const rows = await rowsOf<{ id: string; total_amount: string }>(
    db,
    sql`
      SELECT p.id, p.total_amount::text AS total_amount
        FROM commission_payouts p
       WHERE p.tenant_id = ${stream.tenantId}
         AND p.origin = 'salon'
         AND p.user_id = ${stream.userId}
         AND p.currency = ${stream.currency}
         AND p.status = 'approved'
         AND p.disposition = 'carry_forward'
         AND (p.period_start, p.edition) < (${stream.periodStart}::date, ${destinationEdition}::int)
         AND NOT EXISTS (
               SELECT 1 FROM salon_statement_lines l
                WHERE l.tenant_id = p.tenant_id AND l.carry_from_id = p.id AND l.claimed
             )
       ORDER BY p.period_start, p.edition, p.id
    `,
  )

  return rows.map((row) => ({ id: row.id, amount: row.total_amount }))
}

/** The active draft of the stream. */
export interface SalonStatementDraft {
  id: string
  number: string
  edition: number
}

/** The one draft of the stream, when it exists. */
export async function findActiveDraft(
  db: TenantDb,
  stream: SalonStatementStream,
): Promise<SalonStatementDraft | null> {
  const [draft] = await rowsOf<{ id: string; payout_no: string; edition: number }>(
    db,
    sql`
      SELECT id, payout_no, edition
        FROM commission_payouts
       WHERE tenant_id = ${stream.tenantId}
         AND origin = 'salon'
         AND user_id = ${stream.userId}
         AND currency = ${stream.currency}
         AND period_start = ${stream.periodStart}::date
         AND status = 'draft'
       LIMIT 1
    `,
  )
  return draft ? { id: draft.id, number: draft.payout_no, edition: draft.edition } : null
}

/** The edition of the next statement of the month: one above the highest one. */
export async function nextEditionOf(db: TenantDb, stream: SalonStatementStream): Promise<number> {
  const [highest] = await rowsOf<{ edition: number | null }>(
    db,
    sql`
      SELECT MAX(edition) AS edition
        FROM commission_payouts
       WHERE tenant_id = ${stream.tenantId}
         AND origin = 'salon'
         AND user_id = ${stream.userId}
         AND currency = ${stream.currency}
         AND period_start = ${stream.periodStart}::date
    `,
  )
  return Number(highest?.edition ?? 0) + 1
}

/** Follows the refreshed evidence on the header of the active draft. */
export async function refreshDraftHeader(
  db: TenantDb,
  input: {
    stream: SalonStatementStream
    draftId: string
    employeeName: string
    eventCount: number
    totalAmount: string
  },
): Promise<void> {
  await db
    .update(commissionPayouts)
    .set({
      employeeName: input.employeeName,
      commissionsCount: input.eventCount,
      totalAmount: input.totalAmount,
    })
    .where(
      and(
        eq(commissionPayouts.tenantId, input.stream.tenantId),
        eq(commissionPayouts.id, input.draftId),
      ),
    )
}

/** Creates the header of a new draft with the shared numbering of the payouts. */
export async function insertDraftHeader(
  db: TenantDb,
  input: {
    stream: SalonStatementStream
    employeeName: string
    edition: number
    periodEnd: string
    actorId: string
    eventCount: number
    totalAmount: string
  },
): Promise<{ id: string; number: string }> {
  const number = await nextDocumentNumber(
    db,
    input.stream.tenantId,
    DOCUMENT_SERIES.commissionPayout,
  )

  const [inserted] = await db
    .insert(commissionPayouts)
    .values({
      tenantId: input.stream.tenantId,
      payoutNo: number,
      userId: input.stream.userId,
      periodStart: input.stream.periodStart,
      periodEnd: input.periodEnd,
      totalAmount: input.totalAmount,
      commissionsCount: input.eventCount,
      status: 'draft',
      origin: 'salon',
      employeeName: input.employeeName,
      currency: input.stream.currency,
      edition: input.edition,
      createdBy: input.actorId,
      // The instant of the creation is written as UTC: the column is a
      // timestamp without a timezone, and the answer of the screen reads it
      // as the UTC instant it is (P2-3 of the review of the station).
      createdAt: sql`CURRENT_TIMESTAMP AT TIME ZONE 'UTC'`,
    })
    .returning({ id: commissionPayouts.id })

  return { id: inserted.id, number }
}

/**
 * Replaces the preview membership of a draft: the events it reports now and
 * the carry it would consume. Nothing is claimed before the approval, and a
 * claimed line is never touched.
 */
export async function replacePreviewLines(
  db: TenantDb,
  input: {
    tenantId: string
    payoutId: string
    eventIds: readonly string[]
    carrySourceIds: readonly string[]
  },
): Promise<void> {
  await db
    .delete(salonStatementLines)
    .where(
      and(
        eq(salonStatementLines.tenantId, input.tenantId),
        eq(salonStatementLines.payoutId, input.payoutId),
        eq(salonStatementLines.claimed, false),
      ),
    )

  const lines = [
    ...input.eventIds.map((eventId) => ({
      tenantId: input.tenantId,
      payoutId: input.payoutId,
      eventId,
      carryFromId: null,
      claimed: false,
    })),
    ...input.carrySourceIds.map((carryFromId) => ({
      tenantId: input.tenantId,
      payoutId: input.payoutId,
      eventId: null,
      carryFromId,
      claimed: false,
    })),
  ]

  if (lines.length > 0) await db.insert(salonStatementLines).values(lines)
}
