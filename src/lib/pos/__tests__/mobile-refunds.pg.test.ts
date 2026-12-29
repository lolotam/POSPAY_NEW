/** @jest-environment node */

// T028 (037-D US3): real PostgreSQL race test for competing mixed-tender
// refunds after a prior partial return over the fenced mobile return
// confirmation (FR-013/FR-014). Two cashiers (or two taps of one cashier)
// confirm the remaining lines of one invoice over its mixed cash/knet
// tenders under distinct operation ids at the same time. The slot-0 operation
// fence and the scoped pending uniqueness of `mobile_operations` serialize
// them on the original invoice: exactly one return commits, the loser is
// refused against the remaining amounts the winner left, and the stock, the
// drawer and the return records reflect one return only — no deadlock
// (40P01), no duplicate effect.
//
// The suite needs a local throwaway PostgreSQL (`TEST_PG_URL` or
// `DATABASE_URL_TEST`); PGlite hands the same session to every checkout, so
// the two transactions could never interleave there. It is skipped without
// that URL. The isolated demo store carries no general ledger, so the ledger
// side is asserted through the absence of shared financial rows and the exact
// demo return rows; the drawer and the stock are asserted exactly.

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

const testPgUrl = process.env.TEST_PG_URL || process.env.DATABASE_URL_TEST
const describeIf = testPgUrl ? describe : describe.skip

const MOBILE_HOST = 'api.pospay.test'
const PASSWORD = 'Mobile-fixture-password-037!'
const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const BIND = '/api/mobile/drafts/bind'
const CONFIRM = '/api/mobile/returns/confirm'
const INSTALLATION = '37000000-0000-4000-8000-0000000000e1'
const DEMO_DATABASE = 'pospay_android_demo'

const ITEM_A = '37000000-0000-4000-8000-000000000051'
const ITEM_B = '37000000-0000-4000-8000-000000000052'

let mockPool: Pool
let mockAfterOperationLock: ((pid: number) => Promise<void>) | undefined

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          const result = await client.query(query, values)
          const text = typeof query === 'string' ? query : query.text
          if (mockAfterOperationLock && /from "mobile_operations"[\s\S]*for update/i.test(text)) {
            const afterLock = mockAfterOperationLock
            mockAfterOperationLock = undefined
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await afterLock(rows[0].pid)
          }
          return result
        },
      }
    },
  }),
  closeSharedPool: jest.fn(),
}))

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn(async () => null) }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('jose', () => ({
  jwtVerify: jest.fn(async (token: string, _key: unknown, options?: { audience?: string }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const jsonwebtoken = require('jsonwebtoken') as typeof import('jsonwebtoken')
    return { payload: jsonwebtoken.verify(token, process.env.NEXTAUTH_SECRET || '', {
      audience: options?.audience, algorithms: ['HS256'],
    }) }
  }),
}))

const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE
const originalSecret = process.env.NEXTAUTH_SECRET
const originalDemo = process.env.POSPAY_MOBILE_DEMO

