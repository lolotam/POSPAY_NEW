import 'server-only'
import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { readPayrollPeriod, readPeriodFacts, type Reference } from '@/lib/leave/period-facts'
import { scopeOf } from '@/lib/branches/scope'
import { AbortWrite } from '@/lib/idempotency/server'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import type { PeriodQuery } from '@/lib/validation/schemas/leave'
import { employeeProfiles, users } from '@/lib/db/schema'

// The payroll view of the attendance period (032 T013 / 033 T046).
//
// A payroll slip must stand on evidence that cannot shift under it: `readPayrollPeriod`
// pages through the period facts, this module collects the whole slice with the cursor
// protocol, detects a period that changed mid-read (409 PERIOD_CHANGED) and restarts
// from page 1 a bounded number of times, and finally classifies the rows into the
// numbers a salary slip is built from. Everything is derived from the row revisions,
// so a digest over them pins the slice without pinning the volatile `asOf`.

export type PeriodPage = Awaited<ReturnType<typeof readPayrollPeriod>>
export type PeriodRow = PeriodPage['rows'][number]

/** The whole period of one employee: every page folded into one stable slice. */
export interface PeriodSlice {
  asOf: string
  aggregateZone: string
  totals: PeriodPage['totals']
  nextCursor: null
  rows: PeriodRow[]
  unresolved: PeriodRow[]
}

const invalidCursorAbort = () =>
  new AbortWrite(NextResponse.json({ code: 'INVALID_CURSOR' }, { status: 400 }))

const isActiveRow = (row: PeriodRow): boolean => !row.tombstone && row.disposition !== 'removed'

/**
 * Fold every page of a period read into one slice.
 *
 * `fetchPage` is called with the fixed filters of `query` (any cursor on it is
 * dropped) and the caller's `previous` references, then with `{ ...baseQuery,
 * cursor }` for every following page. The slice keeps the totals, `asOf` and
 * aggregate zone of its final page; the rows and the unresolved items accumulate
 * across all pages. A 409 `PERIOD_CHANGED` discards the attempt and restarts from
 * page 1 at most `maxRestarts` times; every other failure, and a persistent 409,
 * rethrows so the caller fails closed. A cursor that repeats within one attempt is
 * a cursor bug and aborts with 400 `INVALID_CURSOR`.
 */
export async function collectPeriodSlice(
  fetchPage: (q: PeriodQuery, previous: Reference[]) => Promise<PeriodPage>,
  query: PeriodQuery,
  previous: Reference[] = [],
  options: { maxRestarts?: number } = {},
): Promise<PeriodSlice> {
  const maxRestarts = options.maxRestarts ?? 2
  for (let attempt = 0; attempt <= maxRestarts; attempt += 1) {
    const baseQuery: PeriodQuery = { ...query }
    delete baseQuery.cursor
    const rows: PeriodRow[] = []
    const unresolved: PeriodRow[] = []
    const seenCursors = new Set<string>()
    let cursor: string | null = null
    for (;;) {
      const current = cursor === null ? baseQuery : { ...baseQuery, cursor }
      let result: PeriodPage
      try {
        result = await fetchPage(current, previous)
      } catch (error) {
        // The response body is read through a clone so the caller can still read
        // the original when the restart budget is exhausted.
        if (
          error instanceof AbortWrite &&
          error.response.status === 409 &&
          attempt < maxRestarts
        ) {
          const body = await error.response.clone().json().catch(() => null)
          if ((body as { code?: unknown } | null)?.code === 'PERIOD_CHANGED') break
        }
        throw error
      }
      rows.push(...result.rows)
      unresolved.push(...result.unresolved)
      if (result.nextCursor === null) {
        return {
          asOf: result.asOf,
          aggregateZone: result.aggregateZone,
          totals: result.totals,
          nextCursor: null,
          rows,
          unresolved,
        }
      }
      if (seenCursors.has(result.nextCursor)) throw invalidCursorAbort()
      seenCursors.add(result.nextCursor)
      cursor = result.nextCursor
    }
  }
  // Unreachable: the last attempt either returned a complete slice or rethrew.
  throw invalidCursorAbort()
}

