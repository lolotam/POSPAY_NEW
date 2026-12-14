/**
 * Station 4.6, T025: the approval of a salon commission statement
 * (specs/003-salon-commission-statement/contracts/api.md section 7,
 * data-model.md sections 2.2, 3.2-3.3, 5.2 and 6).
 *
 * The approval is the single write that turns the preview of a draft into the
 * claimed evidence of an approved statement. It runs inside the tenant
 * transaction of its route and does, in this order:
 *
 *   1. read the header of the statement, so an unknown statement is
 *      refused before anything else;
 *   2. take the advisory lock of the cutover of the company, and read the
 *      business type of the company AFTER it, from the row of the company:
 *      a company that left the salon refuses the approval, and the refusal
 *      is taken under the SAME lock the switch away from the salon takes, so
 *      the approval and the switch cannot cross;
 *   3. take the advisory lock of the stream, so two approvals of the same
 *      employee, currency and month wait for each other;
 *   4. lock the header of the statement, so the state it reads is the state it
 *      writes;
 *   5. recompute the current candidate (the unclaimed events of the month and
 *      the outstanding carry) and its review digest, and refuse a digest that
 *      does not describe that candidate;
 *   6. refuse a draft whose preview membership is not the candidate any more,
 *      or whose header no longer agrees with it;
 *   7. sample the operation clock AFTER the locks, in a statement of its own,
 *      so an approval that waited across midnight decides for the instant it
 *      was granted, and refuse the month while it is still open in one of the
 *      earning timezones the evidence recorded;
 *   8. classify the exact amount due and persist the disposition, the approval
 *      and the claim of every line as one atomic unit.
 *
 * An approval never writes payment evidence, never creates an accounting entry
 * and never moves a historical statement.
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import {
  lockLegacyCommissionCutover,
  readStoredBusinessType,
} from '@/lib/commissions/legacy-cutover'
import {
  classifyApprovalResult,
  statementTotalsOf,
  toThousandths,
  type SalonStatementDisposition,
} from './money'
import {
  findStatementEmployee,
  lockStatementStream,
  rowsOf,
  selectCandidateEvents,
  selectOutstandingCarry,
  type SalonStatementStream,
} from './repository'
import { recordedZonesOf, salonStatementMonthCutoff } from './cutoff'
import { salonStatementReviewDigest } from './review'

/** The answer of an approved statement (contracts/api.md section 7). */
export interface SalonStatementApprovalBody {
  id: string
  status: 'APPROVED'
  disposition: SalonStatementDisposition
  due: string
  currency: string
  approvedBy: string
  approvedAt: string
}

export type ApproveSalonStatementResult =
  | { kind: 'approved'; body: SalonStatementApprovalBody }
  | { kind: 'not_found' }
  | { kind: 'stale_review' }
  | { kind: 'month_open'; earliestApprovalAt: string }
  | { kind: 'invalid_transition' }
  /** The company left the salon: the engine of the salon is no longer active. */
  | { kind: 'engine_inactive' }

export interface ApproveSalonStatementInput {
  tenantId: string
  /** The tenant user of the actor; the approver the header records. */
  actorId: string
  statementId: string
  /** The digest of the evidence the actor reviewed. */
  reviewDigest: string
}

interface HeaderRow {
  id: string
  payout_no: string
  user_id: string
  employee_name: string
  currency: string
  period_start: string
  period_end: string
  edition: number
  status: string
  commissions_count: number
  total_amount: string
}

/** The header of a statement of the company, optionally locked for the write. */
async function readHeader(
  db: TenantDb,
  tenantId: string,
  statementId: string,
  lock: boolean,
): Promise<HeaderRow | null> {
  const [header] = await rowsOf<HeaderRow>(
    db,
    sql`
      SELECT id, payout_no, user_id, employee_name, currency,
             period_start::text AS period_start, period_end::text AS period_end,
             edition, status, commissions_count, total_amount::text AS total_amount
        FROM commission_payouts
       WHERE tenant_id = ${tenantId} AND origin = 'salon' AND id = ${statementId}
       ${lock ? sql`FOR UPDATE` : sql``}
    `,
  )
  return header ?? null
}

/** The preview membership of a statement. */
async function membershipOf(
  db: TenantDb,
  tenantId: string,
  statementId: string,
): Promise<Array<{ event_id: string | null; carry_from_id: string | null }>> {
  return rowsOf<{ event_id: string | null; carry_from_id: string | null }>(
    db,
    sql`
      SELECT event_id, carry_from_id
        FROM salon_statement_lines
       WHERE tenant_id = ${tenantId} AND payout_id = ${statementId}
       ORDER BY event_id NULLS LAST, carry_from_id NULLS LAST
    `,
  )
}

