/** @jest-environment node */

/**
 * Station 4.6, T023: the persistence of a carried result (spec.md US2 scenarios
 * 3, 4 and 5, FR-016 and FR-017, data-model.md sections 2.2, 3.1-3.3, 5.1 and
 * 5.2).
 *
 * A negative result, an exact zero and a positive result that would settle to
 * zero at the precision of its currency are the three results an approval
 * closes without a payment. The suite drives the preparation seam and the
 * approval seam of the station against real station 4.5 evidence, and checks
 * what the database keeps: the exact carried amount, the one claimed
 * destination of a source, the untouched historical statements and the absence
 * of any payment or accounting evidence.
 *
 * The approval seam of tasks.md T025 does not exist yet. This suite binds to
 * the contract it has to offer, the same one T021 and T022 bind to:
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
  type PrepareSalonStatementResult,
  type SalonStatementSummary,
} from '@/lib/commissions/statements/prepare'
import { readSalonStatement } from '@/lib/commissions/statements/read'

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

/**
 * The approval that is expected to be refused. An implementation may answer a
 * result or let the database refuse the claim; both leave the same committed
 * state, and both are accepted here.
 */
async function approveExpectingRefusal(input: {
  statementId: string
  reviewDigest: string
}): Promise<{ outcome: string; error: unknown }> {
  try {
    const result = await approve(input)
    return { outcome: result.kind, error: null }
  } catch (error) {
    return { outcome: 'threw', error }
  }
}

/** The preparation of one stream, inside the tenant transaction of the actor. */
async function prepareRaw(input: {
  userId: string
  month: string
  currency?: string
}): Promise<PrepareSalonStatementResult> {
  return fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    prepareSalonStatement(tx, {
      tenantId: ids.tenantA,
      actorId: ids.managerA,
      userId: input.userId,
      month: input.month,
      currency: input.currency ?? 'KWD',
    }),
  )
}

async function prepare(input: {
  userId: string
  month: string
  currency?: string
}): Promise<SalonStatementSummary> {
  const result = await prepareRaw(input)
  if (result.kind !== 'statement') {
    throw new Error(`The preparation answered ${result.kind} instead of a statement`)
  }
  return result.body
}

/** An earning of one performer in one branch, at the instant of the fixture. */
async function earn(
  userId: string,
  amount: string,
  options: { currency?: string; branchId?: string } = {},
): Promise<{ saleId: string; lineId: string }> {
  return fixture.postEarn({
    tenantId: ids.tenantA,
    branchId: options.branchId ?? ids.branchKuwait,
    performers: [{ userId, shareBps: 10000 }],
    amount,
    currency: options.currency,
  })
}

/** The full return of an earning, at the instant of the fixture. */
async function returnInFull(sale: { saleId: string; lineId: string }): Promise<void> {
  await fixture.postReturn({
    tenantId: ids.tenantA,
    originalSaleId: sale.saleId,
    originalLineId: sale.lineId,
    branchId: ids.branchKuwait,
    quantity: '1.000',
  })
}

interface HeaderRow {
  id: string
  payout_no: string
  status: string
  disposition: string | null
  total_amount: string
  commissions_count: number
  currency: string
  period_start: string
  edition: number
  approved_by: string | null
  approved_at: string | null
  paid_by: string | null
  paid_at: string | null
  payment_method: string | null
  payment_reference: string | null
  settled_amount: string | null
  auto_posted: boolean | null
  posting_note: string | null
}

/** The whole header of a statement, as the database keeps it. */
async function headerOf(id: string): Promise<HeaderRow> {
  const [row] = await fixture.query<HeaderRow>(
    'SELECT id, payout_no, status, disposition, total_amount::text AS total_amount, commissions_count,' +
      ' currency, period_start::text AS period_start, edition, approved_by,' +
      ' to_char(approved_at AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') AS approved_at,' +
      ' paid_by,' +
      ' to_char(paid_at AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') AS paid_at,' +
      ' payment_method, payment_reference, settled_amount::text AS settled_amount,' +
      ' auto_posted, posting_note' +
      ' FROM public.commission_payouts WHERE id = $1',
    [id],
  )
  if (!row) throw new Error(`The statement ${id} does not exist`)
  return row
}

