import 'server-only'
import { NextResponse } from 'next/server'
import { sql, type SQL } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import { salonPayrollAllocations } from '@/lib/db/schema'
import {
  MoneyRangeError,
  MoneyScaleError,
  fromMinor,
  toDbAmount,
  toMinor,
  type CurrencyCode,
} from '@/lib/money'
import {
  SalonStatementAmountError,
  assertStatementAmount,
  settlementOf,
  sumThousandths,
} from '@/lib/commissions/statements/money'
import {
  lockStatementStream,
  rowsOf,
} from '@/lib/commissions/statements/repository'

// Slice 3 of the salon payroll (033 T051-T053 / 032 T017-T022): commission
// ownership and the reciprocal exclusion between a salon commission statement
// and the payroll that pays it.

export type SalonCommissionExclusionReason =
  | 'DRAFT'
  | 'PAID_BY_BANK'
  | 'CLOSED_ZERO'
  | 'CARRY_FORWARD'
  | 'CURRENCY_MISMATCH'
  | 'ALREADY_IN_PAYROLL'
  | 'NOT_PAYABLE'

export interface EligibleSalonCommissionEdition {
  payoutId: string
  payoutNo: string
  edition: number
  periodStart: string
  periodEnd: string
  currency: CurrencyCode
  approvedDue: string
  payable: string
  payableDb: string
  difference: string
}

export interface ExcludedSalonCommissionEdition {
  payoutId: string
  payoutNo: string
  edition: number
  periodStart: string
  periodEnd: string
  currency: string
  status: string
  disposition: string | null
  totalAmount: string
  reason: SalonCommissionExclusionReason
  allocatedSlipId?: string
  allocatedSlipNo?: string
  allocatedRunId?: string | null
  allocatedRunNo?: string | null
}

export interface SalonCommissionSelection {
  currency: CurrencyCode
  periodStart: string
  periodEnd: string
  eligible: EligibleSalonCommissionEdition[]
  excluded: ExcludedSalonCommissionEdition[]
  totalPayableDb: string
  totalApprovedDueDb: string
  totalDifferenceDb: string
}

export interface ExpectedSalonCommissionEdition {
  payoutId: string
  approvedDue: string
  payableDb: string
  difference: string
}

interface CommissionPayoutRow {
  id: string
  payout_no: string
  edition: number
  period_start: string
  period_end: string
  currency: string
  status: string
  disposition: string | null
  total_amount: string
}

interface CommissionPayoutLockRow extends CommissionPayoutRow {
  user_id: string
}

interface LiveAllocationRow {
  payout_id: string
  slip_id: string
  slip_no: string
  run_id: string | null
  run_no: string | null
}

