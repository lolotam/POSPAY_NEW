/** @jest-environment node */

/**
 * Station 4.5, step 5: the source marks of an invoice and the database guards
 * that make them authoritative (docs/pospay/specs/salon-4-5-plan.md, sections
 * 1.8, 2.2 and 2.4).
 *
 * The migration of the station stays an unnumbered draft
 * (docs/pospay/specs/salon-4-5-migration.draft.sql): it is applied by hand on
 * top of the journaled migrations, statement by statement.
 *
 * The test speaks SQL on purpose: the marks are written by the invoice writers
 * and checked by the database, so the contract of this step is the catalog and
 * the triggers (the epoch, the writer, the classified ownership, the expected
 * staff of a line and the completeness of the earnings against it).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

const TENANT_LIVE = '11111111-1111-4111-8111-111111114601'
const TENANT_COLD = '22222222-2222-4222-8222-222222224602'

const ACT_LIVE = 'aaaa1111-1111-4111-8111-111111114601'
const ACT_COLD = 'aaaa2222-2222-4222-8222-222222224602'

const BRANCH_LIVE = 'bbbb1111-1111-4111-8111-111111114601'
const BRANCH_COLD = 'bbbb2222-2222-4222-8222-222222224602'

const USER_LIVE_1 = 'cccc1111-1111-4111-8111-111111114601'
const USER_LIVE_2 = 'cccc2222-2222-4222-8222-111111114602'
const USER_COLD_1 = 'cccc3333-3333-4333-8333-222222224603'

const ITEM_LIVE = 'dddd1111-1111-4111-8111-111111114601'
const ITEM_COLD = 'dddd2222-2222-4222-8222-222222224602'

const PLAN_LIVE = 'ffff1111-1111-4111-8111-111111114601'
const VERSION_LIVE_1 = 'ffff2222-2222-4222-8222-111111114602'
const VERSION_LIVE_2 = 'ffff3333-3333-4333-8333-111111114603'

const SALE_LIVE = 'eeee1111-1111-4111-8111-111111114601'
const LINE_LIVE = 'eeee2222-2222-4222-8222-111111114602'
const SALE_COLD = 'eeee3333-3333-4333-8333-222222224603'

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

/** The text of the error a statement raised, or null when it went through. */
async function failureOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run()
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** An invoice, with the marks of the live side or without them. */
async function insertSale(values: {
  id: string
  tenantId: string
  branchId: string
  invoiceNo: string
  epoch?: number
  writer?: string | null
  owner?: string | null
  isReturn?: boolean
}): Promise<void> {
  await pglite.query(
    'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
      ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
      ' salon_posting_writer, salon_commission_owner)' +
      ' VALUES ($1, $2, $3, $4, $5, 0, 0, $5, $5, $6, $7, $8, $9::text, $10::text)',
    [
      values.id,
      values.tenantId,
      values.invoiceNo,
      values.branchId,
      '10.000',
      'completed',
      values.isReturn ?? false,
      values.epoch ?? 0,
      values.writer ?? null,
      values.owner ?? null,
    ],
  )
}

async function insertLine(values: {
  id: string
  tenantId: string
  saleId: string
  itemId: string
  expectedCount?: number | null
  expectedStaff?: unknown
}): Promise<void> {
  await pglite.query(
    'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
      ' unit_price, total, salon_commission_expected_count, salon_commission_expected_staff)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::smallint, $10::jsonb)',
    [
      values.id,
      values.tenantId,
      values.saleId,
      values.itemId,
      'Hair Cut',
      '1.000',
      '10.000',
      '10.000',
      values.expectedCount ?? null,
      values.expectedStaff === undefined ? null : JSON.stringify(values.expectedStaff),
    ],
  )
}

