/** @jest-environment node */

/**
 * Slice 4B (032 T031 / 033 T060): Q3/D5 salary-multiple commission posting,
 * exact scale-100 boundary arithmetic, monthly pool salary freeze, explicit-zero
 * basic salary, missing/duplicate profile rollback, override independence, pool
 * timezone derivation, reversals/voids preservation, and privacy guarantees.
 */

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
import {
  __setOperationClockSourceForTests,
  sampleOperationClock,
} from '@/lib/commissions/posting-rules'
import {
  SalonPostingError,
  postSalonCommission,
} from '@/lib/commissions/posting'
import type {
  SalonPostedEntry,
  SalonPostingRequest,
  SalonPostingResult,
} from '@/lib/commissions/posting'
import {
  postSalonReversals,
  prepareSalonReturnReversals,
  prepareSalonVoidReversals,
} from '@/lib/commissions/reversals'
import { prepareSalonStatement } from '@/lib/commissions/statements/prepare'
import { readSalonStatement } from '@/lib/commissions/statements/read'

const TENANT = '11111111-1111-4111-8111-111111114801'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114801'
const BRANCH_KW = 'bbbb1111-1111-4111-8111-111111114801'
const BRANCH_UTC = 'bbbb2222-2222-4222-8222-111111114802'

const ACTOR = 'cccc0000-0000-4000-8000-111111114800'
const USER_1 = 'cccc1111-1111-4111-8111-111111114801'
const USER_2 = 'cccc2222-2222-4222-8222-111111114802'
const USER_3 = 'cccc3333-3333-4333-8333-111111114803'

const SERVICE_1 = 'dddd1111-1111-4111-8111-111111114801'
const SERVICE_2 = 'dddd2222-2222-4222-8222-111111114802'
const SERVICE_3 = 'dddd3333-3333-4333-8333-111111114803'
const SERVICE_4 = 'dddd4444-4444-4444-8444-111111114804'

const PLAN_SM = 'ffff1111-1111-4111-8111-111111114801'
const PLAN_PCT = 'ffff2222-2222-4222-8222-111111114802'

const DEFAULT_INSTANT = '2026-10-15T10:00:00.000Z'

let pglite: PGliteType
let invoiceCounter = 0

type TxQuery = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

function salaryMultiplePlanBody(
  multiple: string,
  bps: number,
  lines: 'services' | 'products' | 'both' = 'services',
): CommissionPlanWire {
  return {
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [{ from: { kind: 'SALARY_MULTIPLE', value: multiple }, calc: { kind: 'PCT', bps } }],
    },
    package_sale: { enabled: false },
    commissionableLines: lines,
  }
}

function pctPlanBody(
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

async function seedProfile(
  userId: string,
  baseSalary: string,
  salaryFrequency = 'monthly',
): Promise<string> {
  const id = randomUUID()
  await query(
    'INSERT INTO public.employee_profiles (id, tenant_id, user_id, base_salary, salary_frequency, employment_status)' +
      " VALUES ($1, $2, $3, $4, $5, 'active')",
    [id, TENANT, userId, baseSalary, salaryFrequency],
  )
  return id
}

async function seedVersion(params: {
  id?: string
  planId: string
  userId: string
  version: number
  effectiveFrom: string
  body: CommissionPlanWire
  createdAt: string
}): Promise<string> {
  const id = params.id ?? randomUUID()
  await query(
    'INSERT INTO public.commission_plan_versions' +
      ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6::date, false, $7::jsonb, $8::timestamptz)',
    [
      id,
      TENANT,
      params.planId,
      params.userId,
      params.version,
      params.effectiveFrom,
      JSON.stringify(params.body),
      params.createdAt,
    ],
  )
  return id
}

async function seedOverride(params: {
  id?: string
  userId: string
  serviceId: string
  ruleKind: 'FOLLOW_PLAN' | 'ZERO' | 'PCT' | 'FIXED'
  rulePctBps?: number
  ruleFixedAmount?: string
  effectiveFrom: string
  createdAt: string
}): Promise<string> {
  const id = params.id ?? randomUUID()
  await query(
    'INSERT INTO public.commission_service_overrides' +
      ' (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, rule_fixed_amount, effective_from, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::timestamptz)',
    [
      id,
      TENANT,
      params.userId,
      params.serviceId,
      params.ruleKind,
      params.rulePctBps ?? null,
      params.ruleFixedAmount ?? null,
      params.effectiveFrom,
      params.createdAt,
    ],
  )
  return id
}

