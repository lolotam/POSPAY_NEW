/** @jest-environment node */

/**
 * Station 4.6, T004: the migration and the persistence of the salon commission
 * statement (specs/003-salon-commission-statement/data-model.md sections 2, 3,
 * 7 and 8).
 *
 * The suite starts from the database of the station BEFORE its migration: the
 * payouts that already existed are seeded there, then the station migration is
 * applied inside ONE transaction, the way drizzle-kit migrate runs the pending
 * files. Every assertion is about behaviour (a write is refused, a row is
 * invisible, a claim is unique), never about the name of a constraint, so the
 * file renumbers mechanically when the PM assigns the migration prefix.
 *
 * The outer test proves that the harness itself is sound on the pre-station
 * database. Everything the station adds lives in the inner describe, which
 * fails while `drizzle/<PM_ASSIGNED>_salon_commission_statements.sql` does not
 * exist.
 */

import { randomUUID } from 'node:crypto'
import {
  createSalon46Fixture,
  SALON_46_IDS,
  salonStatementMigrationTag,
  type Salon46Fixture,
} from './salon-4-6-fixture'
import { commissionPayouts } from '@/lib/db/schema'
import { getTableConfig } from 'drizzle-orm/pg-core'

const ids = SALON_46_IDS

let fixture: Salon46Fixture

/** A write the database has to refuse, with the reason it refused it. */
async function expectRefused(run: () => Promise<unknown>): Promise<void> {
  let caught: unknown
  try {
    await run()
  } catch (error) {
    caught = error
  }
  if (caught === undefined) {
    throw new Error('The database accepted a write the station forbids')
  }
  const message = caught instanceof Error ? caught.message : String(caught)
  // A refusal of the database (a constraint, a privilege, a policy or a guard),
  // never a malformed statement of the test itself.
  expect(message).toMatch(
    /violates|denied|duplicate key|not-null|immutable|forbidden|refus|not allowed|not permitted/i,
  )
}

/**
 * A write the database has to refuse, whatever the wording of its refusal:
 * the station freezes its evidence with an exception of its own, and the
 * wording of that exception is not part of the contract.
 */
async function expectRefusedWhateverTheWording(run: () => Promise<unknown>): Promise<void> {
  let caught: unknown
  try {
    await run()
  } catch (error) {
    caught = error
  }
  if (caught === undefined) {
    throw new Error('The database accepted a write the station forbids')
  }
  const message = caught instanceof Error ? caught.message : String(caught)
  // A refusal of the database (a constraint, a privilege, a policy or a guard),
  // never a malformed statement of the test itself.
  expect(message).toMatch(
    /violates|denied|duplicate key|not-null|immutable|forbidden|refus|not allowed|not permitted|frozen|cannot|may not/i,
  )
}

interface SalonStatementInput {
  id?: string
  tenantId: string
  payoutNo: string
  userId: string
  employeeName?: string
  currency?: string
  periodStart?: string
  periodEnd?: string
  edition?: number
  status?: string
  commissionsCount?: number
  totalAmount?: string
  createdBy?: string
  createdAt?: string
  approvedBy?: string | null
  approvedAt?: string | null
  disposition?: string | null
  paidBy?: string | null
  paidAt?: string | null
  paymentMethod?: string | null
  paymentReference?: string | null
  settledAmount?: string | null
  autoPosted?: boolean | null
  postingNote?: string | null
}

/**
 * A salon statement, written with the columns of data-model.md section 2.
 *
 * The target is the database of the caller: the suite owns more than one, and
 * every write goes to the one the caller names.
 */
