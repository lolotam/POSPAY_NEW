/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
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

import { closeAllPools, db, withTenant } from '@/lib/db'
import { accounts, accountTenants, idempotencyKeys, tenants } from '@/lib/db/schema'
import { systemTenant } from '@/lib/db/system-tenant'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import {
  AbortWrite,
  finishIdempotency,
  hashRequest,
  parseIdempotencyKey,
  reserveOrReplay,
  resolveMembership,
  runIdempotentWrite,
} from '../server'

const TENANT_A = '11111111-1111-4111-8111-11111111111a'
const TENANT_B = '22222222-2222-4222-8222-22222222222b'
const USER_1 = '33333333-3333-4333-8333-333333333331'
const USER_2 = '33333333-3333-4333-8333-333333333332'
const ACCOUNT_1 = '44444444-4444-4444-8444-444444444441'
const ACCOUNT_2 = '44444444-4444-4444-8444-444444444442'
const MEMBERSHIP_1 = '55555555-5555-4555-8555-555555555551'
const MEMBERSHIP_2 = '55555555-5555-4555-8555-555555555552'
const KEY_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const KEY_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'

describe('parseIdempotencyKey', () => {
  it('returns { key: null } when Idempotency-Key header is absent', () => {
    const req = new Request('http://localhost/api/sales', { method: 'POST' })
    expect(parseIdempotencyKey(req)).toEqual({ key: null })
  })

  it('normalizes a valid UUID header to lowercase', () => {
    const upper = KEY_1.toUpperCase()
    const req = new Request('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'Idempotency-Key': `  ${upper}  ` },
    })
    expect(parseIdempotencyKey(req)).toEqual({ key: KEY_1 })
  })

  test.each([
    ['empty string', ''],
    ['whitespace only', '   '],
    ['two comma-separated UUIDs', `${KEY_1}, ${KEY_2}`],
    ['non-UUID string', 'not-a-valid-uuid'],
  ])('returns 400 for malformed header (%s)', async (_label, headerValue) => {
    const req = new Request('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'Idempotency-Key': headerValue },
    })
    const result = parseIdempotencyKey(req)
    expect('error' in result).toBe(true)
    if ('error' in result) {
      expect(result.error.status).toBe(400)
      const json = await result.error.json()
      expect(json.error).toBe('Invalid Idempotency-Key header')
    }
  })
})

describe('hashRequest', () => {
  it('produces identical SHA-256 hex regardless of nested object key order and drops undefined properties', () => {
    const h1 = hashRequest(
      'POST /api/sales',
      { b: 2, a: 1, ignored: undefined },
      {
        total: 10,
        meta: { z: true, a: 'x', empty: undefined },
        items: [{ unitPrice: 5, itemId: 'i1', opt: undefined }],
      },
    )
    const h2 = hashRequest(
      'POST /api/sales',
      { a: 1, b: 2 },
      {
        items: [{ itemId: 'i1', unitPrice: 5 }],
        meta: { a: 'x', z: true },
        total: 10,
      },
    )
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
    expect(h1).toBe(h2)
  })

  it('changes when operation, params, or body changes (including null vs omitted or array order)', () => {
    const base = hashRequest('POST /api/sales', { saleId: 's1' }, { items: [1, 2], note: null })
    expect(hashRequest('POST /api/refunds', { saleId: 's1' }, { items: [1, 2], note: null })).not.toBe(base)
    expect(hashRequest('POST /api/sales', { saleId: 's2' }, { items: [1, 2], note: null })).not.toBe(base)
    expect(hashRequest('POST /api/sales', { saleId: 's1' }, { items: [2, 1], note: null })).not.toBe(base)
    expect(hashRequest('POST /api/sales', { saleId: 's1' }, { items: [1, 2] })).not.toBe(base)
  })
})

