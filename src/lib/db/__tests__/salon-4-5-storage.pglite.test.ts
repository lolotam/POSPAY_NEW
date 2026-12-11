/** @jest-environment node */

/**
 * Station 4.5, step 3: the storage of the automatic salon commission
 * (docs/pospay/specs/salon-4-5-plan.md, sections 2.2 to 2.4).
 *
 * The migration of the station stays an unnumbered draft
 * (docs/pospay/specs/salon-4-5-migration.draft.sql): it is applied by hand on
 * top of the journaled migrations, statement by statement, exactly like the
 * 4.4 draft was applied before it was numbered.
 *
 * The test speaks SQL on purpose: the ledger is written by the posting writer
 * of step 4, not by an API yet, so the contract of this step is the catalog
 * itself (the tables, the keys, the checks, the immutability, the isolation
 * and the privileges).
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

const TENANT_A = '11111111-1111-4111-8111-111111114501'
const TENANT_B = '22222222-2222-4222-8222-222222224502'

const ACT_A = 'aaaa1111-1111-4111-8111-111111114501'
const ACT_B = 'aaaa2222-2222-4222-8222-222222224502'

const BRANCH_A1 = 'bbbb1111-1111-4111-8111-111111114501'
const BRANCH_A3 = 'bbbb3333-3333-4333-8333-111111114503'
const BRANCH_B1 = 'bbbb4444-4444-4444-8444-222222224504'

const USER_A1 = 'cccc1111-1111-4111-8111-111111114501'
const USER_A2 = 'cccc2222-2222-4222-8222-111111114502'
const USER_B1 = 'cccc3333-3333-4333-8333-222222224503'

const ITEM_A = 'dddd1111-1111-4111-8111-111111114501'
const ITEM_B = 'dddd2222-2222-4222-8222-222222224502'

const SALE_A = 'eeee1111-1111-4111-8111-111111114501'
const LINE_A = 'eeee2222-2222-4222-8222-111111114502'
const RETURN_SALE_A3 = 'eeee3333-3333-4333-8333-111111114503'
const RETURN_LINE_A3 = 'eeee4444-4444-4444-8444-111111114504'
const SALE_B = 'eeee5555-5555-4555-8555-222222224505'
const LINE_B = 'eeee6666-6666-4666-8666-222222224506'

const PLAN_A = 'ffff1111-1111-4111-8111-111111114501'
const PLAN_B = 'ffff5555-5555-4555-8555-222222224506'
const VERSION_A = 'ffff2222-2222-4222-8222-111111114502'
const OVERRIDE_A = 'ffff3333-3333-4333-8333-111111114503'
const VERSION_B = 'ffff4444-4444-4444-8444-222222224504'

const EARN_ID = '99999999-9999-4999-8999-999999994501'
const RETURN_ID = '99999999-9999-4999-8999-999999994502'

/** The instant of the fixture of section 1.3: Kuwait reads Nov 30, Dubai reads Dec 1. */
const POSTED_AT = '2026-11-30T20:30:00.000Z'
const POSTING_ZONE = 'Asia/Dubai'
const POOL_ZONE = 'Asia/Kuwait'

const PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
})

async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await pglite.query<T>(sql, params)
  return res.rows
}

async function applyDraft(): Promise<void> {
  const draftPath = path.join(process.cwd(), 'docs', 'pospay', 'specs', 'salon-4-5-migration.draft.sql')
  const statements = fs
    .readFileSync(draftPath, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)

  for (const statement of statements) {
    await pglite.exec(statement)
  }
}