interface LineRow {
  event_id: string | null
  carry_from_id: string | null
  claimed: boolean
}

async function linesOf(id: string): Promise<LineRow[]> {
  return fixture.query<LineRow>(
    'SELECT event_id, carry_from_id, claimed FROM public.salon_statement_lines' +
      ' WHERE tenant_id = $1 AND payout_id = $2 ORDER BY event_id NULLS LAST, carry_from_id NULLS LAST',
    [ids.tenantA, id],
  )
}

/** The number of claimed destinations of one carried source. */
async function claimedDestinationsOf(sourceId: string): Promise<number> {
  const [row] = await fixture.query<{ rows: number }>(
    'SELECT count(*)::int AS rows FROM public.salon_statement_lines' +
      ' WHERE tenant_id = $1 AND carry_from_id = $2 AND claimed',
    [ids.tenantA, sourceId],
  )
  return row.rows
}

/** The number of claimed lines of one statement. */
async function claimedLinesOf(statementId: string): Promise<number> {
  const [row] = await fixture.query<{ rows: number }>(
    'SELECT count(*)::int AS rows FROM public.salon_statement_lines' +
      ' WHERE tenant_id = $1 AND payout_id = $2 AND claimed',
    [ids.tenantA, statementId],
  )
  return row.rows
}

/** The accounting evidence the fixture holds: an approval creates none. */
async function voucherRows(): Promise<number> {
  const [gl] = await fixture.query<{ rows: number }>(
    'SELECT count(*)::int AS rows FROM public.gl_entries',
  )
  const [journal] = await fixture.query<{ rows: number }>(
    'SELECT count(*)::int AS rows FROM public.journal_entries',
  )
  return gl.rows + journal.rows
}

/** The detail of one statement, read the way the API reads it. */
async function detailOf(id: string) {
  const detail = await fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    readSalonStatement(tx, ids.tenantA, id, { page: 1, pageSize: 50 }),
  )
  if (!detail) throw new Error(`The statement ${id} is not one of the company`)
  return detail
}

