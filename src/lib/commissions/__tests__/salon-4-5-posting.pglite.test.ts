/** @jest-environment node */

/**
 * Station 4.5, step 4: the selection of the live rules and the posting of the
 * earnings (docs/pospay/specs/salon-4-5-plan.md, sections 1.2, 1.3 and 1.5).
 *
 * The migration of the station is drizzle/0158_salon_automatic_commission.sql,
 * applied with the journaled migrations.
 *
 * The test speaks to the writer the way the sale route of step 5 will: it hands
 * over a caller-owned tenant transaction, the sale it just inserted and the
 * priced facts of its lines, and it reads the ledger back afterwards.
 */

import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { computePeriod, parseMoney } from '@/lib/commissions/engine'
import type {
  CommissionPeriodInput,
  CommissionPlan,
  CommissionPlanVersion,
  PeriodCommissionLine,
} from '@/lib/commissions/engine'
import { toEngineCommissionPlan } from '@/lib/commissions/engine/plan-wire'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
import {
  SALON_RULE_LOCK_NAMESPACE,
  __setOperationClockSourceForTests,
} from '@/lib/commissions/posting-rules'
import { SalonPostingError, postSalonCommission } from '@/lib/commissions/posting'
import type {
  SalonPostedEntry,
  SalonPostingRequest,
  SalonPostingResult,
} from '@/lib/commissions/posting'

const TENANT = '11111111-1111-4111-8111-111111114601'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114601'
const BRANCH_KW = 'bbbb1111-1111-4111-8111-111111114601'
const BRANCH_DX = 'bbbb2222-2222-4222-8222-111111114602'

const USER_1 = 'cccc1111-1111-4111-8111-111111114601'
const USER_2 = 'cccc2222-2222-4222-8222-111111114602'
const USER_3 = 'cccc3333-3333-4333-8333-111111114603'

const SERVICE_1 = 'dddd1111-1111-4111-8111-111111114601'
const SERVICE_2 = 'dddd2222-2222-4222-8222-111111114602'
const PRODUCT_1 = 'dddd3333-3333-4333-8333-111111114603'
const GIFT_CARD = 'dddd4444-4444-4444-8444-111111114604'

const PLAN_1 = 'ffff1111-1111-4111-8111-111111114601'
const PLAN_2 = 'ffff2222-2222-4222-8222-111111114602'

/** The instant the tests post at, unless a test moves the clock. */
const DEFAULT_INSTANT = '2026-12-15T10:00:00.000Z'

let pglite: PGliteType
let invoiceCounter = 0

async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

/** A plan body of the contract shape, with the scope written explicitly. */
function planBody(
  bps: number,
  lines: 'services' | 'products' | 'both' = 'services',
): CommissionPlanWire {
  return {
    base: { enabled: true, calc: { kind: 'PCT', bps } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
    commissionableLines: lines,
  }
}

interface SeedVersion {
  id: string
  planId: string
  userId: string
  version: number
  effectiveFrom: string
  wholePeriod?: boolean
  body: CommissionPlanWire
  createdAt: string
}

async function seedPlan(id: string, name: string, body: CommissionPlanWire): Promise<void> {
  await query(
    'INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, $3, $4::jsonb)' +
      ' ON CONFLICT (id) DO NOTHING',
    [id, TENANT, name, JSON.stringify(body)],
  )
}

async function seedVersion(version: SeedVersion): Promise<void> {
  await query(
    'INSERT INTO public.commission_plan_versions' +
      ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8::jsonb, $9::timestamptz)',
    [
      version.id,
      TENANT,
      version.planId,
      version.userId,
      version.version,
      version.effectiveFrom,
      version.wholePeriod ?? false,
      JSON.stringify(version.body),
      version.createdAt,
    ],
  )
}

interface SeedOverride {
  id: string
  userId: string
  serviceId: string
  ruleKind: 'FOLLOW_PLAN' | 'ZERO' | 'PCT' | 'FIXED'
  rulePctBps?: number
  ruleFixedAmount?: string
  effectiveFrom: string
  createdAt: string
}

async function seedOverride(override: SeedOverride): Promise<void> {
  await query(
    'INSERT INTO public.commission_service_overrides' +
      ' (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, rule_fixed_amount, effective_from, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::timestamptz)',
    [
      override.id,
      TENANT,
      override.userId,
      override.serviceId,
      override.ruleKind,
      override.rulePctBps ?? null,
      override.ruleFixedAmount ?? null,
      override.effectiveFrom,
      override.createdAt,
    ],
  )
}

interface SeedLine {
  itemId: string
  quantity: string
  total: string
  performers: readonly { userId: string; shareBps: number }[]
}

interface SeededLine {
  lineId: string
  ordinal: number
  itemId: string
  quantity: string
  total: string
  performers: readonly { userId: string; shareBps: number }[]
}