/** A row of the ledger; every column that is not named takes the value of the fixture. */
function entryRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '99999999-9999-4999-8999-9999999945ff',
    tenant_id: TENANT_A,
    kind: 'earn',
    user_id: USER_A1,
    currency: 'KWD',
    source_tier_month: '2026-11-01',
    progress_month: '2026-11-01',
    statement_month: '2026-12-01',
    seq: 1,
    event_sale_id: SALE_A,
    event_line_id: LINE_A,
    branch_id: BRANCH_A1,
    source_sale_id: SALE_A,
    source_line_id: LINE_A,
    earning_branch_id: BRANCH_A1,
    item_id: ITEM_A,
    parent_id: null,
    posted_at: POSTED_AT,
    posting_zone: POSTING_ZONE,
    pool_zone: POOL_ZONE,
    business_date: '2026-12-01',
    line_ordinal: 0,
    share_bps: 10000,
    quantity_delta: '0.300',
    base_delta: '0.300',
    session_delta: 1,
    commission_amount: '0.010',
    rule_kind: 'FOLLOW_PLAN',
    version_id: VERSION_A,
    override_id: null,
    pre_tax_line_net: '0.300',
    allocated_discount: '0.000',
    pricing_snapshot: { algorithm: 'salon_v1' },
    ...overrides,
  }
}

async function insertEntry(values: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(values)
  const placeholders = keys.map((_, index) => '$' + (index + 1)).join(', ')
  await pglite.query(
    'INSERT INTO public.salon_commission_entries (' + keys.join(', ') + ') VALUES (' + placeholders + ')',
    keys.map((key) => values[key]),
  )
}

/** The columns of a reversal: no rule, no base and no pricing evidence of its own. */
function reversalFields(): Record<string, unknown> {
  return {
    rule_kind: null,
    version_id: null,
    override_id: null,
    pre_tax_line_net: null,
    allocated_discount: null,
    pricing_snapshot: null,
  }
}

/** Runs the callback in a transaction of the tenant role, with the branch scope of the person. */
async function asTenantRole<T>(
  tenantId: string,
  branchIds: string,
  callback: (query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE app_user')
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    await tx.query("SELECT set_config('app.branch_ids', $1, true)", [branchIds])
    return callback((sql, params) => tx.query(sql, params ?? []) as Promise<{ rows: unknown[] }>)
  })
}

