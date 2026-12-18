/** @jest-environment node */

/**
 * Two PARALLEL retries of the same verified approval of one attempt.
 *
 * A manager who verifies an approval creates the sale of the snapshot the
 * attempt protected. The answer of that sale can be lost (a crash, a timeout,
 * a closed tab) and the decision is then sent again: the attempt is still
 * approved, so the sale has to be created again. Two of those retries that run
 * at the same time must create ONE sale and settle the attempt once.
 *
 * The wait is proved on the real backend: the second connection blocks on the
 * first one, and pg_blocking_pids names the backend of the first.
 *
 * The test runs on a local PostgreSQL only (DATABASE_URL on localhost). It uses
 * its own pools, it never touches another database, and it cleans up the tenant
 * it seeded.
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
const LOCAL_DATABASE_URL = isLocalPgUrl(RAW_DATABASE_URL) ? RAW_DATABASE_URL : null
const describePg = LOCAL_DATABASE_URL ? describe : describe.skip

type WorkerRole = 'first' | 'second'

interface WorkerHarness {
  roleStorage: AsyncLocalStorage<WorkerRole>
  pids: Partial<Record<WorkerRole, number>>
  beforeQuery?: (role: WorkerRole, sql: string, pid: number, params: unknown[]) => Promise<void>
  afterQuery?: (role: WorkerRole, sql: string, pid: number, params: unknown[]) => Promise<void>
}

const harness: WorkerHarness = {
  roleStorage: new AsyncLocalStorage<WorkerRole>(),
  pids: {},
}

let realPool: Pool | null = null
let adminPool: Pool | null = null

function getRealPool(): Pool {
  if (!LOCAL_DATABASE_URL) throw new Error('LOCAL_DATABASE_URL is not configured')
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

/** The privileged pool: it only seeds, cleans up and reads pg_blocking_pids. */
function getAdminPool(): Pool {
  if (!LOCAL_DATABASE_URL) throw new Error('LOCAL_DATABASE_URL is not configured')
  if (!adminPool) {
    adminPool = new Pool({
      connectionString: LOCAL_DATABASE_URL,
      max: 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    })
  }
  return adminPool
}

function queryText(queryOrText: string | { text: string }): string {
  return typeof queryOrText === 'string' ? queryOrText : queryOrText.text
}

/** The statement that reserves the idempotency key of the sale of the attempt. */
function reservesSaleKey(sql: string): boolean {
  return /insert\s+into\s+"?idempotency_keys"?/i.test(sql)
}

/** True while the waiter backend is blocked by the blocker backend. */
async function waitForBlocking(pool: Pool, blocker: number, waiter: number): Promise<boolean> {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const { rows } = await pool.query<{ waiting: boolean }>(
      'SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS waiting',
      [blocker, waiter],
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
      await client.query("SET lock_timeout = '15000ms'; SET statement_timeout = '15000ms'")

      const pidRes = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      const pid = pidRes.rows[0].pid

      const originalQuery = client.query.bind(client)
      const wrappedQuery = async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ): Promise<QueryResult> => {
        const sql = queryText(queryOrText)
        const params = values ?? (typeof queryOrText === 'string' ? [] : queryOrText.values ?? [])
        if (role && harness.beforeQuery) await harness.beforeQuery(role, sql, pid, params)
        const result = await (originalQuery as (q: unknown, v?: unknown[]) => Promise<QueryResult>)(
          queryOrText,
          values,
        )
        if (role && harness.afterQuery) await harness.afterQuery(role, sql, pid, params)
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
                  .finally(() => { target.release(err) })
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

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
}))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools } from '@/lib/db'
import { hashRequest } from '@/lib/idempotency'
import { POST as resolveAttempt } from '@/app/api/pos/payment-attempts/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

function createDeferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((res) => { resolve = res })
  return { promise, resolve }
}

interface Fixture {
  tenantId: string
  branchId: string
  cashierId: string
  managerId: string
  warehouseId: string
  itemId: string
  shiftId: string
  attemptKey: string
}

const IDENTITY = { terminalId: 'POS-1', businessDate: '2026-12-18' }
const TOTAL = '1.250'

