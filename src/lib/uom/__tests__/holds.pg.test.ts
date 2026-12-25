/** @jest-environment node */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient, type QueryConfig } from 'pg'
import type { PGlite } from '@electric-sql/pglite'
import {
  createUomTenant,
  seedReferenceFixture,
  setStock,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db/tenant-context'
import { validateHeldSaleItemReferences } from '@/lib/held-sales/references'
import { consumeLockedHeldSale } from '@/lib/uom/holds'
import { isUomError } from '@/lib/uom/errors'

interface SessionContext {
  session: CompanySession | null
  pauseOnLock?: boolean
}

const sessionStore = new AsyncLocalStorage<SessionContext>()

let mockPool: Pool | null = null
let mockLockTarget: RegExp | undefined
let mockAfterLock: ((pid: number) => Promise<void>) | undefined

interface RawPgClient {
  query: (queryTextOrConfig: string | QueryConfig, values?: unknown[]) => Promise<unknown>
  release: (err?: boolean | Error) => void
}

function wrapClient(client: RawPgClient): RawPgClient {
  return {
    release: (err?: boolean | Error) => client.release(err),
    async query(query: string | QueryConfig, values?: unknown[]) {
      const result = await client.query(query, values)
      const ctx = sessionStore.getStore()
      const text = typeof query === 'string' ? query : query.text
      if (ctx?.pauseOnLock && mockLockTarget && mockAfterLock && mockLockTarget.test(text)) {
        const afterLock = mockAfterLock
        mockAfterLock = undefined
        const pidResult = (await client.query('SELECT pg_backend_pid() AS pid')) as {
          rows: Array<{ pid: number }>
        }
        await afterLock(pidResult.rows[0].pid)
      }
      return result
    },
  }
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      if (!mockPool) throw new Error('Test pool not initialized')
      const client = await mockPool.connect()
      return wrapClient(client as unknown as RawPgClient)
    },
    query: async (query: string | QueryConfig, values?: unknown[]) => {
      if (!mockPool) throw new Error('Test pool not initialized')
      return mockPool.query(query as QueryConfig, values)
    },
  }),
  closeSharedPool: async () => {},
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => sessionStore.getStore()?.session ?? null),
  resolveUserIdRequired: jest.fn(async (s?: CompanySession) => {
    const id = s?.user?.id ?? sessionStore.getStore()?.session?.user?.id
    if (!id) throw new Error('USER_NOT_FOUND')
    return id
  }),
}))

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { POST as createHoldRoute } from '@/app/api/held-sales/route'
import {
  GET as getHoldRoute,
  PUT as updateHoldRoute,
  DELETE as deleteHoldRoute,
} from '@/app/api/held-sales/[id]/route'

interface HoldBody {
  id: string
  holdNumber: string
  expiresAt: string
  subtotal: string
  notes: string | null
  cartItems: Array<{
    itemId: string
    quantity: string
    unitPrice: string
    total: string
    itemUnitId?: string
    conversionFactor?: string
    unitVersion?: number
    baseQuantity?: string
  }>
  code?: string
  error?: string
}

function makeSession(
  tenant: UomTenantFixture,
  actor?: { id: string; role: 'owner' | 'manager' },
): CompanySession {
  const role = actor?.role ?? 'owner'
  return {
    user: {
      id: actor?.id ?? tenant.userId,
      accountId: null,
      email: tenant.slug + '-' + role + '@example.test',
      name: role === 'owner' ? 'Owner' : 'Manager',
      role,
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company',
    },
  }
}

function jsonRequest(url: string, method: 'POST' | 'PUT', body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function pgShimOf(client: PoolClient): PGlite {
  return {
    query: client.query.bind(client),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      await client.query('BEGIN')
      try {
        const value = await fn(client)
        await client.query('COMMIT')
        return value
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      }
    },
  } as unknown as PGlite
}

function pgErrorCode(error: unknown): string | null {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string') return code
    current = (current as { cause?: unknown }).cause
  }
  return null
}

function makeBarrier(count: number): () => Promise<void> {
  let remaining = count
  let release: (() => void) | null = null
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return async () => {
    remaining -= 1
    if (remaining === 0 && release) release()
    await ready
  }
}

// TEST_PG_URL or DATABASE_URL_TEST must point at a migrated disposable local PostgreSQL database.
const url = process.env.TEST_PG_URL ?? process.env.DATABASE_URL_TEST
const describePg = url ? describe : describe.skip

