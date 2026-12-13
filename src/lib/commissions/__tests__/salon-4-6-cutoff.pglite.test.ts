/** @jest-environment node */

/**
 * Station 4.6, T022: the month cutoff and the supplemental statements of an
 * approval (specs/003-salon-commission-statement/spec.md US2 scenarios 1, 6 and
 * 7, FR-014 and FR-015, data-model.md sections 2.2, 3.3, 4 and 6).
 *
 * The suite drives the preparation seam of the station and the approval seam
 * inside the tenant transaction of the fixture, against real station 4.5
 * evidence written by the 4.5 posting path. The instant every operation samples
 * is the deterministic clock of `src/lib/commissions/posting-rules.ts`
 * (`__setOperationClockSourceForTests`, installed by the fixture), so the
 * approval is asked at an exact instant and answers for that instant.
 *
 * The approval seam of tasks.md T025 does not exist yet. This suite binds to
 * the contract it has to offer:
 *
 *   `src/lib/commissions/statements/approve.ts` exports
 *   `approveSalonStatement(db, { tenantId, actorId, statementId, reviewDigest })`
 *   and answers a discriminated result:
 *     - `{ kind: 'approved', body }`
 *     - `{ kind: 'not_found' }`
 *     - `{ kind: 'stale_review' }`
 *     - `{ kind: 'month_open', earliestApprovalAt }` (ISO 8601 UTC instant)
 *     - `{ kind: 'invalid_transition' }`
 *
 * The module is resolved inside each test, so a missing seam fails the test that
 * needs it with its name and the type check of the repository stays green.
 *
 * Every test owns its database: the fixture is created and closed inside the
 * test, so no row of one test can be observed by another one.
 */

import type { TenantDb } from '@/lib/db/tenant-context'
import {
  createSalon46Fixture,
  SALON_46_IDS,
  type Salon46Fixture,
} from './salon-4-6-fixture'
import {
  prepareSalonStatement,
  type SalonStatementSummary,
} from '@/lib/commissions/statements/prepare'

const ids = SALON_46_IDS

jest.setTimeout(900_000)

const APPROVE_MODULE = '@/lib/commissions/statements/approve'
const APPROVE_FUNCTION = 'approveSalonStatement'

/** The input of the approval seam (tasks.md T025). */
interface ApproveInput {
  tenantId: string
  actorId: string
  statementId: string
  reviewDigest: string
}

/** The answer of the approval seam (tasks.md T025). */
type ApproveResult =
  | { kind: 'approved'; body: Record<string, unknown> }
  | { kind: 'not_found' }
  | { kind: 'stale_review' }
  | { kind: 'month_open'; earliestApprovalAt: string }
  | { kind: 'invalid_transition' }

type ApproveFn = (db: TenantDb, input: ApproveInput) => Promise<ApproveResult>

let fixture: Salon46Fixture

async function loadApprove(specifier: string): Promise<ApproveFn> {
  let loaded: Record<string, unknown>
  try {
    loaded = (await import(specifier)) as Record<string, unknown>
  } catch (error) {
    throw new Error(
      `The approval seam ${specifier} does not exist yet (tasks.md T025): ${String(error)}`,
    )
  }
  const fn = loaded[APPROVE_FUNCTION]
  if (typeof fn !== 'function') {
    throw new Error(`${specifier} exports no ${APPROVE_FUNCTION} (tasks.md T025)`)
  }
  return fn as ApproveFn
}

/** The approval of one statement, inside the tenant transaction of the actor. */
async function approve(input: {
  statementId: string
  reviewDigest: string
  actorId?: string
}): Promise<ApproveResult> {
  const approveFn = await loadApprove(APPROVE_MODULE)
  return fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    approveFn(tx, {
      tenantId: ids.tenantA,
      actorId: input.actorId ?? ids.managerA,
      statementId: input.statementId,
      reviewDigest: input.reviewDigest,
    }),
  )
}

