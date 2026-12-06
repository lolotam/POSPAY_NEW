/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
        (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as tenantContext from '@/lib/db/tenant-context'
import { idempotencyKeys, tenants } from '@/lib/db/schema'
import { POST as cleanupIdempotencyKeys } from '@/app/api/cron/cleanup-idempotency-keys/route'

const TENANT_A = '11111111-1111-4111-8111-11111111111a'
const TENANT_B = '22222222-2222-4222-8222-22222222222b'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const HASH = 'a'.repeat(64)

function cronRequest(authHeader?: string): NextRequest {
  const headers: Record<string, string> = {}
  if (authHeader !== undefined) {
    headers.authorization = authHeader
  }
  return new NextRequest('http://localhost/api/cron/cleanup-idempotency-keys', {
    method: 'POST',
    headers,
  })
}

describe('POST /api/cron/cleanup-idempotency-keys (PGlite)', () => {
  const originalCronSecret = process.env.CRON_SECRET

  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(tenants).values([
      { id: TENANT_A, name: 'Purge Tenant A', slug: 'purge-a', email: 'a@example.com' },
      { id: TENANT_B, name: 'Purge Tenant B', slug: 'purge-b', email: 'b@example.com' },
    ])
  }, 240_000)

  beforeEach(async () => {
    process.env.CRON_SECRET = 'test-cron-secret-value'
    await db.delete(idempotencyKeys)
  })

  afterAll(async () => {
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = originalCronSecret
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  test.each([
    ['missing authorization header', undefined, 'test-cron-secret-value'],
    ['wrong secret', 'Bearer wrong-secret', 'test-cron-secret-value'],
    ['missing Bearer prefix', 'test-cron-secret-value', 'test-cron-secret-value'],
    ['unset CRON_SECRET env', 'Bearer test-cron-secret-value', undefined],
  ])(
    'returns 401 without touching the database when cron secret is invalid (%s)',
    async (_label, authHeader, envSecret) => {
      if (envSecret === undefined) delete process.env.CRON_SECRET
      else process.env.CRON_SECRET = envSecret

      const withoutTenantSpy = jest.spyOn(tenantContext, 'withoutTenant')
      try {
        const res = await cleanupIdempotencyKeys(cronRequest(authHeader))
        expect(res.status).toBe(401)
        expect(withoutTenantSpy).not.toHaveBeenCalled()
      } finally {
        withoutTenantSpy.mockRestore()
      }
    },
  )

  it('deletes rows older than 7 days across all tenants, keeps newer rows, and returns deletedCount', async () => {
    const now = Date.now()
    const eightDaysAgo = new Date(now - 8 * 24 * 60 * 60 * 1000)
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000)
    const sixDaysAgo = new Date(now - 6 * 24 * 60 * 60 * 1000)
    const oneHourAgo = new Date(now - 60 * 60 * 1000)

    const oldKeyA1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
    const oldKeyA2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
    const oldKeyB1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
    const newKeyA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9'
    const newKeyB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9'

    await db.insert(idempotencyKeys).values([
      {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: oldKeyA1,
        userId: USER_ID,
        requestHash: HASH,
        status: 'done',
        responseStatus: 200,
        responseBody: { ok: true },
        createdAt: eightDaysAgo,
      },
      {
        tenantId: TENANT_A,
        scope: 'sale.return',
        key: oldKeyA2,
        userId: USER_ID,
        requestHash: HASH,
        status: 'in_progress',
        createdAt: thirtyDaysAgo,
      },
      {
        tenantId: TENANT_B,
        scope: 'payment.create',
        key: oldKeyB1,
        userId: USER_ID,
        requestHash: HASH,
        status: 'done',
        responseStatus: 200,
        responseBody: { ok: true },
        createdAt: eightDaysAgo,
      },
      {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: newKeyA,
        userId: USER_ID,
        requestHash: HASH,
        status: 'done',
        responseStatus: 200,
        responseBody: { ok: true },
        createdAt: sixDaysAgo,
      },
      {
        tenantId: TENANT_B,
        scope: 'gift-card.redeem',
        key: newKeyB,
        userId: USER_ID,
        requestHash: HASH,
        status: 'done',
        responseStatus: 200,
        responseBody: { ok: true },
        createdAt: oneHourAgo,
      },
    ])

    const res = await cleanupIdempotencyKeys(cronRequest('Bearer test-cron-secret-value'))
    expect(res.status).toBe(200)
    const json = (await res.json()) as { success: boolean; deletedCount: number }
    expect(json.success).toBe(true)
    expect(json.deletedCount).toBe(3)

    const remaining = await db
      .select({ tenantId: idempotencyKeys.tenantId, key: idempotencyKeys.key })
      .from(idempotencyKeys)
    expect(remaining).toHaveLength(2)
    expect(remaining.map((r) => r.key).sort()).toEqual([newKeyA, newKeyB].sort())
  })
})