describePg('structured holds PostgreSQL concurrency & RLS suite (T063, T067-T069)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let pool: Pool
  let observerPool: Pool
  let databaseName = ''
  let deadlocksBefore = 0

  beforeAll(async () => {
    if (!url) throw new Error('Missing TEST_PG_URL or DATABASE_URL_TEST')
    const target = new URL(url)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error(`Refusing non-local PostgreSQL host: ${target.hostname}`)
    }
    if (!/test|disposable/i.test(target.pathname)) {
      throw new Error(`Refusing PostgreSQL database not matching /test|disposable/i: ${target.pathname}`)
    }
    databaseName = decodeURIComponent(target.pathname.replace(/^\//, ''))
    pool = new Pool({ connectionString: url, max: 8 })
    observerPool = new Pool({ connectionString: url, max: 2 })
    mockPool = pool
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterAll(async () => {
    mockPool = null
    if (observerPool) await observerPool.end()
    if (pool) await pool.end()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
  })

  async function deadlockCount(): Promise<number> {
    const { rows } = await observerPool.query<{ deadlocks: string }>(
      'SELECT deadlocks::text AS deadlocks FROM pg_stat_database WHERE datname = current_database()',
    )
    const row = rows[0]
    if (!row) throw new Error('Missing pg_stat_database row for current database')
    return Number(row.deadlocks)
  }

  async function waitForLockWait(blockerPid: number): Promise<void> {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      const { rows } = await observerPool.query<{ waiting: boolean }>(
        `SELECT EXISTS (
           SELECT 1
           FROM pg_stat_activity
           WHERE datname = $1
             AND wait_event_type = 'Lock'
             AND $2 = ANY(pg_blocking_pids(pid))
         ) AS waiting`,
        [databaseName, blockerPid],
      )
      if (rows[0]?.waiting) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error(`Timed out waiting for PostgreSQL lock wait behind pid ${blockerPid}`)
  }

  beforeEach(async () => {
    mockLockTarget = undefined
    mockAfterLock = undefined
    deadlocksBefore = await deadlockCount()
  })

  afterEach(async () => {
    mockLockTarget = undefined
    mockAfterLock = undefined
    expect(await deadlockCount()).toBe(deadlocksBefore)
  })

  async function seedTenantFixture(): Promise<{
    tenant: UomTenantFixture
    w: ReferenceFixture
    setupClient: PoolClient
  }> {
    const setupClient = await pool.connect()
    const pg = pgShimOf(setupClient)
    const tenant = await createUomTenant(pg, 'hold-pg-' + randomUUID())
    const w = await seedReferenceFixture(pg, tenant, 'W')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, w.itemId, '60.000', '0.000')
    return { tenant, w, setupClient }
  }

  async function createStructuredHold(
    session: CompanySession,
    warehouseId: string,
    w: ReferenceFixture,
    quantity = '1',
    total = '8.400',
    notes = 'initial',
    expirationHours?: number,
  ): Promise<HoldBody> {
    const res = await sessionStore.run({ session }, () =>
      createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId,
          subtotal: total,
          notes,
          ...(expirationHours !== undefined ? { expirationHours } : {}),
          cartItems: [{
            itemId: w.itemId,
            name: 'Fixture W',
            itemUnitId: w.cartonMappingId,
            unitVersion: 1,
            quantity,
            unitPrice: '8.400',
            total,
          }],
        }),
      ),
    )
    expect(res.status).toBe(200)
    return (await res.json()) as HoldBody
  }

  test('enforces tenant and branch RLS isolation under app_user', async () => {
    const aSetup = await seedTenantFixture()
    const bSetup = await seedTenantFixture()
    try {
      const sessionA = makeSession(aSetup.tenant)
      const sessionB = makeSession(bSetup.tenant)
      const holdA = await createStructuredHold(sessionA, aSetup.tenant.warehouseId, aSetup.w)

      const branch2Id = (
        await aSetup.setupClient.query<{ id: string }>(
          `INSERT INTO branches (tenant_id, activity_id, code, name, is_default, is_active)
           VALUES ($1, $2, 'B2', 'Branch 2', false, true)
           RETURNING id`,
          [aSetup.tenant.tenantId, aSetup.tenant.activityId],
        )
      ).rows[0].id
      const scopedUserId = (
        await aSetup.setupClient.query<{ id: string }>(
          `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
           VALUES ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped', true)
           RETURNING id`,
          [aSetup.tenant.tenantId, aSetup.tenant.slug + '-b2@example.test'],
        )
      ).rows[0].id
      await aSetup.setupClient.query(
        'INSERT INTO user_scopes (tenant_id, user_id, branch_id, created_by) VALUES ($1, $2, $3, $4)',
        [aSetup.tenant.tenantId, scopedUserId, branch2Id, aSetup.tenant.userId],
      )
      const scopedSession = makeSession(aSetup.tenant, { id: scopedUserId, role: 'manager' })

      const crossGet = await sessionStore.run({ session: sessionB }, () =>
        getHoldRoute(
          new NextRequest(`http://localhost/api/held-sales/${holdA.id}`),
          { params: Promise.resolve({ id: holdA.id }) },
        ),
      )
      expect([403, 404]).toContain(crossGet.status)

      const crossPut = await sessionStore.run({ session: sessionB }, () =>
        updateHoldRoute(
          jsonRequest(`http://localhost/api/held-sales/${holdA.id}`, 'PUT', {
            uomContractVersion: 1,
            warehouseId: bSetup.tenant.warehouseId,
            heldSaleRevision: holdA.expiresAt,
            subtotal: '8.400',
            cartItems: [{
              itemId: bSetup.w.itemId,
              name: 'Hijack',
              itemUnitId: bSetup.w.cartonMappingId,
              unitVersion: 1,
              quantity: '1',
              unitPrice: '8.400',
              total: '8.400',
            }],
          }),
          { params: Promise.resolve({ id: holdA.id }) },
        ),
      )
      expect([403, 404]).toContain(crossPut.status)

      const crossDelete = await sessionStore.run({ session: sessionB }, () =>
        deleteHoldRoute(
          new NextRequest(`http://localhost/api/held-sales/${holdA.id}`, { method: 'DELETE' }),
          { params: Promise.resolve({ id: holdA.id }) },
        ),
      )
      expect([403, 404]).toContain(crossDelete.status)

      const outOfBranchGet = await sessionStore.run({ session: scopedSession }, () =>
        getHoldRoute(
          new NextRequest(`http://localhost/api/held-sales/${holdA.id}`),
          { params: Promise.resolve({ id: holdA.id }) },
        ),
      )
      expect(outOfBranchGet.status).toBe(404)

      const outOfBranchPut = await sessionStore.run({ session: scopedSession }, () =>
        updateHoldRoute(
          jsonRequest(`http://localhost/api/held-sales/${holdA.id}`, 'PUT', {
            uomContractVersion: 1,
            warehouseId: aSetup.tenant.warehouseId,
            heldSaleRevision: holdA.expiresAt,
            subtotal: '8.400',
            cartItems: [{
              itemId: aSetup.w.itemId,
              name: 'Branch Hijack',
              itemUnitId: aSetup.w.cartonMappingId,
              unitVersion: 1,
              quantity: '1',
              unitPrice: '8.400',
              total: '8.400',
            }],
          }),
          { params: Promise.resolve({ id: holdA.id }) },
        ),
      )
      expect([403, 404]).toContain(outOfBranchPut.status)

      const outOfBranchDelete = await sessionStore.run({ session: scopedSession }, () =>
        deleteHoldRoute(
          new NextRequest(`http://localhost/api/held-sales/${holdA.id}`, { method: 'DELETE' }),
          { params: Promise.resolve({ id: holdA.id }) },
        ),
      )
      expect([403, 404]).toContain(outOfBranchDelete.status)

      let refError: unknown = null
      try {
        await withTenant(sessionB, (db) =>
          validateHeldSaleItemReferences(db, bSetup.tenant.tenantId, [aSetup.w.itemId]),
        )
      } catch (err) {
        refError = err
      }
      expect(isUomError(refError)).toBe(true)
      if (isUomError(refError)) expect(refError.code).toBe('UOM_REFERENCE_INVALID')

      const intact = await aSetup.setupClient.query<{ id: string }>(
        'SELECT id FROM held_sales WHERE tenant_id = $1 AND id = $2',
        [aSetup.tenant.tenantId, holdA.id],
      )
      expect(intact.rows).toHaveLength(1)
    } finally {
      aSetup.setupClient.release()
      bSetup.setupClient.release()
    }
  }, 120_000)

  test('serializes concurrent PUT /api/held-sales/[id] revision updates into [200, 409] without deadlocks', async () => {
    const { tenant, w, setupClient } = await seedTenantFixture()
    const raceState: { secondPromise: Promise<Response> | null } = { secondPromise: null }
    try {
      const session = makeSession(tenant)
      const created = await createStructuredHold(session, tenant.warehouseId, w, '1', '8.400', 'initial', 2)

      mockLockTarget = /from\s+"?held_sales"?[\s\S]*\bfor\s+update\b/i
      mockAfterLock = async (blockerPid: number) => {
        raceState.secondPromise = sessionStore.run({ session }, () =>
          updateHoldRoute(
            jsonRequest(`http://localhost/api/held-sales/${created.id}`, 'PUT', {
              uomContractVersion: 1,
              warehouseId: tenant.warehouseId,
              heldSaleRevision: created.expiresAt,
              expirationHours: 18,
              subtotal: '8.400',
              notes: 'loser-update',
              cartItems: [{
                itemId: w.itemId,
                name: 'Fixture W',
                itemUnitId: w.cartonMappingId,
                unitVersion: 1,
                quantity: '1',
                unitPrice: '8.400',
                total: '8.400',
              }],
            }),
            { params: Promise.resolve({ id: created.id }) },
          ),
        )
        await waitForLockWait(blockerPid)
      }

      const firstRes = await sessionStore.run({ session, pauseOnLock: true }, () =>
        updateHoldRoute(
          jsonRequest(`http://localhost/api/held-sales/${created.id}`, 'PUT', {
            uomContractVersion: 1,
            warehouseId: tenant.warehouseId,
            heldSaleRevision: created.expiresAt,
            expirationHours: 12,
            subtotal: '16.800',
            notes: 'winner-update',
            cartItems: [{
              itemId: w.itemId,
              name: 'Fixture W',
              itemUnitId: w.cartonMappingId,
              unitVersion: 1,
              quantity: '2',
              unitPrice: '8.400',
              total: '16.800',
            }],
          }),
          { params: Promise.resolve({ id: created.id }) },
        ),
      )
      if (!raceState.secondPromise) {
        throw new Error('Expected concurrent request to start')
      }
      const secondRes = await raceState.secondPromise

      expect([firstRes.status, secondRes.status].sort((x, y) => x - y)).toEqual([200, 409])
      expect(firstRes.status).toBe(200)
      expect(secondRes.status).toBe(409)

      const persisted = await setupClient.query<{
        notes: string | null
        subtotal: string
        cart_items: Array<{ quantity: string; baseQuantity: string }>
      }>(
        'SELECT notes, subtotal::text AS subtotal, cart_items FROM held_sales WHERE tenant_id = $1 AND id = $2',
        [tenant.tenantId, created.id],
      )
      expect(persisted.rows[0]).toEqual({
        notes: 'winner-update',
        subtotal: '16.800',
        cart_items: [expect.objectContaining({ quantity: '2', baseQuantity: '48.000' })],
      })
    } finally {
      if (raceState.secondPromise) await Promise.allSettled([raceState.secondPromise])
      setupClient.release()
    }
  }, 120_000)

  test('concurrent POST /api/held-sales vs item_units version update yields coherent v1 snapshot or 409 UOM_CONFIG_STALE', async () => {
    const { tenant, w, setupClient } = await seedTenantFixture()
    try {
      const session = makeSession(tenant)
      const waitBarrier = makeBarrier(2)

      const holdTask = async (): Promise<Response> => {
        await waitBarrier()
        return sessionStore.run({ session }, () =>
          createHoldRoute(
            jsonRequest('http://localhost/api/held-sales', 'POST', {
              uomContractVersion: 1,
              warehouseId: tenant.warehouseId,
              subtotal: '8.400',
              cartItems: [{
                itemId: w.itemId,
                name: 'Fixture W',
                itemUnitId: w.cartonMappingId,
                unitVersion: 1,
                conversionFactor: '24',
                quantity: '1',
                unitPrice: '8.400',
                total: '8.400',
              }],
            }),
          ),
        )
      }

      const updateMappingTask = async (): Promise<void> => {
        const updater = await pool.connect()
        try {
          await updater.query('BEGIN')
          await updater.query('SET LOCAL ROLE app_user')
          await updater.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.tenantId])
          await updater.query("SELECT set_config('app.branch_ids', '*', true)")
          await waitBarrier()
          await updater.query(
            `UPDATE item_units
             SET conversion_factor = 12, version = 2, selling_price = '4.200'
             WHERE tenant_id = $1 AND id = $2`,
            [tenant.tenantId, w.cartonMappingId],
          )
          await updater.query('COMMIT')
        } catch (err) {
          await updater.query('ROLLBACK').catch(() => undefined)
          expect(pgErrorCode(err)).not.toBe('40P01')
          throw err
        } finally {
          updater.release()
        }
      }

      const [holdRes] = await Promise.all([holdTask(), updateMappingTask()])
      expect([200, 409]).toContain(holdRes.status)
      const body = (await holdRes.json()) as HoldBody

      if (holdRes.status === 200) {
        expect(body.cartItems[0]).toMatchObject({
          unitVersion: 1,
          conversionFactor: '24.000000000',
          quantity: '1',
          baseQuantity: '24.000',
          total: '8.400',
        })
      } else {
        expect(body.code).toBe('UOM_CONFIG_STALE')
        const countRes = await setupClient.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM held_sales WHERE tenant_id = $1',
          [tenant.tenantId],
        )
        expect(Number(countRes.rows[0]?.count ?? '0')).toBe(0)
      }

      const mappingRes = await setupClient.query<{ factor: string; version: number }>(
        'SELECT conversion_factor::text AS factor, version FROM item_units WHERE tenant_id = $1 AND id = $2',
        [tenant.tenantId, w.cartonMappingId],
      )
      expect(mappingRes.rows[0]).toEqual({ factor: '12.000000000', version: 2 })
    } finally {
      setupClient.release()
    }
  }, 120_000)

  test('serializes concurrent consumeLockedHeldSale so exactly one transaction deletes the hold', async () => {
    const { tenant, w, setupClient } = await seedTenantFixture()
    const raceState: { secondPromise: Promise<{ ok: true } | { ok: false; error: unknown }> | null } = { secondPromise: null }
    try {
      const session = makeSession(tenant)
      const created = await createStructuredHold(session, tenant.warehouseId, w)

      mockLockTarget = /from\s+"?held_sales"?[\s\S]*\bfor\s+update\b/i
      mockAfterLock = async (blockerPid: number) => {
        raceState.secondPromise = sessionStore.run({ session }, async () => {
          try {
            await withTenant(session, (db) =>
              db.transaction((tx) =>
                consumeLockedHeldSale(tx, {
                  tenantId: tenant.tenantId,
                  heldSaleId: created.id,
                  expectedRevision: created.expiresAt,
                  warehouseId: tenant.warehouseId,
                  scope: scopeOf(session),
                }),
              ),
            )
            return { ok: true as const }
          } catch (error) {
            return { ok: false as const, error }
          }
        })
        await waitForLockWait(blockerPid)
      }

      const firstOutcome = await sessionStore.run({ session, pauseOnLock: true }, async () => {
        try {
          await withTenant(session, (db) =>
            db.transaction((tx) =>
              consumeLockedHeldSale(tx, {
                tenantId: tenant.tenantId,
                heldSaleId: created.id,
                expectedRevision: created.expiresAt,
                warehouseId: tenant.warehouseId,
                scope: scopeOf(session),
              }),
            ),
          )
          return { ok: true as const }
        } catch (error) {
          return { ok: false as const, error }
        }
      })
      if (!raceState.secondPromise) {
        throw new Error('Expected concurrent request to start')
      }
      const secondOutcome = await raceState.secondPromise

      const outcomes = [firstOutcome, secondOutcome]
      const winners = outcomes.filter((item) => item.ok)
      const losers = outcomes.filter((item): item is { ok: false; error: unknown } => !item.ok)

      expect(winners).toHaveLength(1)
      expect(losers).toHaveLength(1)
      expect(pgErrorCode(losers[0].error)).not.toBe('40P01')
      expect(isUomError(losers[0].error)).toBe(true)
      if (isUomError(losers[0].error)) {
        expect(['UOM_REFERENCE_INVALID', 'UOM_CONFIG_STALE']).toContain(losers[0].error.code)
      }

      const remaining = await setupClient.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM held_sales WHERE tenant_id = $1 AND id = $2',
        [tenant.tenantId, created.id],
      )
      expect(Number(remaining.rows[0]?.count ?? '0')).toBe(0)
    } finally {
      if (raceState.secondPromise) await Promise.allSettled([raceState.secondPromise])
      setupClient.release()
    }
  }, 120_000)
})
