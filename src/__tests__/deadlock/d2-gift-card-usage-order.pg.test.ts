/** @jest-environment node */

/**
 * D2 Deadlock Reproduction:
 *
 * Canonical lock order puts document / gift-card locks BEFORE insert(sales) and tenant_usage:
 *   gift_cards (FOR UPDATE) -> counter -> insert(sales) -> tenant_usage
 *
 * Current broken lock order:
 *   1) POST /api/sales with paymentMethod='gift_card' (src/app/api/sales/route.ts):
 *      - line 1838:      INSERT INTO sales -> AFTER INSERT trigger track_sales_usage -> locks tenant_usage(tenantId)
 *      - line 1955:      INSERT INTO payments -> AFTER INSERT trigger track_storage -> locks tenant_usage(tenantId)
 *      - line 1979-1983: SELECT ... FROM gift_cards ... FOR UPDATE
 *   2) POST /api/gift-cards/[id]/redeem (src/app/api/gift-cards/[id]/redeem/route.ts):
 *      - line 118-125:   SELECT ... FROM gift_cards ... FOR UPDATE
 *      - line 189-197:   INSERT INTO gift_card_transactions -> AFTER INSERT trigger track_storage -> locks tenant_usage(tenantId)
 *
 * When POS gift-card payment and standalone gift-card redeem run concurrently on the same card:
 * POS holds tenant_usage and waits on gift_cards(FOR UPDATE), while redeem holds gift_cards(FOR UPDATE)
 * and waits on tenant_usage -> PostgreSQL 40P01 deadlock_detected.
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

type WorkerRole = 'pos' | 'redeem'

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

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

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
import { POST as redeemGiftCard } from '@/app/api/gift-cards/[id]/redeem/route'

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
  itemId: string
  giftCardId: string
}

async function seedFixture(pool: Pool): Promise<SeedFixture> {
  const tenantId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const userId = randomUUID()
  const warehouseId = randomUUID()
  const itemId = randomUUID()
  const giftCardId = randomUUID()
  const slug = `deadlock-d2-${tenantId.slice(0, 8)}`

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO tenants (id, name, slug, email, currency, business_type)
       VALUES ($1, $2, $3, $4, 'KWD', 'retail')`,
      [tenantId, 'Deadlock D2 Tenant', slug, `owner-${slug}@example.com`],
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
      `INSERT INTO items (id, tenant_id, name, sku, cost_price, selling_price, track_stock, track_serial_numbers)
       VALUES ($1, $2, 'Test Item', $3, '5.000', '10.000', false, false)`,
      [itemId, tenantId, `SKU-${itemId.slice(0, 8)}`],
    )
    await client.query(
      `INSERT INTO gift_cards (id, tenant_id, card_number, initial_balance, current_balance, status, created_by)
       VALUES ($1, $2, $3, '100.000', '100.000', 'active', $4)`,
      [giftCardId, tenantId, `GC-${giftCardId.slice(0, 8)}`, userId],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }

  return { tenantId, activityId, branchId, userId, warehouseId, itemId, giftCardId }
}

async function cleanupTenant(pool: Pool, tenantId: string): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL session_replication_role = 'replica'")
    await client.query('DELETE FROM activity_logs WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM gift_card_transactions WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM gift_cards WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM payments WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sale_items WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM sales WHERE tenant_id = $1', [tenantId])
    await client.query('DELETE FROM document_counters WHERE tenant_id = $1', [tenantId])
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

describePg('D2: POS gift-card payment vs gift-card redeem lock order (real PostgreSQL)', () => {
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

  it('POS gift-card payment vs gift-card redeem completes in canonical lock order without deadlock', async () => {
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
        tenantSlug: `deadlock-d2-${fixture.tenantId.slice(0, 8)}`,
        tenantName: 'Deadlock D2 Tenant',
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
      },
    })

    const redeemHoldsCard = createDeferred()
    const posReadyForRedeemUsage = createDeferred()
    let redeemPausedOnce = false
    let posInsertedSale = false
    let posReleasedRedeem = false
    let posWaitedForRedeemCard = false
    let observedOrder: 'fixed' | 'broken' | null = null

    const releaseBoth = () => {
      redeemHoldsCard.resolve()
      posReadyForRedeemUsage.resolve()
    }

    harness.pgErrors = []
    harness.pids = {}
    harness.beforeQuery = async (role, sql) => {
      if (role === 'redeem' && !redeemPausedOnce && /insert\s+into\s+"gift_card_transactions"/i.test(sql)) {
        redeemPausedOnce = true
        // Redeem already holds gift_cards FOR UPDATE (line 118-125) and is about to insert gift_card_transactions (triggering tenant_usage lock).
        redeemHoldsCard.resolve()
        await posReadyForRedeemUsage.promise
        return
      }

      if (role === 'pos') {
        if (!posWaitedForRedeemCard && (/insert\s+into\s+"sales"/i.test(sql) || /from\s+"gift_cards"[\s\S]*\bfor\s+/i.test(sql))) {
          posWaitedForRedeemCard = true
          await redeemHoldsCard.promise
        }
        if (/insert\s+into\s+"sales"/i.test(sql)) {
          posInsertedSale = true
          return
        }
        if (!posReleasedRedeem && /from\s+"gift_cards"[\s\S]*\bfor\s+/i.test(sql)) {
          if (posInsertedSale) {
            // Broken order: POS inserted sales (holds tenant_usage) before locking gift_cards.
            // Release redeem right before gift_cards lock to reproduce the deadlock.
            observedOrder = 'broken'
          } else {
            // Fixed order: POS locks gift_cards before insert(sales).
            // Release redeem so redeem completes and commits cleanly before POS acquires gift_cards.
            observedOrder = 'fixed'
          }
          posReleasedRedeem = true
          posReadyForRedeemUsage.resolve()
        }
      }
    }

    const posReq = new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        warehouseId: fixture.warehouseId,
        cartItems: [{ itemId: fixture.itemId, name: 'Test Item', quantity: 1, unitPrice: 10 }],
        paymentMethod: 'gift_card',
        giftCardId: fixture.giftCardId,
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        amountPaid: 10,
        creditAmount: 0,
      }),
    })

    const redeemReq = new NextRequest(`http://localhost/api/gift-cards/${fixture.giftCardId}/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        amount: 10,
      }),
    })

    const [posRes, redeemRes] = await Promise.all([
      harness.roleStorage.run('pos', async () => {
        try {
          return await createSale(posReq)
        } finally {
          releaseBoth()
        }
      }),
      harness.roleStorage.run('redeem', async () => {
        try {
          return await redeemGiftCard(redeemReq, {
            params: Promise.resolve({ id: fixture.giftCardId }),
          })
        } finally {
          releaseBoth()
        }
      }),
    ])

    expect(harness.pids.pos).toBeDefined()
    expect(harness.pids.redeem).toBeDefined()
    expect(harness.pids.pos).not.toBe(harness.pids.redeem)
    expect(harness.pgErrors).toEqual([])
    expect([posRes.status, redeemRes.status]).toEqual([200, 200])
    expect(posWaitedForRedeemCard).toBe(true)
    expect(posReleasedRedeem).toBe(true)
    expect(posInsertedSale).toBe(true)
    expect(observedOrder).toBe('fixed')

    const cardRes = await pool.query<{ current_balance: string }>(
      'SELECT current_balance FROM gift_cards WHERE id = $1',
      [fixture.giftCardId],
    )
    expect(cardRes.rows[0]?.current_balance).toBe('80.000')
  }, 20_000)
})