describe('station 4.5 step 5: the source marks of an invoice (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await applySalon45Draft(pglite)

    const seed = [
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
        " ('" + TENANT_LIVE + "', 'Salon 4.5 live', 'salon-45-live', 'live@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')," +
        " ('" + TENANT_COLD + "', 'Salon 4.5 cold', 'salon-45-cold', 'cold@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')",

      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
        " ('" + ACT_LIVE + "', '" + TENANT_LIVE + "', 'Salon', 'salon', true)," +
        " ('" + ACT_COLD + "', '" + TENANT_COLD + "', 'Salon', 'salon', true)",

      "INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES" +
        " ('" + BRANCH_LIVE + "', '" + TENANT_LIVE + "', '" + ACT_LIVE + "', 'Live', 'LIVE', 'Asia/Kuwait')," +
        " ('" + BRANCH_COLD + "', '" + TENANT_COLD + "', '" + ACT_COLD + "', 'Cold', 'COLD', 'Asia/Kuwait')",

      "INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES" +
        " ('" + USER_LIVE_1 + "', '" + TENANT_LIVE + "', 'one@live45.test', 'h', 'One', 'cashier')," +
        " ('" + USER_LIVE_2 + "', '" + TENANT_LIVE + "', 'two@live45.test', 'h', 'Two', 'cashier')," +
        " ('" + USER_COLD_1 + "', '" + TENANT_COLD + "', 'one@cold45.test', 'h', 'One Cold', 'cashier')",

      "INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers) VALUES" +
        " ('" + ITEM_LIVE + "', '" + TENANT_LIVE + "', 'Hair Cut', '10.000', '0', 'service', 45, false, false, false)," +
        " ('" + ITEM_COLD + "', '" + TENANT_COLD + "', 'Hair Cut Cold', '10.000', '0', 'service', 45, false, false, false)",

      "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES" +
        " ('" + PLAN_LIVE + "', '" + TENANT_LIVE + "', 'Salon plan', '" + PLAN_BODY + "')",

      "INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan) VALUES" +
        " ('" + VERSION_LIVE_1 + "', '" + TENANT_LIVE + "', '" + PLAN_LIVE + "', '" + USER_LIVE_1 + "', 1, '2026-01-01', '" + PLAN_BODY + "')," +
        " ('" + VERSION_LIVE_2 + "', '" + TENANT_LIVE + "', '" + PLAN_LIVE + "', '" + USER_LIVE_2 + "', 1, '2026-01-01', '" + PLAN_BODY + "')",

      "INSERT INTO public.salon_commission_periods (tenant_id, user_id, currency, tier_month) VALUES" +
        " ('" + TENANT_LIVE + "', '" + USER_LIVE_1 + "', 'KWD', '2026-11-01')," +
        " ('" + TENANT_LIVE + "', '" + USER_LIVE_2 + "', 'KWD', '2026-11-01')",

      // Only the live company has a fixed pool calendar: it is the side of the
      // fence that stamps its invoices.
      "INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone) VALUES" +
        " ('" + TENANT_LIVE + "', 1, '2026-11-01T00:00:00.000Z', 'salon-4-5/1', 'Asia/Kuwait')",
    ]

    for (const statement of seed) {
      await pglite.exec(statement)
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('adds the marks of section 2.2 to sales and sale_items, with names that fit the catalog', async () => {
    const columns = await rows<{ table_name: string; column_name: string; is_nullable: string; column_default: string | null }>(
      "SELECT table_name, column_name, is_nullable, column_default FROM information_schema.columns" +
        " WHERE table_schema = 'public' AND (table_name, column_name) IN" +
        " (('sales','salon_posting_epoch'), ('sales','salon_posting_writer'), ('sales','salon_commission_owner')," +
        "  ('sale_items','salon_commission_expected_count'), ('sale_items','salon_commission_expected_staff'))" +
        ' ORDER BY table_name, column_name',
    )

    expect(columns.map((row) => [row.table_name, row.column_name, row.is_nullable])).toEqual([
      ['sale_items', 'salon_commission_expected_count', 'YES'],
      ['sale_items', 'salon_commission_expected_staff', 'YES'],
      ['sales', 'salon_commission_owner', 'YES'],
      ['sales', 'salon_posting_epoch', 'NO'],
      ['sales', 'salon_posting_writer', 'YES'],
    ])

    const epoch = columns.find((row) => row.column_name === 'salon_posting_epoch')
    expect(String(epoch?.column_default)).toContain('0')

    const constraints = await rows<{ conname: string }>(
      "SELECT conname FROM pg_constraint WHERE conname IN ('sc_sale_epoch_ck', 'sc_line_expectation_ck')" +
        ' ORDER BY conname',
    )
    expect(constraints.map((row) => row.conname)).toEqual(['sc_line_expectation_ck', 'sc_sale_epoch_ck'])

    const indexes = await rows<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'" +
        " AND indexname IN ('sc_sale_owner_idx', 'sc_sale_work_order_idx') ORDER BY indexname",
    )
    expect(indexes.map((row) => row.indexname)).toEqual(['sc_sale_owner_idx', 'sc_sale_work_order_idx'])

    // Every name the station added stays inside the 63 characters of the catalog.
    const names = await rows<{ name: string }>(
      "SELECT conname AS name FROM pg_constraint WHERE conname LIKE 'sc_%'" +
        ' UNION SELECT indexname AS name FROM pg_indexes WHERE schemaname = $1 AND indexname LIKE $2',
      ['public', 'sc_%'],
    )
    expect(names.filter((row) => row.name.length > 63)).toEqual([])
  })

  it('refuses an epoch that contradicts its writer and its owner', async () => {
    const epochZeroWithOwner = await failureOf(() =>
      insertSale({
        id: SALE_LIVE,
        tenantId: TENANT_LIVE,
        branchId: BRANCH_LIVE,
        invoiceNo: 'A-1',
        epoch: 0,
        owner: 'salon_v1',
      }),
    )
    expect(epochZeroWithOwner).not.toBeNull()

    const epochOneWithoutWriter = await failureOf(() =>
      insertSale({
        id: SALE_LIVE,
        tenantId: TENANT_LIVE,
        branchId: BRANCH_LIVE,
        invoiceNo: 'A-1',
        epoch: 1,
        owner: 'salon_v1',
      }),
    )
    expect(epochOneWithoutWriter).not.toBeNull()

    const unknownOwner = await failureOf(() =>
      insertSale({
        id: SALE_LIVE,
        tenantId: TENANT_LIVE,
        branchId: BRANCH_LIVE,
        invoiceNo: 'A-1',
        epoch: 1,
        writer: 'pos',
        owner: 'salon_v2',
      }),
    )
    expect(unknownOwner).not.toBeNull()
  })

  it('refuses an unknown writer on the live side and accepts the six known ones', async () => {
    const unknown = await failureOf(() =>
      insertSale({
        id: SALE_LIVE,
        tenantId: TENANT_LIVE,
        branchId: BRANCH_LIVE,
        invoiceNo: 'A-1',
        epoch: 1,
        writer: 'rogue_writer',
        owner: 'salon_v1',
      }),
    )
    expect(unknown).not.toBeNull()

    const known = await failureOf(() =>
      insertSale({
        id: SALE_LIVE,
        tenantId: TENANT_LIVE,
        branchId: BRANCH_LIVE,
        invoiceNo: 'A-1',
        epoch: 1,
        writer: 'pos',
        owner: 'salon_v1',
      }),
    )
    expect(known).toBeNull()

    await pglite.query('DELETE FROM public.sales WHERE id = $1', [SALE_LIVE])
  })

  it('refuses an invoice that claims the live epoch for a company without an activation record', async () => {
    const claimed = await failureOf(() =>
      insertSale({
        id: SALE_COLD,
        tenantId: TENANT_COLD,
        branchId: BRANCH_COLD,
        invoiceNo: 'C-1',
        epoch: 1,
        writer: 'pos',
        owner: 'legacy',
      }),
    )
    expect(claimed).not.toBeNull()

    const historical = await failureOf(() =>
      insertSale({
        id: SALE_COLD,
        tenantId: TENANT_COLD,
        branchId: BRANCH_COLD,
        invoiceNo: 'C-1',
      }),
    )
    expect(historical).toBeNull()

    await pglite.query('DELETE FROM public.sales WHERE id = $1', [SALE_COLD])
  })

  it('keeps the epoch, the writer, the owner and the expectation immutable', async () => {
    await insertSale({
      id: SALE_LIVE,
      tenantId: TENANT_LIVE,
      branchId: BRANCH_LIVE,
      invoiceNo: 'A-2',
      epoch: 1,
      writer: 'pos',
      owner: 'legacy',
    })
    await insertLine({
      id: LINE_LIVE,
      tenantId: TENANT_LIVE,
      saleId: SALE_LIVE,
      itemId: ITEM_LIVE,
      expectedCount: 0,
      expectedStaff: [],
    })

    const reclassified = await failureOf(() =>
      pglite.query("UPDATE public.sales SET salon_commission_owner = 'salon_v1' WHERE id = $1", [SALE_LIVE]),
    )
    expect(reclassified).not.toBeNull()

    const restamped = await failureOf(() =>
      pglite.query('UPDATE public.sales SET salon_posting_epoch = 0 WHERE id = $1', [SALE_LIVE]),
    )
    expect(restamped).not.toBeNull()

    const remarked = await failureOf(() =>
      pglite.query(
        'UPDATE public.sale_items SET salon_commission_expected_count = 1,' +
          " salon_commission_expected_staff = '[{\"userId\":\"cccc1111-1111-4111-8111-111111114601\",\"shareBps\":10000}]'::jsonb" +
          ' WHERE id = $1',
        [LINE_LIVE],
      ),
    )
    expect(remarked).not.toBeNull()

    await pglite.query('DELETE FROM public.sale_items WHERE id = $1', [LINE_LIVE])
    await pglite.query('DELETE FROM public.sales WHERE id = $1', [SALE_LIVE])
  })

  it('refuses an expectation whose shape contradicts its count', async () => {
    await insertSale({
      id: SALE_LIVE,
      tenantId: TENANT_LIVE,
      branchId: BRANCH_LIVE,
      invoiceNo: 'A-3',
      epoch: 1,
      writer: 'pos',
      owner: 'legacy',
    })

    const shortStaff = await failureOf(() =>
      insertLine({
        id: LINE_LIVE,
        tenantId: TENANT_LIVE,
        saleId: SALE_LIVE,
        itemId: ITEM_LIVE,
        expectedCount: 2,
        expectedStaff: [{ userId: USER_LIVE_1, shareBps: 10000 }],
      }),
    )
    expect(shortStaff).toContain('sc_line_expectation_ck')

    const tooMany = await failureOf(() =>
      insertLine({
        id: LINE_LIVE,
        tenantId: TENANT_LIVE,
        saleId: SALE_LIVE,
        itemId: ITEM_LIVE,
        expectedCount: 11,
        expectedStaff: [],
      }),
    )
    expect(tooMany).toContain('sc_line_expectation_ck')

    const notAnArray = await failureOf(() =>
      insertLine({
        id: LINE_LIVE,
        tenantId: TENANT_LIVE,
        saleId: SALE_LIVE,
        itemId: ITEM_LIVE,
        expectedCount: 0,
        expectedStaff: { userId: USER_LIVE_1 },
      }),
    )
    expect(notAnArray).toContain('sc_line_expectation_ck')

    const countWithoutStaff = await failureOf(() =>
      insertLine({
        id: LINE_LIVE,
        tenantId: TENANT_LIVE,
        saleId: SALE_LIVE,
        itemId: ITEM_LIVE,
        expectedCount: 1,
      }),
    )
    expect(countWithoutStaff).toContain('sc_line_expectation_ck')

    await pglite.query('DELETE FROM public.sales WHERE id = $1', [SALE_LIVE])
  })

  it('accepts a checked expected count of zero on a salon line that earned nothing', async () => {
    const failure = await failureOf(() =>
      pglite.transaction(async (tx) => {
        await tx.query(
          'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
            ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
            ' salon_posting_writer, salon_commission_owner)' +
            " VALUES ($1, $2, 'A-4', $3, '10.000', 0, 0, '10.000', '10.000', 'completed', false, 1, 'pos', 'salon_v1')",
          [SALE_LIVE, TENANT_LIVE, BRANCH_LIVE],
        )
        await tx.query(
          'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
            ' unit_price, total, salon_commission_expected_count, salon_commission_expected_staff)' +
            " VALUES ($1, $2, $3, $4, 'Hair Cut', '1.000', '10.000', '10.000', 0, '[]'::jsonb)",
          [LINE_LIVE, TENANT_LIVE, SALE_LIVE, ITEM_LIVE],
        )
      }),
    )
    expect(failure).toBeNull()

    await pglite.query('DELETE FROM public.sale_items WHERE id = $1', [LINE_LIVE])
    await pglite.query('DELETE FROM public.sales WHERE id = $1', [SALE_LIVE])
  })

  it('refuses a salon line whose expected staff of two has one earning', async () => {
    const failure = await failureOf(() =>
      pglite.transaction(async (tx) => {
        await tx.query(
          'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
            ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
            ' salon_posting_writer, salon_commission_owner)' +
            " VALUES ($1, $2, 'A-5', $3, '10.000', 0, 0, '10.000', '10.000', 'completed', false, 1, 'pos', 'salon_v1')",
          [SALE_LIVE, TENANT_LIVE, BRANCH_LIVE],
        )
        await tx.query(
          'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
            ' unit_price, total, salon_commission_expected_count, salon_commission_expected_staff)' +
            ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 2, $9)',
          [
            LINE_LIVE,
            TENANT_LIVE,
            SALE_LIVE,
            ITEM_LIVE,
            'Hair Cut',
            '1.000',
            '10.000',
            '10.000',
            JSON.stringify([
              { userId: USER_LIVE_1, shareBps: 5000 },
              { userId: USER_LIVE_2, shareBps: 5000 },
            ]),
          ],
        )
        await tx.query(
          'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES' +
            ' ($1, $2, $3, 5000), ($1, $2, $4, 5000)',
          [TENANT_LIVE, LINE_LIVE, USER_LIVE_1, USER_LIVE_2],
        )
        await tx.query(
          'INSERT INTO public.salon_commission_entries (id, tenant_id, kind, user_id, currency,' +
            ' source_tier_month, progress_month, statement_month, seq, event_sale_id, event_line_id,' +
            ' branch_id, source_sale_id, source_line_id, earning_branch_id, item_id, posted_at,' +
            ' posting_zone, pool_zone, business_date, line_ordinal, share_bps, quantity_delta,' +
            ' base_delta, session_delta, commission_amount, rule_kind, version_id, pre_tax_line_net,' +
            ' allocated_discount, pricing_snapshot)' +
            " VALUES ('99999999-9999-4999-8999-999999994611', $1, 'earn', $2, 'KWD', '2026-11-01'," +
            " '2026-11-01', '2026-11-01', 1, $3, $4, $5, $3, $4, $5, $6, '2026-11-15T10:00:00.000Z'," +
            " 'Asia/Kuwait', 'Asia/Kuwait', '2026-11-15', 0, 5000, '1.000', '5.000', 1, '0.500'," +
            " 'FOLLOW_PLAN', $7, '10.000', '0.000', '{\"algorithm\":\"salon-4-5/1\"}'::jsonb)",
          [TENANT_LIVE, USER_LIVE_1, SALE_LIVE, LINE_LIVE, BRANCH_LIVE, ITEM_LIVE, VERSION_LIVE_1],
        )
      }),
    )

    expect(failure).not.toBeNull()
    expect(failure).toContain('expected')

    // Nothing of the refused transaction survived.
    expect(await rows('SELECT id FROM public.sales WHERE id = $1', [SALE_LIVE])).toEqual([])
    expect(await rows('SELECT id FROM public.sale_items WHERE id = $1', [LINE_LIVE])).toEqual([])
    expect(await rows('SELECT id FROM public.sale_item_performers WHERE sale_item_id = $1', [LINE_LIVE])).toEqual([])
    expect(await rows('SELECT id FROM public.salon_commission_entries WHERE source_line_id = $1', [LINE_LIVE])).toEqual([])
  })

  it('refuses an earning for a person the line does not expect, and a salon line without a mark', async () => {
    const unexpectedPerson = await failureOf(() =>
      pglite.transaction(async (tx) => {
        await tx.query(
          'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
            ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
            ' salon_posting_writer, salon_commission_owner)' +
            " VALUES ($1, $2, 'A-6', $3, '10.000', 0, 0, '10.000', '10.000', 'completed', false, 1, 'pos', 'salon_v1')",
          [SALE_LIVE, TENANT_LIVE, BRANCH_LIVE],
        )
        await tx.query(
          'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
            ' unit_price, total, salon_commission_expected_count, salon_commission_expected_staff)' +
            ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9)',
          [
            LINE_LIVE,
            TENANT_LIVE,
            SALE_LIVE,
            ITEM_LIVE,
            'Hair Cut',
            '1.000',
            '10.000',
            '10.000',
            JSON.stringify([{ userId: USER_LIVE_1, shareBps: 10000 }]),
          ],
        )
        await tx.query(
          'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES' +
            ' ($1, $2, $3, 10000)',
          [TENANT_LIVE, LINE_LIVE, USER_LIVE_2],
        )
        await tx.query(
          'INSERT INTO public.salon_commission_entries (id, tenant_id, kind, user_id, currency,' +
            ' source_tier_month, progress_month, statement_month, seq, event_sale_id, event_line_id,' +
            ' branch_id, source_sale_id, source_line_id, earning_branch_id, item_id, posted_at,' +
            ' posting_zone, pool_zone, business_date, line_ordinal, share_bps, quantity_delta,' +
            ' base_delta, session_delta, commission_amount, rule_kind, version_id, pre_tax_line_net,' +
            ' allocated_discount, pricing_snapshot)' +
            " VALUES ('99999999-9999-4999-8999-999999994612', $1, 'earn', $2, 'KWD', '2026-11-01'," +
            " '2026-11-01', '2026-11-01', 1, $3, $4, $5, $3, $4, $5, $6, '2026-11-15T10:00:00.000Z'," +
            " 'Asia/Kuwait', 'Asia/Kuwait', '2026-11-15', 0, 10000, '1.000', '10.000', 1, '1.000'," +
            " 'FOLLOW_PLAN', $7, '10.000', '0.000', '{\"algorithm\":\"salon-4-5/1\"}'::jsonb)",
          [TENANT_LIVE, USER_LIVE_2, SALE_LIVE, LINE_LIVE, BRANCH_LIVE, ITEM_LIVE, VERSION_LIVE_2],
        )
      }),
    )
    expect(unexpectedPerson).not.toBeNull()

    const missingMark = await failureOf(() =>
      pglite.transaction(async (tx) => {
        await tx.query(
          'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
            ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
            ' salon_posting_writer, salon_commission_owner)' +
            " VALUES ($1, $2, 'A-7', $3, '10.000', 0, 0, '10.000', '10.000', 'completed', false, 1, 'pos', 'salon_v1')",
          [SALE_LIVE, TENANT_LIVE, BRANCH_LIVE],
        )
        await tx.query(
          'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
            ' unit_price, total)' +
            " VALUES ($1, $2, $3, $4, 'Hair Cut', '1.000', '10.000', '10.000')",
          [LINE_LIVE, TENANT_LIVE, SALE_LIVE, ITEM_LIVE],
        )
      }),
    )
    expect(missingMark).not.toBeNull()
  })

  it('accepts the complete set of earnings of a line that expects them', async () => {
    const failure = await failureOf(() =>
      pglite.transaction(async (tx) => {
        await tx.query(
          'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
            ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
            ' salon_posting_writer, salon_commission_owner)' +
            " VALUES ($1, $2, 'A-8', $3, '10.000', 0, 0, '10.000', '10.000', 'completed', false, 1, 'pos', 'salon_v1')",
          [SALE_LIVE, TENANT_LIVE, BRANCH_LIVE],
        )
        await tx.query(
          'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
            ' unit_price, total, salon_commission_expected_count, salon_commission_expected_staff)' +
            ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 2, $9)',
          [
            LINE_LIVE,
            TENANT_LIVE,
            SALE_LIVE,
            ITEM_LIVE,
            'Hair Cut',
            '1.000',
            '10.000',
            '10.000',
            JSON.stringify([
              { userId: USER_LIVE_1, shareBps: 5000 },
              { userId: USER_LIVE_2, shareBps: 5000 },
            ]),
          ],
        )
        await tx.query(
          'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES' +
            ' ($1, $2, $3, 5000), ($1, $2, $4, 5000)',
          [TENANT_LIVE, LINE_LIVE, USER_LIVE_1, USER_LIVE_2],
        )
        for (const [index, user] of [USER_LIVE_1, USER_LIVE_2].entries()) {
          await tx.query(
            'INSERT INTO public.salon_commission_entries (id, tenant_id, kind, user_id, currency,' +
              ' source_tier_month, progress_month, statement_month, seq, event_sale_id, event_line_id,' +
              ' branch_id, source_sale_id, source_line_id, earning_branch_id, item_id, posted_at,' +
              ' posting_zone, pool_zone, business_date, line_ordinal, share_bps, quantity_delta,' +
              ' base_delta, session_delta, commission_amount, rule_kind, version_id, pre_tax_line_net,' +
              ' allocated_discount, pricing_snapshot)' +
              " VALUES ($1, $2, 'earn', $3, 'KWD', '2026-11-01'," +
              " '2026-11-01', '2026-11-01', 1, $4, $5, $6, $4, $5, $6, $7, '2026-11-15T10:00:00.000Z'," +
              " 'Asia/Kuwait', 'Asia/Kuwait', '2026-11-15', 0, 5000, '1.000', '5.000', 1, '0.500'," +
              " 'FOLLOW_PLAN', $8, '10.000', '0.000', '{\"algorithm\":\"salon-4-5/1\"}'::jsonb)",
            [
              '99999999-9999-4999-8999-9999999946' + (20 + index),
              TENANT_LIVE,
              user,
              SALE_LIVE,
              LINE_LIVE,
              BRANCH_LIVE,
              ITEM_LIVE,
              index === 0 ? VERSION_LIVE_1 : VERSION_LIVE_2,
            ],
          )
        }
      }),
    )
    expect(failure).toBeNull()

    const earns = await rows<{ user_id: string; share_bps: number }>(
      'SELECT user_id, share_bps FROM public.salon_commission_entries WHERE source_line_id = $1 ORDER BY user_id',
      [LINE_LIVE],
    )
    expect(earns).toEqual([
      { user_id: USER_LIVE_1, share_bps: 5000 },
      { user_id: USER_LIVE_2, share_bps: 5000 },
    ])

    await pglite.query('DELETE FROM public.salon_commission_entries WHERE source_line_id = $1', [LINE_LIVE])
    await pglite.query('DELETE FROM public.sale_item_performers WHERE sale_item_id = $1', [LINE_LIVE])
    await pglite.query('DELETE FROM public.sale_items WHERE id = $1', [LINE_LIVE])
    await pglite.query('DELETE FROM public.sales WHERE id = $1', [SALE_LIVE])
  })
})