/** The identifiers of a list of lines, in a stable order. */
function identityOf(values: readonly (string | null)[]): string[] {
  return values.filter((value): value is string => value !== null).sort()
}

/** True when both lists carry exactly the same identifiers. */
function sameIdentities(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/**
 * The conflict of the claim of a source: the unique index of data-model.md
 * section 3.1 refuses a second claimed destination of the same source. It is
 * the last line of defence of the lock of the stream, and it answers a stale
 * review instead of a failure of the server.
 *
 * The driver of PostgreSQL reports the code of the error and the name of the
 * index in the CAUSE of the error it throws, and the error of the write
 * carries neither at its own level. The whole chain of the causes is read, so
 * the conflict of the claim is recognized wherever the driver put it (P2-2 of
 * the review of the station).
 */
function isClaimConflict(error: unknown): boolean {
  let candidate: unknown = error
  let uniqueViolation = false
  let namesTheClaimIndex = false

  for (let depth = 0; depth < 8; depth += 1) {
    if (!candidate || typeof candidate !== 'object') break
    const level = candidate as {
      code?: string
      constraint?: string
      message?: string
      cause?: unknown
    }
    if (level.code === '23505') uniqueViolation = true

    const constraint = level.constraint ?? ''
    const message = level.message ?? ''
    if (
      constraint === 'salon_line_carry_claim_uq' ||
      constraint === 'salon_line_event_claim_uq' ||
      message.includes('salon_line_carry_claim_uq') ||
      message.includes('salon_line_event_claim_uq')
    ) {
      namesTheClaimIndex = true
    }
    candidate = level.cause
  }

  // A unique violation of another index is not a conflict of the claim, and a
  // conflict of the claim is never a unique violation of another index.
  return uniqueViolation && namesTheClaimIndex
}

/**
 * Approves one draft of the company, inside the tenant transaction of its
 * route.
 */
export async function approveSalonStatement(
  db: TenantDb,
  input: ApproveSalonStatementInput,
): Promise<ApproveSalonStatementResult> {
  const { tenantId, actorId, statementId, reviewDigest } = input

  // The stream of the statement decides the lock: it is read before the lock is
  // taken, and the header is read again under the lock.
  const seen = await readHeader(db, tenantId, statementId, false)
  if (!seen) return { kind: 'not_found' }

  // The lock of the cutover is taken BEFORE anything is written, and the
  // business type of the company is read AFTER it, from the row of the
  // company: the session of the request is never the authority (a session
  // that was opened before the switch still carries the business type the
  // company had before it), and the lock is the SAME lock the switch away
  // from the salon takes, so the approval and the switch cannot be separated
  // by a write of the salon engine: the approval waits for the switch, and
  // the switch sees the statement the approval wrote.
  //
  // A company that is not a salon anymore does not run the engine of the
  // salon: the approval is refused and NOTHING is written.
  await lockLegacyCommissionCutover(db, tenantId)
  const storedBusinessType = await readStoredBusinessType(db, tenantId)
  if (storedBusinessType !== 'salon') return { kind: 'engine_inactive' }

  const stream: SalonStatementStream = {
    tenantId,
    userId: seen.user_id,
    currency: seen.currency,
    periodStart: seen.period_start,
  }
  await lockStatementStream(db, stream)

  const header = await readHeader(db, tenantId, statementId, true)
  if (!header) return { kind: 'not_found' }

  // Only a draft may be approved; an approved or a paid statement is terminal.
  if (header.status !== 'draft') return { kind: 'invalid_transition' }

  const employee = await findStatementEmployee(db, tenantId, header.user_id)
  if (!employee) return { kind: 'not_found' }

  // One candidate snapshot, read under the locks of this transaction. The
  // sources of a carry are ordered by (period_start, edition), so the
  // edition of this statement decides which balances it may import.
  const events = await selectCandidateEvents(db, stream)
  const carrySources = await selectOutstandingCarry(db, stream, header.edition)
  if (events.length === 0) return { kind: 'stale_review' }

  const totals = statementTotalsOf(
    events.map((event) => ({ kind: event.kind, amount: event.amount })),
    carrySources.map((source) => source.amount),
  )

  const currentDigest = salonStatementReviewDigest({
    tenantId,
    statementId: header.id,
    employeeId: employee.id,
    employeeName: employee.name,
    currency: header.currency,
    periodStart: header.period_start,
    periodEnd: header.period_end,
    edition: header.edition,
    events: events.map((event) => ({
      id: event.id,
      amount: event.amount,
      postingZone: event.postingZone,
    })),
    carrySources: carrySources.map((source) => ({ id: source.id, amount: source.amount })),
    totals,
  })

  // The digest describes the evidence the actor reviewed; anything else is a
  // stale review (contracts/api.md section 7).
  if (currentDigest !== reviewDigest) return { kind: 'stale_review' }

  // The membership the approval claims is the candidate, and the header of the
  // draft still agrees with it (data-model.md section 3.2).
  const membership = await membershipOf(db, tenantId, statementId)
  if (
    !sameIdentities(
      identityOf(membership.map((line) => line.event_id)),
      identityOf(events.map((event) => event.id)),
    ) ||
    !sameIdentities(
      identityOf(membership.map((line) => line.carry_from_id)),
      identityOf(carrySources.map((source) => source.id)),
    ) ||
    header.commissions_count !== events.length ||
    toThousandths(header.total_amount) !== toThousandths(totals.due)
  ) {
    return { kind: 'stale_review' }
  }

  // The instant of the operation, sampled once, after the locks.
  const instant = await sampleOperationClock(db)

  const cutoff = await salonStatementMonthCutoff(
    db,
    header.period_start,
    recordedZonesOf(events),
    instant,
  )
  if (!cutoff.closed) {
    return { kind: 'month_open', earliestApprovalAt: cutoff.earliestApprovalAt }
  }

  const result = classifyApprovalResult(totals.due, header.currency)

  // The header and the claim of the membership are ONE atomic unit, and the
  // unit is written inside a savepoint: a second claimed destination of a
  // source is refused by the partial unique index of data-model.md section
  // 3.1, because another approval of another month of the same employee
  // consumed the source between the digest and this write. The loser of that
  // race answers STALE_REVIEW and writes nothing at all, and its transaction
  // stays usable, so the answer of the request is a refusal and never a
  // failure of the server (P2-1 of the review of the station).
  await db.execute(sql`SAVEPOINT salon_statement_approval`)
  let approvedAt: string
  try {
    const [approved] = await rowsOf<{ approved_at: string }>(
      db,
      sql`
        UPDATE commission_payouts
           SET status = 'approved',
               approved_by = ${actorId},
               approved_at = (${instant}::timestamptz AT TIME ZONE 'UTC'),
               disposition = ${result.disposition},
               total_amount = ${totals.due},
               commissions_count = ${events.length},
               -- The name of the employee is FROZEN by the approval: it is the
               -- snapshot of the approval, and the guard of the payouts refuses
               -- every later write of it (P1-3 of the fourth review).
               employee_name = ${employee.name}
         WHERE tenant_id = ${tenantId} AND id = ${statementId} AND status = 'draft'
         RETURNING to_char(approved_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS approved_at
      `,
    )
    if (!approved) {
      await db.execute(sql`ROLLBACK TO SAVEPOINT salon_statement_approval`)
      await db.execute(sql`RELEASE SAVEPOINT salon_statement_approval`)
      return { kind: 'invalid_transition' }
    }
    approvedAt = approved.approved_at

    await db.execute(sql`
      UPDATE salon_statement_lines
         SET claimed = true
       WHERE tenant_id = ${tenantId} AND payout_id = ${statementId} AND claimed = false
    `)
    await db.execute(sql`RELEASE SAVEPOINT salon_statement_approval`)
  } catch (error) {
    if (!isClaimConflict(error)) throw error
    await db.execute(sql`ROLLBACK TO SAVEPOINT salon_statement_approval`)
    await db.execute(sql`RELEASE SAVEPOINT salon_statement_approval`)
    return { kind: 'stale_review' }
  }

  const [claimed] = await rowsOf<{ rows: number }>(
    db,
    sql`
      SELECT count(*)::int AS rows
        FROM salon_statement_lines
       WHERE tenant_id = ${tenantId} AND payout_id = ${statementId} AND claimed
    `,
  )
  if ((claimed?.rows ?? 0) !== membership.length) {
    throw new Error(
      `The approval of statement ${statementId} claimed ${claimed?.rows ?? 0} lines instead of ${membership.length}`,
    )
  }

  return {
    kind: 'approved',
    body: {
      id: header.id,
      status: 'APPROVED',
      disposition: result.disposition,
      due: totals.due,
      currency: header.currency,
      approvedBy: actorId,
      approvedAt,
    },
  }
}