/** The whole period of one employee, read through its own tenant transaction. */
export async function previewPeriodSlice(
  session: TenantSessionContext,
  query: PeriodQuery,
  previous: Reference[] = [],
  options?: { maxRestarts?: number },
): Promise<PeriodSlice> {
  return collectPeriodSlice((q, prev) => readPayrollPeriod(session, q, prev), query, previous, options)
}

const profileNotFoundAbort = () =>
  new AbortWrite(
    NextResponse.json(
      { error: 'Employee profile not found', code: 'NOT_FOUND' },
      { status: 404 },
    ),
  )

/**
 * The locked period slice of one employee profile, read inside the caller's transaction.
 *
 * The profile must be the one local identity of `query.userId` in the tenant — the same
 * unique-identity rule the period facts themselves enforce — even when the period turns
 * out empty; otherwise the read aborts with 404 before any evidence is read. The slice
 * is then collected under the locks the caller already holds, so a writer that touches
 * the same rows waits for this transaction instead of slipping evidence under a slip.
 */
export async function readLockedPeriodSlice(
  tx: TenantDb,
  session: TenantSessionContext,
  query: PeriodQuery & { employeeProfileId: string },
  previous: Reference[] = [],
  options?: { maxRestarts?: number },
): Promise<PeriodSlice> {
  const tenantId = session.user.tenantId
  const { employeeProfileId, ...periodQuery } = query

  const rows = await tx
    .select({ id: employeeProfiles.id, userId: employeeProfiles.userId, accountId: users.accountId })
    .from(employeeProfiles)
    .innerJoin(users, and(eq(users.tenantId, tenantId), eq(users.id, employeeProfiles.userId)))
    .where(and(
      eq(employeeProfiles.tenantId, tenantId),
      eq(employeeProfiles.id, employeeProfileId),
      eq(employeeProfiles.userId, query.userId),
    ))
    .limit(2)
  if (rows.length !== 1) throw profileNotFoundAbort()
  const profile = rows[0]

  const profileRows = await tx
    .select({ id: employeeProfiles.id })
    .from(employeeProfiles)
    .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, query.userId)))
    .limit(2)
  if (profileRows.length !== 1) throw profileNotFoundAbort()

  if (profile.accountId !== null) {
    const accountRows = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.accountId, profile.accountId)))
      .limit(2)
    if (accountRows.length !== 1) throw profileNotFoundAbort()
  }

  return collectPeriodSlice(
    (q, prev) => readPeriodFacts(tx, session, scopeOf(session), q, 'payroll', prev),
    periodQuery,
    previous,
    options,
  )
}

/**
 * The replacement plan for a slice a reader has already seen.
 *
 * `existingIds` are the row ids the previous version of the document stood on: an id
 * that no longer appears as an active row is removed, and so is every tombstone. The
 * digest covers only the stable identity of the slice — the sorted `[id, revision]`
 * pairs plus the caller's `extras` — and strictly excludes the volatile `asOf` and
 * the `previousRevision` bookkeeping, so two reads of an unchanged period digest
 * identically even when the clock moved between them.
 */
export function planSliceReplacement(
  existingIds: readonly string[],
  slice: PeriodPage | PeriodSlice,
  extras?: unknown,
) {
  const allItems = [...slice.rows, ...slice.unresolved]
  const activeItems = allItems.filter(isActiveRow)
  const activeIdSet = new Set(activeItems.map((row) => row.id))
  const removeSet = new Set<string>()
  for (const id of existingIds) {
    if (!activeIdSet.has(id)) removeSet.add(id)
  }
  for (const row of allItems) {
    if (row.tombstone || row.disposition === 'removed') removeSet.add(row.id)
  }
  const pairs = activeItems
    .map((row) => [row.id, row.revision] as const)
    .sort((left, right) => left[0].localeCompare(right[0]) || left[1].localeCompare(right[1]))
  const digest = createHash('sha256')
    .update(JSON.stringify(extras === undefined ? pairs : [pairs, extras]))
    .digest('hex')
  return {
    activeRows: slice.rows.filter(isActiveRow),
    activeUnresolved: slice.unresolved.filter(isActiveRow),
    removeIds: Array.from(removeSet).sort(),
    digest,
  }
}

