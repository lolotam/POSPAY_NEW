/** @jest-environment node */

/**
 * Station 4.5, step 6: the cancellation of an invoiced work order and the
 * shared active-return guard of both void routes (docs/pospay/specs/salon-4-5-plan.md,
 * section 1.6, items 1 to 4, and the cancellation fixtures of section 3).
 *
 * The finding this closes: the work-order route selected the sales of the work
 * order and used the first row it was given, and a return carries the same
 * workOrderId as the original it answers. The cancellation could therefore
 * resolve a return instead of the original, and neither void route shared one
 * guard on the verified original.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
const VOID_INSTANT = '2026-11-30T20:30:00.123456Z'

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn(async () => {}) }))

// Model the detached audit writer separately from this fixture's single PGlite session.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log'),
  logActivity: jest.fn(async () => {}),
}))

jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteWorkOrderInspectionFiles: jest.fn(async () => {}),
  deleteFilesByDocument: jest.fn(async () => {}),
  releaseDocumentFiles: jest.fn(async () => []),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT = '11111111-1111-4111-8111-111111114401'
const OTHER_TENANT = '11111111-1111-4111-8111-111111114402'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114401'
const OTHER_ACTIVITY = 'aaaa2222-2222-4222-8222-111111114402'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111114401'
const BRANCH_B = 'bbbb2222-2222-4222-8222-111111114402'
const BRANCH_D = 'bbbb3333-3333-4333-8333-111111114403'
const OTHER_BRANCH = 'bbbb4444-4444-4444-8444-111111114404'
const WH_A = 'cccc1111-1111-4111-8111-111111114401'

const OWNER = 'dddd1111-1111-4111-8111-111111114401'
const MANAGER = 'dddd2222-2222-4222-8222-111111114402'
const STYLIST = 'dddd3333-3333-4333-8333-111111114403'
const CUSTOMER = 'eeee1111-1111-4111-8111-111111114401'
const SERVICE = 'ffff1111-1111-4111-8111-111111114401'
const PLAN = '9999aaaa-1111-4111-8111-111111114401'
const VERSION = '9999bbbb-1111-4111-8111-111111114402'

const WORK_ORDER = '7777aaaa-1111-4111-8111-111111114401'
const OTHER_WORK_ORDER = '7777bbbb-1111-4111-8111-111111114402'
const ORIGINAL = '8888aaaa-1111-4111-8111-111111114401'
const RETURN = '8888bbbb-1111-4111-8111-111111114402'
const ORIGINAL_LINE = '8888cccc-1111-4111-8111-111111114403'
const RETURN_LINE = '8888dddd-1111-4111-8111-111111114404'
const EARN = '8888eeee-1111-4111-8111-111111114405'
const PERIOD_MONTH = '2026-11-01'

async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

function actAs(userId: string, role: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: 'actor@salon45.test',
      name: 'Actor',
      role,
      tenantId: TENANT,
      tenantSlug: 'salon-45',
      tenantName: 'Salon 4.5',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function request(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The state the cancellation must not change when it refuses. */
async function snapshot() {
  return {
    sales: await query(
      'SELECT id, status, voided_at::text AS voided_at FROM public.sales ORDER BY id',
    ),
    workOrders: await query(
      'SELECT id, status, cancelled_at::text AS cancelled_at FROM public.work_orders ORDER BY id',
    ),
    history: await query('SELECT * FROM public.work_order_assignment_history ORDER BY id'),
    payments: await query('SELECT id, voided_at::text AS voided_at FROM public.payments ORDER BY id'),
    credit: await query('SELECT id FROM public.customer_credit_transactions ORDER BY id'),
    movements: await query('SELECT id FROM public.stock_movements ORDER BY id'),
    stock: await query('SELECT * FROM public.warehouse_stock ORDER BY id'),
    journal: await query('SELECT * FROM public.journal_entries ORDER BY id'),
    periods: await query('SELECT * FROM public.salon_commission_periods ORDER BY user_id, tier_month'),
    entries: await query(
      'SELECT id, kind, commission_amount, base_delta, quantity_delta, session_delta' +
        ' FROM public.salon_commission_entries ORDER BY id',
    ),
  }
}

