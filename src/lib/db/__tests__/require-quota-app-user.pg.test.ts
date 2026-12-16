/** @jest-environment node */

/**
 * NESTED-POOL-IN-TX, the read proof of the fix.
 *
 * `requireQuota(tenantId, type, fileSizeBytes?, reader = db)` read the quota on
 * the global pool (the privileged login) when no reader was given. The fix
 * passes the transaction of the caller, and a transaction runs under
 * `SET LOCAL ROLE app_user` with the tenant context, so the reads of the quota
 * change identity: they must return the SAME rows and the SAME numbers under
 * `app_user` as they did on the privileged pool, or the routes would start to
 * answer 402 / "not configured" for companies that are inside their plan.
 *
 * The tables the quota reads are three:
 *
 *   - `tenant_usage`        storage_bytes, file_storage_bytes   (RLS disabled, 0041/0099)
 *   - `tenants`             file_storage_cap_override_bytes     (platform table, no RLS)
 *   - `subscription_plans`  file_storage_cap_bytes of `standard` (platform table, no RLS)
 *
 * Why this file is a `*.pg.test.ts` (constitution III, rule K2): the subject is
 * the identity and the privileges of a real PostgreSQL session, which PGlite
 * cannot reproduce. The suite runs against a local throwaway PostgreSQL (the
 * connection string is read from `TICKETA_PG_URL`, and the suite is skipped
 * when it is not set), creates its own database, applies the journaled
 * migrations into it and drops it again.
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { Pool } from 'pg'

let mockPool: Pool

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))

// The real storage-quota imports `@/lib/db`, which re-exports the auth-wrapped helpers, and
// those import the provider of next-auth. No case of the suite authenticates.
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

import { NextResponse } from 'next/server'
import { __resetAppRoleCheckForTests, withTenantTransaction } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import {
  getStorageQuota,
  invalidateAllStorageCache,
  invalidateStorageCache,
  requireQuota,
} from '@/lib/db/storage-quota'

const testPgUrl = process.env.TICKETA_PG_URL
const describeIf = testPgUrl ? describe : describe.skip

/** The cap of the standard plan, and the three companies of the suite. */
const PLAN_CAP_BYTES = 1000
const UNDER_LIMIT = '44444444-4444-4444-8444-444444444401'
const OVER_LIMIT = '44444444-4444-4444-8444-444444444402'
const WITH_OVERRIDE = '44444444-4444-4444-8444-444444444403'
const REASON = 'the quota of a route that runs inside a tenant transaction'

/** The rows every read of the quota is built from. */
const QUOTA_ROWS = `
  SELECT
    (SELECT file_storage_bytes FROM tenant_usage WHERE tenant_id = $1) AS usage_file_bytes,
    (SELECT storage_bytes FROM tenant_usage WHERE tenant_id = $1) AS usage_db_bytes,
    (SELECT file_storage_cap_override_bytes FROM tenants WHERE id = $1) AS tenant_override,
    (SELECT file_storage_cap_bytes FROM subscription_plans WHERE code = 'standard') AS plan_cap`

const originalAppRole = process.env.DATABASE_APP_ROLE