async function seedFixture(pool: Pool): Promise<Fixture> {
  const tenantId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const cashierId = randomUUID()
  const managerId = randomUUID()
  const warehouseId = randomUUID()
  const itemId = randomUUID()
  const posProfileId = randomUUID()
  const shiftId = randomUUID()
  const slug = 'double-retry-' + tenantId.slice(0, 8)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      'INSERT INTO tenants (id, name, slug, email, currency, business_type) VALUES ($1, $2, $3, $4, $5, $6)',
      [tenantId, 'Double Retry Tenant', slug, 'owner-' + slug + '@example.com', 'KWD', 'retail'],
    )
    await client.query(
      'INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES ($1, $2, $3, $4, true, true)',
      [activityId, tenantId, 'retail', 'retail'],
    )
    await client.query(
      'INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES ($1, $2, $3, $4, $5, true, true)',
      [branchId, tenantId, activityId, 'Main', 'MAIN'],
    )
    await client.query(
      'INSERT INTO users (id, tenant_id, email, password_hash, full_name, role) VALUES ($1, $2, $3, $4, $5, $6)',
      [cashierId, tenantId, 'cashier-' + slug + '@example.com',
        '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Cashier', 'cashier'],
    )
    await client.query(
      'INSERT INTO users (id, tenant_id, email, password_hash, full_name, role) VALUES ($1, $2, $3, $4, $5, $6)',
      [managerId, tenantId, 'manager-' + slug + '@example.com',
        '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Manager', 'owner'],
    )
    await client.query(
      'INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES ($1, $2, $3, $4, $5, true, true)',
      [warehouseId, tenantId, branchId, 'Main Warehouse', 'MAIN'],
    )
    await client.query(
      'INSERT INTO items (id, tenant_id, name, sku, cost_price, selling_price, track_stock, track_serial_numbers) VALUES ($1, $2, $3, $4, $5, $6, false, false)',
      [itemId, tenantId, 'Test Item', 'SKU-' + itemId.slice(0, 8), '0.500', '1.250'],
    )
    await client.query(
      'INSERT INTO pos_profiles (id, tenant_id, name, code, is_default, warehouse_id, branch_id) VALUES ($1, $2, $3, $4, true, $5, $6)',
      [posProfileId, tenantId, 'Main Register', 'MAIN', warehouseId, branchId],
    )
    await client.query(
      'INSERT INTO pos_profile_users (id, tenant_id, pos_profile_id, user_id, is_default) VALUES ($1, $2, $3, $4, true)',
      [randomUUID(), tenantId, posProfileId, cashierId],
    )
    await client.query(
      'INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [shiftId, tenantId, 'SHIFT-0001', posProfileId, cashierId, warehouseId, branchId, 'open'],
    )
    await client.query(
      "INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount) VALUES ($1, $2, 'cash', '0.000')",
      [tenantId, shiftId],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  return { tenantId, branchId, cashierId, managerId, warehouseId, itemId, shiftId, attemptKey: randomUUID() }
}

async function cleanupTenant(pool: Pool, tenantId: string): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL session_replication_role = 'replica'")
    for (const table of [
      'activity_logs', 'customer_credit_transactions', 'refunds', 'payments', 'sale_items', 'sales',
      'pos_payment_attempts', 'idempotency_keys', 'gift_card_transactions', 'gift_cards',
      'loyalty_transactions', 'pos_opening_balances', 'pos_opening_entries', 'pos_profile_users',
      'pos_profiles', 'document_counters', 'warehouse_stock', 'customers', 'items', 'warehouses',
      'users', 'branches', 'activities', 'tenant_usage',
    ]) {
      await client.query('DELETE FROM ' + table + ' WHERE tenant_id = $1', [tenantId])
    }
    await client.query('DELETE FROM tenants WHERE id = $1', [tenantId])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