interface SeededSale {
  saleId: string
  invoiceNo: string
  branchId: string
  discount: string
  lines: SeededLine[]
}

/** The raw query of the transaction the callback runs in. */
type TxQuery = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

/**
 * Describes the invoice of a test: the identifiers are generated here and the
 * rows are written by postSale, inside the transaction that posts the earnings.
 *
 * The company of this fixture is on the live side of the fence (it carries an
 * activation record), so an invoice of it is stamped with epoch 1, the writer
 * of the POS and the salon ownership of its commission, and the lines are marked
 * with the staff they were expected to earn for once the earnings are posted.
 */
async function seedSale(
  branchId: string,
  lines: readonly SeedLine[],
  discount = '0.000',
): Promise<SeededSale> {
  invoiceCounter += 1
  return {
    saleId: randomUUID(),
    invoiceNo: 'INV-' + invoiceCounter,
    branchId,
    discount,
    lines: lines.map((line, ordinal) => ({
      lineId: randomUUID(),
      ordinal,
      itemId: line.itemId,
      quantity: line.quantity,
      total: line.total,
      performers: line.performers,
    })),
  }
}

/** Writes the invoice, its lines and their rosters inside the transaction of the caller. */
async function seedSaleWithin(run: TxQuery, sale: SeededSale): Promise<void> {
  await run(
    'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount, tax_amount,' +
      ' total, paid_amount, status, is_return, salon_posting_epoch, salon_posting_writer,' +
      ' salon_commission_owner)' +
      " VALUES ($1, $2, $3, $4, '0.000', $5, '0.000', '0.000', '0.000', 'completed', false, 1, 'pos'," +
      " 'salon_v1')",
    [sale.saleId, TENANT, sale.invoiceNo, sale.branchId, sale.discount],
  )

  for (const line of sale.lines) {
    await run(
      'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)' +
        ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [
        line.lineId,
        TENANT,
        sale.saleId,
        line.itemId,
        'line ' + line.ordinal,
        line.quantity,
        line.total,
        line.total,
      ],
    )
    if (line.performers.length > 0) {
      // The whole roster of a line goes in ONE statement: the deferred check of
      // 0152 verifies the shares of a line at the end of the transaction that
      // wrote them.
      const count = line.performers.length
      const tuples = line.performers
        .map((_, index) => '($1, $2, $' + String(index + 3) + ', $' + String(index + 3 + count) + ')')
        .join(', ')
      await run(
        'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)' +
          ' VALUES ' + tuples,
        [
          TENANT,
          line.lineId,
          ...line.performers.map((performer) => performer.userId),
          ...line.performers.map((performer) => performer.shareBps),
        ],
      )
    }
  }
}

/**
 * Marks the expected staff of every line the way the sale route of step 5 does:
 * the people the writer posted an earn for, with their original share, and a
 * checked count of zero for a line that earned nothing.
 */
async function markExpectedStaffWithin(
  run: TxQuery,
  sale: SeededSale,
  entries: readonly SalonPostedEntry[],
): Promise<void> {
  const earnersByLine = new Map<string, Set<string>>()
  for (const entry of entries) {
    const earners = earnersByLine.get(entry.lineId) ?? new Set<string>()
    earners.add(entry.userId)
    earnersByLine.set(entry.lineId, earners)
  }

  for (const line of sale.lines) {
    const expected = line.performers
      .filter((performer) => earnersByLine.get(line.lineId)?.has(performer.userId) === true)
      .map((performer) => ({ userId: performer.userId, shareBps: performer.shareBps }))
      .sort((left, right) =>
        left.userId < right.userId ? -1 : left.userId > right.userId ? 1 : 0,
      )
    await run(
      'UPDATE public.sale_items SET salon_commission_expected_count = $1,' +
        ' salon_commission_expected_staff = $2::jsonb WHERE id = $3 AND tenant_id = $4',
      [expected.length, JSON.stringify(expected), line.lineId, TENANT],
    )
  }
}

function requestFor(
  sale: SeededSale,
  options: { currency?: string; invoiceDiscount?: string; loyaltyRedeemed?: string } = {},
): SalonPostingRequest {
  return {
    tenantId: TENANT,
    saleId: sale.saleId,
    currency: options.currency ?? 'KWD',
    invoiceDiscount: options.invoiceDiscount ?? '0.000',
    loyaltyRedeemed: options.loyaltyRedeemed ?? '0.000',
    lines: sale.lines.map((line) => ({
      lineId: line.lineId,
      ordinal: line.ordinal,
      gross: line.total,
      quantity: line.quantity,
      taxFacts: { kind: 'none' as const },
      clientTax: null,
    })),
  }
}

