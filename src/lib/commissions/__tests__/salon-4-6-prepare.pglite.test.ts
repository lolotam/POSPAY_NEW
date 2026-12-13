/** @jest-environment node */

/**
 * Station 4.6, T014: the ledger and the aggregates of a prepared salon
 * commission statement (specs/003-salon-commission-statement/data-model.md
 * sections 3-5, spec.md US1).
 *
 * The suite drives the preparation seam of the station inside the tenant
 * transaction of the fixture, against real station 4.5 evidence written by the
 * 4.5 posting and reversal paths. Every assertion is about behaviour: which
 * events a statement includes, what its exact totals are, what it does not
 * claim and what it leaves untouched.
 *
 * Every test owns its database: the fixture is created and closed inside the
 * test, so no row of one test can be observed by another one.
 */

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import {
  createSalon46Fixture,
  SALON_46_IDS,
  type Salon46Fixture,
} from './salon-4-6-fixture'
import {
  prepareSalonStatement,
  type PrepareSalonStatementResult,
} from '@/lib/commissions/statements/prepare'
import { postSalonReversals, prepareSalonVoidReversals } from '@/lib/commissions/reversals'

const ids = SALON_46_IDS

jest.setTimeout(900_000)

let fixture: Salon46Fixture

/** The preparation of one stream, inside the tenant transaction of the actor. */
async function prepare(input: {
  userId: string
  month: string
  currency?: string
  actorId?: string
}): Promise<PrepareSalonStatementResult> {
  return fixture.inTenantTransaction(ids.tenantA, '*', async (tx) =>
    prepareSalonStatement(tx, {
      tenantId: ids.tenantA,
      actorId: input.actorId ?? ids.managerA,
      userId: input.userId,
      month: input.month,
      currency: input.currency ?? 'KWD',
    }),
  )
}

function statementOf(result: PrepareSalonStatementResult) {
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

/** A salon statement written with the columns of data-model.md section 2. */
async function insertSalonStatement(input: {
  payoutNo: string
  userId: string
  periodStart: string
  periodEnd: string
  status: 'draft' | 'approved'
  totalAmount: string
  edition?: number
  disposition?: 'payable' | 'closed_zero' | 'carry_forward'
  commissionsCount?: number
  employeeName?: string
}): Promise<string> {
  const id = randomUUID()
  const approved = input.status === 'approved'
  // The lifecycle of the station: a salon statement is CREATED as a draft and
  // APPROVED afterwards (P2-4 of the third review).
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
      ' created_by, created_at)' +
      " VALUES ($1, $2, 'salon', $3, $4, $5, 'KWD', $6::date, $7::date, $8, 'draft', $9, $10," +
      " $11, '2026-12-01T07:00:00.000Z')",
    [
      id,
      ids.tenantA,
      input.payoutNo,
      input.userId,
      input.employeeName ?? 'Stylist One',
      input.periodStart,
      input.periodEnd,
      input.edition ?? 1,
      input.commissionsCount ?? 1,
      input.totalAmount,
      ids.managerA,
    ],
  )
  if (approved) {
    await fixture.query(
      "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
        " approved_at = $3::timestamptz, disposition = $4 WHERE id = $1",
      [id, ids.managerA, '2026-12-01T07:00:00.000Z', input.disposition ?? 'payable'],
    )
  }
  return id
}

async function insertLine(input: {
  payoutId: string
  eventId?: string
  carryFromId?: string
  claimed?: boolean
}): Promise<void> {
  await fixture.query(
    'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed)' +
      ' VALUES ($1, $2, $3, $4, $5)',
    [ids.tenantA, input.payoutId, input.eventId ?? null, input.carryFromId ?? null, input.claimed ?? false],
  )
}

/**
 * The complete reversal of a posted sale, through the station 4.5 void path:
 * the ledger then carries a `void` event, the third kind of data-model.md
 * section 4.
 */
async function voidSale(saleId: string, branchId: string, instant: string): Promise<void> {
  await fixture.inTenantTransaction(ids.tenantA, '*', async (tx) => {
    const [sale] = await tx
      .select()
      .from(schema.sales)
      .where(and(eq(schema.sales.tenantId, ids.tenantA), eq(schema.sales.id, saleId)))
    if (!sale) throw new Error('The void names a sale that does not exist')
    const prepared = await prepareSalonVoidReversals(tx, sale, instant)
    if (!prepared) throw new Error('The sale is not a salon reversal source')
    await postSalonReversals(tx, prepared, { saleId, branchId })
  })
}