/** The preparation of one stream, inside the tenant transaction of the actor. */
async function prepare(input: {
  userId: string
  month: string
  currency?: string
}): Promise<SalonStatementSummary> {
  const result = await fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    prepareSalonStatement(tx, {
      tenantId: ids.tenantA,
      actorId: ids.managerA,
      userId: input.userId,
      month: input.month,
      currency: input.currency ?? 'KWD',
    }),
  )
  if (result.kind !== 'statement') {
    throw new Error(`The preparation answered ${result.kind} instead of a statement`)
  }
  return result.body
}

async function earn(
  userId: string,
  branchId: string,
  amount: string,
): Promise<{ saleId: string; lineId: string }> {
  return fixture.postEarn({
    tenantId: ids.tenantA,
    branchId,
    performers: [{ userId, shareBps: 10000 }],
    amount,
  })
}

interface HeaderRow {
  status: string
  disposition: string | null
  total_amount: string
  commissions_count: number
  approved_by: string | null
  approved_at: string | null
  edition: number
  period_start: string
  payout_no: string
  employee_name: string
}

async function headerOf(id: string): Promise<HeaderRow> {
  const [row] = await fixture.query<HeaderRow>(
    'SELECT status, disposition, total_amount::text AS total_amount, commissions_count, approved_by,' +
      ' to_char(approved_at AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') AS approved_at,' +
      ' edition, period_start::text AS period_start, payout_no, employee_name' +
      ' FROM public.commission_payouts WHERE id = $1',
    [id],
  )
  if (!row) throw new Error(`The statement ${id} does not exist`)
  return row
}

async function linesOf(
  id: string,
): Promise<Array<{ event_id: string | null; carry_from_id: string | null; claimed: boolean }>> {
  return fixture.query<{ event_id: string | null; carry_from_id: string | null; claimed: boolean }>(
    'SELECT event_id, carry_from_id, claimed FROM public.salon_statement_lines' +
      ' WHERE tenant_id = $1 AND payout_id = $2 ORDER BY event_id NULLS LAST, carry_from_id NULLS LAST',
    [ids.tenantA, id],
  )
}

/** The ledger entry of a posted sale. */
async function entryOf(saleId: string): Promise<{
  id: string
  posting_zone: string
  statement_month: string
  commission_amount: string
}> {
  const [row] = await fixture.query<{
    id: string
    posting_zone: string
    statement_month: string
    commission_amount: string
  }>(
    'SELECT id, posting_zone, statement_month::text AS statement_month,' +
      ' commission_amount::text AS commission_amount' +
      ' FROM public.salon_commission_entries WHERE tenant_id = $1 AND source_sale_id = $2',
    [ids.tenantA, saleId],
  )
  if (!row) throw new Error(`The sale ${saleId} left no ledger entry`)
  return row
}

async function setBranchTimezone(branchId: string, timezone: string): Promise<void> {
  await fixture.query('UPDATE public.branches SET timezone = $1 WHERE id = $2', [timezone, branchId])
}