interface SeedLine {
  itemId: string
  quantity: string
  total: string
  performers: readonly { userId: string; shareBps: number }[]
}

interface SeededSale {
  saleId: string
  invoiceNo: string
  branchId: string
  lines: Array<{
    lineId: string
    ordinal: number
    itemId: string
    quantity: string
    total: string
    performers: readonly { userId: string; shareBps: number }[]
  }>
}

function makeSale(branchId: string, lines: readonly SeedLine[]): SeededSale {
  invoiceCounter += 1
  return {
    saleId: randomUUID(),
    invoiceNo: 'INV-' + invoiceCounter,
    branchId,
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

async function seedSaleWithin(run: TxQuery, sale: SeededSale): Promise<void> {
  await run(
    'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount, tax_amount,' +
      ' total, paid_amount, status, is_return, salon_posting_epoch, salon_posting_writer,' +
      ' salon_commission_owner)' +
      " VALUES ($1, $2, $3, $4, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', false, 1, 'pos'," +
      " 'salon_v1')",
    [sale.saleId, TENANT, sale.invoiceNo, sale.branchId],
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

function requestFor(sale: SeededSale): SalonPostingRequest {
  return {
    tenantId: TENANT,
    saleId: sale.saleId,
    currency: 'KWD',
    invoiceDiscount: '0.000',
    loyaltyRedeemed: '0.000',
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

async function inTenantTransaction<T>(
  callback: (tx: TenantDb, run: TxQuery) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])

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

async function postSale(sale: SeededSale): Promise<SalonPostingResult> {
  return inTenantTransaction(async (tx, run) => {
    await seedSaleWithin(run, sale)
    const result = await postSalonCommission(tx, requestFor(sale))
    await markExpectedStaffWithin(run, sale, result.entries)
    return result
  })
}

interface EntryRow {
  id: string
  kind: string
  user_id: string
  source_tier_month: string
  seq: string
  commission_amount: string
  rule_kind: string | null
  version_id: string | null
  pricing_snapshot: Record<string, unknown> | null
}

async function entriesOf(userId?: string): Promise<EntryRow[]> {
  const rows = await query<EntryRow>(
    'SELECT id, kind, user_id, source_tier_month::text, seq::text, commission_amount,' +
      ' rule_kind, version_id, pricing_snapshot' +
      ' FROM public.salon_commission_entries ORDER BY user_id, seq',
  )
  return userId ? rows.filter((row) => row.user_id === userId) : rows
}

interface PeriodRow {
  user_id: string
  currency: string
  tier_month: string
  qualifying_amount: string
  sessions: string
  last_seq: string
  salary_basis: string | null
  salary_profile_id: string | null
  salary_sampled_at: string | null
}

async function periodsOf(userId?: string): Promise<PeriodRow[]> {
  const rows = await query<PeriodRow>(
    'SELECT user_id, currency, tier_month::text, qualifying_amount, sessions::text, last_seq::text,' +
      ' salary_basis::text, salary_profile_id, salary_sampled_at::text' +
      ' FROM public.salon_commission_periods ORDER BY user_id, tier_month',
  )
  return userId ? rows.filter((row) => row.user_id === userId) : rows
}

describe('slice 4B: salary-multiple commissions (PGlite, Q3/D5)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await query(
      'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES' +
        " ($1, 'Salon 4B Salary Multiple', 'salon-4b-sm', 'sm@salon4b.test', 'salon', 'KWD', 'Asia/Kuwait')" +
        ' ON CONFLICT (id) DO NOTHING',
      [TENANT],
    )
    await query(
      'INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES' +
        " ($1, $2, 'Salon', 'salon', true) ON CONFLICT (id) DO NOTHING",
      [ACTIVITY, TENANT],
    )
    await query(
      'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES' +
        " ($1, $3, $4, 'Kuwait', 'KW', 'Asia/Kuwait')," +
        " ($2, $3, $4, 'UTC Branch', 'UT', 'UTC') ON CONFLICT (id) DO NOTHING",
      [BRANCH_KW, BRANCH_UTC, TENANT, ACTIVITY],
    )
    await query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES' +
        " ($1, $5, 'actor@sm4b.test', 'h', 'Owner', 'owner')," +
        " ($2, $5, 'u1@sm4b.test', 'h', 'Stylist One', 'cashier')," +
        " ($3, $5, 'u2@sm4b.test', 'h', 'Stylist Two', 'cashier')," +
        " ($4, $5, 'u3@sm4b.test', 'h', 'Stylist Three', 'cashier') ON CONFLICT (id) DO NOTHING",
      [ACTOR, USER_1, USER_2, USER_3, TENANT],
    )
    await query(
      'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
        ' track_stock, track_batches, track_serial_numbers, is_gift_card) VALUES' +
        " ($1, $5, 'Service A', '10.000', '0', 'service', 30, false, false, false, false)," +
        " ($2, $5, 'Service B', '10.000', '0', 'service', 30, false, false, false, false)," +
        " ($3, $5, 'Service C', '10.000', '0', 'service', 30, false, false, false, false)," +
        " ($4, $5, 'Service D', '10.000', '0', 'service', 30, false, false, false, false)" +
        ' ON CONFLICT (id) DO NOTHING',
      [SERVICE_1, SERVICE_2, SERVICE_3, SERVICE_4, TENANT],
    )
    await query(
      'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)' +
        " VALUES ($1, 1, '2026-01-01T00:00:00Z', 'salon_v1', 'Asia/Kuwait') ON CONFLICT (tenant_id) DO NOTHING",
      [TENANT],
    )
    await query(
      'INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES' +
        " ($1, $3, 'Salary Multiple Plan', $4::jsonb)," +
        " ($2, $3, 'Flat Pct Plan', $5::jsonb) ON CONFLICT (id) DO NOTHING",
      [
        PLAN_SM,
        PLAN_PCT,
        TENANT,
        JSON.stringify(salaryMultiplePlanBody('2.00', 1000)),
        JSON.stringify(pctPlanBody(1000)),
      ],
    )
  }, 240_000)

  afterAll(async () => {
    __setOperationClockSourceForTests(null)
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await pglite.exec(
      'DELETE FROM public.salon_statement_lines;' +
        ' DELETE FROM public.commission_payouts;' +
        ' DELETE FROM public.salon_commission_entries;' +
        ' DELETE FROM public.salon_commission_periods;' +
        ' DELETE FROM public.sale_item_performers;' +
        ' DELETE FROM public.sale_items;' +
        ' DELETE FROM public.sales;' +
        ' DELETE FROM public.commission_service_overrides;' +
        ' DELETE FROM public.commission_plan_versions;' +
        ' DELETE FROM public.employee_profiles;',
    )
    __setOperationClockSourceForTests(async () => DEFAULT_INSTANT)
  })

  it('prices exact integer and fractional salary-multiple boundaries without premature rounding', async () => {
    // Integer boundary: basic 300.000, 2.00x = 600.000, 10% marginal, no base award.
    await seedProfile(USER_1, '300.000')
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    for (const total of ['599.999', '0.001', '20.000']) {
      await postSale(
        makeSale(BRANCH_KW, [
          { itemId: SERVICE_1, quantity: '1.000', total, performers: [{ userId: USER_1, shareBps: 10000 }] },
        ]),
      )
    }

    const intRows = await entriesOf(USER_1)
    expect(intRows.map((row) => row.commission_amount)).toEqual(['0.000', '0.000', '2.000'])

    // Fractional boundary: basic 1.001, 1.50x = 1.5015 on exact scale 100.
    // USER_2 (10% marginal): 1.501 -> 0.000, +0.005 (cum 1.506) -> 0.000 (not 0.001 as rounding down to 1.501 would give),
    // +0.995 (cum 2.501) -> 0.100.
    await seedProfile(USER_2, '1.001')
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_2,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('1.50', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    for (const total of ['1.501', '0.005', '0.995']) {
      await postSale(
        makeSale(BRANCH_KW, [
          { itemId: SERVICE_1, quantity: '1.000', total, performers: [{ userId: USER_2, shareBps: 10000 }] },
        ]),
      )
    }

    const fracTenRows = await entriesOf(USER_2)
    expect(fracTenRows.map((row) => row.commission_amount)).toEqual(['0.000', '0.000', '0.100'])

    // USER_3 (100% marginal): 1.501 -> 0.000, +0.001 (cum 1.502, crosses 1.5015 by 0.0005) -> 0.001
    // (half away from zero; rounding up to 1.502 would wrongly yield 0.000).
    await seedProfile(USER_3, '1.001')
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_3,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('1.50', 10000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    for (const total of ['1.501', '0.001', '0.999']) {
      await postSale(
        makeSale(BRANCH_KW, [
          { itemId: SERVICE_1, quantity: '1.000', total, performers: [{ userId: USER_3, shareBps: 10000 }] },
        ]),
      )
    }

    const fracHundredRows = await entriesOf(USER_3)
    expect(fracHundredRows.map((row) => row.commission_amount)).toEqual(['0.000', '0.001', '0.999'])
  })

  it('freezes positive basic salary on first eligible sale even on 0.000 award and refreshes next month (D5)', async () => {
    const profileId = await seedProfile(USER_1, '300.000')
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    // First sale in October: 590.000 < 600.000 -> award 0.000, triplet still frozen.
    await postSale(
      makeSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '590.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    let octPeriods = await periodsOf(USER_1)
    expect(octPeriods).toHaveLength(1)
    expect(octPeriods[0]?.tier_month).toBe('2026-10-01')
    expect(octPeriods[0]?.salary_basis).toBe('300.000')
    expect(octPeriods[0]?.salary_profile_id).toBe(profileId)
    expect(octPeriods[0]?.salary_sampled_at).not.toBeNull()

    // Change basic salary to 305.000 mid-month.
    await query('UPDATE public.employee_profiles SET base_salary = $1 WHERE id = $2', [
      '305.000',
      profileId,
    ])

    // Second sale of 30.000 reaches 620.000 in SAME pool month -> uses frozen 300.000 (threshold 600.000),
    // awarding 2.000 (NOT 1.000 from 305.000 * 2 = 610.000).
    await postSale(
      makeSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '30.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    const octRows = await entriesOf(USER_1)
    expect(octRows.map((row) => row.commission_amount)).toEqual(['0.000', '2.000'])
    expect(octRows[1]?.commission_amount).not.toBe('1.000')

    octPeriods = await periodsOf(USER_1)
    expect(octPeriods[0]?.salary_basis).toBe('300.000')

    // Next pool month freezes the new 305.000 salary (threshold 610.000 -> 620.000 earns 1.000).
    __setOperationClockSourceForTests(async () => '2026-11-15T10:00:00.000Z')
    await postSale(
      makeSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '620.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    const allPeriods = await periodsOf(USER_1)
    expect(allPeriods).toHaveLength(2)
    expect(allPeriods[0]?.tier_month).toBe('2026-10-01')
    expect(allPeriods[0]?.salary_basis).toBe('300.000')
    expect(allPeriods[1]?.tier_month).toBe('2026-11-01')
    expect(allPeriods[1]?.salary_basis).toBe('305.000')

    const novRows = (await entriesOf(USER_1)).filter((row) => row.source_tier_month === '2026-11-01')
    expect(novRows.map((row) => row.commission_amount)).toEqual(['1.000'])
  })

  it('treats explicit zero basic salary as valid and keeps it frozen for the rest of the pool month', async () => {
    const profileId = await seedProfile(USER_1, '0.000')
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    await postSale(
      makeSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '50.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    let myPeriods = await periodsOf(USER_1)
    expect(myPeriods).toHaveLength(1)
    expect(myPeriods[0]?.salary_basis).toBe('0.000')
    expect(myPeriods[0]?.salary_profile_id).toBe(profileId)
    expect(myPeriods[0]?.salary_sampled_at).not.toBeNull()

    await query('UPDATE public.employee_profiles SET base_salary = $1 WHERE id = $2', [
      '300.000',
      profileId,
    ])

    await postSale(
      makeSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '20.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    const rows = await entriesOf(USER_1)
    expect(rows.map((row) => row.commission_amount)).toEqual(['5.000', '2.000'])
    myPeriods = await periodsOf(USER_1)
    expect(myPeriods[0]?.salary_basis).toBe('0.000')
  })

  it('rejects missing and duplicate employee_profiles with NO_SALARY and rolls back co-performer earnings', async () => {
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })
    await seedVersion({
      planId: PLAN_PCT,
      userId: USER_2,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: pctPlanBody(1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    // Missing employee_profiles row for USER_1 in a 2-performer sale where USER_2 has a valid PCT plan.
    const missingSale = makeSale(BRANCH_KW, [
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

    let missingError: unknown
    try {
      await postSale(missingSale)
    } catch (error) {
      missingError = error
    }
    expect(missingError).toBeInstanceOf(SalonPostingError)
    expect((missingError as SalonPostingError).code).toBe('NO_SALARY')
    expect(await entriesOf()).toHaveLength(0)
    expect(await periodsOf()).toHaveLength(0)

    // Duplicate employee_profiles rows for USER_1 (bypass unique index solely for this guard test).
    await query('DROP INDEX public.idx_employee_profiles_tenant_user')
    try {
      await seedProfile(USER_1, '300.000')
      await seedProfile(USER_1, '350.000')

      const dupSale = makeSale(BRANCH_KW, [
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

      let dupError: unknown
      try {
        await postSale(dupSale)
      } catch (error) {
        dupError = error
      }
      expect(dupError).toBeInstanceOf(SalonPostingError)
      expect((dupError as SalonPostingError).code).toBe('NO_SALARY')
      expect((dupError as SalonPostingError).message).not.toContain('300.000')
      expect((dupError as SalonPostingError).message).not.toContain('350.000')
      expect(await entriesOf()).toHaveLength(0)
      expect(await periodsOf()).toHaveLength(0)
    } finally {
      await query('DELETE FROM public.employee_profiles WHERE tenant_id = $1 AND user_id = $2', [
        TENANT,
        USER_1,
      ])
      await query(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_employee_profiles_tenant_user ON public.employee_profiles (tenant_id, user_id)',
      )
    }
  })

  it('rejects weekly and biweekly employee_profiles with NO_SALARY and writes no period or entry rows', async () => {
    for (const [userId, salaryFrequency] of [
      [USER_1, 'weekly'],
      [USER_2, 'biweekly'],
    ] as const) {
      await seedProfile(userId, '300.000', salaryFrequency)
      await seedVersion({
        planId: PLAN_SM,
        userId,
        version: 1,
        effectiveFrom: '2026-10-01',
        body: salaryMultiplePlanBody('2.00', 1000),
        createdAt: '2026-10-01T00:00:00Z',
      })

      const sale = makeSale(BRANCH_KW, [
        {
          itemId: SERVICE_1,
          quantity: '1.000',
          total: '100.000',
          performers: [{ userId, shareBps: 10000 }],
        },
      ])

      let error: unknown
      try {
        await postSale(sale)
      } catch (caught) {
        error = caught
      }

      expect(error).toBeInstanceOf(SalonPostingError)
      const postingError = error as SalonPostingError
      expect(postingError.code).toBe('NO_SALARY')
      expect(postingError.details).toEqual({
        lineId: sale.lines[0]?.lineId,
        userId,
      })
      expect(postingError.message).not.toContain('300.000')
      expect(await periodsOf(userId)).toEqual([])
      expect(await entriesOf(userId)).toEqual([])
    }
  })

  it('allows explicit PCT, FIXED, and ZERO service overrides without an employee_profiles row', async () => {
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })
    await seedOverride({
      userId: USER_1,
      serviceId: SERVICE_1,
      ruleKind: 'PCT',
      rulePctBps: 1500,
      effectiveFrom: '2026-10-01',
      createdAt: '2026-10-01T00:00:00Z',
    })
    await seedOverride({
      userId: USER_1,
      serviceId: SERVICE_2,
      ruleKind: 'FIXED',
      ruleFixedAmount: '7.500',
      effectiveFrom: '2026-10-01',
      createdAt: '2026-10-01T00:00:00Z',
    })
    await seedOverride({
      userId: USER_1,
      serviceId: SERVICE_3,
      ruleKind: 'ZERO',
      effectiveFrom: '2026-10-01',
      createdAt: '2026-10-01T00:00:00Z',
    })

    await postSale(
      makeSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '100.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
        { itemId: SERVICE_2, quantity: '1.000', total: '20.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
        { itemId: SERVICE_3, quantity: '1.000', total: '50.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    const rows = await entriesOf(USER_1)
    expect(rows.map((row) => row.rule_kind).sort()).toEqual(['FIXED', 'PCT', 'ZERO'])
    const myPeriods = await periodsOf(USER_1)
    expect(myPeriods).toHaveLength(1)
    expect(myPeriods[0]?.salary_basis).toBeNull()
    expect(myPeriods[0]?.salary_profile_id).toBeNull()
    expect(myPeriods[0]?.salary_sampled_at).toBeNull()
  })

  it('freezes salary basis under poolZone month rather than branch postingZone month', async () => {
    const profileId = await seedProfile(USER_1, '300.000')
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    // 2026-10-31T22:00:00Z is still 2026-10-31 in UTC branch postingZone,
    // but already 2026-11-01 01:00 in Asia/Kuwait poolZone.
    __setOperationClockSourceForTests(async () => '2026-10-31T22:00:00.000Z')
    await postSale(
      makeSale(BRANCH_UTC, [
        { itemId: SERVICE_1, quantity: '1.000', total: '590.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    const myPeriods = await periodsOf(USER_1)
    expect(myPeriods).toHaveLength(1)
    expect(myPeriods[0]?.tier_month).toBe('2026-11-01')
    expect(myPeriods[0]?.salary_basis).toBe('300.000')
    expect(myPeriods[0]?.salary_profile_id).toBe(profileId)
  })

  it('preserves original pricing and frozen salary basis across plan edits, returns, and voids', async () => {
    await seedProfile(USER_1, '300.000')
    const ver1Id = await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    const saleA = makeSale(BRANCH_KW, [
      { itemId: SERVICE_1, quantity: '1.000', total: '620.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await postSale(saleA)

    const saleB = makeSale(BRANCH_KW, [
      { itemId: SERVICE_2, quantity: '1.000', total: '10.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
    ])
    await postSale(saleB)

    // Edit plan via a new version effective later in the same month.
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 2,
      effectiveFrom: '2026-10-20',
      body: salaryMultiplePlanBody('1.00', 2500),
      createdAt: '2026-10-20T00:00:00Z',
    })

    // Advance the operation clock past v2 effectiveFrom so return/void run under v2's effective date.
    __setOperationClockSourceForTests(async () => '2026-10-25T10:00:00.000Z')

    // Return saleA.
    await inTenantTransaction(async (tx, run) => {
      const [orig] = await tx
        .select()
        .from(schema.sales)
        .where(and(eq(schema.sales.tenantId, TENANT), eq(schema.sales.id, saleA.saleId)))
        .for('update')
      const originals = await tx
        .select()
        .from(schema.saleItems)
        .where(and(eq(schema.saleItems.tenantId, TENANT), eq(schema.saleItems.saleId, saleA.saleId)))
      const prepared = await prepareSalonReturnReversals(
        tx,
        orig,
        originals,
        [{ originalSaleItemId: saleA.lines[0].lineId, itemId: SERVICE_1, quantity: '-1.000' }],
        'KWD',
        await sampleOperationClock(tx),
      )

      const returnSaleId = randomUUID()
      const returnLineId = randomUUID()
      invoiceCounter += 1
      await run(
        'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, original_branch_id, subtotal,' +
          ' discount_amount, tax_amount, total, paid_amount, status, is_return, return_against,' +
          ' salon_posting_epoch, salon_posting_writer, salon_commission_owner)' +
          " VALUES ($1, $2, $3, $4, $4, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', true," +
          " $5, 1, 'pos', 'salon_v1')",
        [returnSaleId, TENANT, 'RTN-' + invoiceCounter, BRANCH_KW, saleA.saleId],
      )
      await run(
        'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price,' +
          ' total, original_sale_item_id)' +
          " VALUES ($1, $2, $3, $4, 'Return', '-1.000', '620.000', '-620.000', $5)",
        [returnLineId, TENANT, returnSaleId, SERVICE_1, saleA.lines[0].lineId],
      )
      await postSalonReversals(tx, prepared, {
        saleId: returnSaleId,
        branchId: BRANCH_KW,
        lineIds: [returnLineId],
      })
    })

    // Void saleB.
    await inTenantTransaction(async (tx, run) => {
      const [orig] = await tx
        .select()
        .from(schema.sales)
        .where(and(eq(schema.sales.tenantId, TENANT), eq(schema.sales.id, saleB.saleId)))
        .for('update')
      const prepared = await prepareSalonVoidReversals(tx, orig, await sampleOperationClock(tx))
      expect(prepared).not.toBeNull()
      await run("UPDATE public.sales SET status = 'void' WHERE id = $1 AND tenant_id = $2", [
        saleB.saleId,
        TENANT,
      ])
      if (prepared) {
        await postSalonReversals(tx, prepared, { saleId: saleB.saleId, branchId: BRANCH_KW })
      }
    })

    const rows = await entriesOf(USER_1)
    const earns = rows.filter((row) => row.kind === 'earn')
    const returns = rows.filter((row) => row.kind === 'return')
    const voids = rows.filter((row) => row.kind === 'void')
    expect(earns.map((row) => row.version_id)).toEqual([ver1Id, ver1Id])
    expect(earns.map((row) => row.commission_amount)).toEqual(['2.000', '1.000'])
    expect(returns.map((row) => row.commission_amount)).toEqual(['-2.000'])
    expect(voids.map((row) => row.commission_amount)).toEqual(['-1.000'])

    const myPeriods = await periodsOf(USER_1)
    expect(myPeriods).toHaveLength(1)
    expect(myPeriods[0]?.salary_basis).toBe('300.000')
    expect(myPeriods[0]?.qualifying_amount).toBe('0.000')
    expect(myPeriods[0]?.sessions).toBe('0')
  })

  it('never leaks salary figures in pricingSnapshot, NO_SALARY errors, or statement reads', async () => {
    await seedProfile(USER_1, '300.000')
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_1,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })
    await seedVersion({
      planId: PLAN_SM,
      userId: USER_2,
      version: 1,
      effectiveFrom: '2026-10-01',
      body: salaryMultiplePlanBody('2.00', 1000),
      createdAt: '2026-10-01T00:00:00Z',
    })

    await postSale(
      makeSale(BRANCH_KW, [
        { itemId: SERVICE_1, quantity: '1.000', total: '620.000', performers: [{ userId: USER_1, shareBps: 10000 }] },
      ]),
    )

    const [earn] = await entriesOf(USER_1)
    expect(earn?.pricing_snapshot).toMatchObject({
      salaryBasisPool: {
        userId: USER_1,
        currency: 'KWD',
        tierMonth: '2026-10-01',
      },
    })
    const snapshotText = JSON.stringify(earn?.pricing_snapshot)
    expect(snapshotText).not.toContain('300.000')
    expect(snapshotText).not.toContain('305.000')
    expect(snapshotText).not.toContain('salaryBasis"')
    expect(snapshotText).not.toContain('baseSalary')

    // Missing profile NO_SALARY message must not mention salary figures.
    let err: unknown
    try {
      await postSale(
        makeSale(BRANCH_KW, [
          { itemId: SERVICE_1, quantity: '1.000', total: '50.000', performers: [{ userId: USER_2, shareBps: 10000 }] },
        ]),
      )
    } catch (error) {
      err = error
    }
    expect(err).toBeInstanceOf(SalonPostingError)
    expect((err as SalonPostingError).code).toBe('NO_SALARY')
    expect((err as SalonPostingError).message).not.toMatch(/\d+\.\d{3}/)

    // Statement read projection exposes no salary fields.
    const statement = await inTenantTransaction(async (tx) => {
      const prepared = await prepareSalonStatement(tx, {
        tenantId: TENANT,
        actorId: ACTOR,
        userId: USER_1,
        month: '2026-10',
        currency: 'KWD',
      })
      if (prepared.kind !== 'statement') {
        throw new Error('Expected prepared statement')
      }
      return readSalonStatement(tx, TENANT, prepared.body.id, { page: 1, pageSize: 20 })
    })
    expect(statement).not.toBeNull()
    const statementText = JSON.stringify(statement)
    expect(statementText).not.toContain('salaryBasis')
    expect(statementText).not.toContain('baseSalary')
    expect(statementText).not.toContain('salaryProfileId')
    expect(statementText).not.toContain('salarySampledAt')
    expect(statementText).not.toContain('300.000')
    expect(statementText).not.toContain('305.000')
  })
})