async function insertSalonStatement(
  input: SalonStatementInput,
  target: Salon46Fixture = fixture,
): Promise<string> {
  const columns: string[] = []
  const values: unknown[] = []
  const push = (column: string, value: unknown) => {
    columns.push(column)
    values.push(value)
  }

  push('id', input.id ?? randomUUID())
  push('tenant_id', input.tenantId)
  push('origin', 'salon')
  push('payout_no', input.payoutNo)
  push('user_id', input.userId)
  push('employee_name', input.employeeName ?? 'Stylist One')
  push('currency', input.currency ?? 'KWD')
  push('period_start', input.periodStart ?? '2026-11-01')
  push('period_end', input.periodEnd ?? '2026-11-30')
  push('edition', input.edition ?? 1)
  push('status', 'draft')
  push('commissions_count', input.commissionsCount ?? 1)
  push('total_amount', input.totalAmount ?? '18.000')
  push('created_by', input.createdBy ?? ids.managerA)
  push('created_at', input.createdAt ?? '2026-12-01T07:00:00.000Z')

  // A salon statement is CREATED as a draft: the lifecycle of the station is
  // DRAFT, then APPROVED, then PAID (P2-4 of the third review).
  //
  // A draft that the caller asked with the evidence of an approval or of a
  // payment is written as it was asked, so the constraint of the database
  // refuses it.
  const asked = input.status ?? 'draft'
  if (asked === 'draft') {
    if (input.approvedBy !== undefined) push('approved_by', input.approvedBy)
    if (input.approvedAt !== undefined) push('approved_at', input.approvedAt)
    if (input.disposition !== undefined) push('disposition', input.disposition)
    if (input.paidBy !== undefined) push('paid_by', input.paidBy)
    if (input.paidAt !== undefined) push('paid_at', input.paidAt)
    if (input.paymentMethod !== undefined) push('payment_method', input.paymentMethod)
    if (input.paymentReference !== undefined) push('payment_reference', input.paymentReference)
    if (input.settledAmount !== undefined) push('settled_amount', input.settledAmount)
    if (input.autoPosted !== undefined) push('auto_posted', input.autoPosted)
    if (input.postingNote !== undefined) push('posting_note', input.postingNote)
  }

  const placeholders = values.map((_, index) => `$${index + 1}`).join(', ')
  await target.query(
    `INSERT INTO public.commission_payouts (${columns.join(', ')}) VALUES (${placeholders})`,
    values,
  )
  const id = values[0] as string

  if (asked === 'draft') return id

  // The statement walks its lifecycle: the draft is approved, and an
  // approved statement is settled.
  await target.query(
    'UPDATE public.commission_payouts SET status = $1, approved_by = $2, approved_at = $3,' +
      ' disposition = $4 WHERE id = $5',
    [
      asked === 'paid' ? 'approved' : asked,
      input.approvedBy ?? null,
      input.approvedAt ?? null,
      input.disposition ?? null,
      id,
    ],
  )

  if (asked === 'paid') {
    await target.query(
      'UPDATE public.commission_payouts SET status = $1, paid_by = $2, paid_at = $3,' +
        ' payment_method = $4, payment_reference = $5, settled_amount = $6, auto_posted = $7,' +
        ' posting_note = $8 WHERE id = $9',
      [
        'paid',
        input.paidBy ?? null,
        input.paidAt ?? null,
        input.paymentMethod ?? null,
        input.paymentReference ?? null,
        input.settledAmount ?? null,
        input.autoPosted ?? null,
        input.postingNote ?? null,
        id,
      ],
    )
  }

  return id
}

/** A membership line, written with the columns of data-model.md section 3. */
async function insertLine(input: {
  tenantId: string
  payoutId: string
  eventId?: string | null
  carryFromId?: string | null
  claimed?: boolean
}): Promise<void> {
  await fixture.query(
    'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed)' +
      ' VALUES ($1, $2, $3, $4, $5)',
    [
      input.tenantId,
      input.payoutId,
      input.eventId ?? null,
      input.carryFromId ?? null,
      input.claimed ?? false,
    ],
  )
}

/**
 * A CLAIMED line of a draft, written on the privileged path.
 *
 * The guard of the membership refuses an insert of a claimed line by an
 * ordinary session: the claim is written by the approval of the statement.
 * The privileged path (the login that bypasses RLS) is the one the guard
 * exempts, and it is the one this helper uses.
 */
async function insertClaimedLine(input: {
  tenantId: string
  payoutId: string
  eventId?: string | null
  carryFromId?: string | null
}): Promise<void> {
  await insertLine({ ...input, claimed: true })
}