describe('station 4.6 US2: the month cutoff and the supplemental statements (PGlite)', () => {
  beforeEach(async () => {
    fixture = await createSalon46Fixture({ migrations: 'all' })
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
  })

  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('refuses the approval while the month is still open in one applicable earning timezone', async () => {
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-11-11T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '10.000')

    const draft = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(draft).toMatchObject({ eventCount: 2, due: '13.500' })

    // November has closed in Dubai (20:00Z) and is still open in Kuwait (21:00Z).
    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    const result = await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })

    expect(result.kind).toBe('month_open')
    if (result.kind !== 'month_open') throw new Error('The approval did not refuse an open month')
    expect(typeof result.earliestApprovalAt).toBe('string')
    expect(Date.parse(result.earliestApprovalAt)).toBe(Date.parse('2026-11-30T21:00:00.000Z'))

    // Nothing was written: the statement is still the draft it was.
    expect(await headerOf(draft.id)).toMatchObject({
      status: 'draft',
      disposition: null,
      approved_by: null,
      approved_at: null,
    })
    expect((await linesOf(draft.id)).every((line) => line.claimed === false)).toBe(true)
  })

  it('approves once every applicable earning timezone has closed the month', async () => {
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-11-11T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '10.000')

    const draft = await prepare({ userId: ids.stylistA, month: '2026-11' })

    // The first instant of December in Kuwait, the later of the two zones.
    fixture.setOperationInstant('2026-11-30T21:00:01.000Z')
    const result = await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })

    expect(result.kind).toBe('approved')
    const header = await headerOf(draft.id)
    expect(header).toMatchObject({
      status: 'approved',
      disposition: 'payable',
      total_amount: '13.500',
      approved_by: ids.managerA,
      // The approval time is the instant the server sampled after its locks.
      approved_at: '2026-11-30T21:00:01.000Z',
    })
    expect((await linesOf(draft.id)).filter((line) => line.claimed)).toHaveLength(2)
  })

  it('uses the snapshotted earning timezone when the branch setting changed after the earning', async () => {
    // The earning is recorded while the branch is in Dubai: the ledger keeps
    // that zone for ever (data-model.md section 4).
    fixture.setOperationInstant('2026-11-30T19:00:00.000Z')
    const sale = await earn(ids.stylistA, ids.branchDubai, '100.000')
    expect(await entryOf(sale.saleId)).toMatchObject({
      posting_zone: 'Asia/Dubai',
      statement_month: '2026-11-01',
    })

    // The branch moves to Kuwait afterwards; the earning keeps its own zone.
    await setBranchTimezone(ids.branchDubai, 'Asia/Kuwait')

    const draft = await prepare({ userId: ids.stylistA, month: '2026-11' })

    // November closed in the snapshotted Dubai zone at 20:00Z: the approval is
    // available although the branch of the day would still be open.
    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    const result = await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })

    expect(result.kind).toBe('approved')
    expect(await headerOf(draft.id)).toMatchObject({
      status: 'approved',
      approved_at: '2026-11-30T20:30:00.000Z',
    })
  })

  it('keeps the cutoff of an earning the branch zone of the day would have moved earlier', async () => {
    fixture.setOperationInstant('2026-11-30T19:30:00.000Z')
    const sale = await earn(ids.stylistA, ids.branchKuwait, '100.000')
    expect(await entryOf(sale.saleId)).toMatchObject({
      posting_zone: 'Asia/Kuwait',
      statement_month: '2026-11-01',
    })

    // The branch moves to Dubai afterwards; the earning keeps the Kuwait zone,
    // so the month is still open at 20:30Z.
    await setBranchTimezone(ids.branchKuwait, 'Asia/Dubai')

    const draft = await prepare({ userId: ids.stylistA, month: '2026-11' })
    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    const result = await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })

    expect(result.kind).toBe('month_open')
    if (result.kind !== 'month_open') throw new Error('The approval did not refuse an open month')
    expect(Date.parse(result.earliestApprovalAt)).toBe(Date.parse('2026-11-30T21:00:00.000Z'))
    expect(await headerOf(draft.id)).toMatchObject({ status: 'draft', approved_by: null })
  })

  it('freezes the approved membership and leaves an event that arrives later unclaimed', async () => {
    const first = await earn(ids.stylistA, ids.branchKuwait, '125.000')
    const draft = await prepare({ userId: ids.stylistA, month: '2026-11' })

    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    expect((await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })).kind).toBe(
      'approved',
    )
    const frozenHeader = await headerOf(draft.id)
    const frozenLines = await linesOf(draft.id)

    // An event of November becomes visible after the approval. Its instant is
    // the one the station 4.5 writer was given: the arrival is late, the
    // attribution stays in November (FR-014).
    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    const late = await earn(ids.stylistA, ids.branchKuwait, '100.000')
    const lateEntry = await entryOf(late.saleId)
    expect(lateEntry.statement_month).toBe('2026-11-01')

    // The approved statement did not move.
    expect(await headerOf(draft.id)).toEqual(frozenHeader)
    expect(await linesOf(draft.id)).toEqual(frozenLines)
    expect(frozenLines).toHaveLength(1)

    // The late event is not claimed by the approved statement.
    const [claimed] = await fixture.query<{ rows: number }>(
      'SELECT count(*)::int AS rows FROM public.salon_statement_lines' +
        ' WHERE tenant_id = $1 AND event_id = $2 AND claimed',
      [ids.tenantA, lateEntry.id],
    )
    expect(claimed.rows).toBe(0)
    expect(first.saleId).not.toBe(late.saleId)
  })

  it('numbers the late event in a separate supplemental edition of the original month', async () => {
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    const primary = await prepare({ userId: ids.stylistA, month: '2026-11' })

    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    expect((await approve({ statementId: primary.id, reviewDigest: primary.reviewDigest })).kind).toBe(
      'approved',
    )
    const frozenHeader = await headerOf(primary.id)

    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '100.000')

    const supplement = await prepare({ userId: ids.stylistA, month: '2026-11' })

    // A separately numbered statement of the same attribution month.
    expect(supplement.id).not.toBe(primary.id)
    expect(supplement.number).not.toBe(primary.number)
    expect(supplement).toMatchObject({ edition: 2, month: '2026-11', eventCount: 1, due: '10.000' })

    // The approved statement keeps its identity, its amount and its evidence.
    expect(await headerOf(primary.id)).toEqual(frozenHeader)
    expect(frozenHeader).toMatchObject({ status: 'approved', edition: 1, total_amount: '12.500' })
    expect((await linesOf(primary.id)).filter((line) => line.claimed)).toHaveLength(1)

    // The supplement holds only the event the primary statement never claimed.
    const supplementLines = await linesOf(supplement.id)
    expect(supplementLines).toHaveLength(1)
    expect(supplementLines[0].claimed).toBe(false)

    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    expect(
      (await approve({ statementId: supplement.id, reviewDigest: supplement.reviewDigest })).kind,
    ).toBe('approved')
    expect(await headerOf(supplement.id)).toMatchObject({
      status: 'approved',
      edition: 2,
      period_start: '2026-11-01',
      total_amount: '10.000',
    })
    expect(await headerOf(primary.id)).toEqual(frozenHeader)
  })

  it('numbers a second supplement above the first and creates none when nothing is unclaimed', async () => {
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    const primary = await prepare({ userId: ids.stylistA, month: '2026-11' })
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    expect((await approve({ statementId: primary.id, reviewDigest: primary.reviewDigest })).kind).toBe(
      'approved',
    )

    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    const second = await prepare({ userId: ids.stylistA, month: '2026-11' })
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    expect((await approve({ statementId: second.id, reviewDigest: second.reviewDigest })).kind).toBe(
      'approved',
    )

    // A third late event of the same month.
    fixture.setOperationInstant('2026-11-30T20:45:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '50.000')
    const third = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(third).toMatchObject({ edition: 3, month: '2026-11', eventCount: 1, due: '5.000' })

    // Every edition of the month is numbered separately and keeps its own number.
    const numbers = await fixture.query<{ payout_no: string; edition: number }>(
      "SELECT payout_no, edition FROM public.commission_payouts WHERE tenant_id = $1 AND origin = 'salon'" +
        ' ORDER BY edition',
      [ids.tenantA],
    )
    expect(numbers.map((row) => row.edition)).toEqual([1, 2, 3])
    expect(new Set(numbers.map((row) => row.payout_no)).size).toBe(3)

    // Nothing is unclaimed any more once the third edition is approved: the
    // month is prepared again and no statement is created (contracts/api.md
    // section 5).
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    expect((await approve({ statementId: third.id, reviewDigest: third.reviewDigest })).kind).toBe(
      'approved',
    )
    const again = await fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
      prepareSalonStatement(tx, {
        tenantId: ids.tenantA,
        actorId: ids.managerA,
        userId: ids.stylistA,
        month: '2026-11',
        currency: 'KWD',
      }),
    )
    expect(again.kind).toBe('no_activity')
    expect(
      await fixture.query<{ id: string }>(
        "SELECT id FROM public.commission_payouts WHERE tenant_id = $1 AND origin = 'salon' AND edition = 4",
        [ids.tenantA],
      ),
    ).toEqual([])
  })
})
