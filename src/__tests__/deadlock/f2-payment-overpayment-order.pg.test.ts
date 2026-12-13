/** @jest-environment node */

/**
 * F2 Deadlock Reproduction (station 1.10):
 *
 * Canonical lock order (POST /api/sales, src/app/api/sales/route.ts):
 *   - line 1384-1391: SELECT id FROM customers ... FOR UPDATE (when customerRowChanges)
 *   - line 1835:      nextCounterNumber(tx, tenantId, 'INV')
 *   - line 1838:      INSERT INTO sales -> AFTER INSERT trigger track_sales_usage -> locks tenant_usage(tenantId)
 *
 * Broken lock order in payment overpayment-to-credit (src/app/api/sales/[id]/payments/route.ts):
 *   - line 281-288: SELECT ... FROM sales ... FOR UPDATE
 *   - line 338:     only locks customers if creditUsed > 0 (SKIPPED when creditAmount = 0)
 *   - line 363:     INSERT INTO payments -> AFTER INSERT trigger track_storage (0096) -> locks tenant_usage(tenantId)
 *   - line 391-398: SELECT ... FROM customers ... FOR UPDATE
 *
 * When POS sale runs concurrently with payment overpayment-to-credit (creditAmount = 0) for the
 * same tenant and customer, POS holds customers(FOR UPDATE) and waits on tenant_usage while
 * payment holds tenant_usage and waits on customers(FOR UPDATE) -> PostgreSQL 40P01 deadlock_detected.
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
      `INSERT INTO sales (id, tenant_id, invoice_no, customer_id, warehouse_id, branch_id, subtotal, total, paid_amount, status, created_by)
       VALUES ($1, $2, 'INV-SEED-0001', $3, $4, $5, '10.000', '10.000', '0.000', 'pending', $6)`,
      [pendingSaleId, tenantId, customerId, warehouseId, branchId, userId],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }

  return { tenantId, activityId, branchId, userId, warehouseId, customerId, itemId, pendingSaleId, posProfileId, shiftId }
}

async function cleanupTenant(pool: Pool, tenantId: string): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL session_replication_role = 'replica'")
    await client.query('DELETE FROM activity_logs WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM customer_credit_transactions WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM payments WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sale_items WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sales WHERE tenant_id = $1', [tenantId])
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

describePg('F2: payment overpayment-to-credit vs POS sale lock order (real PostgreSQL)', () => {
  const createdTenants: string[] = []

  afterEach(async () => {
    harness.beforeQuery = undefined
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

  it('overpayment-to-credit payment vs POS sale completes in canonical lock order without deadlock', async () => {
    const pool = getAdminPool()
    const fixture = await seedFixture(pool)
    createdTenants.push(fixture.tenantId)

    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: fixture.userId,
        accountId: null,
        email: `owner-${fixture.tenantId.slice(0, 8)}@example.com`,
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
    })

    const posHoldsCustomer = createDeferred()
    const paymentReadyForPosUsage = createDeferred()
    let posPausedOnce = false
    let paymentInsertedPayment = false
    let paymentReleasedPos = false
    let observedOrder: 'fixed' | 'broken' | null = null

    const releaseBoth = () => {
      posHoldsCustomer.resolve()
      paymentReadyForPosUsage.resolve()
    }

    harness.pgErrors = []
    harness.pids = {}
    harness.beforeQuery = async (role, sql) => {
      if (role === 'pos' && !posPausedOnce && /insert\s+into\s+"sales"/i.test(sql)) {
        posPausedOnce = true
        // POS already holds customers FOR UPDATE (line 1384-1391) and is about to insert into sales (triggering tenant_usage lock).
        posHoldsCustomer.resolve()
        await paymentReadyForPosUsage.promise
        return
      }

      if (role === 'payment') {
        if (/from\s+"sales"[\s\S]*\bfor\s+update\b/i.test(sql)) {
          await posHoldsCustomer.promise
          return
        }
        if (/insert\s+into\s+"payments"/i.test(sql)) {
          paymentInsertedPayment = true
          return
        }
        if (!paymentReleasedPos && /from\s+"customers"[\s\S]*\bfor\s+/i.test(sql)) {
          if (paymentInsertedPayment) {
            // Broken order: payment already inserted payments (holds tenant_usage) before locking customers.
            observedOrder = 'broken'
          } else {
            // Fixed order: payment locks customers before insert(payments).
            observedOrder = 'fixed'
          }
          paymentReleasedPos = true
          paymentReadyForPosUsage.resolve()
        }
      }
    }

    const posReq = new NextRequest('http://localhost/api/sales', {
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

    const paymentReq = new NextRequest(`http://localhost/api/sales/${fixture.pendingSaleId}/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        amount: 15,
        method: 'cash',
        creditAmount: 0,
        addOverpaymentToCredit: true,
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
    expect(paymentReleasedPos).toBe(true)
    expect(paymentInsertedPayment).toBe(true)
    expect(observedOrder).toBe('fixed')

    // Seeded customer balance is '100.000'. POS deducts 5.000 credit, and payment overpays 15.000 on a 10.000 sale (+5.000 credit).
    const customerRes = await pool.query<{ balance: string }>(
      'SELECT balance FROM customers WHERE id = $1',
      [fixture.customerId],
    )
    expect(customerRes.rows[0]?.balance).toBe('100.000')
  }, 20_000)
})
