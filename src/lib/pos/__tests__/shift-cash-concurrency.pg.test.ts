/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { authWithCompany } from '@/lib/auth'
import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import {
  SHIFT_ID, buildSession, closeRequest, countRows, saleBody, salesRequest, seedCompany, seedOpenShift,
} from '@/lib/db/test-support/shift-checkout'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'

let mockPool: Pool
let mockAfterShiftLock: ((pid: number) => Promise<void>) | undefined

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
          if (mockAfterShiftLock && /from "pos_opening_entries"[\s\S]*for (update|share)/i.test(text)) {
            const afterLock = mockAfterShiftLock
            mockAfterShiftLock = undefined
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await afterLock(rows[0].pid)
          }
          return result
        },
      }
    },
  }),
}))

jest.mock('@/lib/auth', () => ({
  ...jest.requireActual('@/lib/auth/resolve-user'),
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

const testPgUrl = process.env.TEST_PG_URL
const describeIf = testPgUrl ? describe : describe.skip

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

describeIf('Shift close and cash checkout serialize (PostgreSQL)', () => {
  let adminPool: Pool
  let databaseName: string | undefined

  beforeAll(async () => {
    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_shift_cash_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    databaseName = name

    url.pathname = '/' + name
    mockPool = new Pool({ connectionString: url.toString(), max: 2, statement_timeout: 20_000 })
    await applyMigrations(mockPool)
    await seedCompany(db)
    jest.mocked(authWithCompany).mockResolvedValue(buildSession())
  }, 120_000)

  afterAll(async () => {
    try {
      await mockPool?.end()
      if (databaseName) await adminPool.query('DROP DATABASE "' + databaseName + '"')
    } finally {
      await adminPool?.end()
    }
  })

  function checkout({ named = true } = {}) {
    const body = saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: named ? SHIFT_ID : undefined })
    return createSale(salesRequest(body))
  }

  function close(cash: string) {
    return closeShift(closeRequest(SHIFT_ID, cash), { params: Promise.resolve({ id: SHIFT_ID }) })
  }

  async function waitForBlockedBackend(blocker: number) {
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline) {
      const { rows } = await adminPool.query<{ waiting: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND $2 = ANY(pg_blocking_pids(pid))) AS waiting',
        [databaseName, blocker],
      )
      if (rows[0].waiting) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second route never waited for the first route’s shift lock')
  }

  async function runWithContendedLock(
    startFirst: () => Promise<Response>,
    startSecond: () => Promise<Response>,
  ) {
    const locked = Promise.withResolvers<number>()
    const resume = Promise.withResolvers<void>()
    mockAfterShiftLock = async (pid) => {
      locked.resolve(pid)
      await resume.promise
    }
    const first = startFirst()
    let second: Promise<Response> | undefined
    try {
      const blocker = await Promise.race([
        locked.promise,
        first.then(async (response) => {
          throw new Error('The first route returned before locking the shift: ' + response.status + ' ' + await response.text())
        }),
      ])
      second = startSecond()
      await waitForBlockedBackend(blocker)
    } finally {
      mockAfterShiftLock = undefined
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }
    return [await first, await second!] as const
  }

  beforeEach(async () => {
    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.glEntries)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.posClosingReconciliation)
    await db.delete(schema.posClosingEntries)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
    await seedOpenShift(db)
  })

  it('refuses a cash checkout waiting for a close that commits first', async () => {
    const [closed, refused] = await runWithContendedLock(() => close('0.000'), checkout)

    expect(closed.status).toBe(200)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ reason: 'SHIFT_NOT_OPEN' })
    expect(await countRows(db)).toEqual({ sales: 0, payments: 0 })
  }, 45_000)

  it('counts the cash of a checkout that holds the lock first exactly once in close', async () => {
    const [sold, closed] = await runWithContendedLock(() => checkout({ named: false }), () => close('10.000'))

    expect(sold.status).toBe(200)
    expect(closed.status).toBe(200)
    expect(await closed.json()).toMatchObject({
      reconciliation: [{ paymentMethod: 'cash', expectedAmount: '10.000' }],
    })
    expect(await countRows(db)).toEqual({ sales: 1, payments: 1 })
  }, 45_000)

  it('lets a waiting cash checkout proceed when close fails validation under the lock', async () => {
    const rejectClose = () => closeShift(
      new NextRequest('http://localhost/api/pos-opening-entries/' + SHIFT_ID + '/close', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ actualAmounts: [{ paymentMethod: 'card', amount: '0.000' }] }),
      }),
      { params: Promise.resolve({ id: SHIFT_ID }) },
    )
    const [refused, sold] = await runWithContendedLock(rejectClose, checkout)

    expect(refused.status).toBe(400)
    expect(sold.status).toBe(200)
    expect(await countRows(db)).toEqual({ sales: 1, payments: 1 })
  }, 45_000)
})
