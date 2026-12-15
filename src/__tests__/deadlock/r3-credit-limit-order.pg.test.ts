/** @jest-environment node */

/**
 * Runs only with R3_PG_URL pointing to an already migrated, disposable PG18.
 * Wraps real pool sessions like the F1 deadlock suite. The negative control
 * weakens only the R3 customer lock in the test pool, never in production code.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { closeAllPools } from '@/lib/db'
import * as schema from '@/lib/db/schema'

const url = process.env.R3_PG_URL
const describePg = url ? describe : describe.skip
const mockWorker = new AsyncLocalStorage<string>()
const mockPids = new Map<string, number>()
const mockPgErrors: string[] = []
const customerUpdate = /from "customers"[\s\S]*\bfor update\b/i
const invoiceUpdate = /from "sales"[\s\S]*\bfor update\b/i

type Stage = 'before' | 'after'
type QueryHook = (stage: Stage, worker: string, text: string, values: unknown[]) => Promise<void>
let mockQueryHook: QueryHook | undefined
let mockWeakenCustomerLock = false
let mockPool: Pool | undefined
let mockSession: ReturnType<typeof buildSession>
let tenantSeeded = false

function getPool(): Pool {
  if (!url) throw new Error('R3_PG_URL is required')
  return mockPool ??= new Pool({
    connectionString: url,
    max: 5,
    connectionTimeoutMillis: 5_000,
    options: '-c lock_timeout=6000 -c statement_timeout=8000',
  })
}

function makePool() {
  return {
    query: (...args: [QueryConfig | string, unknown[]?]) => getPool().query(...args),
    connect: async () => {
      const client = await getPool().connect()
      const worker = mockWorker.getStore()
      if (worker) {
        try {
          const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid')
          mockPids.set(worker, rows[0].pid)
        } catch (error) {
          client.release(true)
          throw error
        }
      }
      return {
        release: (error?: Error | boolean) => client.release(error),
        query: async (query: string | QueryConfig, values?: unknown[]) => {
          const text = typeof query === 'string' ? query : query.text
          const parameters = values ?? (typeof query === 'string' ? [] : query.values ?? [])
          try {
            if (worker) await mockQueryHook?.('before', worker, text, parameters)
            // This lock is compatible with another KEY SHARE and the sale FK.
            const executed = mockWeakenCustomerLock && worker && customerUpdate.test(text)
              ? text.replace(/\bfor update\b/i, 'for key share')
              : text
            const result = await client.query(
              typeof query === 'string' ? executed : { ...query, text: executed },
              values,
            )
            if (worker) await mockQueryHook?.('after', worker, text, parameters)
            return result
          } catch (error) {
            const code = (error as { code?: string }).code
            if (code) mockPgErrors.push(code)
            throw error
          }
        },
      }
    },
  }
}

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => makePool(),
  getSharedPool: () => makePool(),
  closeSharedPool: async () => {
    await mockPool?.end()
    mockPool = undefined
  },
}))
jest.mock('@/lib/auth', () => ({
  ...jest.requireActual('@/lib/auth/resolve-user'),
  authWithCompany: jest.fn(async () => mockSession),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(), broadcastChange: jest.fn(), logAndBroadcast: jest.fn(),
}))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

const tenantId = randomUUID()
const branchId = randomUUID()
const userId = randomUUID()
const warehouseId = randomUUID()
const itemId = randomUUID()
const slug = `deadlock-r3-${tenantId}`

function buildSession() {
  return {
    user: {
      id: userId, accountId: null, email: `${slug}@example.test`, name: 'Race cashier',
      role: 'owner', tenantId, tenantSlug: slug, tenantName: 'R3 Race',
      businessType: 'retail', aiEnabled: false, isSuperAdmin: false,
      isOwner: true, mode: 'company' as const,
    },
  }
}

function fixtureDb() {
  return drizzle(getPool(), { schema })
}

async function seedTenant() {
  await fixtureDb().transaction(async (tx) => {
    await tx.insert(schema.tenants).values({
      id: tenantId, name: 'R3 Race', slug, email: `${slug}@example.test`, currency: 'KWD', businessType: 'retail',
    })
    await tx.insert(schema.activities).values({
      id: branchId, tenantId, name: 'Retail', businessType: 'retail', isDefault: true, isActive: true,
    })
    await tx.insert(schema.branches).values({
      id: branchId, tenantId, activityId: branchId, name: 'Main', code: 'MAIN', isDefault: true, isActive: true,
    })
    await tx.insert(schema.users).values({
      id: userId, tenantId, email: `${slug}@example.test`, fullName: 'Race cashier',
      passwordHash: 'unusable-test-password', role: 'owner',
    })
    await tx.insert(schema.warehouses).values({
      id: warehouseId, tenantId, branchId, name: 'Main', code: 'MAIN', isDefault: true, isActive: true,
    })
    await tx.insert(schema.items).values({
      id: itemId, tenantId, name: 'Test item', sku: 'R3-1',
      costPrice: '1.000', sellingPrice: '6.000', trackStock: false,
    })
  })
  tenantSeeded = true
}

async function seedCustomer(creditLimit = '10.000') {
  const [customer] = await fixtureDb().insert(schema.customers).values({
    tenantId, name: 'Race customer', creditLimit, balance: '5.000',
  }).returning({ id: schema.customers.id })
  return customer.id
}

async function cleanupTenant() {
  const client = await getPool().connect()
  try {
    await client.query('begin')
    for (const table of [
      'activity_logs', 'idempotency_keys', 'customer_credit_transactions', 'payments',
      'sale_items', 'sales', 'document_counters', 'customers', 'items', 'warehouses',
      'users', 'branches', 'activities', 'tenant_usage',
    ]) {
      await client.query(`delete from "${table}" where tenant_id = $1`, [tenantId])
    }
    await client.query('delete from tenants where id = $1', [tenantId])
    await client.query('commit')
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

function request(path: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify(body),
  })
}

function onAccountSale(customerId: string) {
  // No cash or shifts: the customer row is the first lock the two sales share.
  return createSale(request('/api/sales', {
    customerId, warehouseId, cartItems: [{ itemId, name: 'Test item', quantity: 1, unitPrice: 6 }],
    subtotal: 6, total: 6, payments: [{ method: 'credit', amount: 6 }],
  }))
}

function gate(label: string) {
  let release!: () => void
  const ready = new Promise<void>((resolve) => { release = resolve })
  return {
    release,
    wait: async () => {
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([ready, new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error(`Timed out at ${label}`)), 5_000)
        })])
      } finally {
        clearTimeout(timeout)
      }
    },
  }
}

async function compete(customerId: string, weakenCustomerLock = false) {
  const bothAtBarrier = gate(weakenCustomerLock ? 'invoice counters after both debt reads' : 'customer locks')
  const arrivals = new Set<string>()
  mockWeakenCustomerLock = weakenCustomerLock
  mockQueryHook = async (stage, worker, text, values) => {
    if (stage !== 'before') return
    const atBarrier = weakenCustomerLock
      ? /pg_advisory_xact_lock/i.test(text) && values.includes('sales_invoice_')
      : customerUpdate.test(text)
    if (!atBarrier || arrivals.has(worker)) return
    arrivals.add(worker)
    if (arrivals.size === 2) bothAtBarrier.release()
    await bothAtBarrier.wait()
  }

  try {
    const responses = await Promise.all([
      mockWorker.run('sale-a', () => onAccountSale(customerId)),
      mockWorker.run('sale-b', () => onAccountSale(customerId)),
    ])
    expect(arrivals.size).toBe(2)
    expect(new Set(mockPids.values()).size).toBe(2)
    expect(mockPgErrors).toEqual([])
    return responses
  } finally {
    bothAtBarrier.release()
    mockQueryHook = undefined
    mockWeakenCustomerLock = false
  }
}

async function waitForCustomerWaiter() {
  const blocker = mockPids.get('sale')
  const waiter = mockPids.get('payment')
  if (blocker === undefined || waiter === undefined) throw new Error('Race backends were not captured')
  const deadline = Date.now() + 4_000
  while (Date.now() < deadline) {
    const { rows } = await getPool().query<{ waiting: boolean }>(
      'select $1::int = any(pg_blocking_pids($2::int)) as waiting',
      [blocker, waiter],
    )
    if (rows[0].waiting) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('The collection never waited on the sale customer lock')
}

function expectCreditLimitOutcome(responses: readonly Response[]) {
  expect(responses.map((res) => res.status).sort()).toEqual([200, 409])
}

describePg('R3 credit-limit lock order (real PostgreSQL 18)', () => {
  beforeAll(async () => {
    const { rows } = await getPool().query<{ server_version_num: string }>('show server_version_num')
    expect(Math.floor(Number(rows[0].server_version_num) / 10_000)).toBe(18)
    mockSession = buildSession()
    await seedTenant()
  })

  beforeEach(() => {
    mockPids.clear()
    mockPgErrors.length = 0
  })

  afterAll(async () => {
    try {
      if (tenantSeeded) await cleanupTenant()
    } finally {
      await closeAllPools()
    }
  })

  it.each(Array.from({ length: 10 }, (_unused, index) => index + 1))(
    'serializes competing on-account sales (run %i of 10)',
    async () => {
      const customerId = await seedCustomer()
      const responses = await compete(customerId)
      expectCreditLimitOutcome(responses)
      expect(await responses.find((res) => res.status === 409)?.json()).toMatchObject({
        code: 'CREDIT_LIMIT_EXCEEDED',
      })
      expect(await fixtureDb().select({ total: schema.sales.total, paid: schema.sales.paidAmount }).from(schema.sales)
        .where(and(eq(schema.sales.tenantId, tenantId), eq(schema.sales.customerId, customerId))))
        .toEqual([{ total: '6.000', paid: '0.000' }])
    },
    20_000,
  )

  it('detects overselling when the test pool downgrades the customer lock', async () => {
    const responses = await compete(await seedCustomer(), true)
    expect(responses.map((res) => res.status)).toEqual([200, 200])
    expect(() => expectCreditLimitOutcome(responses)).toThrow()
  }, 20_000)

  it('finishes an on-account sale while a collection locks the same customer, without 40P01', async () => {
    const customerId = await seedCustomer('30.000')
    const [invoice] = await fixtureDb().insert(schema.sales).values({
      tenantId, branchId, warehouseId, customerId, createdBy: userId,
      invoiceNo: 'R3-RACE-DUE', subtotal: '10.000', total: '10.000',
      paidAmount: '0.000', paymentMethod: 'credit', status: 'pending',
    }).returning({ id: schema.sales.id })
    const saleHasCustomer = gate('sale customer lock')
    const paymentHasInvoice = gate('payment invoice lock')
    const paymentNeedsCustomer = gate('payment starts requesting the customer lock')
    const observed: string[] = []

    mockQueryHook = async (stage, worker, text) => {
      if (worker === 'payment' && stage === 'after' && invoiceUpdate.test(text)) {
        observed.push('payment invoice')
        paymentHasInvoice.release()
        await saleHasCustomer.wait()
      }
      if (worker === 'sale' && stage === 'after' && customerUpdate.test(text) && !observed.includes('sale customer')) {
        await paymentHasInvoice.wait()
        observed.push('sale customer')
        saleHasCustomer.release()
        await paymentNeedsCustomer.wait()
        await waitForCustomerWaiter()
      }
      if (worker === 'payment' && stage === 'before' && customerUpdate.test(text)) {
        observed.push('payment customer')
        paymentNeedsCustomer.release()
      }
    }

    try {
      const responses = await Promise.all([
        mockWorker.run('sale', () => onAccountSale(customerId)),
        mockWorker.run('payment', () => addPayment(request(`/api/sales/${invoice.id}/payments`, {
          amount: 2, creditAmount: 1, method: 'card', reference: 'race-card',
        }), { params: Promise.resolve({ id: invoice.id }) })),
      ])
      expect(observed).toEqual(['payment invoice', 'sale customer', 'payment customer'])
      expect(new Set(mockPids.values()).size).toBe(2)
      expect(mockPgErrors).not.toContain('40P01')
      expect(mockPgErrors).toEqual([])
      expect(await Promise.all(responses.map(async (res) => ({ status: res.status, body: await res.json() }))))
        .toMatchObject([{ status: 200 }, { status: 200 }])
    } finally {
      saleHasCustomer.release()
      paymentHasInvoice.release()
      paymentNeedsCustomer.release()
      mockQueryHook = undefined
    }
  }, 20_000)
})
