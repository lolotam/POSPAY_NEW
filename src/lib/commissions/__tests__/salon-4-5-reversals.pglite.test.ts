/** @jest-environment node */

/**
 * Station 4.5, step 6: the reversals of the automatic salon commission
 * (docs/pospay/specs/salon-4-5-plan.md, section 1.6 and the return fixture of
 * section 3).
 *
 * The fixture of the plan: an earn in A for 0.300 with a commission of 0.010,
 * then three returns of 0.100 posted in B, in C and in A. The cashier of C has
 * exactly A and C in scope, so the reversal of B is invisible to an ordinary
 * read of the ledger, and the return of C still has to post -0.004.
 *
 * The migration of the station stays an unnumbered draft
 * (docs/pospay/specs/salon-4-5-migration.draft.sql): it is applied by hand on
 * top of the journaled migrations, statement by statement.
 */

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { applySalon45Draft, createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
import { postSalonCommission } from '@/lib/commissions/posting'
import {
  SalonReversalError,
  postSalonReversals,
  prepareSalonReturnReversals,
} from '@/lib/commissions/reversals'
import { and, eq } from 'drizzle-orm'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import { hasOriginRegisterAssignment } from '@/lib/sales/return-replay'

const TENANT = '11111111-1111-4111-8111-111111114501'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114501'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111114501'
const BRANCH_B = 'bbbb2222-2222-4222-8222-111111114502'
const BRANCH_C = 'bbbb3333-3333-4333-8333-111111114503'

const CASHIER = 'cccc1111-1111-4111-8111-111111114501'
const STYLIST = 'cccc2222-2222-4222-8222-111111114502'
const REGISTER_A = 'cccc3333-3333-4333-8333-111111114503'

const SERVICE = 'dddd1111-1111-4111-8111-111111114501'
const PLAN = 'ffff1111-1111-4111-8111-111111114501'
const VERSION = 'ffff2222-2222-4222-8222-111111114502'

let pglite: PGliteType
let invoiceCounter = 0
let failHistoryRead = false
let eventInstant: string | undefined

async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

/** The raw query of the transaction a callback runs in. */
type TxQuery = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

function planBody(bps: number): CommissionPlanWire {
  return {
    base: { enabled: true, calc: { kind: 'PCT', bps } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
    commissionableLines: 'services',
  }
}

/**
 * Runs the callback in a transaction of the tenant role, with the branch scope
 * the test asks for: '*' for a company-wide actor, a csv of branch ids for a
 * scoped one.
 */
async function inTenantTransaction<T>(
  branchScope: string,
  callback: (tx: TenantDb, run: TxQuery) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", [branchScope])

    async function run<R = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<R[]> {
      const res = await pgTx.query(text, params)
      return res.rows as R[]
    }

    const client = {
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params = values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        if (/select .*"parent_id".*"event_line_id".*from "salon_commission_entries"/i.test(text)) {
          const [setting] = await run<{ branch: string; tenant: string }>(
            "SELECT current_setting('app.branch_ids') AS branch, current_setting('app.tenant_id') AS tenant",
          )
          expect(setting).toEqual({ branch: '*', tenant: TENANT })
          expect(params).toContain(TENANT)
          expect(params).toContain('return')
          expect(params).toContain('void')
          if (failHistoryRead) throw new Error('Injected history read failure')
        }
        if (/^(insert into "salon_commission_entries"|update "salon_commission_periods")/i.test(text)) {
          const [setting] = await run<{ branch: string }>("SELECT current_setting('app.branch_ids') AS branch")
          expect(setting.branch).toBe(branchScope)
        }
        if (eventInstant && text.includes('clock_timestamp()')) {
          const res = await pgTx.query('SELECT $1::text AS instant', [eventInstant], rowMode === 'array' ? { rowMode: 'array' } : undefined)
          return { rows: res.rows, rowCount: res.rows.length, fields: res.fields, command: 'SELECT' }
        }
        const res = await pgTx.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)
        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }
    const db = drizzle(client as unknown as PoolClient, { schema })
    return callback(db as unknown as TenantDb, run)
  })
}