/**
 * Writes the fixture of one test: the work order, the original invoice it was
 * invoiced with, its line, its roster, its expected staff, the earn of that
 * line and the period of the pool month.
 *
 * Everything goes in ONE transaction: the deferred completeness check of the
 * database compares the mark of the line with the earnings of the transaction.
 */
async function seedFixture(options: {
  workOrderSaleId?: string | null
  originalWorkOrderId?: string | null
  originalBranchId?: string
  workOrderBranchId?: string
  returnBranchId?: string | null
  returnWorkOrderId?: string | null
  returnAgainst?: string | null
  returnStatus?: string
  commission?: string
  base?: string
  quantity?: string
} = {}): Promise<void> {
  const workOrderSaleId = options.workOrderSaleId === undefined ? ORIGINAL : options.workOrderSaleId
  const originalWorkOrderId =
    options.originalWorkOrderId === undefined ? WORK_ORDER : options.originalWorkOrderId
  const originalBranchId = options.originalBranchId ?? BRANCH_A
  const workOrderBranchId = options.workOrderBranchId ?? BRANCH_A
  const returnBranchId = options.returnBranchId ?? null
  const returnWorkOrderId =
    options.returnWorkOrderId === undefined ? WORK_ORDER : options.returnWorkOrderId
  const returnAgainst = options.returnAgainst === undefined ? ORIGINAL : options.returnAgainst
  const returnStatus = options.returnStatus ?? 'completed'
  const commission = options.commission ?? '1.000'
  const base = options.base ?? '10.000'
  const quantity = options.quantity ?? '1.000'

  await pglite.transaction(async (tx) => {
    const run = async (text: string, params: unknown[] = []) => {
      const res = await tx.query(text, params)
      return res.rows
    }

    await run(
      'INSERT INTO public.work_orders (id, tenant_id, order_no, customer_id, warehouse_id, branch_id,' +
        ' status, subtotal, tax_amount, total, sale_id)' +
        " VALUES ($1, $2, 'WO-1', $3, $4, $5, 'invoiced', '10.000', '0.000', '10.000', $6)",
      [WORK_ORDER, TENANT, CUSTOMER, WH_A, workOrderBranchId, workOrderSaleId],
    )

    if (originalWorkOrderId !== null && originalWorkOrderId !== WORK_ORDER) {
      await run(
        'INSERT INTO public.work_orders (id, tenant_id, order_no, customer_id, warehouse_id, branch_id,' +
          ' status, subtotal, tax_amount, total)' +
          " VALUES ($1, $2, 'WO-2', $3, $4, $5, 'invoiced', '0.000', '0.000', '0.000')",
        [originalWorkOrderId, TENANT, CUSTOMER, WH_A, workOrderBranchId],
      )
    }

    // The return is written FIRST, so it is the first row a naive lookup by
    // workOrderId is given. Its link to the original is set once the original
    // exists: the foreign key of the column needs the original row.
    if (returnBranchId !== null) {
      await run(
        'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, customer_id,' +
          ' warehouse_id, subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return,' +
          ' work_order_id, salon_posting_epoch, salon_posting_writer, salon_commission_owner)' +
          " VALUES ($1, $2, 'RTN-1', $3, $4, $5, '0.000', '0.000', '0.000', '0.000', '0.000', $6," +
          " true, $7, 1, 'pos', 'salon_v1')",
        [RETURN, TENANT, returnBranchId, CUSTOMER, WH_A, returnStatus, returnWorkOrderId],
      )
    }

    await run(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, customer_id, warehouse_id,' +
        ' subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return, work_order_id,' +
        ' salon_posting_epoch, salon_posting_writer, salon_commission_owner)' +
        " VALUES ($1, $2, 'INV-1', $3, $4, $5, '10.000', '0.000', '0.000', '10.000', '10.000'," +
        " 'completed', false, $6, 1, 'pos', 'salon_v1')",
      [ORIGINAL, TENANT, originalBranchId, CUSTOMER, WH_A, originalWorkOrderId],
    )
    await run(
      'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price,' +
        ' total, salon_commission_expected_count, salon_commission_expected_staff)' +
        ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb)',
      [
        ORIGINAL_LINE,
        TENANT,
        ORIGINAL,
        SERVICE,
        'Blowout',
        quantity,
        base,
        base,
        JSON.stringify([{ userId: STYLIST, shareBps: 10000 }]),
      ],
    )
    await run(
      'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)' +
        ' VALUES ($1, $2, $3, 10000)',
      [TENANT, ORIGINAL_LINE, STYLIST],
    )
    if (returnBranchId !== null) {
      await run(
        'UPDATE public.sales SET return_against = $1, original_branch_id = $2 WHERE id = $3 AND tenant_id = $4',
        [returnAgainst, originalBranchId, RETURN, TENANT],
      )
      await run(
        'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price,' +
          ' total, original_sale_item_id)' +
          " VALUES ($1, $2, $3, $4, 'Blowout', '-1.000', '10.000', '-10.000', $5)",
        [RETURN_LINE, TENANT, RETURN, SERVICE, ORIGINAL_LINE],
      )
    }

    await run(
      'INSERT INTO public.payments (tenant_id, sale_id, branch_id, method, amount)' +
        " VALUES ($1, $2, $3, 'cash', '10.000')",
      [TENANT, ORIGINAL, originalBranchId],
    )

    await run(
      'INSERT INTO public.salon_commission_periods (tenant_id, user_id, currency, tier_month,' +
        ' qualifying_amount, sessions, last_seq)' +
        ' VALUES ($1, $2, $3, $4::date, $5, 1, 1)',
      [TENANT, STYLIST, 'KWD', PERIOD_MONTH, base],
    )
    await run(
      'INSERT INTO public.salon_commission_entries (id, tenant_id, kind, user_id, currency,' +
        ' source_tier_month, progress_month, statement_month, seq, event_sale_id, event_line_id,' +
        ' branch_id, source_sale_id, source_line_id, earning_branch_id, item_id, posted_at,' +
        ' posting_zone, pool_zone, business_date, line_ordinal, share_bps, quantity_delta, base_delta,' +
        ' session_delta, commission_amount, rule_kind, version_id, pre_tax_line_net, allocated_discount,' +
        ' pricing_snapshot)' +
        " VALUES ($1, $2, 'earn', $3, 'KWD', $4::date, $4::date, $4::date, 1, $5, $6, $7, $5, $6, $7," +
        " $8, '2026-11-15T10:00:00Z', 'Asia/Dubai', 'Asia/Kuwait', '2026-11-15', 0, 10000, $9, $10," +
        " 1, $11, 'FOLLOW_PLAN', $12, $10, '0.000', '{}'::jsonb)",
      [
        EARN,
        TENANT,
        STYLIST,
        PERIOD_MONTH,
        ORIGINAL,
        ORIGINAL_LINE,
        originalBranchId,
        SERVICE,
        quantity,
        base,
        commission,
        VERSION,
      ],
    )
  })
}

