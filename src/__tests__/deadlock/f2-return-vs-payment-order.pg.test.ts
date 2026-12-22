/** @jest-environment node */

/**
 * F2: a POS return and a collection of its original invoice.
 * Different cashiers each lock their own shift before contending on the
 * same original sale row.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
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

type WorkerRole = 'pos' | 'payment'

interface CapturedPgError {
  role: WorkerRole | 'unscoped'
  code: string | undefined
  message: string
}

interface WorkerHarness {
  roleStorage: AsyncLocalStorage<WorkerRole>
  pgErrors: CapturedPgError[]
  pids: Partial<Record<WorkerRole, number>>
  beforeQuery?: (role: WorkerRole, sql: string, pid: number, params: unknown[]) => Promise<void>
  afterQuery?: (role: WorkerRole, sql: string, pid: number, params: unknown[]) => Promise<void>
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

function lockingStatement(sql: string): string | undefined {
  if (/pg_advisory_xact_lock/i.test(sql) && /pos_open_table_bills/i.test(sql)) return 'branch-bills'
  if (!/\bfor\s+(?:no\s+key\s+)?update\b/i.test(sql)) return undefined
  if (/from\s+"pos_opening_entries"/i.test(sql)) return 'shift'
  if (/from\s+"sales"/i.test(sql)) return 'sale'
  if (/from\s+"customers"/i.test(sql)) return 'customer'
  return sql
}

async function waitForBlocking(pool: Pool, posPid: number, paymentPid: number): Promise<boolean> {
  const deadline = Date.now() + 3_000
  while (Date.now() < deadline) {
    const { rows } = await pool.query<{ waiting: boolean }>(
      'SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS waiting',
      [posPid, paymentPid],
    )
    if (rows[0]?.waiting) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

function makeTestPool() {
  return {
    connect: async (): Promise<PoolClient> => {
      const client = await getRealPool().connect()
      const role = harness.roleStorage.getStore()
      await client.query("SET lock_timeout = '5000ms'; SET statement_timeout = '5000ms'")

      const pidRes = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      const pid = pidRes.rows[0].pid

      const originalQuery = client.query.bind(client)
      const wrappedQuery = async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ): Promise<QueryResult> => {
        const sql = queryText(queryOrText)
        const params = values ?? (typeof queryOrText === 'string' ? [] : queryOrText.values ?? [])
        if (role && harness.beforeQuery) {
          await harness.beforeQuery(role, sql, pid, params)
        }
        let result: QueryResult
        try {
          result = await (originalQuery as (q: unknown, v?: unknown[]) => Promise<QueryResult>)(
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
        if (role && harness.afterQuery) {
          await harness.afterQuery(role, sql, pid, params)
        }
        return result
      }

      return new Proxy(client, {
        get(target, prop) {
          if (prop === 'query') return wrappedQuery
          if (prop === 'release') {
            return (err?: boolean | Error) => {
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
import { closeAllPools } from '@/lib/db'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'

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
  pendingSaleId: string
  posProfileId: string
  shiftId: string
  collectorId: string
  collectorShiftId: string
  originalSaleItemId: string
}

async function seedFixture(pool: Pool): Promise<SeedFixture> {
  const tenantId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const userId = randomUUID()
  const warehouseId = randomUUID()
  const customerId = randomUUID()
  const itemId = randomUUID()
  const pendingSaleId = randomUUID()
  const posProfileId = randomUUID()
  const shiftId = randomUUID()
  const collectorId = randomUUID()
  const collectorProfileId = randomUUID()
  const collectorShiftId = randomUUID()
  const originalSaleItemId = randomUUID()
  const slug = `deadlock-f2-${tenantId.slice(0, 8)}`

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO tenants (id, name, slug, email, currency, business_type)
       VALUES ($1, $2, $3, $4, 'KWD', 'retail')`,
      [tenantId, 'Deadlock F2 Tenant', slug, `owner-${slug}@example.com`],
    )
    await client.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $2, 'retail', 'retail', true, true)`,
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
       VALUES ($1, $2, 'Overpayment Customer', '100.000')`,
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
    await client.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES ($1, $2, $3, '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Collector', 'owner')`,
      [collectorId, tenantId, `collector-${slug}@example.com`],
    )
    await client.query(
      `INSERT INTO pos_profiles (id, tenant_id, name, code, warehouse_id, branch_id)
       VALUES ($1, $2, 'Collector Register', 'COLLECTOR', $3, $4)`,
      [collectorProfileId, tenantId, warehouseId, branchId],
    )
    await client.query(
      `INSERT INTO pos_profile_users (id, tenant_id, pos_profile_id, user_id, is_default)
       VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), tenantId, collectorProfileId, collectorId],
    )
    await client.query(
      `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
       VALUES ($1, $2, 'SHIFT-0002', $3, $4, $5, $6, 'open')`,
      [collectorShiftId, tenantId, collectorProfileId, collectorId, warehouseId, branchId],
    )
    await client.query(
      `INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
       VALUES ($1, $2, 'cash', '100.000')`,
      [tenantId, shiftId],
    )
    // Legacy cash header: 30.000 sold, 10.000 paid, 20.000 outstanding.
    await client.query(
      `INSERT INTO sales (id, tenant_id, invoice_no, customer_id, warehouse_id, branch_id, subtotal, total, paid_amount, payment_method, status, created_by, pos_opening_entry_id)
       VALUES ($1, $2, 'INV-SEED-0001', $3, $4, $5, '30.000', '30.000', '10.000', 'cash', 'partial', $6, $7)`,
      [pendingSaleId, tenantId, customerId, warehouseId, branchId, userId, shiftId],
    )
    await client.query(
      `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, $4, 'Test Item', '3.000', '10.000', '30.000')`,
      [originalSaleItemId, tenantId, pendingSaleId, itemId],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }

  return { tenantId, activityId, branchId, userId, warehouseId, customerId, itemId, pendingSaleId, posProfileId, shiftId, collectorId, collectorShiftId, originalSaleItemId }
}

async function cleanupTenant(pool: Pool, tenantId: string): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL session_replication_role = 'replica'")
    await client.query('DELETE FROM activity_logs WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM customer_credit_transactions WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM refunds WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM payments WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sale_items WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sales WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM pos_opening_balances WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM pos_opening_entries WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM pos_profile_users WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM pos_profiles WHERE tenant_id = $1', [tenantId])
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

describePg('F2: return vs payment lock order (real PostgreSQL)', () => {
  const createdTenants: string[] = []

  afterEach(async () => {
    harness.beforeQuery = undefined
    harness.afterQuery = undefined
    const pool = getAdminPool()
    while (createdTenants.length > 0) {
      const tenantId = createdTenants.pop()!
      await cleanupTenant(pool, tenantId)
    }
  })

  afterAll(async () => {
    await closeAllPools()
    if (adminPool) {
      await adminPool.end()
      adminPool = null
    }
  })

  it('return and collection serialize on the original sale row with separate cashier shifts', async () => {
    const pool = getAdminPool()
    const fixture = await seedFixture(pool)
    createdTenants.push(fixture.tenantId)

    mockAuthWithCompany.mockImplementation(async () => ({
      user: {
        id: harness.roleStorage.getStore() === 'payment' ? fixture.collectorId : fixture.userId,
        accountId: null,
        email: `${harness.roleStorage.getStore() === 'payment' ? 'collector' : 'owner'}-deadlock-f2-${fixture.tenantId.slice(0, 8)}@example.com`,
        name: 'Owner',
        role: 'owner',
        tenantId: fixture.tenantId,
        tenantSlug: `deadlock-f2-${fixture.tenantId.slice(0, 8)}`,
        tenantName: 'Deadlock F2 Tenant',
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
      },
    }))

    const posHoldsSale = createDeferred()
    const paymentIssuingSale = createDeferred()
    let posPausedOnce = false
    let paymentWaitedOnSale = false
    const lockOrder: Record<WorkerRole, string[]> = { pos: [], payment: [] }

    const releaseBoth = () => {
      posHoldsSale.resolve()
      paymentIssuingSale.resolve()
    }

    const locksOriginalSale = (sql: string, params: unknown[]) =>
      lockingStatement(sql) === 'sale' && params.includes(fixture.pendingSaleId)

    harness.pgErrors = []
    harness.pids = {}
    harness.beforeQuery = async (role, sql, pid, params) => {
      const lock = lockingStatement(sql)
      if (lock) lockOrder[role].push(lock)

      if (role === 'payment' && locksOriginalSale(sql, params)) {
        harness.pids.payment = pid
        paymentIssuingSale.resolve()
      }
    }
    harness.afterQuery = async (role, sql, pid, params) => {
      if (role === 'pos' && !posPausedOnce && locksOriginalSale(sql, params)) {
        // An ordinary retail return has no restaurant order or split part,
        // so it does not take the branch-bills lock. Both routes lock the
        // original sale FOR UPDATE before locking the customer.
        // Pause after PostgreSQL has acquired the sale lock, before the return
        // can proceed to the customer lock or commit.
        posPausedOnce = true
        harness.pids.pos = pid
        posHoldsSale.resolve()
        await paymentIssuingSale.promise
        const paymentPid = harness.pids.payment
        if (paymentPid !== undefined) {
          paymentWaitedOnSale = await waitForBlocking(pool, pid, paymentPid)
        }
      }
    }

    const posReq = new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({
        warehouseId: fixture.warehouseId,
        customerId: fixture.customerId,
        cartItems: [{
          itemId: fixture.itemId, originalSaleItemId: fixture.originalSaleItemId,
          name: 'Test Item', quantity: -2, unitPrice: 10, total: -20,
        }],
        isReturn: true,
        returnAgainst: fixture.pendingSaleId,
        refundMethod: 'cash',
        refundAmount: 20,
        subtotal: -20,
        discount: 0,
        tax: 0,
        total: -20,
      }),
    })

    const paymentReq = new NextRequest(`http://localhost/api/sales/${fixture.pendingSaleId}/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        amount: 5,
        method: 'cash',
        creditAmount: 0,
        addOverpaymentToCredit: false,
      }),
    })

    const [posRes, paymentRes] = await Promise.all([
      harness.roleStorage.run('pos', async () => {
        try {
          return await createSale(posReq)
        } finally {
          releaseBoth()
        }
      }),
      harness.roleStorage.run('payment', async () => {
        try {
          await posHoldsSale.promise
          return await addSalePayment(paymentReq, {
            params: Promise.resolve({ id: fixture.pendingSaleId }),
          })
        } finally {
          releaseBoth()
        }
      }),
    ])

    expect(harness.pids.pos).toBeDefined()
    expect(harness.pids.payment).toBeDefined()
    expect(harness.pids.pos).not.toBe(harness.pids.payment)
    expect(harness.pgErrors).toEqual([])
    expect([posRes.status, paymentRes.status]).toEqual([200, 200])
    expect(posPausedOnce).toBe(true)
    expect(paymentWaitedOnSale).toBe(true)
    expect(lockOrder.payment[0]).toBe('shift')
    expect(lockOrder.payment.filter((lock) => ['shift', 'branch-bills', 'sale', 'customer'].includes(lock)))
      .toEqual(['shift', 'branch-bills', 'sale', 'customer'])

    expect(lockOrder.pos[0]).toBe('shift')
    expect(lockOrder.pos.indexOf('sale')).toBeGreaterThan(0)
    expect(lockOrder.pos.indexOf('customer')).toBeGreaterThan(lockOrder.pos.indexOf('sale'))

    // Returning 20.000 refunds the original 10.000 cash and cancels 10.000
    // of the receivable. Collecting 5.000 leaves 5.000 outstanding.
    expect(await paymentRes.json()).toMatchObject({ totalPaid: 15, balanceDue: 5, status: 'partial' })
    const original = await pool.query(
      'SELECT total, paid_amount, status FROM sales WHERE id = $1',
      [fixture.pendingSaleId],
    )
    expect(original.rows).toEqual([{ total: '30.000', paid_amount: '15.000', status: 'partial' }])
    const returns = await pool.query(
      'SELECT id, total, paid_amount, status FROM sales WHERE return_against = $1 AND is_return',
      [fixture.pendingSaleId],
    )
    expect(returns.rows).toEqual([{
      id: expect.any(String), total: '20.000', paid_amount: '0.000', status: 'completed',
    }])
    const refunds = await pool.query(
      'SELECT amount, method, sale_id FROM refunds WHERE original_sale_id = $1',
      [fixture.pendingSaleId],
    )
    expect(refunds.rows).toEqual([{ amount: '10.000', method: 'cash', sale_id: returns.rows[0].id }])
    const receipts = await pool.query(
      'SELECT amount, applied_amount, method, pos_opening_entry_id FROM payments WHERE sale_id = $1 ORDER BY amount DESC',
      [fixture.pendingSaleId],
    )
    expect(receipts.rows).toEqual([
      { amount: '10.000', applied_amount: '10.000', method: 'cash', pos_opening_entry_id: null },
      { amount: '5.000', applied_amount: '5.000', method: 'cash', pos_opening_entry_id: fixture.collectorShiftId },
    ])
    const refundPayments = await pool.query(
      'SELECT amount, method, pos_opening_entry_id FROM payments WHERE sale_id = $1',
      [returns.rows[0].id],
    )
    expect(refundPayments.rows).toEqual([
      { amount: '-10.000', method: 'cash', pos_opening_entry_id: fixture.shiftId },
    ])
    const customer = await pool.query('SELECT balance FROM customers WHERE id = $1', [fixture.customerId])
    expect(customer.rows).toEqual([{ balance: '100.000' }])
  }, 20_000)
})
