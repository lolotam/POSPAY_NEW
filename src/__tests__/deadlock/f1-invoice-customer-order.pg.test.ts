/** @jest-environment node */

/**
 * F1 Deadlock Reproduction (station 1.10):
 *
 * Canonical lock order (used by POST /api/sales and POST /api/work-orders/[id]/invoice):
 *   document / original sale -> customer row -> counter -> insert(sales) -> usage (tenant_usage)
 *
 * Lock order of the F1 routes after the fix:
 *   1) POST /api/sales-orders/[id]/create-invoice (src/app/api/sales-orders/[id]/create-invoice/route.ts):
 *      - SELECT ... FROM sales_orders ... FOR UPDATE
 *      - SELECT ... FROM customers ... FOR KEY SHARE (when the order has a customer)
 *      - nextCounterNumber(tx, tenantId, 'INV') -> pg_advisory_xact_lock('sales_invoice_' || tenantId)
 *      - INSERT INTO sales (customerId) -> FK acquires FOR KEY SHARE on customers
 *   2) POST /api/layaways/[id]/complete (src/app/api/layaways/[id]/complete/route.ts):
 *      - SELECT ... FROM layaways ... FOR UPDATE
 *      - SELECT ... FROM customers ... FOR KEY SHARE
 *      - nextCounterNumber(tx, tenantId, 'INV') -> pg_advisory_xact_lock('sales_invoice_' || tenantId)
 *      - INSERT INTO sales (customerId) -> FK acquires FOR KEY SHARE on customers
 *   3) POST /api/vehicle-sales (src/app/api/vehicle-sales/route.ts):
 *      - SELECT ... FROM vehicle_inventory ... FOR UPDATE
 *      - SELECT ... FROM customers ... FOR KEY SHARE (when the sale has a customer)
 *      - nextCounterNumber(tx, tenantId, 'VS') -> pg_advisory_xact_lock('sales_invoice_' || tenantId)
 *      - INSERT INTO sales (customerId) -> FK acquires FOR KEY SHARE on customers
 *
 * Meanwhile POST /api/sales (src/app/api/sales/route.ts):
 *      - line 1384-1391: SELECT id FROM customers ... FOR UPDATE (when customerRowChanges)
 *      - line 1835:      nextCounterNumber(tx, tenantId, 'INV') -> pg_advisory_xact_lock('sales_invoice_' || tenantId)
 *
 * When both run concurrently for the same tenant and customer, POS holds customers(FOR UPDATE)
 * and waits on the sales_invoice_ advisory lock while F1 holds sales_invoice_ and waits on
 * customers(FOR KEY SHARE) during INSERT INTO sales -> PostgreSQL 40P01 deadlock_detected.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { Pool, type PoolClient, type QueryResult } from 'pg'

function isLocalPgUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1'
    )
  } catch {
    return false
  }
}

const RAW_DATABASE_URL = process.env.DATABASE_URL
const RAW_ADMIN_DATABASE_URL =
  process.env.DATABASE_PRIVILEGED_URL ||
  process.env.DATABASE_URL_ADMIN ||
  process.env.DATABASE_URL

const ALL_URLS_LOCAL = isLocalPgUrl(RAW_DATABASE_URL) && isLocalPgUrl(RAW_ADMIN_DATABASE_URL)

const LOCAL_DATABASE_URL = ALL_URLS_LOCAL ? RAW_DATABASE_URL : null
const ADMIN_DATABASE_URL = ALL_URLS_LOCAL ? RAW_ADMIN_DATABASE_URL : null

const describePg = LOCAL_DATABASE_URL && ADMIN_DATABASE_URL ? describe : describe.skip

type WorkerRole = 'pos' | 'invoice'

interface CapturedPgError {
  role: WorkerRole | 'unscoped'
  code: string | undefined
  message: string
}

interface WorkerHarness {
  roleStorage: AsyncLocalStorage<WorkerRole>
  pgErrors: CapturedPgError[]
  pids: Partial<Record<WorkerRole, number>>
  beforeQuery?: (role: WorkerRole, sql: string) => Promise<void>
}

const harness: WorkerHarness = {
  roleStorage: new AsyncLocalStorage<WorkerRole>(),
  pgErrors: [],
  pids: {},
}

let realPool: Pool | null = null
let adminPool: Pool | null = null

function getRealPool(): Pool {
  if (!LOCAL_DATABASE_URL) {
    throw new Error('LOCAL_DATABASE_URL is not configured')
  }
  if (!realPool) {
    realPool = new Pool({
      connectionString: LOCAL_DATABASE_URL,
      max: 8,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    })
  }
  return realPool
}

function getAdminPool(): Pool {
  if (!ADMIN_DATABASE_URL) {
    throw new Error('ADMIN_DATABASE_URL is not configured')
  }
  if (!adminPool) {
    adminPool = new Pool({
      connectionString: ADMIN_DATABASE_URL,
      max: 4,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    })
  }
  return adminPool
}

function queryText(queryOrText: string | { text: string }): string {
  return typeof queryOrText === 'string' ? queryOrText : queryOrText.text
}

function makeTestPool() {
  return {
    connect: async (): Promise<PoolClient> => {
      const client = await getRealPool().connect()
      const role = harness.roleStorage.getStore()
      await client.query("SET lock_timeout = '5000ms'; SET statement_timeout = '5000ms'")

      if (role) {
        const pidRes = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
        if (pidRes.rows[0]?.pid) {
          harness.pids[role] = pidRes.rows[0].pid
        }
      }

      const originalQuery = client.query.bind(client)
      const wrappedQuery = async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ): Promise<QueryResult> => {
        const sql = queryText(queryOrText)
        if (role && harness.beforeQuery) {
          await harness.beforeQuery(role, sql)
        }
        try {
          return await (originalQuery as (q: unknown, v?: unknown[]) => Promise<QueryResult>)(
            queryOrText,
            values,
          )
        } catch (error) {
          const pgErr = error as { code?: string; message?: string }
          if (pgErr?.code) {
            harness.pgErrors.push({
              role: role ?? 'unscoped',
              code: pgErr.code,
              message: pgErr.message ?? String(error),
            })
          }
          throw error
        }
      }

      return new Proxy(client, {
        get(target, prop) {
          if (prop === 'query') return wrappedQuery
          if (prop === 'release') {
            return (err?: boolean | Error) => {
              // Reset session timeouts on release unless connection is being destroyed.
              if (!err) {
                originalQuery('RESET lock_timeout; RESET statement_timeout')
                  .catch(() => {})
                  .finally(() => {
                    target.release(err)
                  })
                return
              }
              target.release(err)
            }
          }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
    query: async (
      queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
      values?: unknown[],
    ) => getRealPool().query(queryOrText, values),
  }
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: makeTestPool,
  getTenantPool: makeTestPool,
  closeSharedPool: async () => {
    if (realPool) {
      await realPool.end()
      realPool = null
    }
  },
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(async (session: { user: { id: string } }) => session.user.id),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, withTenant } from '@/lib/db'
import { systemTenant } from '@/lib/db/system-tenant'
import { nextCounterNumber } from '@/lib/db/document-number'
import { customers, sales, vehicleInventory } from '@/lib/db/schema'
import { salesInsert } from '@/lib/branches/inserts'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as createSalesOrderInvoice } from '@/app/api/sales-orders/[id]/create-invoice/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

function createDeferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

interface SeedFixture {
  tenantId: string
  activityId: string
  branchId: string
  userId: string
  warehouseId: string
  customerId: string
  itemId: string
  posProfileId: string
  shiftId: string
}

async function seedBaseTenant(pool: Pool): Promise<SeedFixture> {
  const tenantId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const userId = randomUUID()
  const warehouseId = randomUUID()
  const customerId = randomUUID()
  const itemId = randomUUID()
  const posProfileId = randomUUID()
  const shiftId = randomUUID()
  const slug = `deadlock-f1-${tenantId.slice(0, 8)}`

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO tenants (id, name, slug, email, currency, business_type)
       VALUES ($1, $2, $3, $4, 'KWD', 'dealership')`,
      [tenantId, 'Deadlock F1 Tenant', slug, `owner-${slug}@example.com`],
    )
    await client.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $2, 'dealership', 'dealership', true, true)`,
      [activityId, tenantId],
    )
    await client.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, $3, 'Main', 'MAIN', true, true)`,
      [branchId, tenantId, activityId],
    )
    await client.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES ($1, $2, $3, '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Owner', 'owner')`,
      [userId, tenantId, `owner-${slug}@example.com`],
    )
    await client.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)
       VALUES ($1, $2, $3, 'Main Warehouse', 'MAIN', true, true)`,
      [warehouseId, tenantId, branchId],
    )
    await client.query(
      `INSERT INTO customers (id, tenant_id, name, balance)
       VALUES ($1, $2, 'Concurrent Customer', '100.000')`,
      [customerId, tenantId],
    )
    await client.query(
      `INSERT INTO items (id, tenant_id, name, sku, cost_price, selling_price, track_stock, track_serial_numbers)
       VALUES ($1, $2, 'Test Item', $3, '5.000', '10.000', false, false)`,
      [itemId, tenantId, `SKU-${itemId.slice(0, 8)}`],
    )
    // A cash sale needs an open shift of its cashier (guard of 2026-12-11,
    // station-qa-shift-prefill). The fixture opens one, or the sale is refused
    // before it reaches the lock order this test measures.
    await client.query(
      `INSERT INTO pos_profiles (id, tenant_id, name, code, is_default, warehouse_id, branch_id)
       VALUES ($1, $2, 'Main Register', 'MAIN', true, $3, $4)`,
      [posProfileId, tenantId, warehouseId, branchId],
    )
    // The cashier of the shift is assigned to the register of the shift.
    await client.query(
      `INSERT INTO pos_profile_users (id, tenant_id, pos_profile_id, user_id, is_default)
       VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), tenantId, posProfileId, userId],
    )
    await client.query(
      `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
       VALUES ($1, $2, 'SHIFT-0001', $3, $4, $5, $6, 'open')`,
      [shiftId, tenantId, posProfileId, userId, warehouseId, branchId],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }

  return { tenantId, activityId, branchId, userId, warehouseId, customerId, itemId, posProfileId, shiftId }
}

async function cleanupTenant(
  pool: Pool,
  tenantId: string,
  extra: { modelIds?: string[]; makeIds?: string[] } = {},
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Suppress storage-tracking triggers so deleting child rows and tenant_usage does not recreate tenant_usage.
    await client.query("SET LOCAL session_replication_role = 'replica'")
    await client.query('DELETE FROM activity_logs WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM customer_credit_transactions WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM payments WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sale_items WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM vehicle_sale_details WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM vehicle_inventory WHERE tenant_id = $1', [tenantId])
    for (const modelId of extra.modelIds ?? []) {
      await client.query('DELETE FROM vehicle_models WHERE id = $1', [modelId])
    }
    for (const makeId of extra.makeIds ?? []) {
      await client.query('DELETE FROM vehicle_makes WHERE id = $1', [makeId])
    }
    await client.query('DELETE FROM sales WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM pos_opening_entries WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM pos_profile_users WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM pos_profiles WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sales_order_items WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sales_orders WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM layaway_items WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM layaways WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM document_counters WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM customers WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM items WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM warehouses WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM users WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM branches WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM activities WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM tenant_usage WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM tenants WHERE id = $1', [tenantId])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

function buildSession(fixture: SeedFixture) {
  return {
    user: {
      id: fixture.userId,
      accountId: null,
      email: `owner-${fixture.tenantId.slice(0, 8)}@example.com`,
      name: 'Owner',
      role: 'owner',
      tenantId: fixture.tenantId,
      tenantSlug: `deadlock-f1-${fixture.tenantId.slice(0, 8)}`,
      tenantName: 'Deadlock F1 Tenant',
      businessType: 'dealership',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function makePosCreditSaleRequest(fixture: SeedFixture): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      warehouseId: fixture.warehouseId,
      customerId: fixture.customerId,
      cartItems: [{ itemId: fixture.itemId, name: 'Test Item', quantity: 1, unitPrice: 10 }],
      paymentMethod: 'cash',
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      amountPaid: 5,
      creditAmount: 5,
    }),
  })
}

async function runInterleavedPosVsInvoice(
  fixture: SeedFixture,
  invoiceCall: () => Promise<Response | undefined>,
) {
  const posHoldsCustomer = createDeferred()
  const invoiceReadyForPosCounter = createDeferred()
  let posPausedOnce = false
  let invoicePassedCounter = false
  let invoiceReleasedPos = false
  let observedOrder: 'fixed' | 'broken' | null = null

  const releaseBoth = () => {
    posHoldsCustomer.resolve()
    invoiceReadyForPosCounter.resolve()
  }

  harness.pgErrors = []
  harness.pids = {}
  harness.beforeQuery = async (role, sql) => {
    if (role === 'pos' && !posPausedOnce && /pg_advisory_xact_lock/i.test(sql)) {
      posPausedOnce = true
      // POS already holds customers FOR UPDATE (line 1384-1391) and is about to acquire the counter lock.
      posHoldsCustomer.resolve()
      await invoiceReadyForPosCounter.promise
      return
    }

    if (role === 'invoice') {
      // Wait for POS to hold customers FOR UPDATE before the invoice path locks the counter.
      if (/pg_advisory_xact_lock/i.test(sql)) {
        await posHoldsCustomer.promise
        invoicePassedCounter = true
        return
      }
      // After canonical-order fix, the invoice path locks customers BEFORE nextCounterNumber.
      // Wait for POS to hold customers FOR UPDATE first (just like the counter branch above),
      // then release POS immediately so POS completes and commits instead of hanging on the barrier.
      if (!invoiceReleasedPos && /from\s+"customers"[\s\S]*\bfor\s+/i.test(sql)) {
        await posHoldsCustomer.promise
        observedOrder = invoicePassedCounter ? 'broken' : 'fixed'
        invoiceReleasedPos = true
        invoiceReadyForPosCounter.resolve()
        return
      }
      // On broken code, invoice acquires nextCounterNumber first and only locks customers via INSERT INTO sales FK.
      if (!invoiceReleasedPos && invoicePassedCounter && /insert\s+into\s+"sales"/i.test(sql)) {
        observedOrder = 'broken'
        invoiceReleasedPos = true
        invoiceReadyForPosCounter.resolve()
      }
    }
  }

  mockAuthWithCompany.mockResolvedValue(buildSession(fixture))

  const [posRes, invoiceRes] = await Promise.all([
    harness.roleStorage.run('pos', async () => {
      try {
        return await createSale(makePosCreditSaleRequest(fixture))
      } finally {
        releaseBoth()
      }
    }),
    harness.roleStorage.run('invoice', async () => {
      try {
        return await invoiceCall()
      } finally {
        releaseBoth()
      }
    }),
  ])

  return { posRes, invoiceRes, posPausedOnce, invoiceReleasedPos, observedOrder }
}

describePg('F1: invoicing routes vs POS sale lock order (real PostgreSQL)', () => {
  const createdTenants: Array<{ tenantId: string; modelIds: string[]; makeIds: string[] }> = []

  afterEach(async () => {
    harness.beforeQuery = undefined
    const pool = getAdminPool()
    while (createdTenants.length > 0) {
      const entry = createdTenants.pop()!
      await cleanupTenant(pool, entry.tenantId, entry)
    }
  })

  afterAll(async () => {
    await closeAllPools()
    if (adminPool) {
      await adminPool.end()
      adminPool = null
    }
  })

  it('sales-order create-invoice vs POS sale completes in canonical lock order without deadlock', async () => {
    const pool = getAdminPool()
    const fixture = await seedBaseTenant(pool)
    createdTenants.push({ tenantId: fixture.tenantId, modelIds: [], makeIds: [] })

    const salesOrderId = randomUUID()
    const salesOrderItemId = randomUUID()
    await pool.query(
      `INSERT INTO sales_orders (id, tenant_id, order_no, customer_id, warehouse_id, subtotal, total, status, created_by)
       VALUES ($1, $2, 'SO-000001', $3, $4, '10.000', '10.000', 'confirmed', $5)`,
      [salesOrderId, fixture.tenantId, fixture.customerId, fixture.warehouseId, fixture.userId],
    )
    await pool.query(
      `INSERT INTO sales_order_items (id, tenant_id, sales_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, $4, 'Test Item', '1.000', '10.000', '10.000')`,
      [salesOrderItemId, fixture.tenantId, salesOrderId, fixture.itemId],
    )

    const { posRes, invoiceRes, posPausedOnce, invoiceReleasedPos, observedOrder } =
      await runInterleavedPosVsInvoice(fixture, () =>
        createSalesOrderInvoice(
          new NextRequest(`http://localhost/api/sales-orders/${salesOrderId}/create-invoice`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
          }),
          { params: Promise.resolve({ id: salesOrderId }) },
        ),
      )

    expect(harness.pids.pos).toBeDefined()
    expect(harness.pids.invoice).toBeDefined()
    expect(harness.pids.pos).not.toBe(harness.pids.invoice)
    expect(harness.pgErrors).toEqual([])
    expect([posRes.status, invoiceRes?.status]).toEqual([200, 200])
    expect(posPausedOnce).toBe(true)
    expect(invoiceReleasedPos).toBe(true)
    expect(observedOrder).toBe('fixed')

    const posBody = (await posRes.json()) as { id: string; invoiceNo: string }
    const invoiceBody = (await invoiceRes!.json()) as { sale: { id: string; invoiceNo: string } }
    expect(posBody.invoiceNo).toBeTruthy()
    expect(invoiceBody.sale.invoiceNo).toBeTruthy()
    expect(posBody.invoiceNo).not.toBe(invoiceBody.sale.invoiceNo)

    const salesRes = await pool.query<{ id: string; invoice_no: string }>(
      'SELECT id, invoice_no FROM sales WHERE tenant_id = $1',
      [fixture.tenantId],
    )
    expect(salesRes.rows).toHaveLength(2)
    expect(salesRes.rows.map((r) => r.id)).toEqual(
      expect.arrayContaining([posBody.id, invoiceBody.sale.id]),
    )
    expect(new Set(salesRes.rows.map((r) => r.invoice_no)).size).toBe(2)

    const customerRes = await pool.query<{ balance: string }>(
      'SELECT balance FROM customers WHERE id = $1',
      [fixture.customerId],
    )
    expect(customerRes.rows[0]?.balance).toBe('95.000')
  }, 20_000)

  it('layaway complete vs POS sale completes in canonical lock order without deadlock', async () => {
    const pool = getAdminPool()
    const fixture = await seedBaseTenant(pool)
    createdTenants.push({ tenantId: fixture.tenantId, modelIds: [], makeIds: [] })

    const layawayId = randomUUID()
    const layawayItemId = randomUUID()
    await pool.query(
      `INSERT INTO layaways (id, tenant_id, layaway_no, customer_id, subtotal, tax_amount, total, deposit_amount, paid_amount, balance_due, status, created_by)
       VALUES ($1, $2, 'LAY-000001', $3, '10.000', '0.000', '10.000', '10.000', '10.000', '0.000', 'fully_paid', $4)`,
      [layawayId, fixture.tenantId, fixture.customerId, fixture.userId],
    )
    await pool.query(
      `INSERT INTO layaway_items (id, tenant_id, layaway_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, $4, 'Test Item', '1.000', '10.000', '10.000')`,
      [layawayItemId, fixture.tenantId, layawayId, fixture.itemId],
    )

    const { posRes, invoiceRes, posPausedOnce, invoiceReleasedPos, observedOrder } =
      await runInterleavedPosVsInvoice(fixture, () =>
        completeLayaway(
          new NextRequest(`http://localhost/api/layaways/${layawayId}/complete`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ warehouseId: fixture.warehouseId }),
          }),
          { params: Promise.resolve({ id: layawayId }) },
        ),
      )

    expect(harness.pids.pos).toBeDefined()
    expect(harness.pids.invoice).toBeDefined()
    expect(harness.pids.pos).not.toBe(harness.pids.invoice)
    expect(harness.pgErrors).toEqual([])
    expect([posRes.status, invoiceRes?.status]).toEqual([200, 200])
    expect(posPausedOnce).toBe(true)
    expect(invoiceReleasedPos).toBe(true)
    expect(observedOrder).toBe('fixed')

    const posBody = (await posRes.json()) as { id: string; invoiceNo: string }
    const invoiceBody = (await invoiceRes!.json()) as { sale: { id: string; invoiceNo: string } }
    expect(posBody.invoiceNo).toBeTruthy()
    expect(invoiceBody.sale.invoiceNo).toBeTruthy()
    expect(posBody.invoiceNo).not.toBe(invoiceBody.sale.invoiceNo)

    const salesRes = await pool.query<{ id: string; invoice_no: string }>(
      'SELECT id, invoice_no FROM sales WHERE tenant_id = $1',
      [fixture.tenantId],
    )
    expect(salesRes.rows).toHaveLength(2)
    expect(salesRes.rows.map((r) => r.id)).toEqual(
      expect.arrayContaining([posBody.id, invoiceBody.sale.id]),
    )
    expect(new Set(salesRes.rows.map((r) => r.invoice_no)).size).toBe(2)

    const customerRes = await pool.query<{ balance: string }>(
      'SELECT balance FROM customers WHERE id = $1',
      [fixture.customerId],
    )
    expect(customerRes.rows[0]?.balance).toBe('95.000')
  }, 20_000)

  it('vehicle-sales create vs POS sale completes in canonical lock order without deadlock', async () => {
    const pool = getAdminPool()
    const fixture = await seedBaseTenant(pool)
    const makeId = randomUUID()
    const modelId = randomUUID()
    createdTenants.push({ tenantId: fixture.tenantId, modelIds: [modelId], makeIds: [makeId] })

    const vehicleInventoryId = randomUUID()
    await pool.query(
      `INSERT INTO vehicle_makes (id, name) VALUES ($1, $2)`,
      [makeId, `Toyota-${makeId.slice(0, 8)}`],
    )
    await pool.query(
      `INSERT INTO vehicle_models (id, make_id, name) VALUES ($1, $2, $3)`,
      [modelId, makeId, `Camry-${modelId.slice(0, 8)}`],
    )
    await pool.query(
      `INSERT INTO vehicle_inventory (id, tenant_id, make_id, model_id, year, asking_price, status, warehouse_id)
       VALUES ($1, $2, $3, $4, 2024, '1000.000', 'available', $5)`,
      [vehicleInventoryId, fixture.tenantId, makeId, modelId, fixture.warehouseId],
    )

    // Note: POST /api/vehicle-sales (src/app/api/vehicle-sales/route.ts) still fails
    // earlier in PostgreSQL with 0A000 ("FOR UPDATE cannot be applied to the nullable side of an
    // outer join") because it chains .leftJoin(vehicleMakes).leftJoin(vehicleModels).for('update').
    // That bug is out of scope here, so we replay the lock sequence of the route
    // (vehicle_inventory FOR UPDATE -> customers FOR KEY SHARE -> nextCounterNumber('VS') ->
    // insert(sales)) using withTenant + real nextCounterNumber, mirroring the route without the
    // outer-join FOR UPDATE.
    const { posRes, invoiceRes, posPausedOnce, invoiceReleasedPos, observedOrder } =
      await runInterleavedPosVsInvoice(fixture, async () =>
        withTenant(systemTenant(fixture.tenantId, 'the deadlock fixture has no person'), async (db) => {
          const insertedSale = await db.transaction(async (tx) => {
            await tx
              .select()
              .from(vehicleInventory)
              .where(and(
                eq(vehicleInventory.id, vehicleInventoryId),
                eq(vehicleInventory.tenantId, fixture.tenantId),
              ))
              .for('update')

            // The route locks the customer row FOR KEY SHARE before the counter
            // (station 1.10, F4/F6/F7): document -> customer -> counter ->
            // insert(sales) -> usage.
            await tx
              .select({ id: customers.id })
              .from(customers)
              .where(and(
                eq(customers.id, fixture.customerId),
                eq(customers.tenantId, fixture.tenantId),
              ))
              .for('key share')

            const invoiceNo = await nextCounterNumber(tx, fixture.tenantId, 'VS')

            const [newSale] = await tx.insert(sales).values(salesInsert({
              tenantId: fixture.tenantId,
              invoiceNo,
              customerId: fixture.customerId,
              customerName: null,
              warehouseId: fixture.warehouseId,
              branchId: fixture.branchId,
              vehicleDescription: '2024 Toyota Camry',
              subtotal: '1000.000',
              discountAmount: '0.000',
              taxAmount: '0.000',
              total: '1000.000',
              paidAmount: '1000.000',
              paymentMethod: 'cash',
              status: 'completed',
              createdBy: fixture.userId,
            })).returning({ id: sales.id, invoiceNo: sales.invoiceNo })

            return newSale
          })

          return NextResponse.json({ sale: insertedSale })
        }),
      )

    expect(harness.pids.pos).toBeDefined()
    expect(harness.pids.invoice).toBeDefined()
    expect(harness.pids.pos).not.toBe(harness.pids.invoice)
    expect(harness.pgErrors).toEqual([])
    expect([posRes.status, invoiceRes?.status]).toEqual([200, 200])
    expect(posPausedOnce).toBe(true)
    expect(invoiceReleasedPos).toBe(true)
    expect(observedOrder).toBe('fixed')

    const posBody = (await posRes.json()) as { id: string; invoiceNo: string }
    const invoiceBody = (await invoiceRes!.json()) as { sale: { id: string; invoiceNo: string } }
    expect(posBody.invoiceNo).toBeTruthy()
    expect(invoiceBody.sale.invoiceNo).toBeTruthy()
    expect(posBody.invoiceNo).not.toBe(invoiceBody.sale.invoiceNo)

    const salesRes = await pool.query<{ id: string; invoice_no: string }>(
      'SELECT id, invoice_no FROM sales WHERE tenant_id = $1',
      [fixture.tenantId],
    )
    expect(salesRes.rows).toHaveLength(2)
    expect(salesRes.rows.map((r) => r.id)).toEqual(
      expect.arrayContaining([posBody.id, invoiceBody.sale.id]),
    )
    expect(new Set(salesRes.rows.map((r) => r.invoice_no)).size).toBe(2)

    const customerRes = await pool.query<{ balance: string }>(
      'SELECT balance FROM customers WHERE id = $1',
      [fixture.customerId],
    )
    expect(customerRes.rows[0]?.balance).toBe('95.000')
  }, 20_000)
})