describe('station 4.6 US2: the persistence of a carried result (PGlite)', () => {
  beforeEach(async () => {
    fixture = await createSalon46Fixture({ migrations: 'all' })
    fixture.setOperationInstant('2026-09-10T09:00:00.000Z')
  })

  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('approves a negative result as a carried balance and keeps it outstanding', async () => {
    // An earning of September, returned in full in October: the October
    // statement reports the reversal alone.
    const sale = await earn(ids.stylistA, '125.000')
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await returnInFull(sale)

    const draft = await prepare({ userId: ids.stylistA, month: '2026-10' })
    expect(draft).toMatchObject({
      eventCount: 1,
      gross: '0.000',
      deductions: '12.500',
      net: '-12.500',
      carryIn: '0.000',
      due: '-12.500',
    })

    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    const result = await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })
    expect(result.kind).toBe('approved')
    if (result.kind !== 'approved') throw new Error('The approval refused a closed month')

    expect(await headerOf(draft.id)).toMatchObject({
      status: 'approved',
      disposition: 'carry_forward',
      total_amount: '-12.500',
      commissions_count: 1,
      approved_by: ids.managerA,
      approved_at: '2026-11-05T09:00:00.000Z',
    })

    // A carried result is not a payment: no payer, no method, no reference, no
    // settled amount and no posting outcome (contracts/api.md section 7).
    expect(await headerOf(draft.id)).toMatchObject({
      paid_by: null,
      paid_at: null,
      payment_method: null,
      payment_reference: null,
      settled_amount: null,
      auto_posted: null,
      posting_note: null,
    })
    expect(await voucherRows()).toBe(0)

    // The membership is claimed, so the reversal can never be reported twice.
    expect(await claimedLinesOf(draft.id)).toBe(1)

    // The carried balance is outstanding: nothing consumed it.
    expect(await claimedDestinationsOf(draft.id)).toBe(0)
    const detail = await detailOf(draft.id)
    expect(detail.totals).toMatchObject({ due: '-12.500', payable: null })
    expect(detail.carryDestinations).toEqual([])
  })

  it('approves an exact zero as a closed month and creates no carry', async () => {
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    const sale = await earn(ids.stylistA, '125.000')
    fixture.setOperationInstant('2026-11-12T09:00:00.000Z')
    await returnInFull(sale)

    const draft = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(draft).toMatchObject({
      eventCount: 2,
      gross: '12.500',
      deductions: '12.500',
      net: '0.000',
      carryIn: '0.000',
      due: '0.000',
    })

    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    const result = await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })
    expect(result.kind).toBe('approved')

    expect(await headerOf(draft.id)).toMatchObject({
      status: 'approved',
      disposition: 'closed_zero',
      total_amount: '0.000',
      commissions_count: 2,
      paid_by: null,
      settled_amount: null,
    })
    expect(await claimedLinesOf(draft.id)).toBe(2)
    expect(await voucherRows()).toBe(0)

    // A closed month is not a source: the next month imports nothing.
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, '100.000')
    const december = await prepare({ userId: ids.stylistA, month: '2026-12' })
    expect(december).toMatchObject({ carryIn: '0.000', net: '10.000', due: '10.000' })
    expect(await linesOf(december.id)).toHaveLength(1)
    expect(await claimedDestinationsOf(draft.id)).toBe(0)
  })

  it('approves a positive result that would settle to zero as a carried balance', async () => {
    // SAR settles at two decimals: 0.004 is positive and settles to 0.00
    // (data-model.md section 5.1).
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, '0.040', { currency: 'SAR' })

    const draft = await prepare({ userId: ids.stylistA, month: '2026-11', currency: 'SAR' })
    expect(draft).toMatchObject({ currency: 'SAR', eventCount: 1, net: '0.004', due: '0.004' })

    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    const result = await approve({ statementId: draft.id, reviewDigest: draft.reviewDigest })
    expect(result.kind).toBe('approved')

    expect(await headerOf(draft.id)).toMatchObject({
      status: 'approved',
      disposition: 'carry_forward',
      currency: 'SAR',
      total_amount: '0.004',
      paid_by: null,
      settled_amount: null,
    })
    expect(await claimedDestinationsOf(draft.id)).toBe(0)

    // The whole sub-unit amount stays outstanding for the next SAR statement,
    // which reports it as opening carry and never loses a thousandth.
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, '1.000', { currency: 'SAR' })
    const december = await prepare({ userId: ids.stylistA, month: '2026-12', currency: 'SAR' })
    expect(december).toMatchObject({
      currency: 'SAR',
      carryIn: '0.004',
      net: '0.100',
      due: '0.104',
    })
    const carryLines = (await linesOf(december.id)).filter((line) => line.carry_from_id !== null)
    expect(carryLines).toHaveLength(1)
    expect(carryLines[0]).toMatchObject({ carry_from_id: draft.id, claimed: false })
  })

  it('chains a carried balance through a second carried month and settles it later', async () => {
    const sale = await earn(ids.stylistA, '125.000')
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await returnInFull(sale)

    const october = await prepare({ userId: ids.stylistA, month: '2026-10' })
    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    expect((await approve({ statementId: october.id, reviewDigest: october.reviewDigest })).kind).toBe(
      'approved',
    )
    const frozenOctober = await headerOf(october.id)

    // November earns 1.000 and still ends negative: it consumes the October
    // balance and becomes the new source for its combined amount.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, '10.000')
    const november = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(november).toMatchObject({ carryIn: '-12.500', net: '1.000', due: '-11.500' })

    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    expect(
      (await approve({ statementId: november.id, reviewDigest: november.reviewDigest })).kind,
    ).toBe('approved')
    expect(await headerOf(november.id)).toMatchObject({
      disposition: 'carry_forward',
      total_amount: '-11.500',
    })
    expect(await claimedDestinationsOf(october.id)).toBe(1)

    // December earns enough to settle the chained balance.
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, '200.000')
    const december = await prepare({ userId: ids.stylistA, month: '2026-12' })
    expect(december).toMatchObject({ carryIn: '-11.500', net: '20.000', due: '8.500' })

    fixture.setOperationInstant('2027-01-05T09:00:00.000Z')
    expect(
      (await approve({ statementId: december.id, reviewDigest: december.reviewDigest })).kind,
    ).toBe('approved')
    expect(await headerOf(december.id)).toMatchObject({
      disposition: 'payable',
      total_amount: '8.500',
    })

    // Every source was consumed exactly once and none of them moved.
    expect(await claimedDestinationsOf(october.id)).toBe(1)
    expect(await claimedDestinationsOf(november.id)).toBe(1)
    expect(await headerOf(october.id)).toEqual(frozenOctober)
    expect(await headerOf(november.id)).toMatchObject({
      status: 'approved',
      disposition: 'carry_forward',
      total_amount: '-11.500',
    })
  })

  it('consumes several outstanding sources once each, in period order', async () => {
    // Two earnings of August, returned in September and in October: each month
    // reports a negative result of its own.
    fixture.setOperationInstant('2026-08-05T09:00:00.000Z')
    const first = await earn(ids.stylistA, '100.000')
    fixture.setOperationInstant('2026-08-06T09:00:00.000Z')
    const second = await earn(ids.stylistA, '200.000')

    fixture.setOperationInstant('2026-09-10T09:00:00.000Z')
    await returnInFull(first)
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await returnInFull(second)

    const september = await prepare({ userId: ids.stylistA, month: '2026-09' })
    const october = await prepare({ userId: ids.stylistA, month: '2026-10' })
    expect(september).toMatchObject({ due: '-10.000', carryIn: '0.000' })
    expect(october).toMatchObject({ due: '-20.000', carryIn: '0.000' })

    // The later month is approved first, so both months end up outstanding.
    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    expect(
      (await approve({ statementId: october.id, reviewDigest: october.reviewDigest })).kind,
    ).toBe('approved')
    expect(
      (await approve({ statementId: september.id, reviewDigest: september.reviewDigest })).kind,
    ).toBe('approved')
    expect(await headerOf(october.id)).toMatchObject({
      disposition: 'carry_forward',
      total_amount: '-20.000',
    })
    expect(await headerOf(september.id)).toMatchObject({
      disposition: 'carry_forward',
      total_amount: '-10.000',
    })

    // November earns exactly the two balances: it closes at zero.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, '300.000')
    const november = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(november).toMatchObject({ carryIn: '-30.000', net: '30.000', due: '0.000' })

    const preview = await detailOf(november.id)
    expect(preview.carrySources.map((source) => source.id)).toEqual([september.id, october.id])
    expect(preview.carrySources.every((source) => source.claimed === false)).toBe(true)

    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    expect(
      (await approve({ statementId: november.id, reviewDigest: november.reviewDigest })).kind,
    ).toBe('approved')
    expect(await headerOf(november.id)).toMatchObject({
      disposition: 'closed_zero',
      total_amount: '0.000',
    })

    // Each source has exactly one claimed destination: the November statement.
    expect(await claimedDestinationsOf(september.id)).toBe(1)
    expect(await claimedDestinationsOf(october.id)).toBe(1)
    const settled = await detailOf(november.id)
    expect(settled.carrySources.map((source) => source.claimed)).toEqual([true, true])
    expect((await detailOf(september.id)).carryDestinations.map((row) => row.id)).toEqual([
      november.id,
    ])
    expect((await detailOf(october.id)).carryDestinations.map((row) => row.id)).toEqual([
      november.id,
    ])
  })

  it('never imports a carried balance of another currency', async () => {
    const sale = await earn(ids.stylistA, '125.000')
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await returnInFull(sale)

    const october = await prepare({ userId: ids.stylistA, month: '2026-10' })
    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    expect((await approve({ statementId: october.id, reviewDigest: october.reviewDigest })).kind).toBe(
      'approved',
    )

    // The same employee and the same month, in another currency.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, '1.000', { currency: 'SAR' })
    const sarDraft = await prepare({ userId: ids.stylistA, month: '2026-11', currency: 'SAR' })
    expect(sarDraft).toMatchObject({ currency: 'SAR', carryIn: '0.000', due: '0.100' })
    expect((await linesOf(sarDraft.id)).every((line) => line.carry_from_id === null)).toBe(true)

    // The KWD balance is still outstanding and unclaimed.
    expect(await claimedDestinationsOf(october.id)).toBe(0)

    // The database refuses a carry line that crosses the currencies.
    await expect(
      fixture.query(
        'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, carry_from_id, claimed)' +
          ' VALUES ($1, $2, $3, true)',
        [ids.tenantA, sarDraft.id, october.id],
      ),
    ).rejects.toThrow(/same employee and currency/)
    expect(await claimedDestinationsOf(october.id)).toBe(0)
  })

  it('lets two draft previews name one source and consumes it once, without a partial state', async () => {
    const sale = await earn(ids.stylistA, '125.000')
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await returnInFull(sale)

    const october = await prepare({ userId: ids.stylistA, month: '2026-10' })
    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    expect((await approve({ statementId: october.id, reviewDigest: october.reviewDigest })).kind).toBe(
      'approved',
    )
    const frozenOctober = await headerOf(october.id)

    // Two drafts of later months both preview the same carried source.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, '10.000')
    const november = await prepare({ userId: ids.stylistA, month: '2026-11' })
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, '50.000')
    const december = await prepare({ userId: ids.stylistA, month: '2026-12' })
    expect(november).toMatchObject({ carryIn: '-12.500', due: '-11.500' })
    expect(december).toMatchObject({ carryIn: '-12.500', due: '-7.500' })

    // The first approval consumes the source.
    fixture.setOperationInstant('2026-12-20T09:00:00.000Z')
    expect(
      (await approve({ statementId: november.id, reviewDigest: november.reviewDigest })).kind,
    ).toBe('approved')
    expect(await claimedDestinationsOf(october.id)).toBe(1)

    // The second one must not recover the same balance a second time. The
    // refusal is a result or a database error; what is checked is the state.
    const refusal = await approveExpectingRefusal({
      statementId: december.id,
      reviewDigest: december.reviewDigest,
    })
    expect(refusal.outcome).not.toBe('approved')

    expect(await headerOf(december.id)).toMatchObject({
      status: 'draft',
      disposition: null,
      approved_by: null,
      approved_at: null,
    })
    expect(await claimedLinesOf(december.id)).toBe(0)
    expect(await claimedDestinationsOf(october.id)).toBe(1)
    expect(await headerOf(october.id)).toEqual(frozenOctober)
    expect(await voucherRows()).toBe(0)
  })

  it('refuses a second claimed destination of the same source in the database', async () => {
    const sale = await earn(ids.stylistA, '125.000')
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await returnInFull(sale)

    const october = await prepare({ userId: ids.stylistA, month: '2026-10' })
    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    expect((await approve({ statementId: october.id, reviewDigest: october.reviewDigest })).kind).toBe(
      'approved',
    )

    // November consumes the October balance and carries its own result.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, '100.000')
    const november = await prepare({ userId: ids.stylistA, month: '2026-11' })
    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    expect(
      (await approve({ statementId: november.id, reviewDigest: november.reviewDigest })).kind,
    ).toBe('approved')
    expect(await claimedDestinationsOf(october.id)).toBe(1)

    // December previews the November balance only.
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, '100.000')
    const december = await prepare({ userId: ids.stylistA, month: '2026-12' })
    expect(december).toMatchObject({ carryIn: '-2.500', due: '7.500' })
    expect(
      (await linesOf(december.id))
        .filter((line) => line.carry_from_id !== null)
        .map((line) => line.carry_from_id),
    ).toEqual([november.id])

    // A second claimed destination of the October source is refused by the
    // partial unique index of data-model.md section 3.1.
    await expect(
      fixture.query(
        'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, carry_from_id, claimed)' +
          ' VALUES ($1, $2, $3, true)',
        [ids.tenantA, december.id, october.id],
      ),
    ).rejects.toThrow(/salon_line_carry_claim_uq/)
    expect(await claimedDestinationsOf(october.id)).toBe(1)
    expect(await claimedLinesOf(december.id)).toBe(0)
  })

  // ---------------------------------------------------------------------
  // Station 4.6, review finding P1-6: the sources of a carry are ordered by
  // (period_start, edition), so the supplement of a month imports the
  // balance an EARLIER EDITION OF THE SAME MONTH carried forward
  // (data-model.md section 3.1, the guard of the membership table of
  // drizzle/0160_salon_commission_statements.sql).
  // ---------------------------------------------------------------------

  /** The negative result of a month: an earning reversed in the next one. */
  async function negativeNovember(): Promise<{ saleId: string; lineId: string }> {
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    const sale = await earn(ids.stylistA, '125.000')
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await returnInFull(sale)
    return sale
  }

  it('imports the carried balance of an earlier edition of the same month into its supplement', async () => {
    await negativeNovember()

    const november = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(november).toMatchObject({
      edition: 1,
      eventCount: 1,
      gross: '0.000',
      deductions: '12.500',
      net: '-12.500',
      carryIn: '0.000',
      due: '-12.500',
    })

    // The first edition of November is approved as a carried balance.
    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    expect(
      (await approve({ statementId: november.id, reviewDigest: november.reviewDigest })).kind,
    ).toBe('approved')
    expect(await headerOf(november.id)).toMatchObject({
      status: 'approved',
      disposition: 'carry_forward',
      total_amount: '-12.500',
    })

    // A late earning of the same month opens the supplement of November.
    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    await earn(ids.stylistA, '100.000')

    const supplement = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(supplement).toMatchObject({
      edition: 2,
      eventCount: 1,
      net: '10.000',
      carryIn: '-12.500',
      due: '-2.500',
    })
    // The earlier edition of the SAME month is the source of the carry.
    expect(
      (await linesOf(supplement.id))
        .filter((line) => line.carry_from_id !== null)
        .map((line) => line.carry_from_id),
    ).toEqual([november.id])
  })

  it('nets the carried balance of an earlier edition of the same month when it approves the supplement', async () => {
    await negativeNovember()

    const november = await prepare({ userId: ids.stylistA, month: '2026-11' })
    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    expect(
      (await approve({ statementId: november.id, reviewDigest: november.reviewDigest })).kind,
    ).toBe('approved')

    // A late earning of the same month opens the supplement of November.
    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    await earn(ids.stylistA, '100.000')

    const supplement = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(supplement).toMatchObject({ edition: 2, carryIn: '-12.500', due: '-2.500' })

    fixture.setOperationInstant('2026-12-06T09:00:00.000Z')
    const result = await approve({
      statementId: supplement.id,
      reviewDigest: supplement.reviewDigest,
    })
    expect(result.kind).toBe('approved')
    expect(await headerOf(supplement.id)).toMatchObject({
      status: 'approved',
      disposition: 'carry_forward',
      total_amount: '-2.500',
      commissions_count: 1,
    })

    // The earlier edition of the same month was consumed exactly once.
    expect(await claimedDestinationsOf(november.id)).toBe(1)
    // The supplement claims its own event and the carried balance it
    // consumed: both lines of its membership are claimed by the approval.
    expect(await claimedLinesOf(supplement.id)).toBe(2)
    expect(await voucherRows()).toBe(0)
  })
})