describePg('two parallel retries of one verified approval (real PostgreSQL)', () => {
  const oldRole = process.env.DATABASE_APP_ROLE
  const createdTenants: string[] = []

  beforeAll(() => {
    // The role the app path switches to inside the transaction (SET LOCAL ROLE).
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterEach(async () => {
    harness.beforeQuery = undefined
    harness.afterQuery = undefined
    harness.pids = {}
    const pool = getAdminPool()
    while (createdTenants.length > 0) await cleanupTenant(pool, createdTenants.pop()!)
  })

  afterAll(async () => {
    if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = oldRole
    await closeAllPools()
    if (adminPool) {
      await adminPool.end()
      adminPool = null
    }
  })

  it('creates exactly one sale and settles the attempt once, and the second retry waits on the first', async () => {
    const pool = getAdminPool()
    const fixture = await seedFixture(pool)
    createdTenants.push(fixture.tenantId)

    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: fixture.managerId, accountId: null, email: 'manager@example.com', name: 'Manager',
        role: 'owner', tenantId: fixture.tenantId, tenantSlug: 'double-retry',
        tenantName: 'Double Retry Tenant', businessType: 'retail', aiEnabled: false,
        isSuperAdmin: false, isOwner: true, mode: 'company' as const,
      },
    })

    // The snapshot of the sale the attempt protected: the sale of an attempt is
    // created from it, so the sale that is recorded is the sale the terminal was
    // charged for.
    const sale = {
      posOpeningEntryId: fixture.shiftId, warehouseId: fixture.warehouseId,
      subtotal: TOTAL, total: TOTAL, amountPaid: TOTAL, paymentMethod: 'card',
      cartItems: [{ itemId: fixture.itemId, name: 'Test Item', quantity: 1, unitPrice: '1.250', total: TOTAL }],
    }
    // The terms are the ones `protect_payment` stores: the fields that carry a
    // default are written with it, because the sale route compares the sale it
    // creates with the terms of the attempt (creditAmount, loyaltyPointsRedeemed
    // and tipAmount included).
    const terms = {
      action: 'protect_payment', operation: 'pos_sale', attemptKey: fixture.attemptKey,
      posOpeningEntryId: fixture.shiftId, currency: 'KWD', total: TOTAL, sale,
      creditAmount: '0', loyaltyPointsRedeemed: 0, tipAmount: '0',
      payments: [{ method: 'card', amount: TOTAL, ...IDENTITY }],
    }
    const reference = 'REF-' + fixture.attemptKey
    const decision = {
      action: 'resolve_terminal_payment', attemptKey: fixture.attemptKey,
      expectedAttemptRevision: 2, decisionId: randomUUID(), decision: 'verified_approved',
      evidenceReference: 'Terminal report', reason: 'Checked the terminal',
      terminalResults: [{ ...IDENTITY, legIndex: 0, method: 'card', amount: TOTAL, currency: 'KWD',
        reference, result: 'approved' }],
    }

    // The attempt is approved and the decision was already recorded once: the
    // retry of the very same decision is the replay branch of the route, which
    // creates the sale again because the attempt is still waiting for it.
    const commandHash = hashRequest('pos_sale.resolve_terminal_payment', { actor: fixture.managerId }, decision)
    await pool.query(
      'INSERT INTO pos_payment_attempts (tenant_id, branch_id, attempt_key, actor, terms, amount, currency, state, version, results)' +
      " VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'KWD', 'approved', 2, $7::jsonb)",
      [fixture.tenantId, fixture.branchId, fixture.attemptKey, fixture.cashierId,
        JSON.stringify(terms), TOTAL,
        JSON.stringify({
          evidence: { 0: { outcome: 'approved', reference, actualAmount: TOTAL, currency: 'KWD' } },
          commands: { 2: commandHash },
          resolution: decision,
        })],
    )

    const firstHoldsKey = createDeferred()
    const secondIssuesKey = createDeferred()
    let firstPaused = false
    let secondWaitedOnFirst = false

    harness.beforeQuery = async (role, sql, pid) => {
      if (role === 'second' && reservesSaleKey(sql)) {
        harness.pids.second = pid
        secondIssuesKey.resolve()
      }
    }
    harness.afterQuery = async (role, sql, pid) => {
      if (role === 'first' && !firstPaused && reservesSaleKey(sql)) {
        // The first retry has reserved the key of the attempt inside its own
        // transaction and has not committed: the second retry cannot reserve
        // the same key and waits on the backend of the first.
        firstPaused = true
        harness.pids.first = pid
        firstHoldsKey.resolve()
        // The second retry has to reach the key of the attempt. A second retry
        // that never gets there (a refusal, another path) must fail the test on
        // the assertion below instead of hanging on a promise nobody resolves.
        const reached = await Promise.race([
          secondIssuesKey.promise.then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 15_000)),
        ])
        const secondPid = harness.pids.second
        if (reached && secondPid !== undefined) secondWaitedOnFirst = await waitForBlocking(pool, pid, secondPid)
      }
    }

    const retry = (role: WorkerRole) => harness.roleStorage.run(role, () => resolveAttempt(new NextRequest(
      'http://localhost/api/pos/payment-attempts',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(decision) },
    )))

    const [first, second] = await Promise.all([
      retry('first'),
      (async () => {
        await firstHoldsKey.promise
        return retry('second')
      })(),
    ])

    // The wait really happened, on two different backends of the real server.
    expect(firstPaused).toBe(true)
    expect(harness.pids.first).toBeDefined()
    expect(harness.pids.second).toBeDefined()
    expect(harness.pids.first).not.toBe(harness.pids.second)
    expect(secondWaitedOnFirst).toBe(true)

    // Both retries are answered with the same settled attempt.
    expect([first.status, second.status]).toEqual([200, 200])
    const firstBody = await first.json()
    const secondBody = await second.json()
    expect(firstBody).toMatchObject({ state: 'settled', saleId: expect.any(String) })
    expect(secondBody).toMatchObject({ state: 'settled', saleId: firstBody.saleId })

    // Exactly one sale, and the attempt names it.
    const sales = await pool.query<{ id: string }>(
      'SELECT id FROM sales WHERE tenant_id = $1 AND is_return = false', [fixture.tenantId])
    expect(sales.rows.map(row => row.id)).toEqual([firstBody.saleId])
    const attempt = await pool.query<{ state: string; sale_id: string | null }>(
      'SELECT state, sale_id FROM pos_payment_attempts WHERE tenant_id = $1 AND attempt_key = $2',
      [fixture.tenantId, fixture.attemptKey])
    expect(attempt.rows).toEqual([{ state: 'settled', sale_id: firstBody.saleId }])

    // The payment of the sale carries the reference of the terminal.
    const payments = await pool.query<{ reference: string | null; terminal_id: string | null }>(
      'SELECT reference, terminal_id FROM payments WHERE sale_id = $1', [firstBody.saleId])
    expect(payments.rows).toEqual([{ reference, terminal_id: IDENTITY.terminalId }])
  }, 60_000)
})