interface LedgerRow {
  id: string
  kind: string
  user_id: string
  currency: string
  source_tier_month: string
  progress_month: string
  statement_month: string
  seq: string
  event_sale_id: string
  event_line_id: string
  branch_id: string
  source_sale_id: string
  source_line_id: string
  earning_branch_id: string
  item_id: string
  posted_at: string
  posting_zone: string
  pool_zone: string
  business_date: string
  line_ordinal: number
  share_bps: number
  quantity_delta: string
  base_delta: string
  session_delta: number
  commission_amount: string
  rule_kind: string | null
  version_id: string | null
  override_id: string | null
  pre_tax_line_net: string | null
  allocated_discount: string | null
  pricing_snapshot: Record<string, unknown> | null
}

async function ledger(): Promise<LedgerRow[]> {
  return query<LedgerRow>(
    'SELECT id, kind, user_id, currency, source_tier_month::text, progress_month::text,' +
      ' statement_month::text, seq, event_sale_id, event_line_id, branch_id, source_sale_id,' +
      ' source_line_id, earning_branch_id, item_id, posted_at::text, posting_zone, pool_zone,' +
      ' business_date::text, line_ordinal, share_bps, quantity_delta, base_delta, session_delta,' +
      ' commission_amount, rule_kind, version_id, override_id, pre_tax_line_net, allocated_discount,' +
      ' pricing_snapshot FROM public.salon_commission_entries ORDER BY user_id, seq',
  )
}

interface PeriodRow {
  user_id: string
  currency: string
  tier_month: string
  qualifying_amount: string
  sessions: string
  last_seq: string
}

async function periods(): Promise<PeriodRow[]> {
  return query<PeriodRow>(
    'SELECT user_id, currency, tier_month::text, qualifying_amount, sessions::text, last_seq::text' +
      ' FROM public.salon_commission_periods ORDER BY user_id, tier_month',
  )
}

