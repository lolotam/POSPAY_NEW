/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { documentCounters, idempotencyKeys } from '../schema'
import { createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'

let pglite: PGliteType

jest.mock('../pool', () => ({
  getSharedPool: () => pgliteAsPool(pglite),
  getTenantPool: () => pgliteAsPool(pglite),
  closeSharedPool: jest.fn(),
}))

import { withTenant } from '../tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const USER_A = '33333333-3333-4333-8333-333333333333'
const USER_B = '44444444-4444-4444-8444-444444444444'
const KEY_A_SEEDED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const KEY_B_SEEDED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const HASH_HEX = 'a'.repeat(64)

function extractPgError(err: unknown): { code?: string; message: string } {
  const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } }
  return {
    code: e.code ?? e.cause?.code,
    message: e.cause?.message ?? e.message ?? '',
  }
}

describe('idempotency_keys and document_counters grants & RLS (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email)
       VALUES ($1, 'RLS Tenant A', 'rls-idem-a', 'a@example.com'),
              ($2, 'RLS Tenant B', 'rls-idem-b', 'b@example.com')`,
      [TENANT_A, TENANT_B]
    )

    // Seed one row per tenant in each table as superuser so tenant A isolation is observable.
    await pglite.query(
      `INSERT INTO idempotency_keys (tenant_id, scope, key, user_id, request_hash, status)
       VALUES ($1, 'sale.create', $2, $3, $4, 'in_progress'),
              ($5, 'sale.create', $6, $7, $4, 'in_progress')`,
      [TENANT_A, KEY_A_SEEDED, USER_A, HASH_HEX, TENANT_B, KEY_B_SEEDED, USER_B]
    )

    await pglite.query(
      `INSERT INTO document_counters (tenant_id, series, last_value)
       VALUES ($1, 'INV', 10),
              ($2, 'INV', 99)`,
      [TENANT_A, TENANT_B]
    )
  }, 240_000)

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  test.each([
    { role: 'app_user', table: 'idempotency_keys' },
    { role: 'app_user', table: 'document_counters' },
    { role: 'pospay_tenant', table: 'idempotency_keys' },
    { role: 'pospay_tenant', table: 'document_counters' },
  ])('$role has SELECT/INSERT/UPDATE and lacks DELETE/TRUNCATE on $table', async ({ role, table }) => {
    const res = await pglite.query<{ priv: string; granted: boolean }>(
      `SELECT p.priv, has_table_privilege($1, $2, p.priv) AS granted
       FROM (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS p(priv)`,
      [role, `public.${table}`]
    )

    const actual = Object.fromEntries(res.rows.map((r) => [r.priv, r.granted]))
    expect(actual).toEqual({
      SELECT: true,
      INSERT: true,
      UPDATE: true,
      DELETE: false,
      TRUNCATE: false,
    })
  })

  it('allows app_user with app.tenant_id = A to select, insert, and update only tenant A rows in idempotency_keys', async () => {
    const keyInserted = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'

    const visibleKeys = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      const seeded = await db.select({ key: idempotencyKeys.key, tenantId: idempotencyKeys.tenantId }).from(idempotencyKeys)

      await db.insert(idempotencyKeys).values({
        tenantId: TENANT_A,
        scope: 'sale.create',
        key: keyInserted,
        userId: USER_A,
        requestHash: HASH_HEX,
        status: 'in_progress',
      })

      const updated = await db
        .update(idempotencyKeys)
        .set({ status: 'done', responseStatus: 201, responseBody: { saleId: 's1' } })
        .where(and(eq(idempotencyKeys.scope, 'sale.create'), eq(idempotencyKeys.key, keyInserted)))
        .returning({ status: idempotencyKeys.status, responseStatus: idempotencyKeys.responseStatus })

      expect(updated).toEqual([{ status: 'done', responseStatus: 201 }])
      return seeded
    })

    expect(visibleKeys).toEqual([{ key: KEY_A_SEEDED, tenantId: TENANT_A }])
  })

  it('allows app_user with app.tenant_id = A to select, insert, and update only tenant A rows in document_counters', async () => {
    const visibleBefore = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      const seeded = await db
        .select({ tenantId: documentCounters.tenantId, series: documentCounters.series, lastValue: documentCounters.lastValue })
        .from(documentCounters)

      await db.insert(documentCounters).values({
        tenantId: TENANT_A,
        series: 'RTN',
        lastValue: BigInt(1),
      })

      const updated = await db
        .update(documentCounters)
        .set({ lastValue: BigInt(2) })
        .where(eq(documentCounters.series, 'RTN'))
        .returning({ series: documentCounters.series, lastValue: documentCounters.lastValue })

      expect(updated).toEqual([{ series: 'RTN', lastValue: BigInt(2) }])
      return seeded
    })

    expect(visibleBefore).toEqual([{ tenantId: TENANT_A, series: 'INV', lastValue: BigInt(10) }])
  })

  it('rejects cross-tenant INSERT into idempotency_keys and document_counters via RLS WITH CHECK', async () => {
    let idemErr: unknown
    try {
      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        await db.insert(idempotencyKeys).values({
          tenantId: TENANT_B,
          scope: 'sale.create',
          key: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
          userId: USER_B,
          requestHash: HASH_HEX,
          status: 'in_progress',
        })
      })
    } catch (err) {
      idemErr = err
    }

    const pgIdemErr = extractPgError(idemErr)
    expect(pgIdemErr.code).toBe('42501')
    expect(pgIdemErr.message).toMatch(/row-level security/i)

    let counterErr: unknown
    try {
      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        await db.insert(documentCounters).values({
          tenantId: TENANT_B,
          series: 'VS',
          lastValue: BigInt(1),
        })
      })
    } catch (err) {
      counterErr = err
    }

    const pgCounterErr = extractPgError(counterErr)
    expect(pgCounterErr.code).toBe('42501')
    expect(pgCounterErr.message).toMatch(/row-level security/i)
  })

  it('denies DELETE on idempotency_keys and document_counters for app_user', async () => {
    let idemDeleteErr: unknown
    try {
      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        await db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, KEY_A_SEEDED))
      })
    } catch (err) {
      idemDeleteErr = err
    }

    const pgIdemDeleteErr = extractPgError(idemDeleteErr)
    expect(pgIdemDeleteErr.code).toBe('42501')
    expect(pgIdemDeleteErr.message).toMatch(/permission denied/i)

    let counterDeleteErr: unknown
    try {
      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        await db.delete(documentCounters).where(eq(documentCounters.series, 'INV'))
      })
    } catch (err) {
      counterDeleteErr = err
    }

    const pgCounterDeleteErr = extractPgError(counterDeleteErr)
    expect(pgCounterDeleteErr.code).toBe('42501')
    expect(pgCounterDeleteErr.message).toMatch(/permission denied/i)
  })
})