describe('station 4.5 step 6: the cancellation of an invoiced work order (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      async connect() {
        const client = await basePool.connect()
        return {
          release: client.release,
          query(queryOrText: QueryConfig, values?: unknown[]) {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            if (text === 'SELECT clock_timestamp()::text AS instant') {
              return client.query('SELECT $1::text AS instant', [VOID_INSTANT])
            }
            return client.query(queryOrText, values)
          },
        }
      },
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await testPool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await query(
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
        " ($1, 'Salon 4.5 cancel', 'salon-45-cancel', 'cancel@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')," +
        " ($2, 'Other company', 'salon-45-other', 'other@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')",
      [TENANT, OTHER_TENANT],
    )
    await query(
      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active) VALUES" +
        " ($1, $2, 'Salon', 'salon', true, true), ($3, $4, 'Salon', 'salon', true, true)",
      [ACTIVITY, TENANT, OTHER_ACTIVITY, OTHER_TENANT],
    )
    await query(
      'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, is_default, is_active, timezone) VALUES' +
        " ($1, $5, $6, 'A', 'BR-A', true, true, 'Asia/Kuwait')," +
        " ($2, $5, $6, 'B', 'BR-B', false, true, 'Asia/Kuwait')," +
        " ($3, $5, $6, 'D', 'BR-D', false, true, 'Asia/Kuwait')," +
        " ($4, $7, $8, 'Other', 'BR-O', true, true, 'Asia/Kuwait')",
      [BRANCH_A, BRANCH_B, BRANCH_D, OTHER_BRANCH, TENANT, ACTIVITY, OTHER_TENANT, OTHER_ACTIVITY],
    )
    await query(
      'INSERT INTO public.warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES' +
        " ($1, $2, $3, 'WH A', 'WH-A', true, true)",
      [WH_A, TENANT, BRANCH_A],
    )
    await query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active) VALUES' +
        " ($1, $4, 'owner@cancel45.test', 'h', 'Owner', 'owner', 'company', true)," +
        " ($2, $4, 'manager@cancel45.test', 'h', 'Manager', 'manager', 'scoped', true)," +
        " ($3, $4, 'stylist@cancel45.test', 'h', 'Stylist', 'cashier', 'company', true)",
      [OWNER, MANAGER, STYLIST, TENANT],
    )
    await query(
      'INSERT INTO public.user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)',
      [TENANT, MANAGER, BRANCH_A],
    )
    await query(
      "INSERT INTO public.customers (id, tenant_id, name) VALUES ($1, $2, 'Noura')",
      [CUSTOMER, TENANT],
    )
    await query(
      'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
        " track_stock, track_batches, track_serial_numbers) VALUES ($1, $2, 'Blowout', '10.000', '0'," +
        " 'service', 30, false, false, false)",
      [SERVICE, TENANT],
    )
    await query(
      "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, 'Salon plan', $3::jsonb)",
      [
        PLAN,
        TENANT,
        JSON.stringify({
          base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
          tiers: { enabled: false },
          package_sale: { enabled: false },
          commissionableLines: 'services',
        }),
      ],
    )
    await query(
      'INSERT INTO public.commission_plan_versions' +
        ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)' +
        " VALUES ($1, $2, $3, $4, 1, '2020-01-01'::date, false, $5::jsonb, '2020-01-01T00:00:00Z')",
      [
        VERSION,
        TENANT,
        PLAN,
        STYLIST,
        JSON.stringify({
          base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
          tiers: { enabled: false },
          package_sale: { enabled: false },
          commissionableLines: 'services',
        }),
      ],
    )
    await query(
      'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)' +
        " VALUES ($1, 1, '2026-01-01T00:00:00Z', 'salon-4-5/1', 'Asia/Kuwait')",
      [TENANT],
    )
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    actAs(OWNER, 'owner')
    await pglite.exec(
      'DELETE FROM public.salon_commission_entries;' +
        ' DELETE FROM public.salon_commission_periods;' +
        ' DELETE FROM public.customer_credit_transactions;' +
        ' DELETE FROM public.stock_movements;' +
        ' DELETE FROM public.payments;' +
        ' DELETE FROM public.sale_item_performers;' +
        ' DELETE FROM public.sale_items;' +
        ' DELETE FROM public.sales;' +
        ' DELETE FROM public.work_orders;',
    )
  })

  it.each(['return first', 'original first'])('locks the linked original and refuses an active return (%s)', async (rowOrder) => {
    await seedFixture({ returnBranchId: BRANCH_B })
    if (rowOrder === 'original first') await pglite.exec('CLUSTER public.sales USING sales_pkey')
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, {
        status: 'cancelled',
        cancellationReason: 'Customer changed his mind',
      }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBe(409)
    const body = (await res.json()) as { code?: string }
    expect(body.code).toBe('SALE_HAS_ACTIVE_RETURN')

    // Every document, the work order, the payments, the credit, the stock and
    // the ledger are exactly what they were.
    expect(await snapshot()).toEqual(before)
  })

  it('refuses an active return of a branch the caller cannot see', async () => {
    await seedFixture({ returnBranchId: BRANCH_D })
    actAs(MANAGER, 'manager')
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBe(409)
    expect(((await res.json()) as { code?: string }).code).toBe('SALE_HAS_ACTIVE_RETURN')
    expect(await snapshot()).toEqual(before)
  })

  it('refuses a populated link that names a return, even when a plausible original exists', async () => {
    await seedFixture({ workOrderSaleId: RETURN, returnBranchId: BRANCH_B })
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await snapshot()).toEqual(before)
  })

  it('refuses a populated link that names an invoice that does not exist', async () => {
    await seedFixture({ workOrderSaleId: '8888ffff-1111-4111-8111-111111114499' })
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await snapshot()).toEqual(before)
  })

  it('refuses a populated link that names the invoice of another company', async () => {
    await seedFixture({ workOrderSaleId: '8888ffff-1111-4111-8111-111111114498' })
    await query(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
        ' tax_amount, total, paid_amount, status, is_return)' +
        " VALUES ($1, $2, 'INV-FOREIGN', $3, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', false)",
      ['8888ffff-1111-4111-8111-111111114498', OTHER_TENANT, OTHER_BRANCH],
    )
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await snapshot()).toEqual(before)
  })

  it('refuses a populated link whose invoice belongs to another work order', async () => {
    await seedFixture({ originalWorkOrderId: OTHER_WORK_ORDER })
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await snapshot()).toEqual(before)
  })

  it('refuses a populated link whose invoice carries another branch stamp', async () => {
    await seedFixture({ originalBranchId: BRANCH_B })
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await snapshot()).toEqual(before)
  })

  it('refuses a historical work order with no original at all', async () => {
    await seedFixture({ workOrderSaleId: null, originalWorkOrderId: null })
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await snapshot()).toEqual(before)
  })

  it('refuses a historical work order with two originals, one of them outside the scope of the caller', async () => {
    await seedFixture({ workOrderSaleId: null })
    // A second non-return original of the same work order, in a branch the
    // caller cannot see: the fallback may never resolve the ambiguity by the
    // row order.
    await query(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
        ' tax_amount, total, paid_amount, status, is_return, work_order_id, salon_posting_epoch,' +
        ' salon_posting_writer, salon_commission_owner)' +
        " VALUES ($1, $2, 'INV-2', $3, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', false, $4," +
        " 1, 'pos', 'legacy')",
      ['8888ffff-1111-4111-8111-111111114497', TENANT, BRANCH_D, WORK_ORDER],
    )
    actAs(MANAGER, 'manager')
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await snapshot()).toEqual(before)
  })

  it('uses the shared guard on the sole original of a historical work order', async () => {
    await seedFixture({ workOrderSaleId: null, returnBranchId: BRANCH_B })
    const before = await snapshot()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )

    expect(res.status).toBe(409)
    expect(((await res.json()) as { code?: string }).code).toBe('SALE_HAS_ACTIVE_RETURN')
    expect(await snapshot()).toEqual(before)
  })

  it('reverses the whole earning once when the work order of an untouched original is cancelled', async () => {
    await seedFixture()

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )
    expect(res.status).toBe(200)

    const entries = await query<{ kind: string; commission_amount: string; session_delta: number }>(
      'SELECT kind, commission_amount, session_delta FROM public.salon_commission_entries ORDER BY seq',
    )
    expect(entries.map((row) => row.kind)).toEqual(['earn', 'void'])
    expect(entries[1].commission_amount).toBe('-1.000')
    expect(entries[1].session_delta).toBe(-1)

    const [sale] = await query<{ status: string }>('SELECT status FROM public.sales WHERE id = $1', [ORIGINAL])
    expect(sale.status).toBe('void')

    const [balance] = await query<{ qualifying_amount: string; sessions: string }>(
      'SELECT qualifying_amount, sessions::text FROM public.salon_commission_periods',
    )
    expect(balance.qualifying_amount).toBe('0.000')
    expect(balance.sessions).toBe('0')
  })

  it('reverses an earning of zero commission too', async () => {
    await seedFixture({ commission: '0.000' })

    const res = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )
    expect(res.status).toBe(200)

    const entries = await query<{ kind: string; commission_amount: string; session_delta: number }>(
      'SELECT kind, commission_amount, session_delta FROM public.salon_commission_entries ORDER BY seq',
    )
    expect(entries.map((row) => row.kind)).toEqual(['earn', 'void'])
    expect(entries[1].commission_amount).toBe('0.000')
    expect(entries[1].session_delta).toBe(-1)
  })

  it('reverses the whole earning once through the direct void route', async () => {
    await seedFixture()

    const res = await voidSale(
      request('http://localhost/api/sales/' + ORIGINAL, { voidReason: 'Mistake' }),
      { params: Promise.resolve({ id: ORIGINAL }) },
    )
    expect(res.status).toBe(200)

    const entries = await query<{ kind: string; commission_amount: string }>(
      'SELECT kind, commission_amount, business_date::text, statement_month::text, progress_month::text' +
      ' FROM public.salon_commission_entries ORDER BY seq',
    )
    expect(entries.map((row) => row.kind)).toEqual(['earn', 'void'])
    expect(entries[1]).toMatchObject({
      commission_amount: '-1.000', business_date: '2026-12-01',
      statement_month: '2026-12-01', progress_month: '2026-11-01',
    })
  })

  it('refuses the direct void of an invoice that carries an active return of a hidden branch', async () => {
    await seedFixture({ returnBranchId: BRANCH_D })
    actAs(MANAGER, 'manager')
    const before = await snapshot()

    const res = await voidSale(
      request('http://localhost/api/sales/' + ORIGINAL, { voidReason: 'Mistake' }),
      { params: Promise.resolve({ id: ORIGINAL }) },
    )

    expect(res.status).toBe(409)
    expect(((await res.json()) as { code?: string }).code).toBe('SALE_HAS_ACTIVE_RETURN')
    expect(await snapshot()).toEqual(before)
  })

  it('writes no second reversal when the work order of an already voided invoice is cancelled', async () => {
    await seedFixture()

    const first = await voidSale(
      request('http://localhost/api/sales/' + ORIGINAL, { voidReason: 'Mistake' }),
      { params: Promise.resolve({ id: ORIGINAL }) },
    )
    expect(first.status).toBe(200)

    const second = await updateWorkOrder(
      request('http://localhost/api/work-orders/' + WORK_ORDER, { status: 'cancelled' }),
      { params: Promise.resolve({ id: WORK_ORDER }) },
    )
    expect(second.status).toBe(200)

    const entries = await query<{ kind: string }>(
      'SELECT kind FROM public.salon_commission_entries ORDER BY seq',
    )
    expect(entries.map((row) => row.kind)).toEqual(['earn', 'void'])

    const movements = await query<{ id: string }>('SELECT id FROM public.stock_movements')
    expect(movements).toEqual([])
  })
})
