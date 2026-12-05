/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  const params =
    values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(
    text,
    params,
    rowMode === 'array' ? { rowMode: 'array' } : undefined
  )

  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

import {
  checkCanWrite,
  getStorageQuota,
  invalidateAllStorageCache,
  requireQuota,
} from '@/lib/db/storage-quota'

const GB = 1024 * 1024 * 1024
const DEFAULT_CAP_BYTES = 5 * GB
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'

let tenantCounter = 0

async function seedTenantWithUsage(opts: {
  fileStorageBytes: number
  storageBytes?: number
  overrideBytes?: number | null
}): Promise<string> {
  tenantCounter += 1
  const id = `22222222-2222-4222-8222-${String(tenantCounter).padStart(12, '0')}`
  await testDb.insert(schema.tenants).values({
    id,
    name: `Quota Tenant ${tenantCounter}`,
    slug: `quota-tenant-${tenantCounter}`,
    email: `quota-${tenantCounter}@example.com`,
    primaryOwnerId: ACCOUNT_ID,
    fileStorageCapOverrideBytes: opts.overrideBytes ?? null,
  })
  // Trigger on tenants automatically inserts a tenant_usage row; update it with the desired usage.
  await testDb
    .update(schema.tenantUsage)
    .set({
      fileStorageBytes: opts.fileStorageBytes,
      storageBytes: opts.storageBytes ?? 0,
    })
    .where(eq(schema.tenantUsage.tenantId, id))
  return id
}

describe('storage-quota with D6 yearly plan file cap (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'quota-owner@example.com',
      passwordHash: 'hash',
      fullName: 'Quota Owner',
      phone: '+96550000001',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    invalidateAllStorageCache()
  })

  it('allows file uploads when file usage is below the plan cap', async () => {
    const tenantId = await seedTenantWithUsage({ fileStorageBytes: 1 * GB })

    const quota = await getStorageQuota(tenantId)
    expect(quota.fileLimitBytes).toBe(DEFAULT_CAP_BYTES)
    expect(quota.fileUsedBytes).toBe(1 * GB)
    expect(quota.canUploadFiles).toBe(true)

    await expect(checkCanWrite(tenantId, 'file')).resolves.toEqual({ allowed: true })
    await expect(requireQuota(tenantId, 'file', 100 * 1024 * 1024)).resolves.toBeNull()
  })

  it('blocks file uploads when file usage is at or over the cap', async () => {
    const atCapTenant = await seedTenantWithUsage({ fileStorageBytes: DEFAULT_CAP_BYTES })
    const overCapTenant = await seedTenantWithUsage({ fileStorageBytes: DEFAULT_CAP_BYTES + 1024 })

    const atCapQuota = await getStorageQuota(atCapTenant)
    expect(atCapQuota.canUploadFiles).toBe(false)
    expect((await checkCanWrite(atCapTenant, 'file')).allowed).toBe(false)
    const atCapRes = await requireQuota(atCapTenant, 'file', 1)
    expect(atCapRes).not.toBeNull()
    expect(atCapRes!.status).toBe(402)

    const overCapQuota = await getStorageQuota(overCapTenant)
    expect(overCapQuota.canUploadFiles).toBe(false)
    expect((await checkCanWrite(overCapTenant, 'file')).allowed).toBe(false)
    const overCapRes = await requireQuota(overCapTenant, 'file')
    expect(overCapRes).not.toBeNull()
    expect(overCapRes!.status).toBe(402)
  })

  it('respects tenant file storage cap overrides that raise or lower the cap', async () => {
    const raisedTenant = await seedTenantWithUsage({
      fileStorageBytes: 6 * GB,
      overrideBytes: 10 * GB,
    })
    const raisedQuota = await getStorageQuota(raisedTenant)
    expect(raisedQuota.fileLimitBytes).toBe(10 * GB)
    expect(raisedQuota.canUploadFiles).toBe(true)
    await expect(requireQuota(raisedTenant, 'file', 1 * GB)).resolves.toBeNull()

    const loweredTenant = await seedTenantWithUsage({
      fileStorageBytes: 2 * GB,
      overrideBytes: 1 * GB,
    })
    const loweredQuota = await getStorageQuota(loweredTenant)
    expect(loweredQuota.fileLimitBytes).toBe(1 * GB)
    expect(loweredQuota.canUploadFiles).toBe(false)
    const loweredRes = await requireQuota(loweredTenant, 'file', 1024)
    expect(loweredRes?.status).toBe(402)

    const zeroOverrideTenant = await seedTenantWithUsage({
      fileStorageBytes: 0,
      overrideBytes: 0,
    })
    const zeroQuota = await getStorageQuota(zeroOverrideTenant)
    expect(zeroQuota.fileLimitBytes).toBe(0)
    expect(zeroQuota.canUploadFiles).toBe(false)
  })

  it('never blocks on database size even when storage_bytes is huge', async () => {
    const hugeDbTenant = await seedTenantWithUsage({
      fileStorageBytes: 0,
      storageBytes: 500 * GB,
    })

    const quota = await getStorageQuota(hugeDbTenant)
    expect(quota.dbLimitBytes).toBeNull()
    expect(quota.canCreateRecords).toBe(true)
    expect(quota.canCompleteSales).toBe(true)

    await expect(checkCanWrite(hugeDbTenant, 'standard')).resolves.toEqual({ allowed: true })
    await expect(checkCanWrite(hugeDbTenant, 'essential')).resolves.toEqual({ allowed: true })
    await expect(requireQuota(hugeDbTenant, 'standard')).resolves.toBeNull()
    await expect(requireQuota(hugeDbTenant, 'essential')).resolves.toBeNull()
  })

  it('requireQuota refuses a file larger than remaining space and allows one that fits', async () => {
    const remainingBytes = 1024 * 1024 // 1 MB remaining
    const tenantId = await seedTenantWithUsage({
      fileStorageBytes: DEFAULT_CAP_BYTES - remainingBytes,
    })

    const tooBigRes = await requireQuota(tenantId, 'file', remainingBytes + 1)
    expect(tooBigRes).not.toBeNull()
    expect(tooBigRes!.status).toBe(402)

    await expect(requireQuota(tenantId, 'file', remainingBytes)).resolves.toBeNull()
  })
})