/** The four numbers a salary slip is built from. */
export interface ClassifiedPeriodSlice {
  approvedOvertimeMinutes: number
  unpaidUnits: number
  paidUnits: number
  confirmedAbsenceDates: string[]
}

export interface DetailedClassifiedPeriodSlice extends ClassifiedPeriodSlice {
  unpaidLeaveDates: string[]
  paidLeaveDates: string[]
  overtimeShifts: Array<{ occurrenceId: string; approvedMinutes: number; workingDate: string; decisionId: string }>
  confirmableAbsenceIds: string[]
  reviewFlags: Array<{ id: string; workingDate: string; reason: string }>
}

/**
 * Classify a period slice into payroll numbers, with the detail the review screen needs.
 *
 * Tombstones are ignored. Approved leave is counted once per leave date, never on a
 * date that also carries a conflicting claim; an absence day is confirmable only when
 * every row of the day is a clean missing occurrence untouched by visits, leave or
 * flags; overtime counts only a decision that is still effective. Everything else —
 * pending, conflicts, provisional days, unresolved visits — lands in `reviewFlags`
 * as information for a human and deducts nothing by itself.
 */
export function classifyPeriodSliceDetailed(
  slice: PeriodPage | PeriodSlice,
  confirmedAbsenceIds: readonly string[] = [],
): DetailedClassifiedPeriodSlice {
  const activeRows = slice.rows.filter(isActiveRow)
  const activeUnresolved = slice.unresolved.filter(isActiveRow)
  const unresolvedDates = new Set(activeUnresolved.map((row) => row.workingDate))
  const confirmedSet = new Set(confirmedAbsenceIds)
  const reviewFlags: Array<{ id: string; workingDate: string; reason: string }> = []

  for (const row of activeUnresolved) {
    reviewFlags.push({ id: row.id, workingDate: row.workingDate, reason: 'unresolved' })
  }
  for (const row of activeRows) {
    if (row.pending) reviewFlags.push({ id: row.id, workingDate: row.workingDate, reason: 'pending' })
    if (row.conflict) reviewFlags.push({ id: row.id, workingDate: row.workingDate, reason: 'conflict' })
    if (row.workedOnLeave) reviewFlags.push({ id: row.id, workingDate: row.workingDate, reason: 'worked_on_leave' })
    if (row.provisional) reviewFlags.push({ id: row.id, workingDate: row.workingDate, reason: 'provisional' })
    if (row.overtimeStatus === 'review') reviewFlags.push({ id: row.id, workingDate: row.workingDate, reason: 'overtime_review' })
  }

  // Approved leave grouped by date before counting: provisional, pending, conflicting
  // or worked-on-leave rows never trigger automatic deductions, and a day carrying both
  // a paid and an unpaid claim is flagged for review with zero adjustment.
  const leaveRowsByDate = new Map<string, PeriodRow[]>()
  for (const row of activeRows) {
    if (row.disposition !== 'covered' || row.units !== 1 || row.leave === null) continue
    if (row.leave.state !== 'approved' || row.pending || row.conflict || row.provisional || row.workedOnLeave) continue
    const group = leaveRowsByDate.get(row.workingDate) ?? []
    group.push(row)
    leaveRowsByDate.set(row.workingDate, group)
  }

  const paidDateSet = new Set<string>()
  const unpaidDateSet = new Set<string>()
  const coveredDates = new Set<string>()
  let paidUnits = 0
  let unpaidUnits = 0
  for (const [workingDate, dayLeaveRows] of leaveRowsByDate) {
    coveredDates.add(workingDate)
    const hasPaid = dayLeaveRows.some((row) => row.leave?.paid === true)
    const hasUnpaid = dayLeaveRows.some((row) => row.leave?.paid === false)
    if (hasPaid && hasUnpaid) {
      reviewFlags.push({ id: dayLeaveRows[0].id, workingDate, reason: 'leave_paid_conflict' })
      continue
    }
    const leaveSeen = new Set<string>()
    for (const row of dayLeaveRows) {
      const leave = row.leave
      if (!leave || leaveSeen.has(leave.dateId)) continue
      leaveSeen.add(leave.dateId)
      if (leave.paid === true) {
        if (!paidDateSet.has(workingDate)) {
          paidDateSet.add(workingDate)
          paidUnits += 1
        }
      } else if (leave.paid === false) {
        if (!unpaidDateSet.has(workingDate)) {
          unpaidDateSet.add(workingDate)
          unpaidUnits += 1
        }
      }
    }
  }

  // Confirmable absences: a day is clean only when every row of the day is a missing
  // occurrence with no visits, no leave, and no review gate. A day the caller already
  // confirmed (any of its rows in `confirmedAbsenceIds`) is reported once, by date.
  const rowsByDate = new Map<string, PeriodRow[]>()
  for (const row of activeRows) {
    const dayRows = rowsByDate.get(row.workingDate) ?? []
    dayRows.push(row)
    rowsByDate.set(row.workingDate, dayRows)
  }
  const confirmableAbsenceIds: string[] = []
  const confirmedAbsenceDates: string[] = []
  for (const [workingDate, dayRows] of rowsByDate) {
    if (dayRows.length === 0 || unresolvedDates.has(workingDate) || coveredDates.has(workingDate)) continue
    const confirmable = dayRows.every((row) =>
      row.occurrenceId !== null &&
      row.disposition === 'possible_absence' &&
      row.state === 'missing' &&
      !row.provisional &&
      !row.pending &&
      !row.conflict &&
      !row.workedOnLeave &&
      row.visits.length === 0 &&
      row.unresolvedVisitIds.length === 0 &&
      row.leave === null)
    if (!confirmable) continue
    for (const row of dayRows) confirmableAbsenceIds.push(row.id)
    if (dayRows.some((row) => confirmedSet.has(row.id))) confirmedAbsenceDates.push(workingDate)
  }

  // Effective approved overtime: a complete worked day with a live decision and an
  // approved or partial minute count, once per occurrence.
  const overtimeSeen = new Set<string>()
  const overtimeShifts: DetailedClassifiedPeriodSlice['overtimeShifts'] = []
  let approvedOvertimeMinutes = 0
  for (const row of activeRows) {
    if (row.occurrenceId === null || row.disposition !== 'worked' || row.state !== 'complete' || row.complete !== true) continue
    if (row.pending || row.conflict || row.provisional || row.workedOnLeave) continue
    if (coveredDates.has(row.workingDate)) continue
    if (row.decisionId === null || row.sourceRevision === null) continue
    if (row.overtimeStatus !== 'approved' && row.overtimeStatus !== 'partial') continue
    if (typeof row.approvedMinutes !== 'number' || !Number.isInteger(row.approvedMinutes) || row.approvedMinutes <= 0) continue
    if (overtimeSeen.has(row.occurrenceId)) continue
    overtimeSeen.add(row.occurrenceId)
    overtimeShifts.push({
      occurrenceId: row.occurrenceId,
      approvedMinutes: row.approvedMinutes,
      workingDate: row.workingDate,
      decisionId: row.decisionId,
    })
    approvedOvertimeMinutes += row.approvedMinutes
  }

  return {
    approvedOvertimeMinutes,
    unpaidUnits,
    paidUnits,
    confirmedAbsenceDates: confirmedAbsenceDates.sort(),
    unpaidLeaveDates: Array.from(unpaidDateSet).sort(),
    paidLeaveDates: Array.from(paidDateSet).sort(),
    overtimeShifts,
    confirmableAbsenceIds,
    reviewFlags,
  }
}

/** The four numbers a salary slip is built from, nothing else. */
export function classifyPeriodSlice(
  slice: PeriodPage | PeriodSlice,
  confirmedAbsenceIds: readonly string[] = [],
): ClassifiedPeriodSlice {
  const detailed = classifyPeriodSliceDetailed(slice, confirmedAbsenceIds)
  return {
    approvedOvertimeMinutes: detailed.approvedOvertimeMinutes,
    unpaidUnits: detailed.unpaidUnits,
    paidUnits: detailed.paidUnits,
    confirmedAbsenceDates: detailed.confirmedAbsenceDates,
  }
}