describe('station 4.5 step 3: the storage of the salon commission (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await applyDraft()

    const seed = [
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency) VALUES" +
        " ('" + TENANT_A + "', 'Salon 4.5 A', 'salon-45-a', 'a@salon45.test', 'salon', 'KWD')," +
        " ('" + TENANT_B + "', 'Salon 4.5 B', 'salon-45-b', 'b@salon45.test', 'salon', 'KWD')",

      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
        " ('" + ACT_A + "', '" + TENANT_A + "', 'Salon', 'salon', true)," +
        " ('" + ACT_B + "', '" + TENANT_B + "', 'Salon', 'salon', true)",

      "INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES" +
        " ('" + BRANCH_A1 + "', '" + TENANT_A + "', '" + ACT_A + "', 'A1', 'A1', 'Asia/Dubai')," +
        " ('bbbb2222-2222-4222-8222-111111114502', '" + TENANT_A + "', '" + ACT_A + "', 'A2', 'A2', 'Asia/Kuwait')," +
        " ('" + BRANCH_A3 + "', '" + TENANT_A + "', '" + ACT_A + "', 'A3', 'A3', 'Asia/Kuwait')," +
        " ('" + BRANCH_B1 + "', '" + TENANT_B + "', '" + ACT_B + "', 'B1', 'B1', 'Asia/Kuwait')",

      "INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES" +
        " ('" + USER_A1 + "', '" + TENANT_A + "', 'one@a45.test', 'h', 'One', 'cashier')," +
        " ('" + USER_A2 + "', '" + TENANT_A + "', 'two@a45.test', 'h', 'Two', 'cashier')," +
        " ('" + USER_B1 + "', '" + TENANT_B + "', 'one@b45.test', 'h', 'One B', 'cashier')",

      "INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers) VALUES" +
        " ('" + ITEM_A + "', '" + TENANT_A + "', 'Hair Cut', '10.000', '0', 'service', 45, false, false, false)," +
        " ('" + ITEM_B + "', '" + TENANT_B + "', 'Hair Cut B', '10.000', '0', 'service', 45, false, false, false)",

      "INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return) VALUES" +
        " ('" + SALE_A + "', '" + TENANT_A + "', 'A-1', '" + BRANCH_A1 + "', '10.000', '0', '0', '10.000', '10.000', 'completed', false)," +
        " ('" + RETURN_SALE_A3 + "', '" + TENANT_A + "', 'A-2', '" + BRANCH_A3 + "', '-10.000', '0', '0', '-10.000', '-10.000', 'completed', true)," +
        " ('" + SALE_B + "', '" + TENANT_B + "', 'B-1', '" + BRANCH_B1 + "', '10.000', '0', '0', '10.000', '10.000', 'completed', false)",

      "UPDATE public.sales SET return_against = '" + SALE_A + "', original_branch_id = '" + BRANCH_A1 + "'" +
        " WHERE id = '" + RETURN_SALE_A3 + "'",

      "INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total) VALUES" +
        " ('" + LINE_A + "', '" + TENANT_A + "', '" + SALE_A + "', '" + ITEM_A + "', 'Hair Cut', '0.300', '33.333', '10.000')," +
        " ('" + RETURN_LINE_A3 + "', '" + TENANT_A + "', '" + RETURN_SALE_A3 + "', '" + ITEM_A + "', 'Hair Cut', '-0.300', '33.333', '-10.000')," +
        " ('" + LINE_B + "', '" + TENANT_B + "', '" + SALE_B + "', '" + ITEM_B + "', 'Hair Cut B', '0.300', '33.333', '10.000')",

      "UPDATE public.sale_items SET original_sale_item_id = '" + LINE_A + "' WHERE id = '" + RETURN_LINE_A3 + "'",

      "INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES" +
        " ('" + TENANT_A + "', '" + LINE_A + "', '" + USER_A1 + "', 10000)," +
        " ('" + TENANT_B + "', '" + LINE_B + "', '" + USER_B1 + "', 10000)",

      "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES" +
        " ('" + PLAN_A + "', '" + TENANT_A + "', 'Salon plan', '" + PLAN_BODY + "')," +
        " ('" + PLAN_B + "', '" + TENANT_B + "', 'Salon plan B', '" + PLAN_BODY + "')",

      "INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan) VALUES" +
        " ('" + VERSION_A + "', '" + TENANT_A + "', '" + PLAN_A + "', '" + USER_A1 + "', 1, '2026-01-01', '" + PLAN_BODY + "')," +
        " ('" + VERSION_B + "', '" + TENANT_B + "', '" + PLAN_B + "', '" + USER_B1 + "', 1, '2026-01-01', '" + PLAN_BODY + "')",

      "INSERT INTO public.commission_service_overrides (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, effective_from) VALUES" +
        " ('" + OVERRIDE_A + "', '" + TENANT_A + "', '" + USER_A1 + "', '" + ITEM_A + "', 'PCT', 1500, '2026-01-01')",

      "INSERT INTO public.salon_commission_periods (tenant_id, user_id, currency, tier_month) VALUES" +
        " ('" + TENANT_A + "', '" + USER_A1 + "', 'KWD', '2026-11-01')",

      "INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone) VALUES" +
        " ('" + TENANT_A + "', 1, '2026-11-01T00:00:00.000Z', 'salon_v1', '" + POOL_ZONE + "')," +
        " ('" + TENANT_B + "', 1, '2026-11-01T00:00:00.000Z', 'salon_v1', '" + POOL_ZONE + "')",
    ]

    for (const statement of seed) {
      await pglite.exec(statement)
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('creates the three tables of the station with the columns the ledger needs', async () => {
    const tables = await rows<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables" +
        " WHERE table_schema = 'public'" +
        " AND table_name IN ('salon_commission_entries', 'salon_commission_periods', 'salon_commission_activations')" +
        ' ORDER BY table_name',
    )
    expect(tables.map((row) => row.table_name)).toEqual([
      'salon_commission_activations',
      'salon_commission_entries',
      'salon_commission_periods',
    ])

    const columns = await rows<{ column_name: string; is_nullable: string }>(
      "SELECT column_name, is_nullable FROM information_schema.columns" +
        " WHERE table_schema = 'public' AND table_name = 'salon_commission_entries'",
    )
    const byName = new Map(columns.map((row) => [row.column_name, row.is_nullable]))

    expect(byName.get('parent_kind')).toBe('NO')
    expect(byName.get('return_sale_id')).toBe('YES')
    expect(byName.get('return_line_id')).toBe('YES')
    expect(byName.get('pricing_snapshot')).toBe('YES')
    expect(byName.get('parent_id')).toBe('YES')
    expect(byName.get('override_id')).toBe('YES')

    const notNull = [
      'id',
      'tenant_id',
      'kind',
      'user_id',
      'currency',
      'source_tier_month',
      'progress_month',
      'statement_month',
      'seq',
      'event_sale_id',
      'event_line_id',
      'branch_id',
      'source_sale_id',
      'source_line_id',
      'earning_branch_id',
      'item_id',
      'posted_at',
      'posting_zone',
      'pool_zone',
      'business_date',
      'line_ordinal',
      'share_bps',
      'quantity_delta',
      'base_delta',
      'session_delta',
      'commission_amount',
    ]
    const unexpected = notNull.filter((column) => byName.get(column) !== 'NO')
    expect(unexpected).toEqual([])

    const types = await rows<{ column_name: string; numeric_precision: number | null; numeric_scale: number | null }>(
      "SELECT column_name, numeric_precision, numeric_scale FROM information_schema.columns" +
        " WHERE table_schema = 'public' AND table_name = 'salon_commission_entries'" +
        " AND column_name IN ('quantity_delta', 'base_delta', 'commission_amount', 'pre_tax_line_net')",
    )
    expect(
      types.map((row) => [row.column_name, row.numeric_precision, row.numeric_scale]).sort(),
    ).toEqual([
      ['base_delta', 14, 3],
      ['commission_amount', 14, 3],
      ['pre_tax_line_net', 14, 3],
      ['quantity_delta', 12, 3],
    ])

    const periodAmount = await rows<{ numeric_precision: number; numeric_scale: number }>(
      "SELECT numeric_precision, numeric_scale FROM information_schema.columns" +
        " WHERE table_schema = 'public' AND table_name = 'salon_commission_periods'" +
        " AND column_name = 'qualifying_amount'",
    )
    expect(periodAmount).toEqual([{ numeric_precision: 30, numeric_scale: 3 }])
  })

  it('creates the parent keys and the three uniqueness keys of the ledger', async () => {
    const indexes = await rows<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'" +
        " AND indexname IN (" +
        "'sc_line_document_uq', 'sc_return_line_origin_uq', 'sc_line_item_uq', 'sc_return_sale_origin_uq'," +
        " 'sc_version_staff_uq', 'sc_override_staff_item_uq'," +
        " 'sc_earn_once', 'sc_return_once', 'sc_void_once'," +
        " 'sc_by_parent', 'sc_by_source', 'sc_by_event', 'sc_statement', 'sc_event_branch', 'sc_earning_branch')" +
        ' ORDER BY indexname',
    )
    expect(indexes.map((row) => row.indexname)).toEqual([
      'sc_by_event',
      'sc_by_parent',
      'sc_by_source',
      'sc_earn_once',
      'sc_earning_branch',
      'sc_event_branch',
      'sc_line_document_uq',
      'sc_line_item_uq',
      'sc_override_staff_item_uq',
      'sc_return_line_origin_uq',
      'sc_return_once',
      'sc_return_sale_origin_uq',
      'sc_statement',
      'sc_version_staff_uq',
      'sc_void_once',
    ])
  })

  it('names every key of the ledger inside the 63 characters of PostgreSQL', async () => {
    const tooLong = await rows<{ conname: string }>(
      "SELECT conname FROM pg_constraint WHERE conrelid IN (" +
        "'public.salon_commission_entries'::regclass, 'public.salon_commission_periods'::regclass," +
        " 'public.salon_commission_activations'::regclass) AND length(conname) > 63",
    )
    expect(tooLong).toEqual([])
  })

  it('accepts an earn and the linked return, with the generated columns of the reversal', async () => {
    await insertEntry(entryRow({ id: EARN_ID }))

    await insertEntry(
      entryRow({
        id: RETURN_ID,
        kind: 'return',
        seq: 2,
        parent_id: EARN_ID,
        event_sale_id: RETURN_SALE_A3,
        event_line_id: RETURN_LINE_A3,
        branch_id: BRANCH_A3,
        quantity_delta: '-0.300',
        base_delta: '-0.300',
        session_delta: -1,
        commission_amount: '-0.010',
        ...reversalFields(),
      }),
    )

    const stored = await rows<{
      kind: string
      parent_kind: string
      return_sale_id: string | null
      return_line_id: string | null
      source_tier_month: string
      progress_month: string
      statement_month: string
      business_date: string
    }>(
      'SELECT kind, parent_kind, return_sale_id, return_line_id,' +
        ' source_tier_month::text, progress_month::text, statement_month::text, business_date::text' +
        ' FROM public.salon_commission_entries WHERE tenant_id = $1 ORDER BY seq',
      [TENANT_A],
    )

    expect(stored).toHaveLength(2)
    expect(stored[0]).toEqual({
      kind: 'earn',
      parent_kind: 'earn',
      return_sale_id: null,
      return_line_id: null,
      source_tier_month: '2026-11-01',
      progress_month: '2026-11-01',
      statement_month: '2026-12-01',
      business_date: '2026-12-01',
    })
    expect(stored[1]).toEqual({
      kind: 'return',
      parent_kind: 'earn',
      return_sale_id: RETURN_SALE_A3,
      return_line_id: RETURN_LINE_A3,
      source_tier_month: '2026-11-01',
      progress_month: '2026-11-01',
      statement_month: '2026-12-01',
      business_date: '2026-12-01',
    })
  })

  it('refuses a second earn for the same source line and the same person', async () => {
    await expect(
      insertEntry(entryRow({ id: '99999999-9999-4999-8999-999999994510', seq: 3 })),
    ).rejects.toThrow()
  })

  it('refuses a second return for the same event line and the same parent', async () => {
    await expect(
      insertEntry(
        entryRow({
          id: '99999999-9999-4999-8999-999999994511',
          kind: 'return',
          seq: 4,
          parent_id: EARN_ID,
          event_sale_id: RETURN_SALE_A3,
          event_line_id: RETURN_LINE_A3,
          branch_id: BRANCH_A3,
          quantity_delta: '-0.100',
          base_delta: '-0.100',
          session_delta: 0,
          commission_amount: '-0.003',
          ...reversalFields(),
        }),
      ),
    ).rejects.toThrow()
  })

  it('refuses a second void of the same parent', async () => {
    const voidRow = {
      kind: 'void',
      seq: 5,
      parent_id: EARN_ID,
      quantity_delta: '-0.300',
      base_delta: '-0.300',
      session_delta: -1,
      commission_amount: '-0.010',
      ...reversalFields(),
    }
    const voidId = '99999999-9999-4999-8999-999999994512'
    await insertEntry(entryRow({ ...voidRow, id: voidId }))
    await expect(
      insertEntry(entryRow({ ...voidRow, id: '99999999-9999-4999-8999-999999994513' })),
    ).rejects.toThrow()
    await pglite.query('DELETE FROM public.salon_commission_entries WHERE id = $1', [voidId])
  })

  it('refuses a source line of another company, a version of another person and an override of another service', async () => {
    await expect(
      insertEntry(
        entryRow({
          id: '99999999-9999-4999-8999-999999994520',
          seq: 6,
          event_sale_id: SALE_B,
          event_line_id: LINE_B,
          source_sale_id: SALE_B,
          source_line_id: LINE_B,
          branch_id: BRANCH_B1,
          earning_branch_id: BRANCH_B1,
          item_id: ITEM_B,
        }),
      ),
    ).rejects.toThrow()

    await expect(
      insertEntry(entryRow({ id: '99999999-9999-4999-8999-999999994521', seq: 7, version_id: VERSION_B })),
    ).rejects.toThrow()

    await expect(
      insertEntry(
        entryRow({
          id: '99999999-9999-4999-8999-999999994522',
          seq: 8,
          user_id: USER_A2,
          rule_kind: 'PCT',
          version_id: null,
          override_id: OVERRIDE_A,
        }),
      ),
    ).rejects.toThrow()
  })

  it('refuses a reversal whose zone, statement month or progress month leaves its parent', async () => {
    const reversal = {
      kind: 'return',
      parent_id: EARN_ID,
      event_sale_id: RETURN_SALE_A3,
      event_line_id: RETURN_LINE_A3,
      branch_id: BRANCH_A3,
      quantity_delta: '-0.100',
      base_delta: '-0.100',
      session_delta: 0,
      commission_amount: '-0.003',
      ...reversalFields(),
    }

    // The zone of the parent is bound by the key of the parent: a reversal
    // posted in another zone cannot point at the earn of Dubai.
    await expect(
      insertEntry(
        entryRow({
          ...reversal,
          id: '99999999-9999-4999-8999-999999994530',
          seq: 9,
          posting_zone: 'Asia/Kuwait',
          business_date: '2026-11-30',
          statement_month: '2026-11-01',
        }),
      ),
    ).rejects.toThrow()

    // The statement month is the month of the business date of the event (FS1).
    await expect(
      insertEntry(
        entryRow({ ...reversal, id: '99999999-9999-4999-8999-999999994531', seq: 10, statement_month: '2026-11-01' }),
      ),
    ).rejects.toThrow()

    // The progress month is the pool month of the parent (FP1).
    await expect(
      insertEntry(
        entryRow({ ...reversal, id: '99999999-9999-4999-8999-999999994532', seq: 11, progress_month: '2026-12-01' }),
      ),
    ).rejects.toThrow()
  })

  it('refuses an earn whose pool month is not the month of its posting instant in the pool zone', async () => {
    await expect(
      insertEntry(
        entryRow({
          id: '99999999-9999-4999-8999-999999994540',
          seq: 12,
          source_tier_month: '2026-12-01',
          progress_month: '2026-12-01',
        }),
      ),
    ).rejects.toThrow()
  })

  it('refuses an earn without a rule, without a base or without its pricing evidence', async () => {
    await expect(
      insertEntry(entryRow({ id: '99999999-9999-4999-8999-999999994550', seq: 13, rule_kind: null, version_id: null })),
    ).rejects.toThrow()

    await expect(
      insertEntry(entryRow({ id: '99999999-9999-4999-8999-999999994551', seq: 14, pre_tax_line_net: null })),
    ).rejects.toThrow()

    await expect(
      insertEntry(entryRow({ id: '99999999-9999-4999-8999-999999994552', seq: 15, pricing_snapshot: null })),
    ).rejects.toThrow()

    await expect(
      insertEntry(entryRow({ id: '99999999-9999-4999-8999-999999994553', seq: 16, base_delta: '0.400' })),
    ).rejects.toThrow()
  })

  it('refuses an update of an entry, even on the privileged connection', async () => {
    await expect(
      pglite.query(
        "UPDATE public.salon_commission_entries SET commission_amount = '0.020' WHERE id = $1",
        [EARN_ID],
      ),
    ).rejects.toThrow(/immutable/i)
  })

  it('lets the privileged erasure remove an entry, and refuses the delete to the tenant role', async () => {
    await asTenantRole(TENANT_A, '*', async (query) => {
      // A refused statement aborts the transaction it runs in: the denial is
      // kept inside a savepoint so the rest of the transaction stays usable.
      await query('SAVEPOINT tenant_delete')
      await expect(
        query('DELETE FROM public.salon_commission_entries WHERE id = $1', [RETURN_ID]),
      ).rejects.toThrow()
      await query('ROLLBACK TO SAVEPOINT tenant_delete')
    })

    await pglite.query('DELETE FROM public.salon_commission_entries WHERE id = $1', [RETURN_ID])
    const left = await rows<{ id: string }>(
      'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 ORDER BY seq',
      [TENANT_A],
    )
    expect(left.map((row) => row.id)).toEqual([EARN_ID])
  })

  it('keeps the two companies apart, and the branches of one company apart', async () => {
    const own = await asTenantRole(TENANT_A, '*', async (query) => {
      const res = await query('SELECT id, tenant_id FROM public.salon_commission_entries ORDER BY seq')
      return res.rows as Array<{ id: string; tenant_id: string }>
    })
    expect(own).toEqual([{ id: EARN_ID, tenant_id: TENANT_A }])

    const other = await asTenantRole(TENANT_B, '*', async (query) => {
      const res = await query('SELECT id FROM public.salon_commission_entries')
      return res.rows as Array<{ id: string }>
    })
    expect(other).toEqual([])

    // The earn is posted in A1: a person scoped to A3 does not see it.
    const scoped = await asTenantRole(TENANT_A, BRANCH_A3, async (query) => {
      const res = await query('SELECT id FROM public.salon_commission_entries')
      return res.rows as Array<{ id: string }>
    })
    expect(scoped).toEqual([])

    const activation = await asTenantRole(TENANT_A, '*', async (query) => {
      const res = await query('SELECT tenant_id, pool_zone FROM public.salon_commission_activations')
      return res.rows as Array<{ tenant_id: string; pool_zone: string }>
    })
    expect(activation).toEqual([{ tenant_id: TENANT_A, pool_zone: POOL_ZONE }])
  })

  it('gives the tenant role only the privileges the station grants', async () => {
    const privileges = await rows<{ table_name: string; privilege: string; granted: boolean }>(
      "SELECT t.table_name, p.privilege," +
        " has_table_privilege('app_user', format('public.%I', t.table_name), p.privilege) AS granted" +
        " FROM (VALUES ('salon_commission_entries'), ('salon_commission_periods'), ('salon_commission_activations')) AS t(table_name)" +
        " CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('TRIGGER'), ('REFERENCES')) AS p(privilege)",
    )
    const granted = privileges
      .filter((row) => row.granted)
      .map((row) => row.table_name + '.' + row.privilege)
      .sort()
    expect(granted).toEqual([
      'salon_commission_activations.SELECT',
      'salon_commission_entries.INSERT',
      'salon_commission_entries.SELECT',
      'salon_commission_periods.INSERT',
      'salon_commission_periods.SELECT',
    ])

    // The update of a period is limited to the three columns of the balance.
    const columns = await rows<{ column_name: string; granted: boolean }>(
      "SELECT c.column_name," +
        " has_column_privilege('app_user', 'public.salon_commission_periods', c.column_name, 'UPDATE') AS granted" +
        " FROM information_schema.columns c" +
        " WHERE c.table_schema = 'public' AND c.table_name = 'salon_commission_periods'",
    )
    expect(columns.filter((row) => row.granted).map((row) => row.column_name).sort()).toEqual([
      'last_seq',
      'qualifying_amount',
      'sessions',
    ])
  })

  it('refuses an activation record that is not epoch 1 or that carries no writer or zone', async () => {
    await expect(
      pglite.query(
        'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)' +
          " VALUES ($1, 0, now(), 'salon_v1', 'Asia/Kuwait')",
        ['33333333-3333-4333-8333-333333334503'],
      ),
    ).rejects.toThrow()

    await expect(
      pglite.query(
        'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)' +
          " VALUES ($1, 1, now(), '', 'Asia/Kuwait')",
        ['33333333-3333-4333-8333-333333334503'],
      ),
    ).rejects.toThrow()
  })
})