/** The scope of the cashier of C: exactly the branches A and C. */
const SCOPE_AC = BRANCH_A + ',' + BRANCH_C

interface Original {
  readonly saleId: string
  readonly lineId: string
}

/** Posts the earn of the fixture: 0.300 of a service in A, at 10%, for 0.010. */
async function postOriginal(): Promise<Original> {
  const saleId = randomUUID()
  const lineId = randomUUID()
  invoiceCounter += 1

  await inTenantTransaction('*', async (tx, run) => {
    await run(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
        ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
        ' salon_posting_writer, salon_commission_owner)' +
        " VALUES ($1, $2, $3, $4, '0.100', '0.000', '0.000', '0.100', '0.100', 'completed', false, 1," +
        " 'pos', 'salon_v1')",
      [saleId, TENANT, 'INV-' + invoiceCounter, BRANCH_A],
    )
    await run(
      'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)' +
        " VALUES ($1, $2, $3, $4, 'Blowout', '0.300', '0.100', '0.100')",
      [lineId, TENANT, saleId, SERVICE],
    )
    await run(
      'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)' +
        ' VALUES ($1, $2, $3, 10000)',
      [TENANT, lineId, STYLIST],
    )

    const posted = await postSalonCommission(tx, {
      tenantId: TENANT,
      saleId,
      currency: 'KWD',
      invoiceDiscount: '0.000',
      loyaltyRedeemed: '0.000',
      lines: [
        {
          lineId,
          ordinal: 0,
          gross: '0.100',
          quantity: '0.300',
          taxFacts: { kind: 'none' as const },
          clientTax: null,
        },
      ],
    })

    await run(
      'UPDATE public.sale_items SET salon_commission_expected_count = 1,' +
        ' salon_commission_expected_staff = $1::jsonb WHERE id = $2 AND tenant_id = $3',
      [JSON.stringify([{ userId: STYLIST, shareBps: 10000 }]), lineId, TENANT],
    )

    expect(posted.entries).toHaveLength(1)
  })

  return { saleId, lineId }
}

interface PostedReturn {
  readonly returnSaleId: string
  readonly returnLineId: string
}

/**
 * Writes the return document of one branch and posts its reversal, in one
 * transaction of the actor the test names.
 */
async function postReturn(
  original: Original,
  branchId: string,
  quantity: string,
  branchScope: string,
): Promise<PostedReturn> {
  const returnSaleId = randomUUID()
  const returnLineId = randomUUID()
  invoiceCounter += 1

  await inTenantTransaction(branchScope, async (tx, run) => {
    if (branchId !== BRANCH_A) {
      expect(await hasOriginRegisterAssignment(tx, TENANT, CASHIER, BRANCH_A)).toBe(true)
    }
    const prepared = await prepareReturn(tx, original, original.lineId, quantity)
    await insertReturnDocument(run, original, returnSaleId, returnLineId, branchId, quantity)
    await postSalonReversals(tx, prepared, {
      saleId: returnSaleId, branchId, lineIds: [returnLineId],
    })
  })

  return { returnSaleId, returnLineId }
}

async function prepareReturn(tx: TenantDb, original: Original, lineId: string, quantity: string) {
  const [sale] = await tx.select().from(schema.sales).where(and(
    eq(schema.sales.tenantId, TENANT), eq(schema.sales.id, original.saleId),
  )).for('update')
  const originals = await tx.select().from(schema.saleItems).where(and(
    eq(schema.saleItems.tenantId, TENANT), eq(schema.saleItems.saleId, original.saleId),
  ))
  return prepareSalonReturnReversals(tx, sale, originals, [
    { originalSaleItemId: lineId, itemId: SERVICE, quantity: '-' + quantity },
  ], 'KWD', await sampleOperationClock(tx))
}