describe('idempotency server store (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(tenants).values([
      { id: TENANT_A, name: 'Idem Tenant A', slug: 'idem-a', email: 'a@example.com' },
      { id: TENANT_B, name: 'Idem Tenant B', slug: 'idem-b', email: 'b@example.com' },
    ])

    await db.insert(accounts).values([
      {
        id: ACCOUNT_1,
        email: 'acc1@example.com',
        passwordHash: 'hash',
        fullName: 'Account One',
        phone: '+96500000001',
      },
      {
        id: ACCOUNT_2,
        email: 'acc2@example.com',
        passwordHash: 'hash',
        fullName: 'Account Two',
        phone: '+96500000002',
      },
    ])

    await db.insert(accountTenants).values([
      { id: MEMBERSHIP_1, accountId: ACCOUNT_1, tenantId: TENANT_A, role: 'cashier', isActive: true },
      { id: MEMBERSHIP_2, accountId: ACCOUNT_2, tenantId: TENANT_A, role: 'cashier', isActive: false },
    ])
  }, 240_000)

  beforeEach(async () => {
    await db.delete(idempotencyKeys)
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('resolves active and inactive memberships and returns null for legacy local users', async () => {
    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      expect(await resolveMembership(tx, null, TENANT_A)).toBeNull()
      expect(await resolveMembership(tx, ACCOUNT_1, TENANT_A)).toEqual({
        id: MEMBERSHIP_1,
        isActive: true,
      })
      expect(await resolveMembership(tx, ACCOUNT_2, TENANT_A)).toEqual({
        id: MEMBERSHIP_2,
        isActive: false,
      })
      expect(await resolveMembership(tx, ACCOUNT_1, TENANT_B)).toBeNull()
    })
  })

  it('reserves, completes, and replays a done row with stored status, body, and Idempotent-Replay header', async () => {
    const hash = hashRequest('POST /api/sales', {}, { total: 10 })
    const storedBody = { id: KEY_2, invoiceNo: 'INV-000001', total: '10.000' }

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      const first = await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: MEMBERSHIP_1,
        membershipActive: true,
        routeResources: {},
        requestHash: hash,
      }, COMPANY_SCOPE)
      expect(first).toEqual({ kind: 'reserved' })

      await finishIdempotency(
        tx,
        { tenantId: TENANT_A, scope: 'sale.create', key: KEY_1 },
        { status: 201, body: storedBody, resourceId: KEY_2 },
      )
    })

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      const second = await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: MEMBERSHIP_1,
        membershipActive: true,
        routeResources: {},
        requestHash: hash,
      }, COMPANY_SCOPE)
      expect(second.kind).toBe('replay')
      if (second.kind === 'replay') {
        expect(second.response.status).toBe(201)
        expect(second.response.headers.get('Idempotent-Replay')).toBe('true')
        expect(await second.response.json()).toEqual(storedBody)
      }
    })
  })

  it('rejects replay with 403 without leaking stored body when user, membership, or active status mismatches', async () => {
    const hash = hashRequest('POST /api/sales', {}, { total: 25 })
    const secretBody = { id: KEY_2, secretInvoice: 'INV-SECRET' }

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: MEMBERSHIP_1,
        membershipActive: true,
        routeResources: {},
        requestHash: hash,
      }, COMPANY_SCOPE)
      await finishIdempotency(
        tx,
        { tenantId: TENANT_A, scope: 'sale.create', key: KEY_1 },
        { status: 200, body: secretBody },
      )
    })

    const cases = [
      { label: 'other user', userId: USER_2, membershipId: MEMBERSHIP_1, membershipActive: true },
      { label: 'other membership', userId: USER_1, membershipId: MEMBERSHIP_2, membershipActive: true },
      { label: 'null membership vs stored membership', userId: USER_1, membershipId: null, membershipActive: true },
      { label: 'inactive membership', userId: USER_1, membershipId: MEMBERSHIP_1, membershipActive: false },
    ]

    for (const testCase of cases) {
      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
        const outcome = await reserveOrReplay(tx, {
          tenantId: TENANT_A,
          scope: 'sale.create',
          key: KEY_1,
          userId: testCase.userId,
          membershipId: testCase.membershipId,
          membershipActive: testCase.membershipActive,
          routeResources: {},
          requestHash: hash,
        }, COMPANY_SCOPE)
        expect(outcome.kind).toBe('reject')
        if (outcome.kind === 'reject') {
          expect(outcome.response.status).toBe(403)
          const body = await outcome.response.json()
          expect(body).toEqual({ error: 'Forbidden' })
          expect(JSON.stringify(body)).not.toContain('INV-SECRET')
        }
      })
    }
  })

  it('rejects same owner with 422 when requestHash or routeResources differ', async () => {
    const hashA = hashRequest('POST /api/sales/payments', { saleId: 's1' }, { amount: 5 })
    const hashB = hashRequest('POST /api/sales/payments', { saleId: 's1' }, { amount: 6 })

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'payment.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: null,
        membershipActive: true,
        routeResources: { saleId: 's1' },
        requestHash: hashA,
      }, COMPANY_SCOPE)
      await finishIdempotency(
        tx,
        { tenantId: TENANT_A, scope: 'payment.create', key: KEY_1 },
        { status: 200, body: { ok: true } },
      )
    })

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      const diffHash = await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'payment.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: null,
        membershipActive: true,
        routeResources: { saleId: 's1' },
        requestHash: hashB,
      }, COMPANY_SCOPE)
      expect(diffHash.kind).toBe('reject')
      if (diffHash.kind === 'reject') {
        expect(diffHash.response.status).toBe(422)
      }

      const diffResources = await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'payment.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: null,
        membershipActive: true,
        routeResources: { saleId: 's2' },
        requestHash: hashA,
      }, COMPANY_SCOPE)
      expect(diffResources.kind).toBe('reject')
      if (diffResources.kind === 'reject') {
        expect(diffResources.response.status).toBe(422)
      }
    })
  })

  it('rejects with 503 when an existing row is still in_progress', async () => {
    const hash = hashRequest('POST /api/sales', {}, { total: 5 })

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      const first = await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: null,
        membershipActive: true,
        routeResources: {},
        requestHash: hash,
      }, COMPANY_SCOPE)
      expect(first.kind).toBe('reserved')
    })

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
        const second = await reserveOrReplay(tx, {
          tenantId: TENANT_A,
          scope: 'sale.create',
          key: KEY_1,
          userId: USER_1,
          membershipId: null,
          membershipActive: true,
          routeResources: {},
          requestHash: hash,
        }, COMPANY_SCOPE)
        expect(second.kind).toBe('reject')
        if (second.kind === 'reject') {
          expect(second.response.status).toBe(503)
        }
      })
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('keeps identical UUID keys independent across tenants', async () => {
    const hashA = hashRequest('POST /api/sales', {}, { tenant: 'A' })
    const hashB = hashRequest('POST /api/sales', {}, { tenant: 'B' })

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      const outcomeA = await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: null,
        membershipActive: true,
        routeResources: {},
        requestHash: hashA,
      }, COMPANY_SCOPE)
      expect(outcomeA).toEqual({ kind: 'reserved' })
      await finishIdempotency(
        tx,
        { tenantId: TENANT_A, scope: 'sale.create', key: KEY_1 },
        { status: 200, body: { tenant: 'A' } },
      )
    })

    await withTenant(systemTenant(TENANT_B, 'the test fixture'), async (tx) => {
      const outcomeB = await reserveOrReplay(tx, {
        tenantId: TENANT_B,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_2,
        membershipId: null,
        membershipActive: true,
        routeResources: {},
        requestHash: hashB,
      }, COMPANY_SCOPE)
      expect(outcomeB).toEqual({ kind: 'reserved' })
      await finishIdempotency(
        tx,
        { tenantId: TENANT_B, scope: 'sale.create', key: KEY_1 },
        { status: 200, body: { tenant: 'B' } },
      )
    })

    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      const replayA = await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: null,
        membershipActive: true,
        routeResources: {},
        requestHash: hashA,
      }, COMPANY_SCOPE)
      expect(replayA.kind).toBe('replay')
      if (replayA.kind === 'replay') {
        expect(await replayA.response.json()).toEqual({ tenant: 'A' })
      }
    })
  })

  it('finishIdempotency throws when the key row is missing or already done', async () => {
    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      await expect(
        finishIdempotency(
          tx,
          { tenantId: TENANT_A, scope: 'sale.create', key: KEY_2 },
          { status: 200, body: { ok: true } },
        ),
      ).rejects.toThrow(/0 rows updated/)
    })

    const hash = hashRequest('POST /api/sales', {}, { total: 1 })
    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) => {
      await reserveOrReplay(tx, {
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: KEY_1,
        userId: USER_1,
        membershipId: null,
        membershipActive: true,
        routeResources: {},
        requestHash: hash,
      }, COMPANY_SCOPE)
      await finishIdempotency(
        tx,
        { tenantId: TENANT_A, scope: 'sale.create', key: KEY_1 },
        { status: 200, body: { ok: true } },
      )
      await expect(
        finishIdempotency(
          tx,
          { tenantId: TENANT_A, scope: 'sale.create', key: KEY_1 },
          { status: 200, body: { ok: false } },
        ),
      ).rejects.toThrow(/0 rows updated/)
    })
  })

  it('runIdempotentWrite throws AbortWrite on non-2xx leaving no key row after rollback, and does not invoke handler on replay', async () => {
    const hash = hashRequest('POST /api/sales', {}, { total: 42 })
    const reservation = {
      tenantId: TENANT_A,
      scope: 'sale.create',
      key: KEY_1,
      userId: USER_1,
      membershipId: null,
      membershipActive: true,
      routeResources: {},
      requestHash: hash,
    }

    await expect(
      withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) =>
        runIdempotentWrite(
          tx,
          reservation,
          async () => NextResponse.json({ error: 'Insufficient stock' }, { status: 400 }),
          { scope: COMPANY_SCOPE },
        ),
      ),
    ).rejects.toBeInstanceOf(AbortWrite)

    const rowsAfterAbort = await db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.tenantId, TENANT_A), eq(idempotencyKeys.key, KEY_1)))
    expect(rowsAfterAbort).toHaveLength(0)

    const handler = jest.fn(async () => NextResponse.json({ id: KEY_2, total: '42.000' }, { status: 200 }))
    const firstResponse = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) =>
      runIdempotentWrite(tx, reservation, handler, { scope: COMPANY_SCOPE }),
    )
    expect(firstResponse.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)

    const replayHandler = jest.fn(async () => NextResponse.json({ shouldNotRun: true }))
    const replayResponse = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tx) =>
      runIdempotentWrite(tx, reservation, replayHandler, { scope: COMPANY_SCOPE }),
    )
    expect(replayHandler).not.toHaveBeenCalled()
    expect(replayResponse.status).toBe(200)
    expect(replayResponse.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayResponse.json()).toEqual({ id: KEY_2, total: '42.000' })
  })
})