async function applyMigrations(pool: Pool): Promise<void> {
  const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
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

async function seed(pool: Pool): Promise<void> {
  await pool.query(`UPDATE subscription_plans SET file_storage_cap_bytes = $1 WHERE code = 'standard'`, [
    PLAN_CAP_BYTES,
  ])
  await pool.query(
    `INSERT INTO tenants (id, name, slug, email) VALUES
       ($1, 'Under Limit', 'quota-app-user-under', 'under@example.com'),
       ($2, 'Over Limit', 'quota-app-user-over', 'over@example.com'),
       ($3, 'With Override', 'quota-app-user-override', 'override@example.com')`,
    [UNDER_LIMIT, OVER_LIMIT, WITH_OVERRIDE],
  )
  await pool.query(`UPDATE tenants SET file_storage_cap_override_bytes = $1 WHERE id = $2`, [
    2000,
    WITH_OVERRIDE,
  ])
  // The trigger of the insert created the usage row of every company.
  await pool.query(
    `UPDATE tenant_usage SET file_storage_bytes = CASE tenant_id
       WHEN $1 THEN 400
       WHEN $2 THEN 1200
       ELSE 900 END,
       storage_bytes = CASE tenant_id
       WHEN $1 THEN 111
       WHEN $2 THEN 222
       ELSE 333 END
     WHERE tenant_id IN ($1, $2, $3)`,
    [UNDER_LIMIT, OVER_LIMIT, WITH_OVERRIDE],
  )
}

/** The answer of requireQuota, in a form two reads can be compared on. */
async function answerOf(response: NextResponse | null): Promise<{ status: number | null; body: unknown }> {
  if (response === null) return { status: null, body: null }
  return { status: response.status, body: await response.json() }
}

describeIf('the quota read under app_user inside a tenant transaction (PostgreSQL)', () => {
  let adminPool: Pool
  let databaseName: string | undefined

  beforeAll(async () => {
    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_nested_pool_quota_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    databaseName = name

    url.pathname = '/' + name
    mockPool = new Pool({ connectionString: url.toString(), max: 6 })
    await applyMigrations(mockPool)
    await seed(mockPool)

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    try {
      await mockPool?.end()
      if (databaseName) await adminPool.query('DROP DATABASE "' + databaseName + '"')
    } finally {
      await adminPool?.end()
    }
  })

  beforeEach(() => {
    invalidateAllStorageCache()
  })

  it('runs as app_user, which is neither a superuser nor BYPASSRLS', async () => {
    const identity = await withTenantTransaction(systemTenant(UNDER_LIMIT, REASON), async (_tx, client) => {
      const { rows } = await client.query<{
        current_user: string
        rolsuper: boolean
        rolbypassrls: boolean
        tenant_id: string
      }>(
        `SELECT current_user,
                (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS rolsuper,
                (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS rolbypassrls,
                current_setting('app.tenant_id', true) AS tenant_id`,
      )
      return rows[0]
    })

    expect(identity.current_user).toBe('app_user')
    expect(identity.rolsuper).toBe(false)
    expect(identity.rolbypassrls).toBe(false)
    expect(identity.tenant_id).toBe(UNDER_LIMIT)
  })

  it.each<[string, { usage_file_bytes: string; usage_db_bytes: string; tenant_override: string | null; plan_cap: string }]>([
    [UNDER_LIMIT, { usage_file_bytes: '400', usage_db_bytes: '111', tenant_override: null, plan_cap: String(PLAN_CAP_BYTES) }],
    [OVER_LIMIT, { usage_file_bytes: '1200', usage_db_bytes: '222', tenant_override: null, plan_cap: String(PLAN_CAP_BYTES) }],
    [WITH_OVERRIDE, { usage_file_bytes: '900', usage_db_bytes: '333', tenant_override: '2000', plan_cap: String(PLAN_CAP_BYTES) }],
  ])('the tables of the quota of %s return the same rows under app_user as on the pool', async (tenantId, expected) => {
    const onPool = await mockPool.query(QUOTA_ROWS, [tenantId])
    const inTransaction = await withTenantTransaction(systemTenant(tenantId, REASON), async (_tx, client) =>
      client.query(QUOTA_ROWS, [tenantId]),
    )

    expect(inTransaction.rows[0]).toEqual(onPool.rows[0])
    expect(onPool.rows[0]).toEqual(expected)
  })

  it.each<[string, { fileUsedBytes: number; fileLimitBytes: number; filePercent: number; canUploadFiles: boolean; warningLevel: string }]>([
    [UNDER_LIMIT, { fileUsedBytes: 400, fileLimitBytes: PLAN_CAP_BYTES, filePercent: 40, canUploadFiles: true, warningLevel: 'none' }],
    [OVER_LIMIT, { fileUsedBytes: 1200, fileLimitBytes: PLAN_CAP_BYTES, filePercent: 120, canUploadFiles: false, warningLevel: 'blocked' }],
    [WITH_OVERRIDE, { fileUsedBytes: 900, fileLimitBytes: 2000, filePercent: 45, canUploadFiles: true, warningLevel: 'none' }],
  ])('getStorageQuota of %s reads the same numbers under app_user as on the pool', async (tenantId, expected) => {
    invalidateStorageCache(tenantId)
    const onPool = await getStorageQuota(tenantId)
    invalidateStorageCache(tenantId)
    const inTransaction = await withTenantTransaction(systemTenant(tenantId, REASON), (tx) =>
      getStorageQuota(tenantId, tx),
    )

    expect(inTransaction).toEqual(onPool)
    expect(onPool).toMatchObject(expected)
  })

  it.each<[string, string, 'standard' | 'essential' | 'file', number | undefined, number | null]>([
    ['a company under its cap, a small file', UNDER_LIMIT, 'file', 100, null],
    ['a company under its cap, a file over the remaining space', UNDER_LIMIT, 'file', 700, 402],
    ['a company over its cap', OVER_LIMIT, 'file', undefined, 402],
    ['a company whose override raises the cap', WITH_OVERRIDE, 'file', 500, null],
    ['a company whose override is not enough for the file', WITH_OVERRIDE, 'file', 1500, 402],
    ['a standard write of a company over its file cap', OVER_LIMIT, 'standard', undefined, null],
    ['an essential write of a company over its file cap', OVER_LIMIT, 'essential', undefined, null],
  ])('requireQuota answers the same for %s', async (_label, tenantId, type, fileSizeBytes, expectedStatus) => {
    invalidateStorageCache(tenantId)
    const onPool = await answerOf(await requireQuota(tenantId, type, fileSizeBytes))
    invalidateStorageCache(tenantId)
    const inTransaction = await answerOf(
      await withTenantTransaction(systemTenant(tenantId, REASON), (tx) =>
        requireQuota(tenantId, type, fileSizeBytes, tx),
      ),
    )

    expect(inTransaction).toEqual(onPool)
    expect(inTransaction.status).toBe(expectedStatus)
    if (expectedStatus === 402) {
      expect(inTransaction.body).toMatchObject({ code: 'STORAGE_LIMIT', quotaType: type })
    }
  })
})
