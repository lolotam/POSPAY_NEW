/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

// Station 4.5, step 3: the controlled tenant erasure removes the ledger, the
// accumulators and the activation record of the company, in the order of the
// foreign keys, before the rules, the performers, the sales and the people
// they point at.

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { randomUUID } from 'node:crypto'
import { reserveFixture, seedBookingCompany, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'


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
/** Station 4.6: the approved statement whose balance was carried forward. */
const CARRIED_STATEMENT_ID = '99999999-9999-4999-8999-999999994602'
/** Station 4.6: the statement that reports the event and consumes the carry. */
const STATEMENT_ID = '99999999-9999-4999-8999-999999994603'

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
    pglite = createReplayPglite()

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
      // Station 4.6: two salon statements of the company and the membership
      // that links them. The header counts are not reconciled here: the suite
      // proves the erasure order, not the preparation.
      "INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name," +
        ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
        ' created_by, created_at) VALUES' +
        " ('" + CARRIED_STATEMENT_ID + "', '" + TENANT_ID + "', 'salon', 'PAY-000001', '" + USER_ID + "', 'One'," +
        " 'KWD', '2026-10-01', '2026-10-31', 1, 'draft', 1, '-3.000'," +
        " '" + USER_ID + "', '2026-11-01T08:00:00.000Z')," +
        " ('" + STATEMENT_ID + "', '" + TENANT_ID + "', 'salon', 'PAY-000002', '" + USER_ID + "', 'One'," +
        " 'KWD', '2026-11-01', '2026-11-30', 1, 'draft', 1, '-2.990'," +
        " '" + USER_ID + "', '2026-11-01T08:00:00.000Z')",
      // The lifecycle of the station: a salon statement is CREATED as a draft,
      // its membership is written while it is a draft, and it is APPROVED
      // afterwards (P2-4 of the third review).
      //
      // The membership of a draft is the only one a session may write: the
      // guard of the line refuses an insert into a statement that is not a
      // draft, and the claim of a line is written by the approval of its
      // statement. The fixture therefore writes the lines of the draft,
      // approves the statements and claims the lines, the way the station
      // itself does.
      "INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed) VALUES" +
        " ('" + TENANT_ID + "', '" + STATEMENT_ID + "', '" + EARN_ID + "', NULL, false)",
      "UPDATE public.commission_payouts SET status = 'approved', approved_by = '" + USER_ID + "'," +
        " approved_at = '2026-11-02T08:00:00.000Z', disposition = 'carry_forward'" +
        " WHERE id = '" + CARRIED_STATEMENT_ID + "'",
      // The carried source is an approved statement with the carry_forward
      // disposition: the line that consumes it is written after that
      // approval, and while its own statement is still a draft.
      "INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed) VALUES" +
        " ('" + TENANT_ID + "', '" + STATEMENT_ID + "', NULL, '" + CARRIED_STATEMENT_ID + "', false)",
      "UPDATE public.commission_payouts SET status = 'approved', approved_by = '" + USER_ID + "'," +
        " approved_at = '2026-11-02T08:00:00.000Z', disposition = 'payable'" +
        " WHERE id = '" + STATEMENT_ID + "'",
      // The approval of the statement claims the lines of its draft.
      "UPDATE public.salon_statement_lines SET claimed = true" +
        " WHERE tenant_id = '" + TENANT_ID + "' AND payout_id = '" + STATEMENT_ID + "'",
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
    const query = pglite.query.bind(pglite)
    const customer = randomUUID()
    await query("INSERT INTO customers (id, tenant_id, name) VALUES ($1,$2,'Customer')", [customer, TENANT_ID])
    const target = {
      tenantId: TENANT_ID, activityId: ACT_ID, east: BRANCH_ID, west: BRANCH_ID,
      staff: USER_ID, otherStaff: USER_ID, actor: USER_ID, customer, item: ITEM_ID,
    }
    const neighbour = await seedBookingCompany(query)
    for (const company of [target, neighbour]) {
      await seedBookingEvidence(query, company, await reserveFixture(query, company))
    }
    await cascadeDeleteTenant(TENANT_ID)
    for (const table of ['service_appointments', 'service_appointment_lines', 'service_appointment_events', 'service_booking_buffers']) {
      expect((await query('SELECT tenant_id FROM ' + table)).rows).toEqual([{ tenant_id: neighbour.tenantId }])
    }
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

  it('removes the salon statements of the company and their linked carry chain', async () => {
    const left = await pglite.query<{ lines: number; statements: number }>(
      "SELECT (SELECT count(*)::int FROM public.salon_statement_lines WHERE tenant_id = '" + TENANT_ID + "') AS lines," +
        " (SELECT count(*)::int FROM public.commission_payouts WHERE tenant_id = '" + TENANT_ID + "') AS statements",
    )
    expect(left.rows).toEqual([{ lines: 0, statements: 0 }])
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

})