/** Writes the return invoice and its single line inside the transaction of the caller. */
async function insertReturnDocument(
  run: TxQuery,
  original: Original,
  returnSaleId: string,
  returnLineId: string,
  branchId: string,
  quantity: string,
): Promise<void> {
  await run(
    'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, original_branch_id, subtotal,' +
      ' discount_amount, tax_amount, total, paid_amount, status, is_return, return_against,' +
      ' salon_posting_epoch, salon_posting_writer, salon_commission_owner)' +
      " VALUES ($1, $2, $3, $4, $5, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', true," +
      " $6, 1, 'pos', 'salon_v1')",
    [returnSaleId, TENANT, 'RTN-' + invoiceCounter, branchId, BRANCH_A, original.saleId],
  )
  await run(
    'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price,' +
      ' total, original_sale_item_id)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    [returnLineId, TENANT, returnSaleId, SERVICE, 'Blowout', '-' + quantity, '0.100', '-0.100', original.lineId],
  )
}

interface LedgerRow {
  id: string
  kind: string
  branch_id: string
  event_sale_id: string
  quantity_delta: string
  base_delta: string
  session_delta: number
  commission_amount: string
  seq: string
  statement_month: string
  progress_month: string
  business_date: string
}

async function ledger(): Promise<LedgerRow[]> {
  return query<LedgerRow>(
    'SELECT id, kind, branch_id, event_sale_id, quantity_delta, base_delta, session_delta,' +
      ' commission_amount, seq, statement_month::text, progress_month::text, business_date::text' +
      ' FROM public.salon_commission_entries ORDER BY kind, seq',
  )
}

async function period(): Promise<{ qualifying_amount: string; sessions: string; last_seq: string }> {
  const rows = await query<{ qualifying_amount: string; sessions: string; last_seq: string }>(
    'SELECT qualifying_amount, sessions::text, last_seq::text FROM public.salon_commission_periods' +
      ' WHERE tenant_id = $1 AND user_id = $2',
    [TENANT, STYLIST],
  )
  return rows[0]
}