/**
 * A statement of the company with a CLAIMED line, written the way the
 * approval of the station writes it.
 *
 * The guard of the membership refuses an insert of a claimed line, and a line
 * is inserted only into a draft: the line joins the draft, the statement is
 * approved afterwards, and the claim follows the approval.
 */
async function insertApprovedStatementWithClaim(input: {
  payoutNo: string
  userId: string
  periodStart: string
  periodEnd: string
  eventId: string
  totalAmount: string
  disposition?: 'payable' | 'closed_zero' | 'carry_forward'
}): Promise<string> {
  const id = await insertSalonStatement({
    payoutNo: input.payoutNo,
    userId: input.userId,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    status: 'draft',
    totalAmount: input.totalAmount,
    disposition: input.disposition,
  })
  await insertLine({ payoutId: id, eventId: input.eventId })
  await fixture.query(
    "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
      " approved_at = $3::timestamptz, disposition = $4 WHERE id = $1",
    [id, ids.managerA, '2026-12-01T07:00:00.000Z', input.disposition ?? 'payable'],
  )
  await fixture.query(
    'UPDATE public.salon_statement_lines SET claimed = true WHERE tenant_id = $1 AND payout_id = $2',
    [ids.tenantA, id],
  )
  return id
}

/** The membership of a statement, in the order of the ledger. */
async function membershipOf(payoutId: string): Promise<Array<{ kind: string; claimed: boolean }>> {
  return fixture.query<{ kind: string; claimed: boolean }>(
    'SELECT e.kind, l.claimed FROM public.salon_statement_lines l' +
      ' JOIN public.salon_commission_entries e ON e.tenant_id = l.tenant_id AND e.id = l.event_id' +
      ' WHERE l.tenant_id = $1 AND l.payout_id = $2 ORDER BY e.seq',
    [ids.tenantA, payoutId],
  )
}

async function countOf(text: string, params: unknown[]): Promise<number> {
  const [row] = await fixture.query<{ rows: number }>(text, params)
  return row.rows
}

/** Everything station 4.5 owns and a statement must never change. */
async function station45Snapshot(): Promise<Record<string, unknown>> {
  const periods = await fixture.query(
    'SELECT tenant_id, user_id, currency, tier_month::text AS tier_month,' +
      ' qualifying_amount::text AS qualifying_amount, sessions::text AS sessions, last_seq::text AS last_seq' +
      ' FROM public.salon_commission_periods ORDER BY tenant_id, user_id, currency, tier_month',
  )
  const activations = await fixture.query(
    'SELECT tenant_id, epoch::text AS epoch, activated_at::text AS activated_at, writer_version, pool_zone' +
      ' FROM public.salon_commission_activations ORDER BY tenant_id',
  )
  const entries = await fixture.query(
    'SELECT id, kind, user_id, commission_amount::text AS commission_amount,' +
      ' statement_month::text AS statement_month, business_date::text AS business_date,' +
      ' posting_zone, share_bps, seq::text AS seq' +
      ' FROM public.salon_commission_entries ORDER BY seq',
  )
  const versions = await fixture.query(
    'SELECT id, user_id, version, effective_from::text AS effective_from, plan::text AS plan' +
      ' FROM public.commission_plan_versions ORDER BY id',
  )
  return { periods, activations, entries, versions }
}