function request(
  url: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): NextRequest {
  const headers = new Headers()
  headers.set('Host', MOBILE_HOST)
  headers.set(VERSION, '1')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  return new NextRequest(`https://${MOBILE_HOST}${url}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

describeIf('PostgreSQL competing mixed-tender mobile refunds (T028)', () => {
  let adminPool: Pool
  let databaseName: string | undefined
  let tenantId: string
  let branchId: string
  let activityId: string
  let accountId: string
  let userId: string
  let managerEmail: string

  async function applyMigrations(pool: Pool) {
    const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
    // Apply the journaled SQL as written. Breakpoints allow enum changes to
    // commit before later statements use the new values.
    for (const migration of migrations) {
      for (const statement of migration.sql) {
        if (!statement.trim()) continue
        try {
          await pool.query(statement)
        } catch (error) {
          throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), {
            cause: error,
          })
        }
      }
    }
  }

  const otherUser = randomUUID()
  const otherEmail = `second.${randomUUID()}@mobile-fixture.test`

  async function seedManager(accountId: string, userId: string, managerEmail: string, hash: string) {
    await mockPool.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Return Manager', 'en')`,
      [accountId, managerEmail, hash],
    )
    await mockPool.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at)
       VALUES ($1, $2, 'manager', false, now())`,
      [accountId, tenantId],
    )
    await mockPool.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
       VALUES ($1, $2, $3, $4, '', 'Return Manager', 'manager', 'scoped')`,
      [userId, accountId, tenantId, managerEmail],
    )
    await mockPool.query(
      'INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)',
      [tenantId, userId, branchId],
    )
  }

  beforeAll(async () => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXTAUTH_SECRET = 'test-only-mobile-refunds-secret-037d'
    process.env.POSPAY_MOBILE_DEMO = '1'
    __resetAppRoleCheckForTests()

    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString(), max: 2 })
    const name = 'qa_mobile_refunds_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    databaseName = name
    url.pathname = '/' + name
    mockPool = new Pool({ connectionString: url.toString(), max: 4, statement_timeout: 30_000 })
    // The demo routes verify the isolated demo database once per process by
    // its name; the throwaway database answers that one probe.
    const originalQuery = mockPool.query.bind(mockPool) as (q: unknown, v?: unknown[]) => Promise<unknown>
    ;(mockPool as unknown as { query: (q: unknown, v?: unknown[]) => Promise<unknown> }).query = (query, values) => {
      const text = typeof query === 'string' ? query : (query as { text?: string }).text ?? ''
      if (text.replace(/\s+/g, ' ').trim() === 'SELECT current_database() AS name') {
        return Promise.resolve({ rows: [{ name: DEMO_DATABASE }], rowCount: 1, fields: [], command: 'SELECT' })
      }
      return originalQuery(query, values)
    }
    await applyMigrations(mockPool)
    const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
    await mockPool.query(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
    await mockPool.query(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))

    tenantId = randomUUID()
    branchId = randomUUID()
    activityId = randomUUID()
    accountId = randomUUID()
    userId = randomUUID()
    const hash = await bcrypt.hash(PASSWORD, 4)
    managerEmail = `manager.${randomUUID().slice(0, 8)}@mobile-fixture.test`
    await mockPool.query(
      `INSERT INTO tenants (id, name, slug, email, country, currency, business_type, plan_expires_at)
       VALUES ($1, 'Refund Race Fixture', $2, 'race@mobile-fixture.test', 'KW', 'KWD', 'retail', now() + interval '30 days')`,
      [tenantId, 'race-' + tenantId.slice(0, 8)],
    )
    await mockPool.query(
      `INSERT INTO activities (id, tenant_id, name, name_ar, business_type, is_default)
       VALUES ($1, $2, 'Retail', 'تجزئة', 'retail', true)`,
      [activityId, tenantId],
    )
    await mockPool.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, is_default, is_active)
       VALUES ($1, $2, $3, 'Race Main', 'الفرع الرئيسي', 'MAIN', true, true)`,
      [branchId, tenantId, activityId],
    )
    await seedManager(accountId, userId, managerEmail, hash)
    await seedManager(randomUUID(), otherUser, otherEmail, hash)
  }, 240_000)

  afterAll(async () => {
    try {
      await mockPool?.end()
      if (databaseName) await adminPool?.query('DROP DATABASE "' + databaseName + '"')
    } finally {
      await adminPool?.end()
      mockPool = undefined as unknown as Pool
    }
    if (originalHost === undefined) delete process.env.MOBILE_API_HOST
    else process.env.MOBILE_API_HOST = originalHost
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
    if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSecret
    if (originalDemo === undefined) delete process.env.POSPAY_MOBILE_DEMO
    else process.env.POSPAY_MOBILE_DEMO = originalDemo
    __resetAppRoleCheckForTests()
  }, 120_000)

  beforeEach(async () => {
    await mockPool.query(
      'TRUNCATE mobile_demo.demo_return_refunds, mobile_demo.demo_return_lines, mobile_demo.demo_returns, ' +
      'mobile_demo.demo_sale_lines, mobile_demo.demo_sale_tenders, mobile_demo.demo_sales, ' +
      'mobile_demo.demo_output_intents, mobile_demo.demo_shifts, mobile_demo.demo_items, mobile_demo.demo_customers',
    )
    await mockPool.query('TRUNCATE mobile_management_results, mobile_operations, account_sessions, rate_limit_attempts, role_permission_overrides')
    await mockPool.query(
      `INSERT INTO mobile_demo.demo_items (id, tenant_id, branch_id, name, price, stock)
       VALUES ($1, $3, $4, 'Demo Water', '1.500', 10), ($2, $3, $4, 'Demo Juice', '2.250', 5)`,
      [ITEM_A, ITEM_B, tenantId, branchId],
    )
  })

  async function openShift(expectedCash: string, status: 'open' | 'closed' = 'open', cashier = userId): Promise<string> {
    const id = randomUUID()
    await mockPool.query(
      `INSERT INTO mobile_demo.demo_shifts (id, tenant_id, branch_id, user_id, opening_cash, expected_cash, status)
       VALUES ($1, $2, $3, $4, '0.000', $5, $6)`,
      [id, tenantId, branchId, cashier, expectedCash, status],
    )
    return id
  }

  async function seedInvoice(shiftId: string) {
    const saleId = randomUUID()
    await mockPool.query(
      `INSERT INTO mobile_demo.demo_sales
         (id, tenant_id, branch_id, user_id, shift_id, receipt_no, idempotency_key, fingerprint, total, payment)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '5.250', 'simulated')`,
      [saleId, tenantId, branchId, userId, shiftId,
        `DEMO-${saleId.replace(/-/g, '').slice(0, 8).toUpperCase()}`, randomUUID(), 'a'.repeat(64)],
    )
    const lineA = await mockPool.query<{ id: string }>(
      `INSERT INTO mobile_demo.demo_sale_lines (tenant_id, sale_id, item_id, name, quantity, unit_price, subtotal)
       VALUES ($1, $2, $3, 'Demo Water', 2, '1.500', '3.000') RETURNING id`,
      [tenantId, saleId, ITEM_A],
    )
    const lineB = await mockPool.query<{ id: string }>(
      `INSERT INTO mobile_demo.demo_sale_lines (tenant_id, sale_id, item_id, name, quantity, unit_price, subtotal)
       VALUES ($1, $2, $3, 'Demo Juice', 1, '2.250', '2.250') RETURNING id`,
      [tenantId, saleId, ITEM_B],
    )
    const tenderCash = await mockPool.query<{ id: string }>(
      `INSERT INTO mobile_demo.demo_sale_tenders (tenant_id, sale_id, method, amount, change, sort_order)
       VALUES ($1, $2, 'cash', '3.000', '0.000', 0) RETURNING id`,
      [tenantId, saleId],
    )
    const tenderKnet = await mockPool.query<{ id: string }>(
      `INSERT INTO mobile_demo.demo_sale_tenders (tenant_id, sale_id, method, amount, change, sort_order)
       VALUES ($1, $2, 'knet', '2.250', '0.000', 1) RETURNING id`,
      [tenantId, saleId],
    )
    return {
      saleId,
      lineA: lineA.rows[0].id,
      lineB: lineB.rows[0].id,
      tenderCash: tenderCash.rows[0].id,
      tenderKnet: tenderKnet.rows[0].id,
    }
  }

  async function waitForBlockedBackend(blocker: number) {
    const deadline = Date.now() + 8_000
    while (Date.now() < deadline) {
      const { rows } = await adminPool.query<{ waiting: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND $2 = ANY(pg_blocking_pids(pid))) AS waiting',
        [databaseName, blocker],
      )
      if (rows[0].waiting) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second return never waited for the first return\'s operation fence')
  }

  async function raceReturns(
    startFirst: () => Promise<Response>,
    startSecond: () => Promise<Response>,
  ): Promise<[Response, Response]> {
    const locked = Promise.withResolvers<number>()
    const resume = Promise.withResolvers<void>()
    mockAfterOperationLock = async (pid) => {
      locked.resolve(pid)
      await resume.promise
    }
    const first = startFirst()
    let second: Promise<Response> | undefined
    try {
      const blocker = await Promise.race([
        locked.promise,
        first.then(async (response) => {
          throw new Error('The first return finished before locking its operation row: ' + response.status)
        }),
      ])
      second = startSecond()
      await waitForBlockedBackend(blocker)
    } finally {
      mockAfterOperationLock = undefined
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }
    return [await first, await second!]
  }

  it('serializes competing mixed-tender refunds after a prior partial and keeps stock and drawer exact', async () => {
    const { POST: loginPost } = await import('@/app/api/mobile/session/route')
    const { GET: contextGet } = await import('@/app/api/mobile/context/route')
    const { POST: bindPost } = await import('@/app/api/mobile/drafts/bind/route')
    const { POST: confirmPost } = await import('@/app/api/mobile/returns/confirm/route')

    async function signIn(managerEmail: string, installationId: string) {
      const loginResponse = await loginPost(request(SESSION, {
        method: 'POST', body: { email: managerEmail, password: PASSWORD },
      }))
      expect(loginResponse.status).toBe(200)
      const token = (await loginResponse.json()).token as string
      expect((await contextGet(request(CONTEXT, { token }))).status).toBe(200)
      const bindResponse = await bindPost(request(BIND, {
        method: 'POST', token, body: { installationId },
      }))
      expect(bindResponse.status).toBe(200)
      const binding = await bindResponse.json() as { installationId: string; binding: string }
      return { token, binding }
    }
    const { token, binding } = await signIn(managerEmail, INSTALLATION)
    const secondManager = await signIn(otherEmail, randomUUID())
    const secondShift = await openShift('5.000', 'open', otherUser)

    const saleShift = await openShift('0.000', 'closed')
    const returnShift = await openShift('5.000')
    const invoice = await seedInvoice(saleShift)

    const confirmBody = (operationId: string, quantity: number, cash: string, knet: string) => ({
      installationId: binding.installationId,
      binding: binding.binding,
      invoiceId: invoice.saleId,
      operationId,
      shiftId: returnShift,
      lines: [
        { lineId: invoice.lineA, quantity },
        { lineId: invoice.lineB, quantity: 1 },
      ],
      refunds: [
        { tenderId: invoice.tenderCash, amount: cash },
        { tenderId: invoice.tenderKnet, amount: knet },
      ],
    })
    const callConfirm = (operationId: string, quantity: number, cash: string, knet: string) =>
      confirmPost(request(CONFIRM, {
        method: 'POST', token, body: confirmBody(operationId, quantity, cash, knet),
      }))

    // Prior partial return: 1 water over cash (1.500), committed sequentially.
    const prior = await confirmPost(request(CONFIRM, {
      method: 'POST', token,
      body: {
        installationId: binding.installationId, binding: binding.binding,
        invoiceId: invoice.saleId, operationId: randomUUID(), shiftId: returnShift,
        lines: [{ lineId: invoice.lineA, quantity: 1 }],
        refunds: [{ tenderId: invoice.tenderCash, amount: '1.500' }],
      },
    }))
    expect(prior.status).toBe(200)
    expect(await prior.json()).toMatchObject({ state: 'committed', total: '1.500' })
    // Remaining: 1 water + 1 juice (3.750); cash 1.500 left, knet 2.250 left.
    expect(await stockOf(ITEM_A)).toBe(11)
    expect(await shiftExpectedCash(returnShift)).toBe('3.500')

    // Two competing confirmations of the full remaining lines over both tenders at once.
    const [first, second] = await raceReturns(
      () => callConfirm(randomUUID(), 1, '1.500', '2.250'),
      () => confirmPost(request(CONFIRM, {
        method: 'POST', token: secondManager.token,
        body: {
          ...confirmBody(randomUUID(), 1, '1.500', '2.250'),
          binding: secondManager.binding.binding,
          installationId: secondManager.binding.installationId,
          shiftId: secondShift,
        },
      })),
    )

    const statuses = [first.status, second.status].sort()
    expect(statuses).toEqual([200, 400])
    const refused = first.status === 200 ? second : first
    const refusedBody = await refused.json() as { error?: string }
    expect(['RETURN_EXCEEDS_REMAINING', 'OPERATION_CONFLICT']).toContain(refusedBody.error)

    // Exactly one return committed on top of the prior partial: its lines, its mixed refund legs,
    // the stock restocked once and the drawer moved once.
    const returns = await mockPool.query<{ id: string; total: string }>(
      'SELECT id, total::text AS total FROM mobile_demo.demo_returns ORDER BY created_at, id')
    expect(returns.rows).toHaveLength(2)
    const returnLines = await mockPool.query<{ quantity: number }>(
      'SELECT quantity FROM mobile_demo.demo_return_lines ORDER BY quantity')
    expect(returnLines.rows.map((row) => row.quantity)).toEqual([1, 1, 1])
    const refunds = await mockPool.query<{ method: string; amount: string }>(
      `SELECT method, amount::text AS amount FROM mobile_demo.demo_return_refunds
        ORDER BY created_at, sort_order`)
    expect(refunds.rows).toEqual([
      { method: 'cash', amount: '1.500' },
      { method: 'cash', amount: '1.500' },
      { method: 'knet', amount: '2.250' },
    ])
    expect(await stockOf(ITEM_A)).toBe(12)
    expect(await stockOf(ITEM_B)).toBe(6)
    expect(await shiftExpectedCash(returnShift)).toBe('2.000')
    expect(await shiftExpectedCash(secondShift)).toBe('5.000')

    // No shared financial row and no second return operation survived the refused intent.
    const effects = await mockPool.query<{ sales: number; payments: number; refunds: number; operations: number; pending: number }>(
      `SELECT (SELECT count(*)::int FROM sales) AS sales,
              (SELECT count(*)::int FROM payments) AS payments,
              (SELECT count(*)::int FROM refunds) AS refunds,
              (SELECT count(*)::int FROM mobile_operations) AS operations,
              (SELECT count(*)::int FROM mobile_operations WHERE state IN ('reserved', 'in_progress', 'manual_review')) AS pending`,
    )
    expect(effects.rows[0]).toEqual({ sales: 0, payments: 0, refunds: 0, operations: 2, pending: 0 })
    expect(await mockPool.query('SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = \'Lock\'', [databaseName]))
      .toMatchObject({ rowCount: 0 })
  }, 120_000)

  async function stockOf(itemId: string): Promise<number | undefined> {
    const result = await mockPool.query<{ stock: number }>(
      'SELECT stock FROM mobile_demo.demo_items WHERE id = $1', [itemId])
    return result.rows[0]?.stock
  }

  async function shiftExpectedCash(id: string): Promise<string> {
    const result = await mockPool.query<{ expected_cash: string }>(
      'SELECT expected_cash::text AS expected_cash FROM mobile_demo.demo_shifts WHERE id = $1', [id])
    return result.rows[0].expected_cash
  }
})