/** Runs the callback in a transaction of the tenant role, with every branch in scope. */
async function inTenantTransaction<T>(
  callback: (tx: TenantDb, run: TxQuery) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
    /** The raw query of this transaction, for the rows the writer reads. */
    async function run<R = Record<string, unknown>>(
      text: string,
      params: unknown[] = [],
    ): Promise<R[]> {
      const res = await pgTx.query(text, params)
      return res.rows as R[]
    }
    const client = {
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const res = await pgTx.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )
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

/**
 * Writes the invoice and posts its earnings in ONE tenant transaction, the way
 * the sale route of step 5 does: the deferred completeness check of the
 * database then reads the final state of the lines, their rosters, the earnings
 * and the marks that describe them.
 */
async function postSale(
  sale: SeededSale,
  options: { request?: (request: SalonPostingRequest) => SalonPostingRequest } = {},
): Promise<SalonPostingResult> {
  return inTenantTransaction(async (tx, run) => {
    await seedSaleWithin(run, sale)
    const request = requestFor(sale)
    const result = await postSalonCommission(
      tx,
      options.request ? options.request(request) : request,
    )
    await markExpectedStaffWithin(run, sale, result.entries)
    return result
  })
}

/** The engine input of one employee, rebuilt from the posted rows. */
async function engineInput(
  userId: string,
  rows: readonly LedgerRow[],
): Promise<CommissionPeriodInput> {
  const mine = rows.filter((row) => row.user_id === userId)
  const versions = await query<{
    id: string
    plan: CommissionPlanWire
    effective_from: string
    whole_period: boolean
    created_at: string
    version: number
  }>(
    'SELECT id, plan, effective_from::text, whole_period, created_at::text, version' +
      ' FROM public.commission_plan_versions WHERE tenant_id = $1 AND user_id = $2',
    [TENANT, userId],
  )
  const period = (mine[0]?.source_tier_month ?? '2026-12-01').slice(0, 7)
  const [year, month] = period.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lines: PeriodCommissionLine[] = mine.map((row) => ({
    lineId: row.event_line_id,
    // The engine order of this fixture is the line identity, which is the
    // posting order inside one invoice.
    occurredAt: BigInt(0),
    recordedAt: BigInt(0),
    employeeId: userId,
    serviceId: row.item_id,
    businessDate: row.business_date,
    ruleSnapshot: { kind: 'FOLLOW_PLAN' },
    netShare: parseMoney(row.base_delta),
    shareBps: BigInt(row.share_bps),
    counts: true,
  }))
  const engineVersions: CommissionPlanVersion[] = versions.map((version) => ({
    ...(toEngineCommissionPlan(version.plan) as CommissionPlan),
    employeeId: userId,
    effectiveFrom: version.effective_from,
    wholePeriod: version.whole_period,
    createdAt: BigInt(Date.parse(version.created_at) * 1000),
    version: BigInt(version.version),
  }))
  return {
    employeeId: userId,
    period,
    periodLastDay: period + '-' + String(lastDay).padStart(2, '0'),
    lines,
    sales: [],
    versions: engineVersions,
    overrides: [],
    salaries: [],
  }
}

describe('station 4.5 step 4: rule selection and posting (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await query(
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
        " ($1, 'Salon 4.5 posting', 'salon-45-posting', 'posting@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')" +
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
        " ($1, $3, $4, 'Kuwait', 'KW', 'Asia/Kuwait')," +
        " ($2, $3, $4, 'Dubai', 'DX', 'Asia/Dubai') ON CONFLICT (id) DO NOTHING",
      [BRANCH_KW, BRANCH_DX, TENANT, ACTIVITY],
    )
    await query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES' +
        " ($1, $4, 'one@posting45.test', 'h', 'One', 'cashier')," +
        " ($2, $4, 'two@posting45.test', 'h', 'Two', 'cashier')," +
        " ($3, $4, 'three@posting45.test', 'h', 'Three', 'cashier') ON CONFLICT (id) DO NOTHING",
      [USER_1, USER_2, USER_3, TENANT],
    )
    await query(
      'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
        ' track_stock, track_batches, track_serial_numbers, is_gift_card) VALUES' +
        " ($1, $5, 'Cut', '10.000', '0', 'service', 45, false, false, false, false)," +
        " ($2, $5, 'Colour', '10.000', '0', 'service', 60, false, false, false, false)," +
        " ($3, $5, 'Shampoo', '10.000', '0', 'product', NULL, true, false, false, false)," +
        " ($4, $5, 'Gift card', '10.000', '0', 'product', NULL, true, false, false, true)" +
        ' ON CONFLICT (id) DO NOTHING',
      [SERVICE_1, SERVICE_2, PRODUCT_1, GIFT_CARD, TENANT],
    )
    await query(
      'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)' +
        " VALUES ($1, 1, '2026-01-01T00:00:00Z', 'salon_v1', 'Asia/Kuwait') ON CONFLICT (tenant_id) DO NOTHING",
      [TENANT],
    )
    await seedPlan(PLAN_1, 'Posting plan one', planBody(1000))
    await seedPlan(PLAN_2, 'Posting plan two', planBody(2000))
  })

  afterAll(async () => {
    __setOperationClockSourceForTests(null)
    await pglite.close()
  })

  beforeEach(async () => {
    await pglite.exec(
      'DELETE FROM public.salon_commission_entries;' +
        ' DELETE FROM public.salon_commission_periods;' +
        ' DELETE FROM public.sale_item_performers;' +
        ' DELETE FROM public.sale_items;' +
        ' DELETE FROM public.sales;' +
        ' DELETE FROM public.commission_service_overrides;' +
        ' DELETE FROM public.commission_plan_versions;',
    )
    __setOperationClockSourceForTests(async () => DEFAULT_INSTANT)
  })

  it('posts one earn per included performer and agrees with the engine, per line and in total', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff4444-4444-4444-8444-111111114604',
      planId: PLAN_1,
      userId: USER_2,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })

    const sale = await seedSale(BRANCH_KW, [
      {
        itemId: SERVICE_1,
        quantity: '1.000',
        total: '100.000',
        performers: [
          { userId: USER_1, shareBps: 5000 },
          { userId: USER_2, shareBps: 5000 },
        ],
      },
      { itemId: SERVICE_2, quantity: '2.000', total: '50.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      { itemId: SERVICE_1, quantity: '1.000', total: '25.000', performers: [{ userId: USER_2, shareBps: 10000 }] },
    ])

    const result = await postSale(sale)
    expect(result.kind).toBe('posted')

    const rows = await ledger()
    expect(rows).toHaveLength(4)
    expect(rows.every((row) => row.kind === 'earn')).toBe(true)
    expect(rows.every((row) => row.posting_zone === 'Asia/Kuwait')).toBe(true)
    expect(rows.every((row) => row.pool_zone === 'Asia/Kuwait')).toBe(true)
    expect(rows.every((row) => row.business_date === '2026-12-15')).toBe(true)
    expect(rows.every((row) => row.source_tier_month === '2026-12-01')).toBe(true)
    expect(rows.every((row) => row.statement_month === '2026-12-01')).toBe(true)
    expect(rows.every((row) => row.progress_month === '2026-12-01')).toBe(true)
    expect(rows.every((row) => row.session_delta === 1)).toBe(true)
    expect(rows.every((row) => row.rule_kind === 'FOLLOW_PLAN')).toBe(true)
    expect(rows.every((row) => row.posted_at === '2026-12-15 10:00:00+00')).toBe(true)

    for (const userId of [USER_1, USER_2]) {
      const input = await engineInput(userId, rows)
      const priced = computePeriod(input)
      expect(priced.ok).toBe(true)
      if (!priced.ok) return
      const mine = rows.filter((row) => row.user_id === userId)
      const total = mine.reduce((sum, row) => sum + parseMoney(row.commission_amount), BigInt(0))
      expect(priced.total).toBe(total)
      for (const row of mine) {
        expect(priced.perSource.get('line:' + row.event_line_id)).toBe(
          parseMoney(row.commission_amount),
        )
      }
    }

    const balances = await periods()
    expect(balances).toHaveLength(2)
    const one = balances.find((row) => row.user_id === USER_1)
    const two = balances.find((row) => row.user_id === USER_2)
    expect(one?.qualifying_amount).toBe('100.000')
    expect(one?.sessions).toBe('2')
    expect(one?.last_seq).toBe('2')
    expect(two?.qualifying_amount).toBe('75.000')
    expect(two?.sessions).toBe('2')
    expect(two?.last_seq).toBe('2')
  })

  it('prices ZERO, a FIXED crossing, marginal sessions and the single band WHOLE plan', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedOverride({
      id: 'eeee1111-1111-4111-8111-111111114601',
      userId: USER_1,
      serviceId: SERVICE_2,
      ruleKind: 'ZERO',
      effectiveFrom: '2026-12-01',
      createdAt: '2026-12-01T00:00:00Z',
    })

    const zeroSale = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_2, quantity: '1.000', total: '40.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await postSale(zeroSale)
    let rows = await ledger()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.commission_amount).toBe('0.000')
    expect(rows[0]?.rule_kind).toBe('ZERO')
    expect(rows[0]?.override_id).toBe('eeee1111-1111-4111-8111-111111114601')
    expect(rows[0]?.version_id).toBe('ffff3333-3333-4333-8333-111111114603')
    expect(rows[0]?.session_delta).toBe(1)
    let balances = await periods()
    expect(balances[0]?.sessions).toBe('1')
    expect(balances[0]?.qualifying_amount).toBe('40.000')

    // A FIXED band the line reaches with a positive length pins the previous band.
    await pglite.exec(
      'DELETE FROM public.salon_commission_entries; DELETE FROM public.salon_commission_periods;',
    )
    await seedVersion({
      id: 'ffff4444-4444-4444-8444-111111114604',
      planId: PLAN_2,
      userId: USER_2,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: {
        base: { enabled: false },
        tiers: {
          enabled: true,
          mode: 'MARGINAL',
          accumulator: 'AMOUNT',
          steps: [
            { from: { kind: 'AMOUNT', value: '0' }, calc: { kind: 'PCT', bps: 1000 } },
            { from: { kind: 'AMOUNT', value: '100.000' }, calc: { kind: 'FIXED', amount: '5.000' } },
          ],
        },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      },
      createdAt: '2026-12-01T00:00:00Z',
    })
    const first = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '90.000', performers: [{ userId: USER_2, shareBps: 10000 }] },
    ])
    await postSale(first)
    const crossing = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '30.000', performers: [{ userId: USER_2, shareBps: 10000 }] },
    ])
    await postSale(crossing)
    rows = await ledger()
    const bySeq = rows
      .filter((row) => row.user_id === USER_2)
      .sort((a, b) => Number(a.seq) - Number(b.seq))
    expect(bySeq[0]?.commission_amount).toBe('9.000')
    // The whole line stays on the band it started in, because it reaches the
    // FIXED band with a positive length.
    expect(bySeq[1]?.commission_amount).toBe('3.000')

    // Marginal sessions: the band of the count before the line prices it.
    await pglite.exec(
      'DELETE FROM public.salon_commission_entries; DELETE FROM public.salon_commission_periods;',
    )
    await seedVersion({
      id: 'ffff5555-5555-4555-8555-111111114605',
      planId: PLAN_2,
      userId: USER_3,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: {
        base: { enabled: false },
        tiers: {
          enabled: true,
          mode: 'MARGINAL',
          accumulator: 'SESSIONS',
          steps: [
            { from: { kind: 'SESSIONS', value: 0 }, calc: { kind: 'PCT', bps: 1000 } },
            { from: { kind: 'SESSIONS', value: 2 }, calc: { kind: 'PCT', bps: 2000 } },
          ],
        },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      },
      createdAt: '2026-12-01T00:00:00Z',
    })
    for (const total of ['10.000', '10.000', '10.000']) {
      const sessionSale = await seedSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total, performers: [{ userId: USER_3, shareBps: 10000 }] },
      ])
      await postSale(sessionSale)
    }
    rows = await ledger()
    const sessionRows = rows
      .filter((row) => row.user_id === USER_3)
      .sort((a, b) => Number(a.seq) - Number(b.seq))
    expect(sessionRows.map((row) => row.commission_amount)).toEqual(['1.000', '1.000', '2.000'])
    balances = await periods()
    expect(balances.find((row) => row.user_id === USER_3)?.sessions).toBe('3')

    // The single band WHOLE plan of the revenue.
    await pglite.exec(
      'DELETE FROM public.salon_commission_entries; DELETE FROM public.salon_commission_periods;',
    )
    await seedVersion({
      id: 'ffff6666-6666-4666-8666-111111114606',
      planId: PLAN_2,
      userId: USER_1,
      version: 2,
      effectiveFrom: '2026-12-01',
      body: {
        base: { enabled: false },
        tiers: {
          enabled: true,
          mode: 'WHOLE',
          accumulator: 'AMOUNT',
          steps: [{ from: { kind: 'AMOUNT', value: '0' }, calc: { kind: 'PCT', bps: 1500 } }],
        },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      },
      createdAt: '2026-12-02T00:00:00Z',
    })
    const whole = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '200.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await postSale(whole)
    rows = await ledger()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.commission_amount).toBe('30.000')
  })

  it('ranks by creation time then by version, and follows a version change without losing the balance', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff4444-4444-4444-8444-111111114604',
      planId: PLAN_1,
      userId: USER_1,
      version: 2,
      effectiveFrom: '2026-12-01',
      body: planBody(2000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    // The newest creation wins even when the older row carries the greater
    // number: creation time is ranked before the version.
    await seedVersion({
      id: 'ffff5555-5555-4555-8555-111111114605',
      planId: PLAN_2,
      userId: USER_2,
      version: 2,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff6666-6666-4666-8666-111111114606',
      planId: PLAN_2,
      userId: USER_2,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(3000),
      createdAt: '2026-12-05T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff7777-7777-4777-8777-111111114607',
      planId: PLAN_1,
      userId: USER_3,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff8888-8888-4888-8888-111111114608',
      planId: PLAN_2,
      userId: USER_3,
      version: 2,
      effectiveFrom: '2026-12-20',
      body: planBody(2000),
      createdAt: '2026-12-06T00:00:00Z',
    })

    const tie = await seedSale(BRANCH_KW, [
      {
        itemId: SERVICE_1,
        quantity: '1.000',
        total: '100.000',
        performers: [
          { userId: USER_1, shareBps: 5000 },
          { userId: USER_2, shareBps: 5000 },
        ],
      },
    ])
    await postSale(tie)
    let rows = await ledger()
    expect(rows.find((row) => row.user_id === USER_1)?.commission_amount).toBe('10.000')
    expect(rows.find((row) => row.user_id === USER_1)?.version_id).toBe(
      'ffff4444-4444-4444-8444-111111114604',
    )
    expect(rows.find((row) => row.user_id === USER_2)?.commission_amount).toBe('15.000')
    expect(rows.find((row) => row.user_id === USER_2)?.version_id).toBe(
      'ffff6666-6666-4666-8666-111111114606',
    )

    const before = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_3, shareBps: 10000 }] },
    ])
    await postSale(before)
    __setOperationClockSourceForTests(async () => '2026-12-21T10:00:00.000Z')
    const after = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_3, shareBps: 10000 }] },
    ])
    await postSale(after)

    rows = await ledger()
    const three = rows
      .filter((row) => row.user_id === USER_3)
      .sort((a, b) => Number(a.seq) - Number(b.seq))
    expect(three.map((row) => row.commission_amount)).toEqual(['10.000', '20.000'])
    expect(three[0]?.version_id).toBe('ffff7777-7777-4777-8777-111111114607')
    expect(three[1]?.version_id).toBe('ffff8888-8888-4888-8888-111111114608')
    const balance = (await periods()).find((row) => row.user_id === USER_3)
    expect(balance?.qualifying_amount).toBe('200.000')
    expect(balance?.sessions).toBe('2')
    expect(balance?.last_seq).toBe('2')
  })

  it('applies the live cutoff (I1): a wholePeriod version does not reach back before its date', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff4444-4444-4444-8444-111111114604',
      planId: PLAN_2,
      userId: USER_1,
      version: 2,
      effectiveFrom: '2027-01-20',
      wholePeriod: true,
      body: planBody(2000),
      createdAt: '2027-01-05T00:00:00Z',
    })

    for (const [instant, expected] of [
      ['2027-01-01T09:00:00.000Z', '10.000'],
      ['2027-01-19T09:00:00.000Z', '10.000'],
      ['2027-01-20T09:00:00.000Z', '20.000'],
    ] as const) {
      __setOperationClockSourceForTests(async () => instant)
      const sale = await seedSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ])
      await postSale(sale)
      const rows = await ledger()
      expect(rows[rows.length - 1]?.commission_amount).toBe(expected)
    }

    // Without a baseline the same wholePeriod version leaves the line without
    // a plan until its own date.
    await pglite.exec(
      'DELETE FROM public.salon_commission_entries; DELETE FROM public.salon_commission_periods;',
    )
    await query('DELETE FROM public.commission_plan_versions WHERE id = $1', [
      'ffff3333-3333-4333-8333-111111114603',
    ])
    __setOperationClockSourceForTests(async () => '2027-01-19T09:00:00.000Z')
    const orphan = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await expect(postSale(orphan)).rejects.toMatchObject({
      name: 'SalonPostingError',
      code: 'NO_PLAN',
      details: { lineId: orphan.lines[0]?.lineId, userId: USER_1 },
    })
    expect(await ledger()).toHaveLength(0)
  })

  it('labels the pool month with the fixed pool zone and the business date with the branch (BC1)', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })

    // 20:30Z: Kuwait reads Dec 31 23:30, Dubai reads Jan 1 00:30.
    __setOperationClockSourceForTests(async () => '2026-12-31T20:30:00.000Z')
    const dubai = await seedSale(BRANCH_DX, [
      { itemId: SERVICE_1, quantity: '1.000', total: '90.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await postSale(dubai)
    let rows = await ledger()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.posting_zone).toBe('Asia/Dubai')
    expect(rows[0]?.pool_zone).toBe('Asia/Kuwait')
    expect(rows[0]?.business_date).toBe('2027-01-01')
    expect(rows[0]?.source_tier_month).toBe('2026-12-01')
    expect(rows[0]?.statement_month).toBe('2027-01-01')

    // 21:05Z: Kuwait reads Jan 1 00:05, so the shared pool opens January.
    __setOperationClockSourceForTests(async () => '2026-12-31T21:05:00.000Z')
    const kuwait = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '30.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await postSale(kuwait)
    rows = await ledger()
    expect(rows[1]?.business_date).toBe('2027-01-01')
    expect(rows[1]?.source_tier_month).toBe('2027-01-01')
    const balances = await periods()
    expect(balances.map((row) => row.tier_month)).toEqual(['2026-12-01', '2027-01-01'])
    expect(balances[0]?.qualifying_amount).toBe('90.000')
    expect(balances[1]?.qualifying_amount).toBe('30.000')
  })

  it('posts with the post-lock clock when the transaction started before midnight (PM requirement)', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-01-01',
      body: planBody(1000),
      createdAt: '2026-01-01T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff4444-4444-4444-8444-111111114604',
      planId: PLAN_2,
      userId: USER_1,
      version: 2,
      effectiveFrom: '2027-01-01',
      body: planBody(2000),
      createdAt: '2026-12-20T00:00:00Z',
    })

    // The transaction starts at 23:59:59.9 in the earning branch (Kuwait is
    // UTC+3) and the lock is granted 200 ms later, after midnight. PGlite is a
    // single session, so the wait is simulated by the clock the writer samples
    // after it took the lock; the source proves the lock is already held.
    const afterTheWait = '2026-12-31T21:00:00.100Z'
    let locksHeldWhenSampled: number | null = null
    let transactionClock: string | null = null

    const sale = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])

    __setOperationClockSourceForTests(async (tx) => {
      const held = await tx.execute(
        "SELECT count(*)::int AS held FROM pg_locks WHERE locktype = 'advisory'" +
          ' AND pid = pg_backend_pid() AND granted',
      )
      locksHeldWhenSampled = (held.rows[0] as { held: number }).held
      const started = await tx.execute('SELECT now()::text AS instant')
      transactionClock = (started.rows[0] as { instant: string }).instant
      return afterTheWait
    })

    const result = await postSale(sale)

    expect(result.kind).toBe('posted')

    // The entry carries the instant the writer was granted its locks: the new
    // local date, the new pool month and the rule that became effective with it.
    const rows = await ledger()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.posted_at).toBe('2026-12-31 21:00:00.1+00')
    expect(rows[0]?.business_date).toBe('2027-01-01')
    expect(rows[0]?.source_tier_month).toBe('2027-01-01')
    expect(rows[0]?.version_id).toBe('ffff4444-4444-4444-8444-111111114604')
    expect(rows[0]?.commission_amount).toBe('20.000')

    // The clock was sampled while the rule lock was already held, and the
    // transaction clock of this run is not the instant the entry carries.
    expect(locksHeldWhenSampled).toBeGreaterThan(0)
    expect(transactionClock).not.toBe(afterTheWait)
    expect(SALON_RULE_LOCK_NAMESPACE).toBeGreaterThan(0)
  })

  it('posts with the old rule and the old date when the post-lock clock is still before midnight', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-01-01',
      body: planBody(1000),
      createdAt: '2026-01-01T00:00:00Z',
    })
    await seedVersion({
      id: 'ffff4444-4444-4444-8444-111111114604',
      planId: PLAN_2,
      userId: USER_1,
      version: 2,
      effectiveFrom: '2027-01-01',
      body: planBody(2000),
      createdAt: '2026-12-20T00:00:00Z',
    })
    __setOperationClockSourceForTests(async () => '2026-12-31T20:59:59.900Z')

    const sale = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await postSale(sale)

    const rows = await ledger()
    expect(rows[0]?.business_date).toBe('2026-12-31')
    expect(rows[0]?.source_tier_month).toBe('2026-12-01')
    expect(rows[0]?.version_id).toBe('ffff3333-3333-4333-8333-111111114603')
    expect(rows[0]?.commission_amount).toBe('10.000')
  })

  it('excludes what the selected version leaves out and keeps the standalone override', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000, 'services'),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedOverride({
      id: 'eeee1111-1111-4111-8111-111111114601',
      userId: USER_2,
      serviceId: SERVICE_2,
      ruleKind: 'PCT',
      rulePctBps: 500,
      effectiveFrom: '2026-12-01',
      createdAt: '2026-12-01T00:00:00Z',
    })

    const sale = await seedSale(BRANCH_KW, [
      { itemId: PRODUCT_1, quantity: '1.000', total: '40.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      { itemId: SERVICE_2, quantity: '1.000', total: '60.000', performers: [{ userId: USER_2, shareBps: 10000 }] },
      { itemId: SERVICE_1, quantity: '1.000', total: '20.000', performers: [] },
      { itemId: GIFT_CARD, quantity: '1.000', total: '10.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])

    await postSale(sale)
    const rows = await ledger()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.user_id).toBe(USER_2)
    expect(rows[0]?.rule_kind).toBe('PCT')
    expect(rows[0]?.override_id).toBe('eeee1111-1111-4111-8111-111111114601')
    expect(rows[0]?.version_id).toBeNull()
    expect(rows[0]?.commission_amount).toBe('3.000')
  })

  it('refuses an assigned product with no eligible version and a request that does not match the sale', async () => {
    const sale = await seedSale(BRANCH_KW, [
      { itemId: PRODUCT_1, quantity: '1.000', total: '40.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await expect(postSale(sale)).rejects.toMatchObject({
      name: 'SalonPostingError',
      code: 'NO_PLAN',
    })
    expect(await ledger()).toHaveLength(0)

    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000, 'both'),
      createdAt: '2026-12-01T00:00:00Z',
    })
    // The first refusal rolled its invoice back, so the mismatching request
    // is posted against an invoice of its own.
    const mismatched = await seedSale(BRANCH_KW, [
      { itemId: PRODUCT_1, quantity: '1.000', total: '40.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await expect(
      postSale(mismatched, {
        request: (request) => ({ ...request, lines: request.lines.slice(0, 0) }),
      }),
    ).rejects.toBeInstanceOf(SalonPostingError)
    expect(await ledger()).toHaveLength(0)
  })

  it('writes nothing when the same source is posted again', async () => {
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000),
      createdAt: '2026-12-01T00:00:00Z',
    })
    const sale = await seedSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    const request = requestFor(sale)
    await postSale(sale)
    const first = await ledger()
    const second = await inTenantTransaction((tx) => postSalonCommission(tx, request))

    expect(second.kind).toBe('replayed')
    const rows = await ledger()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe(first[0]?.id)
    const balances = await periods()
    expect(balances[0]?.qualifying_amount).toBe('100.000')
    expect(balances[0]?.sessions).toBe('1')
    expect(balances[0]?.last_seq).toBe('1')
  })

  it('never prices a product line through a service override that outlived the kind change', async () => {
    // Codex P2: an override written while the item was a service survives the
    // change of its kind to product. The scope of the plan (products or both)
    // decides the merchandise, and an override is never selectable for a
    // product line: the line follows the plan.
    await seedVersion({
      id: 'ffff3333-3333-4333-8333-111111114603',
      planId: PLAN_1,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-12-01',
      body: planBody(1000, 'both'),
      createdAt: '2026-12-01T00:00:00Z',
    })
    await seedOverride({
      id: 'eeee1111-1111-4111-8111-111111114601',
      userId: USER_1,
      serviceId: PRODUCT_1,
      ruleKind: 'PCT',
      rulePctBps: 2000,
      effectiveFrom: '2026-12-01',
      createdAt: '2026-12-01T00:00:00Z',
    })

    const sale = await seedSale(BRANCH_KW, [
      { itemId: PRODUCT_1, quantity: '1.000', total: '40.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    const result = await postSale(sale)
    expect(result.kind).toBe('posted')

    const rows = await ledger()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.user_id).toBe(USER_1)
    expect(rows[0]?.rule_kind).toBe('FOLLOW_PLAN')
    expect(rows[0]?.override_id).toBeNull()
    expect(rows[0]?.version_id).toBe('ffff3333-3333-4333-8333-111111114603')
    // 40.000 at the 10% of the plan, never at the 20% of the override.
    expect(rows[0]?.commission_amount).toBe('4.000')
  })
})