describe('station 4.6 US1: the ledger and the aggregates of a prepared statement (PGlite)', () => {
  beforeEach(async () => {
    fixture = await createSalon46Fixture({ migrations: 'all' })
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
  })

  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('includes only the recorded share of each performer of a split service', async () => {
    await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [
        { userId: ids.stylistA, shareBps: 6000 },
        { userId: ids.stylistA2, shareBps: 4000 },
      ],
      amount: '100.000',
    })

    const first = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    const second = statementOf(await prepare({ userId: ids.stylistA2, month: '2026-11' }))

    expect(first).toMatchObject({
      eventCount: 1,
      gross: '6.000',
      deductions: '0.000',
      net: '6.000',
      carryIn: '0.000',
      due: '6.000',
    })
    expect(second).toMatchObject({
      eventCount: 1,
      gross: '4.000',
      deductions: '0.000',
      net: '4.000',
      carryIn: '0.000',
      due: '4.000',
    })

    // Each statement names its own event of the shared line.
    const [firstEvent] = await fixture.query<{ event_id: string }>(
      'SELECT event_id FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2',
      [ids.tenantA, first.id],
    )
    const [secondEvent] = await fixture.query<{ event_id: string }>(
      'SELECT event_id FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2',
      [ids.tenantA, second.id],
    )
    expect(firstEvent.event_id).not.toBe(secondEvent.event_id)
  })

  it('keeps a month of zero-value earnings reviewable and distinguishable from an empty month', async () => {
    await earn(ids.stylistA, ids.branchKuwait, '0.000')

    const result = await prepare({ userId: ids.stylistA, month: '2026-11' })
    const statement = statementOf(result)
    expect(statement).toMatchObject({
      eventCount: 1,
      gross: '0.000',
      deductions: '0.000',
      net: '0.000',
      carryIn: '0.000',
      due: '0.000',
    })
    // The zero-value event is a member of the draft and stays visible.
    expect(await membershipOf(statement.id)).toEqual([{ kind: 'earn', claimed: false }])

    // An empty month is another answer altogether.
    const empty = await prepare({ userId: ids.stylistA, month: '2026-10' })
    expect(empty.kind).toBe('no_activity')
  })

  it('reports the earnings, the deductions and the signed net of a partial return', async () => {
    const first = await earn(ids.stylistA, ids.branchKuwait, '125.000')
    await earn(ids.stylistA, ids.branchDubai, '82.500')
    fixture.setOperationInstant('2026-11-12T09:00:00.000Z')
    await fixture.postReturn({
      tenantId: ids.tenantA,
      originalSaleId: first.saleId,
      originalLineId: first.lineId,
      branchId: ids.branchDubai,
      quantity: '0.220',
    })

    const statement = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    expect(statement).toMatchObject({
      eventCount: 3,
      gross: '20.750',
      deductions: '2.750',
      net: '18.000',
      carryIn: '0.000',
      due: '18.000',
    })
    expect(await membershipOf(statement.id)).toEqual([
      { kind: 'earn', claimed: false },
      { kind: 'earn', claimed: false },
      { kind: 'return', claimed: false },
    ])
  })

  it('includes a void and keeps the statement reviewable when the month nets to zero', async () => {
    const sale = await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    await voidSale(sale.saleId, ids.branchKuwait, '2026-11-20T09:00:00.000Z')

    const statement = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    expect(statement).toMatchObject({
      eventCount: 2,
      gross: '12.500',
      deductions: '12.500',
      net: '0.000',
      carryIn: '0.000',
      due: '0.000',
    })
    // Every event stays visible, the void included.
    expect(await membershipOf(statement.id)).toEqual([
      { kind: 'earn', claimed: false },
      { kind: 'void', claimed: false },
    ])
  })

  it('attributes a clawback to its own month in the snapshotted earning timezone', async () => {
    // 2026-11-30T19:00Z is still 30 November in Dubai, where the work was earned.
    fixture.setOperationInstant('2026-11-30T19:00:00.000Z')
    const sale = await earn(ids.stylistA, ids.branchDubai, '125.000')
    // The return is recorded in Kuwait at 2026-11-30T20:30Z: the earning branch
    // of the parent is Dubai, so the clawback belongs to 1 December.
    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    await fixture.postReturn({
      tenantId: ids.tenantA,
      originalSaleId: sale.saleId,
      originalLineId: sale.lineId,
      branchId: ids.branchKuwait,
      quantity: '0.220',
    })

    const november = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    const december = statementOf(await prepare({ userId: ids.stylistA, month: '2026-12' }))

    expect(november).toMatchObject({
      eventCount: 1,
      gross: '12.500',
      deductions: '0.000',
      net: '12.500',
      due: '12.500',
    })
    expect(december).toMatchObject({
      eventCount: 1,
      gross: '0.000',
      deductions: '2.750',
      net: '-2.750',
      carryIn: '0.000',
      due: '-2.750',
    })

    // The clawback names the earning of November and the business date of that earning.
    const [clawback] = await fixture.query<{
      statement_month: string
      original_business_date: string
      parent_kind: string
    }>(
      'SELECT e.statement_month::text AS statement_month, p.business_date::text AS original_business_date,' +
        ' p.kind AS parent_kind' +
        ' FROM public.salon_statement_lines l' +
        ' JOIN public.salon_commission_entries e ON e.tenant_id = l.tenant_id AND e.id = l.event_id' +
        ' JOIN public.salon_commission_entries p ON p.tenant_id = e.tenant_id AND p.id = e.parent_id' +
        ' WHERE l.tenant_id = $1 AND l.payout_id = $2',
      [ids.tenantA, december.id],
    )
    expect(clawback).toEqual({
      statement_month: '2026-12-01',
      original_business_date: '2026-11-30',
      parent_kind: 'earn',
    })

    // The earning is reported once, in November only.
    expect(await membershipOf(november.id)).toEqual([{ kind: 'earn', claimed: false }])
  })

  it('keeps the attribution of an event when the timezone of its branch changes afterwards', async () => {
    // 2026-11-30T20:30Z is 1 December in Dubai and 30 November in Kuwait.
    fixture.setOperationInstant('2026-11-30T20:30:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '125.000')

    const [recorded] = await fixture.query<{ month: string; posting_zone: string }>(
      'SELECT statement_month::text AS month, posting_zone FROM public.salon_commission_entries' +
        ' WHERE tenant_id = $1 AND user_id = $2',
      [ids.tenantA, ids.stylistA],
    )
    expect(recorded).toEqual({ month: '2026-12-01', posting_zone: 'Asia/Dubai' })

    await fixture.query("UPDATE public.branches SET timezone = 'Asia/Kuwait' WHERE id = $1", [
      ids.branchDubai,
    ])

    const december = statementOf(await prepare({ userId: ids.stylistA, month: '2026-12' }))
    expect(december).toMatchObject({ eventCount: 1, net: '12.500', due: '12.500' })

    // Nothing moved to November, and the recorded zone is untouched.
    const november = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(november.kind).toBe('no_activity')
    const [again] = await fixture.query<{ month: string; posting_zone: string }>(
      'SELECT statement_month::text AS month, posting_zone FROM public.salon_commission_entries' +
        ' WHERE tenant_id = $1 AND user_id = $2',
      [ids.tenantA, ids.stylistA],
    )
    expect(again).toEqual({ month: '2026-12-01', posting_zone: 'Asia/Dubai' })
  })

  it('returns the same draft on a repeated preparation and never duplicates an entitlement', async () => {
    await earn(ids.stylistA, ids.branchKuwait, '125.000')

    const first = await prepare({ userId: ids.stylistA, month: '2026-11' })
    const second = await prepare({ userId: ids.stylistA, month: '2026-11' })

    expect(first.kind).toBe('statement')
    expect(second.kind).toBe('statement')
    if (first.kind !== 'statement' || second.kind !== 'statement') throw new Error('no statement')
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.body).toMatchObject({
      id: first.body.id,
      number: first.body.number,
      edition: 1,
      eventCount: 1,
      net: '12.500',
      due: '12.500',
    })

    expect(
      await countOf(
        "SELECT count(*)::int AS rows FROM public.commission_payouts WHERE tenant_id = $1 AND user_id = $2" +
          " AND origin = 'salon' AND period_start = '2026-11-01'::date",
        [ids.tenantA, ids.stylistA],
      ),
    ).toBe(1)
    expect(await membershipOf(first.body.id)).toEqual([{ kind: 'earn', claimed: false }])
  })

  it('opens a supplemental edition only when the frozen edition left unclaimed events', async () => {
    const sale = await earn(ids.stylistA, ids.branchKuwait, '125.000')
    const [firstEvent] = await fixture.query<{ id: string }>(
      'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 AND source_sale_id = $2',
      [ids.tenantA, sale.saleId],
    )

    // An approved edition of the month that claimed the event of November.
    //
    // The membership of an approved statement is evidence: the line joins the
    // draft, the statement is approved afterwards, and the claim follows the
    // approval.
    const frozen = await insertApprovedStatementWithClaim({
      payoutNo: 'PAY-000801',
      userId: ids.stylistA,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      eventId: firstEvent.id,
      totalAmount: '12.500',
    })

    // No unclaimed event: the month is empty for a new statement.
    const none = await prepare({ userId: ids.stylistA, month: '2026-11' })
    expect(none.kind).toBe('no_activity')

    // A late event of the same attribution month opens edition 2.
    fixture.setOperationInstant('2026-11-28T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '82.500')
    const supplement = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    expect(supplement).toMatchObject({
      edition: 2,
      eventCount: 1,
      gross: '8.250',
      net: '8.250',
      due: '8.250',
    })
    expect(supplement.number).not.toBe('PAY-000801')

    // The frozen edition keeps its claim and its amount.
    const [header] = await fixture.query<{ total: string; status: string; edition: number }>(
      'SELECT total_amount::text AS total, status, edition FROM public.commission_payouts WHERE id = $1',
      [frozen],
    )
    expect(header).toEqual({ total: '12.500', status: 'approved', edition: 1 })
    expect(await membershipOf(frozen)).toEqual([{ kind: 'earn', claimed: true }])
  })

  it('previews an outstanding carry without consuming it', async () => {
    const carried = await insertSalonStatement({
      payoutNo: 'PAY-000811',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'approved',
      disposition: 'carry_forward',
      totalAmount: '-3.000',
    })

    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    const statement = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    expect(statement).toMatchObject({
      eventCount: 1,
      gross: '10.000',
      deductions: '0.000',
      net: '10.000',
      carryIn: '-3.000',
      due: '7.000',
    })

    // The carry line of a draft is a preview.
    const previews = await fixture.query<{ carry_from_id: string; claimed: boolean }>(
      'SELECT carry_from_id, claimed FROM public.salon_statement_lines' +
        ' WHERE tenant_id = $1 AND payout_id = $2 AND carry_from_id IS NOT NULL',
      [ids.tenantA, statement.id],
    )
    expect(previews).toEqual([{ carry_from_id: carried, claimed: false }])
    expect(
      await countOf(
        'SELECT count(*)::int AS rows FROM public.salon_statement_lines WHERE tenant_id = $1' +
          ' AND carry_from_id = $2 AND claimed',
        [ids.tenantA, carried],
      ),
    ).toBe(0)

    // A second draft of a later month previews the same outstanding carry.
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '50.000')
    const later = statementOf(await prepare({ userId: ids.stylistA, month: '2026-12' }))
    expect(later).toMatchObject({ net: '5.000', carryIn: '-3.000', due: '2.000' })
  })

  it('refuses a total outside the supported range and writes nothing', async () => {
    const carried = await insertSalonStatement({
      payoutNo: 'PAY-000821',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'approved',
      disposition: 'carry_forward',
      totalAmount: '99999999999.999',
    })
    await earn(ids.stylistA, ids.branchKuwait, '10.000')

    // The exact amount due leaves the supported range of data-model.md 5.1.
    await expect(prepare({ userId: ids.stylistA, month: '2026-11' })).rejects.toThrow(/range|exceed/i)

    expect(
      await countOf(
        "SELECT count(*)::int AS rows FROM public.commission_payouts WHERE tenant_id = $1 AND user_id = $2" +
          " AND origin = 'salon' AND period_start = '2026-11-01'::date",
        [ids.tenantA, ids.stylistA],
      ),
    ).toBe(0)
    expect(
      await countOf(
        'SELECT count(*)::int AS rows FROM public.salon_statement_lines WHERE tenant_id = $1 AND carry_from_id = $2',
        [ids.tenantA, carried],
      ),
    ).toBe(0)
  })

  it('includes only recorded live earnings of a first live month and reconstructs no opening balance', async () => {
    await fixture.query(
      'UPDATE public.salon_commission_activations SET activated_at = $2 WHERE tenant_id = $1',
      [ids.tenantA, '2026-11-15T00:00:00.000Z'],
    )
    // Historical activity of the month that carries no live salon event.
    await fixture.seedLegacyPayout({
      tenantId: ids.tenantA,
      payoutNo: 'PAY-900101',
      userId: ids.stylistA,
      totalAmount: '40.000',
      commissionsCount: 4,
      status: 'paid',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    })

    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')

    const statement = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    expect(statement).toMatchObject({
      eventCount: 1,
      gross: '12.500',
      deductions: '0.000',
      net: '12.500',
      carryIn: '0.000',
      due: '12.500',
    })
    // No line of the draft points at the legacy payout.
    expect(
      await countOf(
        'SELECT count(*)::int AS rows FROM public.salon_statement_lines l' +
          ' JOIN public.commission_payouts p ON p.tenant_id = l.tenant_id AND p.id = l.carry_from_id' +
          ' WHERE l.tenant_id = $1 AND l.payout_id = $2',
        [ids.tenantA, statement.id],
      ),
    ).toBe(0)

    // A month before the activation is empty: nothing is reconstructed.
    const before = await prepare({ userId: ids.stylistA, month: '2026-10' })
    expect(before.kind).toBe('no_activity')
  })

  it('leaves the station 4.5 accumulators, the ledger and the activation records unchanged', async () => {
    const sale = await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-11-12T09:00:00.000Z')
    await fixture.postReturn({
      tenantId: ids.tenantA,
      originalSaleId: sale.saleId,
      originalLineId: sale.lineId,
      branchId: ids.branchDubai,
      quantity: '0.500',
    })

    const before = await station45Snapshot()
    const statement = statementOf(await prepare({ userId: ids.stylistA, month: '2026-11' }))
    const after = await station45Snapshot()

    expect(statement.eventCount).toBe(2)
    expect(after).toEqual(before)
  })
})
