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
 */

import { createHash } from 'node:crypto'
import { and, eq, sql, type SQL } from 'drizzle-orm'
import { commissionPayouts, salonStatementLines } from '@/lib/db/schema'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import type { TenantDb } from '@/lib/db/tenant-context'
import { absThousandths, addThousandths, sumThousandths } from './money'

/** The rows a raw statement returns. */
async function rowsOf<T>(db: TenantDb, query: SQL): Promise<T[]> {
  const result = await db.execute(query)
  return ((result as { rows?: unknown[] }).rows ?? []) as T[]
}

/** The last calendar day of a `YYYY-MM` month. */
export function lastDayOfMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
}

interface EmployeeRow {
  id: string
  full_name: string
}

interface EventRow {
  id: string
  kind: string
  commission_amount: string
}

interface CarryRow {
  id: string
  total_amount: string
}

interface DraftRow {
  id: string
  payout_no: string
  edition: number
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

  // The employee belongs to the company of the actor: a person of another
  // company is answered like a person who does not exist.
  const [employee] = await rowsOf<EmployeeRow>(
    db,
    sql`SELECT id, full_name FROM users WHERE tenant_id = ${tenantId} AND id = ${userId} LIMIT 1`,
  )
  if (!employee) return { kind: 'employee_not_found' }

  // One stream at a time.
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`salon_statement_${tenantId}_${userId}_${currency}_${periodStart}`}))`,
  )

  const events = await rowsOf<EventRow>(
    db,
    sql`
      SELECT e.id, e.kind, e.commission_amount
        FROM salon_commission_entries e
       WHERE e.tenant_id = ${tenantId}
         AND e.user_id = ${userId}
         AND e.currency = ${currency}
         AND e.statement_month = ${periodStart}::date
         AND NOT EXISTS (
               SELECT 1 FROM salon_statement_lines l
                WHERE l.tenant_id = e.tenant_id AND l.event_id = e.id AND l.claimed
             )
       ORDER BY e.posted_at, e.id
    `,
  )

  // The outstanding carry of the same employee and currency: an approved
  // statement that was carried forward and that no approved statement consumed.
  // Only an earlier month can be carried into this statement (data-model.md
  // section 3.2).
  const carrySources = await rowsOf<CarryRow>(
    db,
    sql`
      SELECT p.id, p.total_amount
        FROM commission_payouts p
       WHERE p.tenant_id = ${tenantId}
         AND p.origin = 'salon'
         AND p.user_id = ${userId}
         AND p.currency = ${currency}
         AND p.status = 'approved'
         AND p.disposition = 'carry_forward'
         AND p.period_start < ${periodStart}::date
         AND NOT EXISTS (
               SELECT 1 FROM salon_statement_lines l
                WHERE l.tenant_id = p.tenant_id AND l.carry_from_id = p.id AND l.claimed
             )
       ORDER BY p.period_start, p.edition, p.id
    `,
  )

  if (events.length === 0) {
    // No event to report: no payout is created and no carry is claimed.
    return {
      kind: 'no_activity',
      body: {
        result: 'NO_ACTIVITY',
        month,
        currency,
        outstandingCarry: sumThousandths(carrySources.map((source) => source.total_amount)),
      },
    }
  }

  const gross = sumThousandths(
    events.filter((event) => event.kind === 'earn').map((event) => event.commission_amount),
  )
  const deductions = absThousandths(
    sumThousandths(
      events.filter((event) => event.kind !== 'earn').map((event) => event.commission_amount),
    ),
  )
  const net = sumThousandths(events.map((event) => event.commission_amount))
  const carryIn = sumThousandths(carrySources.map((source) => source.total_amount))
  const due = addThousandths(net, carryIn)

  const [draft] = await rowsOf<DraftRow>(
    db,
    sql`
      SELECT id, payout_no, edition
        FROM commission_payouts
       WHERE tenant_id = ${tenantId}
         AND origin = 'salon'
         AND user_id = ${userId}
         AND currency = ${currency}
         AND period_start = ${periodStart}::date
         AND status = 'draft'
       LIMIT 1
    `,
  )

  let statementId: string
  let number: string
  let edition: number
  let created = false

  if (draft) {
    // Refresh the active draft: its preview lines are replaced by the evidence
    // of now, and its header follows them.
    statementId = draft.id
    number = draft.payout_no
    edition = draft.edition

    await db
      .delete(salonStatementLines)
      .where(
        and(
          eq(salonStatementLines.tenantId, tenantId),
          eq(salonStatementLines.payoutId, statementId),
          eq(salonStatementLines.claimed, false),
        ),
      )

    await db
      .update(commissionPayouts)
      .set({
        employeeName: employee.full_name,
        commissionsCount: events.length,
        totalAmount: due,
      })
      .where(and(eq(commissionPayouts.tenantId, tenantId), eq(commissionPayouts.id, statementId)))
  } else {
    // A new edition of the month: the primary one, or a supplement when the
    // earlier editions are frozen.
    const [highest] = await rowsOf<{ edition: number | null }>(
      db,
      sql`
        SELECT MAX(edition) AS edition
          FROM commission_payouts
         WHERE tenant_id = ${tenantId}
           AND origin = 'salon'
           AND user_id = ${userId}
           AND currency = ${currency}
           AND period_start = ${periodStart}::date
      `,
    )
    edition = Number(highest?.edition ?? 0) + 1
    number = await nextDocumentNumber(db, tenantId, DOCUMENT_SERIES.commissionPayout)

    const [inserted] = await db
      .insert(commissionPayouts)
      .values({
        tenantId,
        payoutNo: number,
        userId,
        periodStart,
        periodEnd,
        totalAmount: due,
        commissionsCount: events.length,
        status: 'draft',
        origin: 'salon',
        employeeName: employee.full_name,
        currency,
        edition,
        createdBy: actorId,
      })
      .returning({ id: commissionPayouts.id })

    statementId = inserted.id
    created = true
  }

  // The preview membership of the draft: the events it reports and the carry it
  // would consume. Nothing is claimed before the approval.
  await db.insert(salonStatementLines).values([
    ...events.map((event) => ({
      tenantId,
      payoutId: statementId,
      eventId: event.id,
      carryFromId: null,
      claimed: false,
    })),
    ...carrySources.map((source) => ({
      tenantId,
      payoutId: statementId,
      eventId: null,
      carryFromId: source.id,
      claimed: false,
    })),
  ])

  const reviewDigest = createHash('sha256')
    .update(
      JSON.stringify({
        id: statementId,
        month,
        currency,
        edition,
        events: events.map((event) => event.id),
        carry: carrySources.map((source) => source.id),
        due,
      }),
      'utf8',
    )
    .digest('hex')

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
      gross,
      deductions,
      net,
      carryIn,
      due,
      reviewDigest,
    },
  }
}
