/** @jest-environment node */

// Station 4.5, step 3: the controlled tenant erasure removes the ledger, the
// accumulators and the activation record of the company, in the order of the
// foreign keys, before the rules, the performers, the sales and the people
// they point at.

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

const TENANT_ID = '11111111-1111-4111-8111-111111114601'
const ACT_ID = 'aaaa1111-1111-4111-8111-111111114601'
const BRANCH_ID = 'bbbb1111-1111-4111-8111-111111114601'
const USER_ID = 'cccc1111-1111-4111-8111-111111114601'
const ITEM_ID = 'dddd1111-1111-4111-8111-111111114601'
const SALE_ID = 'eeee1111-1111-4111-8111-111111114601'
const LINE_ID = 'eeee2222-2222-4222-8222-111111114602'
const PLAN_ID = 'ffff1111-1111-4111-8111-111111114601'
const VERSION_ID = 'ffff2222-2222-4222-8222-111111114602'
const OVERRIDE_ID = 'ffff3333-3333-4333-8333-111111114603'
const EARN_ID = '99999999-9999-4999-8999-999999994601'

const PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
})

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  const params = values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)

  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0]),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

import { cascadeDeleteTenant } from '@/lib/billing/delete-tenant'

describe('cascadeDeleteTenant removes the salon commission ledger of the company', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }
    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    const draftPath = path.join(process.cwd(), 'docs', 'pospay', 'specs', 'salon-4-5-migration.draft.sql')
    for (const piece of fs
      .readFileSync(draftPath, 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)) {
      await pglite.exec(piece)
    }

    testDb = drizzle({ query: runPgliteQuery, release: () => {} } as never, { schema })

    const seed = [
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency) VALUES" +
        " ('" + TENANT_ID + "', 'Gone Salon', 'gone-salon', 'gone@salon45.test', 'salon', 'KWD')",
      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
        " ('" + ACT_ID + "', '" + TENANT_ID + "', 'Salon', 'salon', true)",
      "INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES" +
        " ('" + BRANCH_ID + "', '" + TENANT_ID + "', '" + ACT_ID + "', 'A1', 'A1', 'Asia/Dubai')",
      "INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES" +
        " ('" + USER_ID + "', '" + TENANT_ID + "', 'one@gone.test', 'h', 'One', 'cashier')",
      "INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers) VALUES" +
        " ('" + ITEM_ID + "', '" + TENANT_ID + "', 'Hair Cut', '10.000', '0', 'service', 45, false, false, false)",
      "INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return) VALUES" +
        " ('" + SALE_ID + "', '" + TENANT_ID + "', 'A-1', '" + BRANCH_ID + "', '10.000', '0', '0', '10.000', '10.000', 'completed', false)",
      "INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total) VALUES" +
        " ('" + LINE_ID + "', '" + TENANT_ID + "', '" + SALE_ID + "', '" + ITEM_ID + "', 'Hair Cut', '0.300', '33.333', '10.000')",
      "INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES" +
        " ('" + TENANT_ID + "', '" + LINE_ID + "', '" + USER_ID + "', 10000)",
      "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES" +
        " ('" + PLAN_ID + "', '" + TENANT_ID + "', 'Salon plan', '" + PLAN_BODY + "')",
      "INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan) VALUES" +
        " ('" + VERSION_ID + "', '" + TENANT_ID + "', '" + PLAN_ID + "', '" + USER_ID + "', 1, '2026-01-01', '" + PLAN_BODY + "')",
      "INSERT INTO public.commission_service_overrides (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, effective_from) VALUES" +
        " ('" + OVERRIDE_ID + "', '" + TENANT_ID + "', '" + USER_ID + "', '" + ITEM_ID + "', 'PCT', 1500, '2026-01-01')",
      "INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone) VALUES" +
        " ('" + TENANT_ID + "', 1, '2026-11-01T00:00:00.000Z', 'salon_v1', 'Asia/Kuwait')",
      "INSERT INTO public.salon_commission_periods (tenant_id, user_id, currency, tier_month, qualifying_amount, sessions, last_seq) VALUES" +
        " ('" + TENANT_ID + "', '" + USER_ID + "', 'KWD', '2026-11-01', '0.300', 1, 1)",
      "INSERT INTO public.salon_commission_entries (id, tenant_id, kind, user_id, currency," +
        ' source_tier_month, progress_month, statement_month, seq,' +
        ' event_sale_id, event_line_id, branch_id, source_sale_id, source_line_id, earning_branch_id, item_id,' +
        " posted_at, posting_zone, pool_zone, business_date, line_ordinal, share_bps," +
        " quantity_delta, base_delta, session_delta, commission_amount," +
        " rule_kind, version_id, pre_tax_line_net, allocated_discount, pricing_snapshot) VALUES" +
        " ('" + EARN_ID + "', '" + TENANT_ID + "', 'earn', '" + USER_ID + "', 'KWD'," +
        " '2026-11-01', '2026-11-01', '2026-12-01', 1," +
        " '" + SALE_ID + "', '" + LINE_ID + "', '" + BRANCH_ID + "', '" + SALE_ID + "', '" + LINE_ID + "', '" + BRANCH_ID + "', '" + ITEM_ID + "'," +
        " '2026-11-30T20:30:00.000Z', 'Asia/Dubai', 'Asia/Kuwait', '2026-12-01', 0, 10000," +
        " '0.300', '0.300', 1, '0.010'," +
        " 'FOLLOW_PLAN', '" + VERSION_ID + "', '0.300', '0.000', '{\"algorithm\":\"salon_v1\"}'::jsonb)",
    ]

    for (const statement of seed) {
      await pglite.exec(statement)
    }

    // The storage tracking of migration 0096 re-inserts a tenant_usage row
    // whenever a row of a tracked table is deleted, which fails
    // cascadeDeleteTenant on any database (pre-existing, tracked separately).
    // Only those triggers are switched off, so the foreign keys and the
    // immutability trigger of the ledger stay enforced during the erasure:
    // a delete in the wrong order still fails.
    await pglite.exec(`
      DO $$
      DECLARE
        trigger_row record;
      BEGIN
        FOR trigger_row IN
          SELECT tgrelid::regclass::text AS table_name, tgname
          FROM pg_trigger
          WHERE tgname = 'track_storage'
        LOOP
          EXECUTE format('ALTER TABLE %s DISABLE TRIGGER %I', trigger_row.table_name, trigger_row.tgname);
        END LOOP;
      END $$
    `)
    await cascadeDeleteTenant(TENANT_ID)
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('removes the ledger, the accumulators and the activation record of the company', async () => {
    const counts = await pglite.query<{ table_name: string; rows: number }>(
      "SELECT 'salon_commission_entries' AS table_name, count(*)::int AS rows FROM public.salon_commission_entries" +
        " UNION ALL SELECT 'salon_commission_periods', count(*)::int FROM public.salon_commission_periods" +
        ' UNION ALL SELECT ' + "'salon_commission_activations', count(*)::int FROM public.salon_commission_activations",
    )
    expect(counts.rows).toEqual([
      { table_name: 'salon_commission_entries', rows: 0 },
      { table_name: 'salon_commission_periods', rows: 0 },
      { table_name: 'salon_commission_activations', rows: 0 },
    ])
  })

  it('removes the company itself, with the rules and the sale the ledger pointed at', async () => {
    const left = await pglite.query<{ tenant: number; plan: number; version: number; override: number; sale: number; line: number }>(
      "SELECT (SELECT count(*)::int FROM public.tenants WHERE id = '" + TENANT_ID + "') AS tenant," +
        " (SELECT count(*)::int FROM public.commission_plans WHERE tenant_id = '" + TENANT_ID + "') AS plan," +
        " (SELECT count(*)::int FROM public.commission_plan_versions WHERE tenant_id = '" + TENANT_ID + "') AS version," +
        " (SELECT count(*)::int FROM public.commission_service_overrides WHERE tenant_id = '" + TENANT_ID + "') AS override," +
        " (SELECT count(*)::int FROM public.sales WHERE tenant_id = '" + TENANT_ID + "') AS sale," +
        " (SELECT count(*)::int FROM public.sale_items WHERE tenant_id = '" + TENANT_ID + "') AS line",
    )
    expect(left.rows).toEqual([{ tenant: 0, plan: 0, version: 0, override: 0, sale: 0, line: 0 }])
  })

  it('empties the salon tables that exist when the draft stopped halfway', async () => {
    // A draft that stopped after the ledger and the accumulators leaves the
    // activation table missing. The erasure may not skip the tables that are
    // really there: their rows name the sales, the rules and the people of the
    // company, so leaving them behind breaks the deletion of those rows.
    const seed = [
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency) VALUES" +
        " ('11111111-1111-4111-8111-111111114701', 'Half Salon', 'half-salon', 'half@salon45.test', 'salon', 'KWD')",
      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
        " ('aaaa1111-1111-4111-8111-111111114701', '11111111-1111-4111-8111-111111114701', 'Salon', 'salon', true)",
      "INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES" +
        " ('bbbb1111-1111-4111-8111-111111114701', '11111111-1111-4111-8111-111111114701'," +
        " 'aaaa1111-1111-4111-8111-111111114701', 'B1', 'B1', 'Asia/Dubai')",
      "INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES" +
        " ('cccc1111-1111-4111-8111-111111114701', '11111111-1111-4111-8111-111111114701'," +
        " 'one@half.test', 'h', 'One', 'cashier')",
      "INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers) VALUES" +
        " ('dddd1111-1111-4111-8111-111111114701', '11111111-1111-4111-8111-111111114701'," +
        " 'Hair Cut', '10.000', '0', 'service', 45, false, false, false)",
      "INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return) VALUES" +
        " ('eeee1111-1111-4111-8111-111111114701', '11111111-1111-4111-8111-111111114701', 'B-1'," +
        " 'bbbb1111-1111-4111-8111-111111114701', '10.000', '0', '0', '10.000', '10.000', 'completed', false)",
      "INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total) VALUES" +
        " ('eeee2222-2222-4222-8222-111111114702', '11111111-1111-4111-8111-111111114701'," +
        " 'eeee1111-1111-4111-8111-111111114701', 'dddd1111-1111-4111-8111-111111114701'," +
        " 'Hair Cut', '0.300', '33.333', '10.000')",
      "INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES" +
        " ('11111111-1111-4111-8111-111111114701', 'eeee2222-2222-4222-8222-111111114702'," +
        " 'cccc1111-1111-4111-8111-111111114701', 10000)",
      "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES" +
        " ('ffff1111-1111-4111-8111-111111114701', '11111111-1111-4111-8111-111111114701'," +
        " 'Salon plan', '" + PLAN_BODY + "')",
      "INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan) VALUES" +
        " ('ffff2222-2222-4222-8222-111111114702', '11111111-1111-4111-8111-111111114701'," +
        " 'ffff1111-1111-4111-8111-111111114701', 'cccc1111-1111-4111-8111-111111114701', 1," +
        " '2026-01-01', '" + PLAN_BODY + "')",
      "INSERT INTO public.salon_commission_periods (tenant_id, user_id, currency, tier_month, qualifying_amount, sessions, last_seq) VALUES" +
        " ('11111111-1111-4111-8111-111111114701', 'cccc1111-1111-4111-8111-111111114701'," +
        " 'KWD', '2026-11-01', '0.300', 1, 1)",
      "INSERT INTO public.salon_commission_entries (id, tenant_id, kind, user_id, currency," +
        ' source_tier_month, progress_month, statement_month, seq,' +
        ' event_sale_id, event_line_id, branch_id, source_sale_id, source_line_id, earning_branch_id, item_id,' +
        " posted_at, posting_zone, pool_zone, business_date, line_ordinal, share_bps," +
        " quantity_delta, base_delta, session_delta, commission_amount," +
        " rule_kind, version_id, pre_tax_line_net, allocated_discount, pricing_snapshot) VALUES" +
        " ('99999999-9999-4999-8999-999999994701', '11111111-1111-4111-8111-111111114701', 'earn'," +
        " 'cccc1111-1111-4111-8111-111111114701', 'KWD'," +
        " '2026-11-01', '2026-11-01', '2026-12-01', 1," +
        " 'eeee1111-1111-4111-8111-111111114701', 'eeee2222-2222-4222-8222-111111114702'," +
        " 'bbbb1111-1111-4111-8111-111111114701', 'eeee1111-1111-4111-8111-111111114701'," +
        " 'eeee2222-2222-4222-8222-111111114702', 'bbbb1111-1111-4111-8111-111111114701'," +
        " 'dddd1111-1111-4111-8111-111111114701'," +
        " '2026-11-30T20:30:00.000Z', 'Asia/Dubai', 'Asia/Kuwait', '2026-12-01', 0, 10000," +
        " '0.300', '0.300', 1, '0.010'," +
        " 'FOLLOW_PLAN', 'ffff2222-2222-4222-8222-111111114702', '0.300', '0.000'," +
        " '{\"algorithm\":\"salon_v1\"}'::jsonb)",
    ]

    for (const statement of seed) {
      await pglite.exec(statement)
    }

    // The draft stopped before the activation table: it is the state of a
    // database that ran the first half of the file only.
    await pglite.exec('DROP TABLE public.salon_commission_activations')

    await cascadeDeleteTenant('11111111-1111-4111-8111-111111114701')

    const counts = await pglite.query<{ table_name: string; rows: number }>(
      "SELECT 'salon_commission_entries' AS table_name, count(*)::int AS rows FROM public.salon_commission_entries" +
        " UNION ALL SELECT 'salon_commission_periods', count(*)::int FROM public.salon_commission_periods" +
        " UNION ALL SELECT 'tenants', count(*)::int FROM public.tenants" +
        " WHERE id = '11111111-1111-4111-8111-111111114701'",
    )
    expect(counts.rows).toEqual([
      { table_name: 'salon_commission_entries', rows: 0 },
      { table_name: 'salon_commission_periods', rows: 0 },
      { table_name: 'tenants', rows: 0 },
    ])
  })
})