describe('station 4.5 step 6: the cumulative clawback across branches (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite({ salonDraft: false })
    await applySalon45Draft(pglite)

    await query(
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
        " ($1, 'Salon 4.5 reversals', 'salon-45-reversals', 'rev@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')" +
        ' ON CONFLICT (id) DO NOTHING',
      [TENANT],
    )
    await query(
      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
        " ($1, $2, 'Salon', 'salon', true) ON CONFLICT (id) DO NOTHING",
      [ACTIVITY, TENANT],
    )
    await query(
      'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES' +
        " ($1, $4, $5, 'A', 'BR-A', 'Asia/Kuwait')," +
        " ($2, $4, $5, 'B', 'BR-B', 'Asia/Kuwait')," +
        " ($3, $4, $5, 'C', 'BR-C', 'Asia/Kuwait') ON CONFLICT (id) DO NOTHING",
      [BRANCH_A, BRANCH_B, BRANCH_C, TENANT, ACTIVITY],
    )
    await query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active) VALUES' +
        " ($1, $3, 'cashier@rev45.test', 'h', 'Cashier', 'cashier', 'scoped', true)," +
        " ($2, $3, 'stylist@rev45.test', 'h', 'Stylist', 'cashier', 'company', true) ON CONFLICT (id) DO NOTHING",
      [CASHIER, STYLIST, TENANT],
    )
    await query(
      "INSERT INTO public.pos_profiles (id, tenant_id, name, branch_id, status) VALUES ($1, $2, 'Register A', $3, 'active')",
      [REGISTER_A, TENANT, BRANCH_A],
    )
    await query('INSERT INTO public.pos_profile_users (tenant_id, pos_profile_id, user_id) VALUES ($1, $2, $3)',
      [TENANT, REGISTER_A, CASHIER])
    await query(
      'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
        " track_stock, track_batches, track_serial_numbers) VALUES ($1, $2, 'Blowout', '0.100', '0'," +
        " 'service', 30, false, false, false) ON CONFLICT (id) DO NOTHING",
      [SERVICE, TENANT],
    )
    await query(
      "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, 'Salon plan', $3::jsonb)" +
        ' ON CONFLICT (id) DO NOTHING',
      [PLAN, TENANT, JSON.stringify(planBody(1000))],
    )
    await query(
      'INSERT INTO public.commission_plan_versions' +
        ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)' +
        " VALUES ($1, $2, $3, $4, 1, '2020-01-01'::date, false, $5::jsonb, '2020-01-01T00:00:00Z')" +
        ' ON CONFLICT (id) DO NOTHING',
      [VERSION, TENANT, PLAN, STYLIST, JSON.stringify(planBody(1000))],
    )
    await query(
      'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)' +
        " VALUES ($1, 1, '2026-01-01T00:00:00Z', 'salon-4-5/1', 'Asia/Kuwait') ON CONFLICT (tenant_id) DO NOTHING",
      [TENANT],
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    failHistoryRead = false
    eventInstant = undefined
    await pglite.exec(
      'DELETE FROM public.salon_commission_entries;' +
        ' DELETE FROM public.salon_commission_periods;' +
        ' DELETE FROM public.sale_item_performers;' +
        ' DELETE FROM public.sale_items;' +
        ' DELETE FROM public.sales;',
    )
  })

  it('posts -0.003 / -0.004 / -0.003 over B, C and A and reverses the session once', async () => {
    const original = await postOriginal()

    const first = await postReturn(original, BRANCH_B, '0.100', '*')
    const second = await postReturn(original, BRANCH_C, '0.100', SCOPE_AC)
    const third = await postReturn(original, BRANCH_A, '0.100', SCOPE_AC)

    const rows = await ledger()
    const reversals = rows.filter((row) => row.kind === 'return')
    expect(reversals).toHaveLength(3)

    // The three clawbacks, in the order they were posted.
    expect(reversals.map((row) => row.commission_amount)).toEqual(['-0.003', '-0.004', '-0.003'])
    expect(reversals.map((row) => row.session_delta)).toEqual([0, 0, -1])
    expect(reversals.map((row) => row.base_delta)).toEqual(['-0.033', '-0.034', '-0.033'])
    expect(reversals.map((row) => row.quantity_delta)).toEqual(['-0.100', '-0.100', '-0.100'])
    expect(reversals.map((row) => row.branch_id)).toEqual([BRANCH_B, BRANCH_C, BRANCH_A])

    // The cumulative reversed commission is 0.003 / 0.007 / 0.010, which is the
    // whole original commission of 0.010.
    const cumulative: string[] = []
    let running = 0
    for (const row of reversals) {
      running += Math.round(Number(row.commission_amount) * 1000)
      cumulative.push((running / 1000).toFixed(3))
    }
    expect(cumulative).toEqual(['-0.003', '-0.007', '-0.010'])

    // The earn is untouched and the three reversals point at it.
    const earns = rows.filter((row) => row.kind === 'earn')
    expect(earns).toHaveLength(1)
    expect(earns[0].commission_amount).toBe('0.010')

    // The pool of the original month is back to zero, with no session left.
    const balance = await period()
    expect(balance.qualifying_amount).toBe('0.000')
    expect(balance.sessions).toBe('0')
    expect(balance.last_seq).toBe('4')

    // Every reversal is attributed to the month of the event, in the zone of
    // the original earn, and progresses the month of the original earn.
    for (const row of reversals) {
      expect(row.progress_month).toBe(earns[0].progress_month)
      expect(row.statement_month).toBe(earns[0].statement_month)
      expect(row.business_date).toBe(earns[0].business_date)
    }

    expect([first.returnSaleId, second.returnSaleId, third.returnSaleId]).toHaveLength(3)
  })

  it('hides the reversal of B from an ordinary read of the cashier of C', async () => {
    const original = await postOriginal()
    await postReturn(original, BRANCH_B, '0.100', '*')

    const visible = await inTenantTransaction(SCOPE_AC, async (tx) => {
      const result = await tx.execute(
        sql.raw('SELECT id, kind, branch_id FROM public.salon_commission_entries ORDER BY seq'),
      )
      return result.rows as Array<{ id: string; kind: string; branch_id: string }>
    })

    expect(visible.map((row) => row.kind)).toEqual(['earn'])
    expect(visible.some((row) => row.branch_id === BRANCH_B)).toBe(false)
  })

  it('uses the snapshotted Dubai zone for December returns and keeps progress in November', async () => {
    await query("UPDATE public.branches SET timezone = 'Asia/Dubai' WHERE id = $1", [BRANCH_A])
    try {
      eventInstant = '2026-11-30T19:00:00.123456Z'
      const original = await postOriginal()
      await query("UPDATE public.branches SET timezone = 'Asia/Kuwait' WHERE id = $1", [BRANCH_A])
      eventInstant = '2026-11-30T20:30:00.123456Z'
      await postReturn(original, BRANCH_C, '0.100', SCOPE_AC)
      const rows = await ledger()
      expect(rows).toEqual([
        expect.objectContaining({ business_date: '2026-11-30', statement_month: '2026-11-01' }),
        expect.objectContaining({
          business_date: '2026-12-01', statement_month: '2026-12-01',
          progress_month: '2026-11-01', session_delta: 0,
        }),
      ])
      await postReturn(original, BRANCH_C, '0.200', SCOPE_AC)
      const balance = await period()
      expect(balance).toMatchObject({ qualifying_amount: '0.000', sessions: '0' })
    } finally {
      await query("UPDATE public.branches SET timezone = 'Asia/Kuwait' WHERE id = $1", [BRANCH_A])
    }
  })

  it('restores the scope of the actor before the write and after a failed history read', async () => {
    const original = await postOriginal()
    await postReturn(original, BRANCH_B, '0.100', '*')

    // A failure of the bounded history read aborts the transaction, and the
    // scope of the transaction is the one of the actor again.
    failHistoryRead = true

    const returnSaleId = randomUUID()
    const returnLineId = randomUUID()
    invoiceCounter += 1

    let caught: unknown
    let scopeAfterFailure: string | null = null

    try {
      await inTenantTransaction(SCOPE_AC, async (tx, run) => {
        try {
          const prepared = await prepareReturn(tx, original, original.lineId, '0.100')
          await insertReturnDocument(run, original, returnSaleId, returnLineId, BRANCH_C, '0.100')
          await postSalonReversals(tx, prepared, { saleId: returnSaleId, branchId: BRANCH_C, lineIds: [returnLineId] })
        } catch (error) {
          const setting = await run<{ value: string }>(
            "SELECT current_setting('app.branch_ids', true) AS value",
          )
          scopeAfterFailure = setting[0].value
          throw error
        }
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeDefined()
    expect(scopeAfterFailure).toBe(SCOPE_AC)

    // Nothing was written: the failed return left no reversal and no document.
    const rows = await ledger()
    expect(rows.filter((row) => row.kind === 'return')).toHaveLength(1)
    const sales = await query<{ id: string }>('SELECT id FROM public.sales')
    expect(sales.map((row) => row.id)).not.toContain(returnSaleId)
  })

  it('aborts when the history of a parent contradicts the documents', async () => {
    const original = await postOriginal()
    await postReturn(original, BRANCH_B, '0.100', '*')

    // A ledger reversal the active documents do not carry: the history of the
    // parent says 0.200 was already reversed, the return documents that are
    // still active say 0.100. The reversal points at a return document that was
    // voided, so no active document carries it.
    const voidedReturnId = randomUUID()
    const voidedReturnLineId = randomUUID()
    invoiceCounter += 1
    await query(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
        ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
        ' salon_posting_writer, salon_commission_owner)' +
        " VALUES ($1, $2, $3, $4, '0.000', '0.000', '0.000', '0.000', '0.000', 'void', true, 1," +
        " 'pos', 'salon_v1')",
      [voidedReturnId, TENANT, 'RTN-' + invoiceCounter, BRANCH_B],
    )
    await query(
      'UPDATE public.sales SET return_against = $1, original_branch_id = $2 WHERE id = $3',
      [original.saleId, BRANCH_A, voidedReturnId],
    )
    await query(
      'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price,' +
        ' total, original_sale_item_id)' +
        " VALUES ($1, $2, $3, $4, 'Blowout', '-0.100', '0.100', '-0.100', $5)",
      [voidedReturnLineId, TENANT, voidedReturnId, SERVICE, original.lineId],
    )

    const [earn] = await query<{ id: string; seq: string }>(
      "SELECT id, seq FROM public.salon_commission_entries WHERE kind = 'earn'",
    )
    await query(
      'INSERT INTO public.salon_commission_entries (tenant_id, kind, user_id, currency, source_tier_month,' +
        ' progress_month, statement_month, seq, event_sale_id, event_line_id, branch_id, source_sale_id,' +
        ' source_line_id, earning_branch_id, item_id, parent_id, posted_at, posting_zone, pool_zone,' +
        ' business_date, line_ordinal, share_bps, quantity_delta, base_delta, session_delta,' +
        ' commission_amount)' +
        " SELECT tenant_id, 'return', user_id, currency, source_tier_month, progress_month," +
        ' statement_month, seq + 10, $2, $3, $4, source_sale_id,' +
        ' source_line_id, earning_branch_id, item_id, id, posted_at, posting_zone, pool_zone,' +
        " business_date, line_ordinal, share_bps, '-0.100', '-0.033', 0, '-0.003'" +
        ' FROM public.salon_commission_entries WHERE id = $1',
      [earn.id, voidedReturnId, voidedReturnLineId, BRANCH_B],
    )

    await expect(postReturn(original, BRANCH_C, '0.100', SCOPE_AC)).rejects.toBeInstanceOf(
      SalonReversalError,
    )
  })

  it.each([
    ['commission_amount', '-0.002'],
    ['base_delta', '-0.020'],
    ['session_delta', '-1'],
  ])('rejects a prior %s discrepancy even when quantities agree', async (column, value) => {
    const original = await postOriginal()
    await postReturn(original, BRANCH_B, '0.100', '*')
    await pglite.transaction(async (tx) => {
      await tx.exec('ALTER TABLE public.salon_commission_entries DISABLE TRIGGER salon_commission_entries_immutable_trigger')
      await tx.query(`UPDATE public.salon_commission_entries SET ${column} = $1 WHERE kind = 'return'`, [value])
      await tx.exec('ALTER TABLE public.salon_commission_entries ENABLE TRIGGER salon_commission_entries_immutable_trigger')
    })
    const before = await ledger()
    await expect(postReturn(original, BRANCH_C, '0.100', SCOPE_AC))
      .rejects.toMatchObject({ code: 'SALON_HISTORY_INCONSISTENT' })
    expect(await ledger()).toEqual(before)
  })

  it('refuses a return line that names no line of the locked original', async () => {
    const original = await postOriginal()

    const foreignLineId = randomUUID()
    await inTenantTransaction('*', async (_tx, run) => {
      const otherSaleId = randomUUID()
      invoiceCounter += 1
      await run(
        'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
          ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
          ' salon_posting_writer, salon_commission_owner)' +
          " VALUES ($1, $2, $3, $4, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', false, 1," +
          " 'pos', 'legacy')",
        [otherSaleId, TENANT, 'INV-' + invoiceCounter, BRANCH_A],
      )
      await run(
        'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)' +
          " VALUES ($1, $2, $3, $4, 'Other', '1.000', '0.000', '0.000')",
        [foreignLineId, TENANT, otherSaleId, SERVICE],
      )
    })

    await expect(inTenantTransaction(SCOPE_AC, (tx) =>
      prepareReturn(tx, original, foreignLineId, '0.100'),
    )).rejects.toMatchObject({ code: 'SALON_SOURCE_LINK_INVALID' })
  })

  it('refuses a return that exceeds the quantity that is still returnable', async () => {
    const original = await postOriginal()
    await postReturn(original, BRANCH_B, '0.200', '*')

    await expect(postReturn(original, BRANCH_C, '0.200', SCOPE_AC)).rejects.toBeInstanceOf(
      SalonReversalError,
    )
  })
})
