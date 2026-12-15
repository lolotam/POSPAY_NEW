/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { PUT as updateAccount } from '@/app/api/sys-control/users/[id]/route'
import { lockAccountShared } from '@/lib/db/account-lock'

const url = process.env.SCL_PG_URL
const describePg = url ? describe : describe.skip
const fixtureSchema = `scl_${randomUUID().replaceAll('-', '')}`
const accountId = randomUUID()
const userId = randomUUID()
let mockPool: Pool

jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/admin', () => ({
  adminAudit: { update: jest.fn() },
  adminRateLimitKey: jest.fn(),
  validateAdminSession: async () => ({ superAdminId: 'test-admin' }),
  withRateLimit: async () => null,
}))
jest.mock('@/lib/auth/session-bump', () => ({ notifySessionsEnded: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

function deactivate() {
  // The route accepts UUIDs in either case. Both spellings must lock the same row.
  return updateAccount(new NextRequest(`http://localhost/api/sys-control/users/${accountId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ isActive: false }),
  }), { params: Promise.resolve({ id: accountId.toUpperCase() }) })
}

async function waitForWriter(client: PoolClient, lockType: 'advisory' | 'transactionid') {
  const deadline = Date.now() + 4_000
  while (Date.now() < deadline) {
    const { rows } = await client.query<{ waiting: boolean }>(`
      SELECT EXISTS (
        SELECT FROM pg_locks
        WHERE locktype = $1 AND NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
      ) AS waiting
    `, [lockType])
    if (rows[0].waiting) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Deactivate did not wait on the reader's ${lockType} lock`)
}

async function readActive(client: PoolClient) {
  const { rows } = await client.query<{ is_active: boolean }>(
    'SELECT is_active FROM accounts WHERE id = $1', [accountId],
  )
  return rows[0].is_active
}

// Use a disposable PG18 database. Each suite creates its own isolated schema.
describePg('shift close account lock (PostgreSQL 18)', () => {
  let schemaCreated = false

  beforeAll(async () => {
    mockPool = new Pool({
      connectionString: url,
      max: 2,
      connectionTimeoutMillis: 5_000,
      options: `-c search_path=${fixtureSchema} -c lock_timeout=6000 -c statement_timeout=8000`,
    })
    const { rows } = await mockPool.query<{ server_version_num: string }>('SHOW server_version_num')
    expect(Math.floor(Number(rows[0].server_version_num) / 10_000)).toBe(18)
    await mockPool.query(`CREATE SCHEMA "${fixtureSchema}"`)
    schemaCreated = true
    await mockPool.query(`
      CREATE TABLE accounts (
        id uuid PRIMARY KEY, email text NOT NULL, is_active boolean NOT NULL,
        updated_at timestamp, deactivated_at timestamp, deactivation_reason text
      );
      CREATE TABLE users (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL, account_id uuid REFERENCES accounts(id),
        session_version integer NOT NULL
      );
    `)
    await mockPool.query("INSERT INTO accounts (id, email, is_active) VALUES ($1, 'actor@example.test', true)", [accountId])
    await mockPool.query('INSERT INTO users (id, tenant_id, account_id, session_version) VALUES ($1, $2, $3, 0)', [
      userId, randomUUID(), accountId,
    ])
  })

  beforeEach(async () => {
    await mockPool.query('UPDATE accounts SET is_active = true WHERE id = $1', [accountId])
    await mockPool.query('UPDATE users SET session_version = 0 WHERE id = $1', [userId])
  })

  afterAll(async () => {
    try {
      if (schemaCreated) await mockPool.query(`DROP SCHEMA "${fixtureSchema}" CASCADE`)
    } finally {
      await mockPool?.end()
    }
  })

  it.each(['shared', 'unlocked', 'actor row'] as const)(
    'serializes deactivation based on the reader lock (%s)',
    async (readerLock) => {
      const reader = await mockPool.connect()
      let deactivation: ReturnType<typeof deactivate> | undefined
      try {
        await drizzle(reader).transaction(async (tx) => {
          if (readerLock === 'shared') await lockAccountShared(tx, accountId)
          if (readerLock === 'actor row') {
            await reader.query('SELECT id FROM users WHERE id = $1 FOR SHARE', [userId])
          }
          expect(await readActive(reader)).toBe(true)
          deactivation = deactivate()

          if (readerLock === 'unlocked') {
            // Negative control: the plain read leaves the writer free to commit.
            expect((await deactivation).status).toBe(200)
            expect(await readActive(reader)).toBe(false)
          } else {
            await waitForWriter(reader, readerLock === 'shared' ? 'advisory' : 'transactionid')
            if (readerLock === 'actor row') {
              // The writer must wait on users without holding the exclusive advisory lock.
              await lockAccountShared(tx, accountId)
            }
            expect(await readActive(reader)).toBe(true)
          }
        })
        expect((await deactivation)?.status).toBe(200)
        expect(await readActive(reader)).toBe(false)
        const { rows } = await reader.query('SELECT session_version FROM users WHERE id = $1', [userId])
        expect(rows).toEqual([{ session_version: 1 }])
      } finally {
        reader.release()
        await deactivation
      }
    },
    15_000,
  )
})