interface AllocationTuple {
  slipId: string
  userId: string
  payoutId: string
  approvedDue: string
  payableDb: string
  difference: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const reviewChangedAbort = () =>
  new AbortWrite(
    NextResponse.json(
      { error: 'Payroll review changed; refresh and retry', code: 'PAYROLL_REVIEW_CHANGED' },
      { status: 409 },
    ),
  )

const commissionChangedAbort = () =>
  new AbortWrite(
    NextResponse.json(
      {
        error: 'Commission statements changed since review; refresh and retry',
        code: 'PAYROLL_REVIEW_CHANGED',
      },
      { status: 409 },
    ),
  )

const moneyOverflowAbort = () =>
  new AbortWrite(
    NextResponse.json(
      { error: 'A payroll amount exceeds the supported range.', code: 'MONEY_OVERFLOW' },
      { status: 400 },
    ),
  )

const allocationConflictAbort = () =>
  new AbortWrite(
    NextResponse.json(
      { error: 'Payroll allocation conflict', code: 'PAYROLL_ALLOCATION_CONFLICT' },
      { status: 409 },
    ),
  )

const forbiddenAbort = () =>
  new AbortWrite(
    NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
  )

function isMoneyError(error: unknown): boolean {
  return (
    error instanceof SalonStatementAmountError ||
    error instanceof MoneyRangeError ||
    error instanceof MoneyScaleError
  )
}

function compareEdition(
  left: { edition: number; payoutId: string },
  right: { edition: number; payoutId: string },
): number {
  if (left.edition !== right.edition) return left.edition - right.edition
  if (left.payoutId < right.payoutId) return -1
  if (left.payoutId > right.payoutId) return 1
  return 0
}

function compareStrings(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function identifiersOf(ids: readonly string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
}

/**
 * Takes the advisory lock of every distinct (userId, currency) stream, in a
 * deterministic order: deduplicated and sorted by userId, then currency.
 */
export async function lockCommissionStreams(
  tx: TenantDb,
  tenantId: string,
  streams: ReadonlyArray<{ userId: string; currency: string; periodStart: string }>,
): Promise<void> {
  const byKey = new Map<string, { userId: string; currency: string; periodStart: string }>()
  for (const stream of streams) {
    const key = `${stream.userId}\u0000${stream.currency}`
    if (!byKey.has(key)) byKey.set(key, stream)
  }
  const ordered = Array.from(byKey.values()).sort((left, right) => {
    const byUser = compareStrings(left.userId, right.userId)
    if (byUser !== 0) return byUser
    return compareStrings(left.currency, right.currency)
  })
  for (const stream of ordered) {
    await lockStatementStream(tx, {
      tenantId,
      userId: stream.userId,
      currency: stream.currency,
      periodStart: stream.periodStart,
    })
  }
}

/**
 * The compute of one eligible commission edition, from a locked payout row.
 * Returns null when the exact amount does not settle to a payable amount.
 */
function eligibleEditionOf(
  row: CommissionPayoutRow,
  currency: CurrencyCode,
): EligibleSalonCommissionEdition | null {
  const settlement = settlementOf(row.total_amount, currency)
  if (settlement.payable === null || settlement.difference === null) return null
  const payableDb = toDbAmount(settlement.payable, currency, { integerDigits: 11 })
  const approvedDue = assertStatementAmount(row.total_amount)
  return {
    payoutId: row.id,
    payoutNo: row.payout_no,
    edition: row.edition,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    currency,
    approvedDue,
    payable: settlement.payable,
    payableDb,
    difference: settlement.difference,
  }
}

/**
 * Selects, classifies and totals the salon commission statements of one
 * employee window, locking the stream and the matching payout rows. It never
 * writes or allocates anything.
 */
export async function selectSalonCommissionStatements(
  tx: TenantDb,
  input: {
    tenantId: string
    userId: string
    startDate: string
    endDate: string
    currency: CurrencyCode
    lockMode?: 'share' | 'update'
  },
): Promise<SalonCommissionSelection> {
  await lockStatementStream(tx, {
    tenantId: input.tenantId,
    userId: input.userId,
    currency: input.currency,
    periodStart: input.startDate,
  })

  const lockClause = input.lockMode === 'update' ? sql`FOR UPDATE` : sql`FOR SHARE`
  // Only the rows of the company currency are locked. Foreign-currency rows
  // are read without a row lock, so two currencies never deadlock on each
  // other's payout rows; they only populate CURRENCY_MISMATCH exclusions.
  const companyRows = await rowsOf<CommissionPayoutRow>(
    tx,
    sql`
      SELECT id, payout_no, edition,
             period_start::text AS period_start,
             period_end::text AS period_end,
             currency,
             status::text AS status,
             disposition::text AS disposition,
             total_amount::text AS total_amount
        FROM commission_payouts
       WHERE tenant_id = ${input.tenantId}
         AND origin = 'salon'
         AND user_id = ${input.userId}
         AND period_start = ${input.startDate}::date
         AND period_end = ${input.endDate}::date
         AND currency = ${input.currency}
       ORDER BY id ASC
       ${lockClause}
    `,
  )
  const otherCurrencyRows = await rowsOf<CommissionPayoutRow>(
    tx,
    sql`
      SELECT id, payout_no, edition,
             period_start::text AS period_start,
             period_end::text AS period_end,
             currency,
             status::text AS status,
             disposition::text AS disposition,
             total_amount::text AS total_amount
        FROM commission_payouts
       WHERE tenant_id = ${input.tenantId}
         AND origin = 'salon'
         AND user_id = ${input.userId}
         AND period_start = ${input.startDate}::date
         AND period_end = ${input.endDate}::date
         AND currency <> ${input.currency}
       ORDER BY edition ASC, id ASC
    `,
  )

  const allocationsByPayout = new Map<string, LiveAllocationRow>()
  if (companyRows.length > 0) {
    const payoutIds = companyRows.map((row) => row.id)
    const allocations = await rowsOf<LiveAllocationRow>(
      tx,
      sql`
        SELECT spa.payout_id, spa.slip_id, s.slip_no,
               s.payroll_run_id AS run_id, r.run_no AS run_no
          FROM salon_payroll_allocations spa
          JOIN salary_slips s
            ON s.tenant_id = spa.tenant_id AND s.id = spa.slip_id
          LEFT JOIN payroll_runs r
            ON r.tenant_id = s.tenant_id AND r.id = s.payroll_run_id
         WHERE spa.tenant_id = ${input.tenantId}
           AND spa.payout_id IN (${identifiersOf(payoutIds)})
           AND spa.released_at IS NULL
      `,
    )
    for (const allocation of allocations) {
      allocationsByPayout.set(allocation.payout_id, allocation)
    }
  }

  const eligible: EligibleSalonCommissionEdition[] = []
  const excluded: ExcludedSalonCommissionEdition[] = []

  for (const row of companyRows) {
    const base: Omit<ExcludedSalonCommissionEdition, 'reason'> = {
      payoutId: row.id,
      payoutNo: row.payout_no,
      edition: row.edition,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      currency: row.currency,
      status: row.status,
      disposition: row.disposition,
      totalAmount: row.total_amount,
    }
    const exclude = (
      reason: SalonCommissionExclusionReason,
      allocation?: LiveAllocationRow,
    ): void => {
      const item: ExcludedSalonCommissionEdition = { ...base, reason }
      if (allocation) {
        item.allocatedSlipId = allocation.slip_id
        item.allocatedSlipNo = allocation.slip_no
        item.allocatedRunId = allocation.run_id
        item.allocatedRunNo = allocation.run_no
      }
      excluded.push(item)
    }

    if (row.status === 'draft') {
      exclude('DRAFT')
      continue
    }
    if (row.status === 'paid') {
      exclude('PAID_BY_BANK')
      continue
    }
    if (row.status !== 'approved') {
      exclude('NOT_PAYABLE')
      continue
    }
    if (row.disposition === 'closed_zero') {
      exclude('CLOSED_ZERO')
      continue
    }
    if (row.disposition === 'carry_forward') {
      exclude('CARRY_FORWARD')
      continue
    }
    if (row.disposition !== 'payable') {
      exclude('NOT_PAYABLE')
      continue
    }
    const allocation = allocationsByPayout.get(row.id)
    if (allocation) {
      exclude('ALREADY_IN_PAYROLL', allocation)
      continue
    }
    try {
      const edition = eligibleEditionOf(row, input.currency)
      if (!edition) {
        exclude('NOT_PAYABLE')
        continue
      }
      eligible.push(edition)
    } catch (error) {
      if (isMoneyError(error)) throw moneyOverflowAbort()
      throw error
    }
  }

  for (const row of otherCurrencyRows) {
    excluded.push({
      payoutId: row.id,
      payoutNo: row.payout_no,
      edition: row.edition,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      currency: row.currency,
      status: row.status,
      disposition: row.disposition,
      totalAmount: row.total_amount,
      reason: 'CURRENCY_MISMATCH',
    })
  }

  eligible.sort(compareEdition)
  excluded.sort(compareEdition)

  let totalPayableDb: string
  let totalApprovedDueDb: string
  let totalDifferenceDb: string
  try {
    let totalPayableMinor = BigInt(0)
    for (const item of eligible) {
      totalPayableMinor += toMinor(item.payableDb, input.currency)
    }
    totalPayableDb = toDbAmount(
      fromMinor(totalPayableMinor, input.currency),
      input.currency,
      { integerDigits: 11 },
    )
    totalApprovedDueDb = assertStatementAmount(
      sumThousandths(eligible.map((item) => item.approvedDue)),
    )
    totalDifferenceDb = assertStatementAmount(
      sumThousandths(eligible.map((item) => item.difference)),
    )
  } catch (error) {
    if (isMoneyError(error)) throw moneyOverflowAbort()
    throw error
  }

  return {
    currency: input.currency,
    periodStart: input.startDate,
    periodEnd: input.endDate,
    eligible,
    excluded,
    totalPayableDb,
    totalApprovedDueDb,
    totalDifferenceDb,
  }
}

/**
 * Reads the expected commission editions of a stored payroll review evidence,
 * failing closed when the shape is missing or malformed.
 */
export function expectedCommissionEditionsFromEvidence(
  evidence: unknown,
): ExpectedSalonCommissionEdition[] {
  if (!isPlainRecord(evidence)) throw reviewChangedAbort()
  const commissions = evidence.commissions
  if (!isPlainRecord(commissions)) throw reviewChangedAbort()
  const rawEditions = commissions.editions
  if (!Array.isArray(rawEditions)) throw reviewChangedAbort()

  const seen = new Set<string>()
  const editions: ExpectedSalonCommissionEdition[] = []
  for (const raw of rawEditions) {
    if (!isPlainRecord(raw)) throw reviewChangedAbort()
    const { payoutId, approvedDue, payableDb, difference } = raw
    if (
      typeof payoutId !== 'string' ||
      !UUID_RE.test(payoutId) ||
      typeof approvedDue !== 'string' ||
      approvedDue.length === 0 ||
      typeof payableDb !== 'string' ||
      payableDb.length === 0 ||
      typeof difference !== 'string' ||
      difference.length === 0
    ) {
      throw reviewChangedAbort()
    }
    const normalizedId = payoutId.toLowerCase()
    if (seen.has(normalizedId)) throw reviewChangedAbort()
    seen.add(normalizedId)
    editions.push({ payoutId: normalizedId, approvedDue, payableDb, difference })
  }
  return editions
}

function isAllocationConflict(error: unknown): boolean {
  let candidate: unknown = error
  let uniqueViolation = false
  let namesOpenIndex = false
  let checkViolation = false
  let namesAllocationGuard = false

  for (let depth = 0; depth < 8; depth += 1) {
    if (!candidate || typeof candidate !== 'object') break
    const level = candidate as {
      code?: string
      constraint?: string
      message?: string
      detail?: string
      where?: string
      cause?: unknown
    }
    const constraint = level.constraint ?? ''
    const message = level.message ?? ''
    const detail = level.detail ?? ''
    const where = level.where ?? ''
    const text = `${constraint} ${message} ${detail} ${where}`

    if (level.code === '23505') uniqueViolation = true
    if (text.includes('salon_payroll_allocations_open_payout_uq')) {
      namesOpenIndex = true
    }
    if (level.code === '23514') {
      checkViolation = true
      if (
        text.includes('guard_salon_payroll_allocation_insert') ||
        text.includes('salon_payroll_allocations') ||
        text.includes('salon payroll allocation') ||
        text.includes('commission payout is not an approved payable') ||
        text.includes('allocation currency must match') ||
        text.includes('allocation approved_due must equal') ||
        text.includes('allocation payable must equal')
      ) {
        namesAllocationGuard = true
      }
    }
    candidate = level.cause
  }

  return (uniqueViolation && namesOpenIndex) || (checkViolation && namesAllocationGuard)
}

/**
 * Allocates the reviewed salon commission statements to the given salary
 * slips, under the commission streams and the payout locks, after re-verifying
 * the exact expected editions of every slip. Any drift refuses the whole batch.
 */
export async function allocateSalonCommissionStatements(
  tx: TenantDb,
  input: {
    tenantId: string
    actorId: string
    currency: CurrencyCode
    slips: ReadonlyArray<{
      slipId: string
      userId: string
      startDate: string
      endDate: string
      expectedEditions: ReadonlyArray<ExpectedSalonCommissionEdition>
    }>
  },
): Promise<{
  allocatedCount: number
  allocations: Array<{
    slipId: string
    payoutId: string
    payableDb: string
    approvedDue: string
    difference: string
  }>
}> {
  const [tenant] = await rowsOf<{ status: string; business_type: string }>(
    tx,
    sql`
      SELECT status::text AS status, business_type::text AS business_type
        FROM tenants
       WHERE id = ${input.tenantId}
       LIMIT 1
       FOR SHARE
    `,
  )
  if (
    !tenant ||
    tenant.status !== 'active' ||
    tenant.business_type !== 'salon'
  ) {
    throw forbiddenAbort()
  }

  if (input.slips.length === 0) {
    return { allocatedCount: 0, allocations: [] }
  }

  await lockCommissionStreams(
    tx,
    input.tenantId,
    input.slips.map((slip) => ({
      userId: slip.userId,
      currency: input.currency,
      periodStart: slip.startDate,
    })),
  )

  const windows = new Map<
    string,
    { userId: string; startDate: string; endDate: string }
  >()
  for (const slip of input.slips) {
    const windowKey = `${slip.userId}\u0000${slip.startDate}\u0000${slip.endDate}`
    if (!windows.has(windowKey)) {
      windows.set(windowKey, {
        userId: slip.userId,
        startDate: slip.startDate,
        endDate: slip.endDate,
      })
    }
  }

  const matchClause = sql.join(
    Array.from(windows.values()).map(
      (window) => sql`(user_id = ${window.userId} AND period_start = ${window.startDate}::date AND period_end = ${window.endDate}::date)`,
    ),
    sql` OR `,
  )

  // Only the rows of the company currency of the requested windows are locked:
  // a foreign-currency row (including a carry-forward source another currency's
  // prepare locks) is never taken, and a drifted expected payout id is caught
  // by the exact comparison below instead of reaching a uuid cast.
  const lockedRows = await rowsOf<CommissionPayoutLockRow>(
    tx,
    sql`
      SELECT id, user_id, payout_no, edition,
             period_start::text AS period_start,
             period_end::text AS period_end,
             currency,
             status::text AS status,
             disposition::text AS disposition,
             total_amount::text AS total_amount
        FROM commission_payouts
       WHERE tenant_id = ${input.tenantId}
         AND origin = 'salon'
         AND currency = ${input.currency}
         AND (${matchClause})
       ORDER BY id ASC
       FOR UPDATE
    `,
  )

  const liveAllocations = new Set<string>()
  if (lockedRows.length > 0) {
    const lockedIds = lockedRows.map((row) => row.id)
    const allocations = await rowsOf<{ payout_id: string }>(
      tx,
      sql`
        SELECT payout_id
          FROM salon_payroll_allocations
         WHERE tenant_id = ${input.tenantId}
           AND payout_id IN (${identifiersOf(lockedIds)})
           AND released_at IS NULL
      `,
    )
    for (const allocation of allocations) {
      liveAllocations.add(allocation.payout_id)
    }
  }

  const orderedSlips = [...input.slips].sort((left, right) =>
    compareStrings(left.slipId, right.slipId),
  )
  const requestedPayoutIds = new Set<string>()
  const verified: AllocationTuple[] = []

  for (const slip of orderedSlips) {
    const expectedSorted = [...slip.expectedEditions]
      .map((expected) => {
        if (!UUID_RE.test(expected.payoutId)) throw commissionChangedAbort()
        return { ...expected, payoutId: expected.payoutId.toLowerCase() }
      })
      .sort((left, right) => compareStrings(left.payoutId, right.payoutId))
    for (const expected of expectedSorted) {
      if (requestedPayoutIds.has(expected.payoutId)) throw commissionChangedAbort()
      requestedPayoutIds.add(expected.payoutId)
    }

    const live: ExpectedSalonCommissionEdition[] = []
    for (const row of lockedRows) {
      if (
        row.user_id !== slip.userId ||
        row.period_start !== slip.startDate ||
        row.period_end !== slip.endDate
      ) {
        continue
      }
      if (
        row.status !== 'approved' ||
        row.disposition !== 'payable' ||
        row.currency !== input.currency ||
        liveAllocations.has(row.id)
      ) {
        continue
      }
      try {
        const edition = eligibleEditionOf(row, input.currency)
        if (!edition) continue
        live.push({
          payoutId: edition.payoutId.toLowerCase(),
          approvedDue: edition.approvedDue,
          payableDb: edition.payableDb,
          difference: edition.difference,
        })
      } catch (error) {
        if (isMoneyError(error)) throw moneyOverflowAbort()
        throw error
      }
    }
    live.sort((left, right) => compareStrings(left.payoutId, right.payoutId))

    const mismatch =
      live.length !== expectedSorted.length ||
      live.some((row, index) => {
        const expected = expectedSorted[index]
        return (
          expected === undefined ||
          row.payoutId !== expected.payoutId ||
          row.approvedDue !== expected.approvedDue ||
          row.payableDb !== expected.payableDb ||
          row.difference !== expected.difference
        )
      })
    if (mismatch) throw commissionChangedAbort()

    for (const expected of expectedSorted) {
      verified.push({
        slipId: slip.slipId,
        userId: slip.userId,
        payoutId: expected.payoutId,
        approvedDue: expected.approvedDue,
        payableDb: expected.payableDb,
        difference: expected.difference,
      })
    }
  }

  verified.sort((left, right) => {
    const bySlip = compareStrings(left.slipId, right.slipId)
    if (bySlip !== 0) return bySlip
    return compareStrings(left.payoutId, right.payoutId)
  })

  if (verified.length > 0) {
    try {
      await tx.transaction(async (sp) => {
        await sp.insert(salonPayrollAllocations).values(
          verified.map((item) => ({
            tenantId: input.tenantId,
            slipId: item.slipId,
            payoutId: item.payoutId,
            userId: item.userId,
            currency: input.currency,
            approvedDue: item.approvedDue,
            payable: item.payableDb,
            difference: item.difference,
            createdBy: input.actorId,
          })),
        )
      })
    } catch (error) {
      if (!isAllocationConflict(error)) throw error
      throw commissionChangedAbort()
    }
  }

  return {
    allocatedCount: verified.length,
    allocations: verified.map((item) => ({
      slipId: item.slipId,
      payoutId: item.payoutId,
      payableDb: item.payableDb,
      approvedDue: item.approvedDue,
      difference: item.difference,
    })),
  }
}

/**
 * Releases the live payroll allocations of the given slips, keeping the
 * released rows (never deleting them), under the stream and payout locks.
 */
export async function releaseSalonStatementAllocations(
  tx: TenantDb,
  input: {
    tenantId: string
    actorId: string
    slipIds: ReadonlyArray<string>
  },
): Promise<{ releasedCount: number; payoutIds: string[] }> {
  const slipIds = Array.from(new Set(input.slipIds)).sort(compareStrings)
  if (slipIds.length === 0) return { releasedCount: 0, payoutIds: [] }

  const liveRows = await rowsOf<{
    slip_id: string
    payout_id: string
    user_id: string
    currency: string
  }>(
    tx,
    sql`
      SELECT slip_id, payout_id, user_id, currency
        FROM salon_payroll_allocations
       WHERE tenant_id = ${input.tenantId}
         AND slip_id IN (${identifiersOf(slipIds)})
         AND released_at IS NULL
    `,
  )
  if (liveRows.length === 0) return { releasedCount: 0, payoutIds: [] }

  const streams = new Map<string, { userId: string; currency: string }>()
  for (const row of liveRows) {
    const key = `${row.user_id}\u0000${row.currency}`
    if (!streams.has(key)) {
      streams.set(key, { userId: row.user_id, currency: row.currency })
    }
  }
  const streamList = Array.from(streams.values()).sort((left, right) => {
    const byUser = compareStrings(left.userId, right.userId)
    if (byUser !== 0) return byUser
    return compareStrings(left.currency, right.currency)
  })
  await lockCommissionStreams(
    tx,
    input.tenantId,
    streamList.map((stream) => ({
      userId: stream.userId,
      currency: stream.currency,
      periodStart: '1970-01-01',
    })),
  )

  const payoutIdsToLock = Array.from(
    new Set(liveRows.map((row) => row.payout_id)),
  ).sort(compareStrings)
  await rowsOf<{ id: string }>(
    tx,
    sql`
      SELECT id
        FROM commission_payouts
       WHERE tenant_id = ${input.tenantId}
         AND id IN (${identifiersOf(payoutIdsToLock)})
       ORDER BY id ASC
       FOR UPDATE
    `,
  )

  const updated = await rowsOf<{ payout_id: string }>(
    tx,
    sql`
      UPDATE salon_payroll_allocations
         SET released_at = clock_timestamp(),
             released_by = ${input.actorId}
       WHERE tenant_id = ${input.tenantId}
         AND slip_id IN (${identifiersOf(slipIds)})
         AND released_at IS NULL
      RETURNING payout_id
    `,
  )
  if (updated.length !== liveRows.length) throw allocationConflictAbort()

  const payoutIds = Array.from(
    new Set(updated.map((row) => row.payout_id)),
  ).sort(compareStrings)
  return { releasedCount: updated.length, payoutIds }
}