describe('station 4.6 foundation: the migration and the persistence of the salon commission statement (PGlite)', () => {
  const legacyPayoutA = '0000d001-1111-4111-8111-111111114601'
  const legacyPayoutB = '0000d002-1111-4111-8111-111111114602'
  let eventA = ''
  let eventB = ''

  beforeAll(async () => {
    fixture = await createSalon46Fixture({ migrations: 'pre-station' })

    await fixture.seedLegacyPayout({
      id: legacyPayoutA,
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000001',
      userId: ids.stylistA,
      totalAmount: '25.000',
      commissionsCount: 3,
      status: 'paid',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      createdBy: ids.managerA,
      approvedBy: ids.managerA,
      approvedAt: '2026-11-01T08:00:00.000Z',
      paidBy: ids.payerA,
      paidAt: '2026-11-02T08:00:00.000Z',
      paymentMethod: 'cash',
      paymentReference: 'LEGACY-1',
      notes: 'legacy payout',
      createdAt: '2026-11-01T07:00:00.000Z',
    })
    await fixture.seedLegacyPayout({
      id: legacyPayoutB,
      tenantId: ids.tenantB,
      payoutNo: 'PAY-000001',
      userId: ids.stylistB,
      totalAmount: '11.500',
      commissionsCount: 2,
      status: 'draft',
      createdBy: ids.ownerB,
    })

    const saleA = await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [{ userId: ids.stylistA, shareBps: 10000 }],
      amount: '125.000',
    })
    const saleB = await fixture.postEarn({
      tenantId: ids.tenantB,
      branchId: ids.branchB,
      performers: [{ userId: ids.stylistB, shareBps: 10000 }],
      amount: '50.000',
    })

    const [entryA] = await fixture.query<{ id: string }>(
      'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 AND source_sale_id = $2',
      [ids.tenantA, saleA.saleId],
    )
    const [entryB] = await fixture.query<{ id: string }>(
      'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 AND source_sale_id = $2',
      [ids.tenantB, saleB.saleId],
    )
    eventA = entryA.id
    eventB = entryB.id
  }, 900_000)

  afterAll(async () => {
    if (fixture) await fixture.close()
  })

  it('harness: the database before the station migration carries the payouts and the ledger evidence the migration has to keep', async () => {
    const payouts = await fixture.query<{
      id: string
      tenant_id: string
      total_amount: string
      status: string
      commissions_count: number
    }>('SELECT id, tenant_id, total_amount, status, commissions_count FROM public.commission_payouts ORDER BY id')

    expect(payouts).toEqual([
      {
        id: legacyPayoutA,
        tenant_id: ids.tenantA,
        total_amount: '25.000',
        status: 'paid',
        commissions_count: 3,
      },
      {
        id: legacyPayoutB,
        tenant_id: ids.tenantB,
        total_amount: '11.500',
        status: 'draft',
        commissions_count: 2,
      },
    ])

    const events = await fixture.query<{ id: string; kind: string; commission_amount: string }>(
      'SELECT id, kind, commission_amount FROM public.salon_commission_entries ORDER BY id',
    )
    expect(events).toHaveLength(2)
    expect(events.every((event) => event.kind === 'earn')).toBe(true)
  })

  describe('the station migration', () => {
    beforeAll(async () => {
      await fixture.applySalonStatementMigration()
    })

    it('classifies every pre-existing payout as legacy and preserves its evidence', async () => {
      const origins = await fixture.query<{ origin: string; rows: number }>(
        'SELECT origin, count(*)::int AS rows FROM public.commission_payouts GROUP BY origin ORDER BY origin',
      )
      expect(origins).toEqual([{ origin: 'legacy', rows: 2 }])

      const [preserved] = await fixture.query<{
        total_amount: string
        status: string
        commissions_count: number
        created_by: string | null
        approved_by: string | null
        paid_by: string | null
        payment_method: string | null
        payment_reference: string | null
        notes: string | null
        employee_name: string | null
        currency: string | null
        edition: number | null
        disposition: string | null
        settled_amount: string | null
        auto_posted: boolean | null
        posting_note: string | null
        salary_slip_id: string | null
      }>(
        'SELECT total_amount, status, commissions_count, created_by, approved_by, paid_by, payment_method,' +
          ' payment_reference, notes, employee_name, currency, edition, disposition, settled_amount,' +
          ' auto_posted, posting_note, salary_slip_id FROM public.commission_payouts WHERE id = $1',
        [legacyPayoutA],
      )

      expect(preserved).toEqual({
        total_amount: '25.000',
        status: 'paid',
        commissions_count: 3,
        created_by: ids.managerA,
        approved_by: ids.managerA,
        paid_by: ids.payerA,
        payment_method: 'cash',
        payment_reference: 'LEGACY-1',
        notes: 'legacy payout',
        employee_name: null,
        currency: null,
        edition: null,
        disposition: null,
        settled_amount: null,
        auto_posted: null,
        posting_note: null,
        salary_slip_id: null,
      })

      // A writer that names no origin writes a legacy payout (data-model 2).
      const inserted = await fixture.seedLegacyPayout({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000002',
        userId: ids.stylistA,
        totalAmount: '1.000',
        commissionsCount: 1,
        status: 'draft',
      })
      const [row] = await fixture.query<{ origin: string }>(
        'SELECT origin FROM public.commission_payouts WHERE id = $1',
        [inserted],
      )
      expect(row.origin).toBe('legacy')
    })

    it('replays inside one transaction without creating anything twice', async () => {
      await expect(fixture.applySalonStatementMigration()).resolves.toBeUndefined()

      const origins = await fixture.query<{ origin: string; rows: number }>(
        'SELECT origin, count(*)::int AS rows FROM public.commission_payouts GROUP BY origin ORDER BY origin',
      )
      expect(origins).toEqual([{ origin: 'legacy', rows: 3 }])

      const tables = await fixture.query<{ rows: number }>(
        "SELECT count(*)::int AS rows FROM information_schema.tables WHERE table_schema = 'public'" +
          " AND table_name = 'salon_statement_lines'",
      )
      expect(tables).toEqual([{ rows: 1 }])
    })

    it('refuses a membership that points at another company or at nothing', async () => {
      const statementA = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000101',
        userId: ids.stylistA,
      })
      const statementB = await insertSalonStatement({
        tenantId: ids.tenantB,
        payoutNo: 'PAY-000101',
        userId: ids.stylistB,
        createdBy: ids.ownerB,
      })

      // A destination of another company.
      await expectRefused(() =>
        insertLine({ tenantId: ids.tenantA, payoutId: statementB, eventId: eventA }),
      )
      // An event of another company.
      await expectRefused(() =>
        insertLine({ tenantId: ids.tenantA, payoutId: statementA, eventId: eventB }),
      )
      // A carried source of another company.
      await expectRefused(() =>
        insertLine({ tenantId: ids.tenantA, payoutId: statementA, carryFromId: statementB }),
      )
      // Neither an event nor a carried source.
      await expectRefused(() => insertLine({ tenantId: ids.tenantA, payoutId: statementA }))
      // Both an event and a carried source.
      await expectRefused(() =>
        insertLine({
          tenantId: ids.tenantA,
          payoutId: statementA,
          eventId: eventA,
          carryFromId: statementA,
        }),
      )

      // The valid line of the same statement is accepted.
      await expect(
        insertLine({ tenantId: ids.tenantA, payoutId: statementA, eventId: eventA }),
      ).resolves.toBeUndefined()
    })

    it('refuses a second claim of the same event and of the same carried statement', async () => {
      const first = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000201',
        userId: ids.stylistA,
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
      })
      const second = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000202',
        userId: ids.stylistA,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        edition: 2,
      })
      const carriedSource = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000203',
        userId: ids.stylistA,
        periodStart: '2026-08-01',
        periodEnd: '2026-08-31',
        status: 'approved',
        totalAmount: '-3.000',
        approvedBy: ids.managerA,
        approvedAt: '2026-09-01T07:00:00.000Z',
        disposition: 'carry_forward',
      })

      await insertClaimedLine({ tenantId: ids.tenantA, payoutId: first, eventId: eventA })

      // The same event twice in the same statement.
      await expectRefused(() =>
        insertLine({ tenantId: ids.tenantA, payoutId: first, eventId: eventA }),
      )
      // The same event claimed by another statement: the double recovery of a claim.
      // The refusal is the double claim of the event, not the guard of the
      // membership: the privileged path writes the claim.
      await expectRefused(() =>
        insertClaimedLine({ tenantId: ids.tenantA, payoutId: second, eventId: eventA }),
      )
      // A preview of an already claimed event stays possible in another draft.
      await expect(
        insertLine({ tenantId: ids.tenantA, payoutId: second, eventId: eventA, claimed: false }),
      ).resolves.toBeUndefined()

      await insertClaimedLine({
        tenantId: ids.tenantA,
        payoutId: first,
        carryFromId: carriedSource,
      })
      // The same carried source twice in the same statement.
      await expectRefused(() =>
        insertLine({ tenantId: ids.tenantA, payoutId: first, carryFromId: carriedSource }),
      )
      // The same carried source consumed by a second destination.
      await expectRefused(() =>
        insertClaimedLine({
          tenantId: ids.tenantA,
          payoutId: second,
          carryFromId: carriedSource,
        }),
      )
    })

    it('refuses the insert of a claimed line by an application role', async () => {
      const statementId = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000311',
        userId: ids.stylistA,
        periodStart: '2026-02-01',
        periodEnd: '2026-02-28',
      })
      const sale = await fixture.postEarn({
        tenantId: ids.tenantA,
        branchId: ids.branchKuwait,
        performers: [{ userId: ids.stylistA, shareBps: 10000 }],
        amount: '30.000',
      })
      const [entry] = await fixture.query<{ id: string }>(
        'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 AND source_sale_id = $2',
        [ids.tenantA, sale.saleId],
      )

      // The claim of a line is written by the APPROVAL of its statement: an
      // ordinary session never inserts a claimed line.
      await expectRefusedWhateverTheWording(() =>
        fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) =>
          run(
            'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed)' +
              ' VALUES ($1, $2, $3, NULL, true)',
            [ids.tenantA, statementId, entry.id],
          ),
        ),
      )

      // The same line, unclaimed, is accepted by the same session: the
      // preview of a draft is written by the preparation.
      await expect(
        fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) =>
          run(
            'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed)' +
              ' VALUES ($1, $2, $3, NULL, false)',
            [ids.tenantA, statementId, entry.id],
          ),
        ),
      ).resolves.toBeDefined()
    })

    it('refuses the insert of a line into a statement that is not a draft', async () => {
      const approved = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000312',
        userId: ids.stylistA,
        periodStart: '2026-03-01',
        periodEnd: '2026-03-31',
        status: 'approved',
        disposition: 'payable',
        approvedBy: ids.managerA,
        approvedAt: '2026-09-01T07:00:00.000Z',
      })
      const sale = await fixture.postEarn({
        tenantId: ids.tenantA,
        branchId: ids.branchKuwait,
        performers: [{ userId: ids.stylistA, shareBps: 10000 }],
        amount: '40.000',
      })
      const [entry] = await fixture.query<{ id: string }>(
        'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 AND source_sale_id = $2',
        [ids.tenantA, sale.saleId],
      )

      // The membership of an approved statement is EVIDENCE: it is never
      // extended by an insert, not even by the privileged path of the
      // controlled erasure.
      await expectRefusedWhateverTheWording(() =>
        insertLine({
          tenantId: ids.tenantA,
          payoutId: approved,
          eventId: entry.id,
        }),
      )
    })

    it('keeps one active salon draft per employee, currency and month', async () => {
      await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000301',
        userId: ids.stylistA,
        periodStart: '2026-07-01',
        periodEnd: '2026-07-31',
      })

      await expectRefused(() =>
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000302',
          userId: ids.stylistA,
          periodStart: '2026-07-01',
          periodEnd: '2026-07-31',
        }),
      )

      // The same month in another currency is another stream.
      await expect(
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000303',
          userId: ids.stylistA,
          currency: 'BHD',
          periodStart: '2026-07-01',
          periodEnd: '2026-07-31',
        }),
      ).resolves.toEqual(expect.any(String))
    })

    it('refuses the status combinations the salon lifecycle forbids', async () => {
      // A salon statement is never cancelled.
      await expectRefused(() =>
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000401',
          userId: ids.stylistA,
          periodStart: '2026-06-01',
          periodEnd: '2026-06-30',
          status: 'cancelled',
        }),
      )
      // A draft carries no disposition.
      await expectRefused(() =>
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000402',
          userId: ids.stylistA,
          periodStart: '2026-05-01',
          periodEnd: '2026-05-31',
          status: 'draft',
          disposition: 'payable',
        }),
      )
      // An approval carries its actor, its instant and its disposition.
      await expectRefused(() =>
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000403',
          userId: ids.stylistA,
          periodStart: '2026-04-01',
          periodEnd: '2026-04-30',
          status: 'approved',
        }),
      )
      // A payment carries its payer, its instant, its method, its reference and its settled amount.
      await expectRefused(() =>
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000404',
          userId: ids.stylistA,
          periodStart: '2026-03-01',
          periodEnd: '2026-03-31',
          status: 'paid',
          approvedBy: ids.managerA,
          approvedAt: '2026-04-01T07:00:00.000Z',
          disposition: 'payable',
        }),
      )
      // The edition of a salon statement is a positive integer.
      await expectRefused(() =>
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000405',
          userId: ids.stylistA,
          periodStart: '2026-02-01',
          periodEnd: '2026-02-28',
          edition: 0,
        }),
      )
      // The currency of a salon statement is one of the six GCC currencies.
      await expectRefused(() =>
        insertSalonStatement({
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000406',
          userId: ids.stylistA,
          currency: 'USD',
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
        }),
      )
    })

    it('keeps the approved evidence immutable', async () => {
      const statementId = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000501',
        userId: ids.stylistA,
        periodStart: '2025-12-01',
        periodEnd: '2025-12-31',
        status: 'approved',
        totalAmount: '18.000',
        approvedBy: ids.managerA,
        approvedAt: '2026-01-01T07:00:00.000Z',
        disposition: 'payable',
      })

      const immutable: Array<[string, unknown]> = [
        ['total_amount', '19.000'],
        ['approved_by', ids.dualA],
        ['approved_at', '2026-01-02T07:00:00.000Z'],
        ['employee_name', 'Renamed'],
        ['edition', 2],
        ['user_id', ids.stylistA2],
        ['currency', 'BHD'],
      ]

      for (const [column, value] of immutable) {
        await expectRefused(() =>
          fixture.query(`UPDATE public.commission_payouts SET ${column} = $1 WHERE id = $2`, [
            value,
            statementId,
          ]),
        )
      }

      const [unchanged] = await fixture.query<{
        total_amount: string
        approved_by: string | null
        employee_name: string
        edition: number
      }>(
        'SELECT total_amount, approved_by, employee_name, edition FROM public.commission_payouts WHERE id = $1',
        [statementId],
      )
      expect(unchanged).toEqual({
        total_amount: '18.000',
        approved_by: ids.managerA,
        employee_name: 'Stylist One',
        edition: 1,
      })
    })

    it('isolates the membership table with forced tenant row level security', async () => {
      const [table] = await fixture.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.salon_statement_lines'::regclass",
      )
      expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true })

      const statementA = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000601',
        userId: ids.stylistA,
        periodStart: '2025-11-01',
        periodEnd: '2025-11-30',
      })
      const statementB = await insertSalonStatement({
        tenantId: ids.tenantB,
        payoutNo: 'PAY-000601',
        userId: ids.stylistB,
        periodStart: '2025-11-01',
        periodEnd: '2025-11-30',
        createdBy: ids.ownerB,
      })
      await insertLine({ tenantId: ids.tenantA, payoutId: statementA, eventId: eventA })
      await insertLine({ tenantId: ids.tenantB, payoutId: statementB, eventId: eventB })

      // The table carries the lines of both companies. The session of company A
      // sees exactly its own lines and never a line of company B, and the count
      // is relative to what this suite already wrote, so the assertion holds
      // whatever the earlier tests of the same database inserted.
      const everyone = await fixture.query<{ tenant_id: string; rows: number }>(
        'SELECT tenant_id, count(*)::int AS rows FROM public.salon_statement_lines GROUP BY tenant_id',
      )
      expect(everyone.some((row) => row.tenant_id === ids.tenantB)).toBe(true)
      const rowsOfA = everyone.find((row) => row.tenant_id === ids.tenantA)?.rows ?? 0
      expect(rowsOfA).toBeGreaterThan(0)

      const visible = await fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) =>
        run<{ tenant_id: string; rows: number }>(
          'SELECT tenant_id, count(*)::int AS rows FROM public.salon_statement_lines GROUP BY tenant_id',
        ),
      )
      expect(visible).toEqual([{ tenant_id: ids.tenantA, rows: rowsOfA }])

      // A session of company A cannot write a line of company B.
      await expectRefused(() =>
        fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) =>
          run(
            'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed)' +
              ' VALUES ($1, $2, $3, NULL, false)',
            [ids.tenantB, statementB, eventB],
          ),
        ),
      )
    })

    it('allows the controlled privileged deletion only', async () => {
      const statementId = await insertSalonStatement({
        tenantId: ids.tenantA,
        payoutNo: 'PAY-000701',
        userId: ids.stylistA,
        periodStart: '2025-10-01',
        periodEnd: '2025-10-31',
      })
      // The event this test claims is its own: an earlier test of the same suite
      // already claimed eventA, and a second claim of one event is refused.
      const ownSale = await fixture.postEarn({
        tenantId: ids.tenantA,
        branchId: ids.branchKuwait,
        performers: [{ userId: ids.stylistA, shareBps: 10000 }],
        amount: '40.000',
      })
      const [ownEntry] = await fixture.query<{ id: string }>(
        'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 AND source_sale_id = $2',
        [ids.tenantA, ownSale.saleId],
      )
      await insertClaimedLine({
        tenantId: ids.tenantA,
        payoutId: statementId,
        eventId: ownEntry.id,
      })

      // An ordinary session may neither modify nor delete claimed evidence.
      await expectRefused(() =>
        fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) =>
          run('UPDATE public.salon_statement_lines SET claimed = false WHERE tenant_id = $1', [
            ids.tenantA,
          ]),
        ),
      )
      await expectRefused(() =>
        fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) =>
          run('DELETE FROM public.salon_statement_lines WHERE tenant_id = $1', [ids.tenantA]),
        ),
      )

      const before = await fixture.query<{ rows: number }>(
        'SELECT count(*)::int AS rows FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2',
        [ids.tenantA, statementId],
      )
      expect(before).toEqual([{ rows: 1 }])

      // The privileged erasure path of the product removes it.
      await fixture.query('DELETE FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2', [
        ids.tenantA,
        statementId,
      ])
      const after = await fixture.query<{ rows: number }>(
        'SELECT count(*)::int AS rows FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2',
        [ids.tenantA, statementId],
      )
      expect(after).toEqual([{ rows: 0 }])
    })
  })

  describe('the settlement of a paid salon statement', () => {
    // The whole journal is applied here, so the constraints of the station and
    // of every migration that follows it are in force. The suite therefore
    // describes the end state of the schema and never the number of a file.
    let settlement: Salon46Fixture

    beforeAll(async () => {
      settlement = await createSalon46Fixture({ migrations: 'all' })
    }, 900_000)

    afterAll(async () => {
      if (settlement) await settlement.close()
    })

    it('refuses a paid salon statement that is not payable', async () => {
      // A paid statement settles an amount: it is payable and never carried.
      await expectRefusedWhateverTheWording(() =>
        insertSalonStatement(
          {
            tenantId: ids.tenantA,
            payoutNo: 'PAY-000801',
            userId: ids.stylistA,
            periodStart: '2026-08-01',
            periodEnd: '2026-08-31',
            status: 'paid',
            approvedBy: ids.managerA,
            approvedAt: '2026-09-01T07:00:00.000Z',
            disposition: 'carry_forward',
            paidBy: ids.payerA,
            paidAt: '2026-09-02T07:00:00.000Z',
            paymentMethod: 'bank_transfer',
            paymentReference: 'BANK-20260902-001',
            settledAmount: '18.000',
            autoPosted: true,
          },
          settlement,
        ),
      )

      // The payable settlement of the same kind is accepted.
      await expect(
        insertSalonStatement(
          {
            tenantId: ids.tenantA,
            payoutNo: 'PAY-000802',
            userId: ids.stylistA,
            periodStart: '2026-07-01',
            periodEnd: '2026-07-31',
            status: 'paid',
            approvedBy: ids.managerA,
            approvedAt: '2026-08-01T07:00:00.000Z',
            disposition: 'payable',
            paidBy: ids.payerA,
            paidAt: '2026-08-02T07:00:00.000Z',
            paymentMethod: 'bank_transfer',
            paymentReference: 'BANK-20260802-001',
            settledAmount: '18.000',
            autoPosted: true,
          },
          settlement,
        ),
      ).resolves.toEqual(expect.any(String))
    })

    it('refuses a paid salon statement without a posting note when no voucher was posted', async () => {
      // Auto-post was off: the settlement carries the reason of the skip, and
      // a missing reason is not a posting outcome.
      await expectRefusedWhateverTheWording(() =>
        insertSalonStatement(
          {
            tenantId: ids.tenantA,
            payoutNo: 'PAY-000803',
            userId: ids.stylistA,
            periodStart: '2026-06-01',
            periodEnd: '2026-06-30',
            status: 'paid',
            approvedBy: ids.managerA,
            approvedAt: '2026-07-01T07:00:00.000Z',
            disposition: 'payable',
            paidBy: ids.payerA,
            paidAt: '2026-07-02T07:00:00.000Z',
            paymentMethod: 'bank_transfer',
            paymentReference: 'BANK-20260702-001',
            settledAmount: '18.000',
            autoPosted: false,
            postingNote: null,
          },
          settlement,
        ),
      )

      // The exact skip note is accepted.
      await expect(
        insertSalonStatement(
          {
            tenantId: ids.tenantA,
            payoutNo: 'PAY-000804',
            userId: ids.stylistA,
            periodStart: '2026-05-01',
            periodEnd: '2026-05-31',
            status: 'paid',
            approvedBy: ids.managerA,
            approvedAt: '2026-06-01T07:00:00.000Z',
            disposition: 'payable',
            paidBy: ids.payerA,
            paidAt: '2026-06-02T07:00:00.000Z',
            paymentMethod: 'bank_transfer',
            paymentReference: 'BANK-20260602-001',
            settledAmount: '18.000',
            autoPosted: false,
            postingNote: 'posting skipped: auto-post off',
          },
          settlement,
        ),
      ).resolves.toEqual(expect.any(String))

      // A posted voucher carries no note at all.
      await expect(
        insertSalonStatement(
          {
            tenantId: ids.tenantA,
            payoutNo: 'PAY-000805',
            userId: ids.stylistA,
            periodStart: '2026-04-01',
            periodEnd: '2026-04-30',
            status: 'paid',
            approvedBy: ids.managerA,
            approvedAt: '2026-05-01T07:00:00.000Z',
            disposition: 'payable',
            paidBy: ids.payerA,
            paidAt: '2026-05-02T07:00:00.000Z',
            paymentMethod: 'bank_transfer',
            paymentReference: 'BANK-20260502-001',
            settledAmount: '18.000',
            autoPosted: true,
            postingNote: null,
          },
          settlement,
        ),
      ).resolves.toEqual(expect.any(String))
    })

    it('freezes the settlement of a paid salon statement', async () => {
      const statementId = await insertSalonStatement(
        {
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000806',
          userId: ids.stylistA,
          periodStart: '2026-03-01',
          periodEnd: '2026-03-31',
          status: 'approved',
          approvedBy: ids.managerA,
          approvedAt: '2026-04-01T07:00:00.000Z',
          disposition: 'payable',
        },
        settlement,
      )

      // The settlement of an approved statement writes its evidence once.
      await expect(
        settlement.query(
          'UPDATE public.commission_payouts SET status = $1, paid_by = $2, paid_at = $3,' +
            ' payment_method = $4, payment_reference = $5, settled_amount = $6, auto_posted = $7' +
            ' WHERE id = $8',
          [
            'paid',
            ids.payerA,
            '2026-04-02T07:00:00.000Z',
            'bank_transfer',
            'BANK-20260402-001',
            '18.000',
            true,
            statementId,
          ],
        ),
      ).resolves.toBeDefined()

      // The settled amount of a paid statement is frozen.
      await expectRefusedWhateverTheWording(() =>
        settlement.query('UPDATE public.commission_payouts SET settled_amount = $1 WHERE id = $2', [
          '19.000',
          statementId,
        ]),
      )

      // The payment reference of a paid statement is frozen.
      await expectRefusedWhateverTheWording(() =>
        settlement.query('UPDATE public.commission_payouts SET payment_reference = $1 WHERE id = $2', [
          'BANK-OTHER',
          statementId,
        ]),
      )

      // The settlement still carries the evidence it was written with.
      const [unchanged] = await settlement.query<{
        status: string
        settled_amount: string
        payment_reference: string
      }>(
        'SELECT status, settled_amount, payment_reference FROM public.commission_payouts WHERE id = $1',
        [statementId],
      )
      expect(unchanged).toEqual({
        status: 'paid',
        settled_amount: '18.000',
        payment_reference: 'BANK-20260402-001',
      })
    })

    it('refuses a salon statement that reaches the paid state without an approval', async () => {
      const statementId = await insertSalonStatement(
        {
          tenantId: ids.tenantA,
          payoutNo: 'PAY-000901',
          userId: ids.stylistA,
          periodStart: '2026-02-01',
          periodEnd: '2026-02-28',
          status: 'draft',
          totalAmount: '18.000',
        },
        settlement,
      )

      // The draft is settled without an approval. The evidence of the payment
      // is complete, so the constraint of the lifecycle accepts it: the guard
      // of the statement refuses it (P2-3 of the review of the station).
      await expectRefusedWhateverTheWording(() =>
        settlement.query(
          'UPDATE public.commission_payouts SET status = $1, approved_by = $2, approved_at = $3,' +
            ' disposition = $4, paid_by = $5, paid_at = $6, payment_method = $7,' +
            ' payment_reference = $8, settled_amount = $9, auto_posted = $10 WHERE id = $11',
          [
            'paid',
            ids.managerA,
            '2026-03-01T07:00:00.000Z',
            'payable',
            ids.payerA,
            '2026-03-02T07:00:00.000Z',
            'bank_transfer',
            'BANK-20260302-001',
            '18.000',
            true,
            statementId,
          ],
        ),
      )

      // The statement is still the draft it was.
      const [unchanged] = await settlement.query<{ status: string }>(
        'SELECT status FROM public.commission_payouts WHERE id = $1',
        [statementId],
      )
      expect(unchanged.status).toBe('draft')
    })

    it('refuses a paid salon statement whose settled amount is not the rounded amount of its currency', async () => {
      // KWD carries three decimals: the settled amount of 18.005 is 18.005.
      await expectRefusedWhateverTheWording(() =>
        insertSalonStatement(
          {
            tenantId: ids.tenantA,
            payoutNo: 'PAY-000902',
            userId: ids.stylistA,
            periodStart: '2026-01-01',
            periodEnd: '2026-01-31',
            status: 'paid',
            totalAmount: '18.005',
            approvedBy: ids.managerA,
            approvedAt: '2026-02-01T07:00:00.000Z',
            disposition: 'payable',
            paidBy: ids.payerA,
            paidAt: '2026-02-02T07:00:00.000Z',
            paymentMethod: 'bank_transfer',
            paymentReference: 'BANK-20260202-001',
            settledAmount: '18.004',
            autoPosted: true,
          },
          settlement,
        ),
      )

      // The settled amount of the currency is accepted.
      await expect(
        insertSalonStatement(
          {
            tenantId: ids.tenantA,
            payoutNo: 'PAY-000903',
            userId: ids.stylistA,
            periodStart: '2025-12-01',
            periodEnd: '2025-12-31',
            status: 'paid',
            totalAmount: '18.005',
            approvedBy: ids.managerA,
            approvedAt: '2026-01-01T07:00:00.000Z',
            disposition: 'payable',
            paidBy: ids.payerA,
            paidAt: '2026-01-02T07:00:00.000Z',
            paymentMethod: 'bank_transfer',
            paymentReference: 'BANK-20260102-001',
            settledAmount: '18.005',
            autoPosted: true,
          },
          settlement,
        ),
      ).resolves.toEqual(expect.any(String))
    })

    it('refuses a salon statement that the company creates as a paid row', async () => {
      // The lifecycle of the station is DRAFT, then APPROVED, then PAID: a row
      // that starts as a paid statement carries an approval and a settlement
      // that never happened (P2-4 of the third review).
      //
      // The row below satisfies every column of the paid state, so the only
      // thing that may refuse it is the guard of the station.
      await expectRefusedWhateverTheWording(() =>
        fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) => {
          await run(
            'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id,' +
              ' employee_name, currency, period_start, period_end, edition, status,' +
              ' commissions_count, total_amount, created_by, created_at, approved_by, approved_at,' +
              ' disposition, paid_by, paid_at, payment_method, payment_reference, settled_amount,' +
              ' auto_posted)' +
              ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,' +
              ' $18, $19, $20, $21, $22, $23, $24)',
            [
              randomUUID(),
              ids.tenantA,
              'salon',
              'PAY-000950',
              ids.stylistA,
              'Stylist One',
              'KWD',
              '2026-01-01',
              '2026-01-31',
              1,
              'paid',
              1,
              '18.000',
              ids.managerA,
              '2026-02-01T07:00:00.000Z',
              ids.managerA,
              '2026-02-01T07:00:00.000Z',
              'payable',
              ids.payerA,
              '2026-02-02T07:00:00.000Z',
              'bank_transfer',
              'BANK-20260202-950',
              '18.000',
              true,
            ],
          )
        }),
      )

      // The statement was not written at all.
      const rows = await fixture.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.commission_payouts WHERE payout_no = 'PAY-000950'",
      )
      expect(rows[0].count).toBe(0)
    })

    it('declares the same check of the commission payout in the database and in the drizzle schema', async () => {
      const inDatabase = await settlement.query<{ conname: string }>(
        "SELECT conname FROM pg_constraint WHERE conrelid = 'public.commission_payouts'::regclass" +
          " AND contype = 'c' ORDER BY conname",
      )
      const declared = getTableConfig(commissionPayouts).checks.map((check) => check.name).sort()

      // The table carries the constraint of the salon statement...
      expect(inDatabase.length).toBeGreaterThan(0)
      // ... and src/lib/db/schema.ts declares the same one, so the definition
      // of the constraint lives in the SQL, in the snapshot and in the schema
      // of the repository instead of in one of them only.
      expect(declared.length).toBeGreaterThan(0)
      expect(inDatabase.map((row) => row.conname).sort()).toEqual(declared)
    })
  })

  it('names the migration it applies', () => {
    expect(salonStatementMigrationTag()).toMatch(/_salon_commission_statements$/)
  })
})
