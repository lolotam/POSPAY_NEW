/** @jest-environment node */

/**
 * NESTED-POOL-IN-TX: `requireQuota(tenantId, type, fileSizeBytes?, reader = db)`
 * must read the quota on the reader it is given, and must never touch the
 * global `db` (the privileged pool) when a reader is passed. A call inside a
 * transaction that falls back to the global `db` takes a second pool connection
 * while the transaction holds the first one.
 *
 * The suite replaces `@/lib/db` with a `db` whose `select` counts the calls and
 * throws, so a read on the global pool cannot pass unnoticed, and it hands
 * `requireQuota` a real reader: a drizzle database over PGlite with every
 * journaled migration applied.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'

jest.mock('@/lib/db', () => {
  const probe = { selects: 0 }
  return {
    db: new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop !== 'select') return undefined
          return () => {
            probe.selects += 1
            throw new Error('the global pool was read')
          }
        },
      },
    ),
    __globalDbProbe: probe,
  }
})

import * as dbModule from '@/lib/db'
import { getStorageQuota, invalidateAllStorageCache, requireQuota } from '@/lib/db/storage-quota'

const globalDbProbe = (dbModule as unknown as { __globalDbProbe: { selects: number } }).__globalDbProbe

/** The cap of the standard plan and the usage of the three companies of the suite. */
const PLAN_CAP_BYTES = 1000
const UNDER_LIMIT = '33333333-3333-4333-8333-333333333301'
const OVER_LIMIT = '33333333-3333-4333-8333-333333333302'
const WITH_OVERRIDE = '33333333-3333-4333-8333-333333333303'

let pglite: PGliteType
let readerDb: ReturnType<typeof drizzle<typeof schema>>

describe('NESTED-POOL-IN-TX: requireQuota reads on the reader it is given (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const client = await pgliteAsPool(pglite).connect()
    readerDb = drizzle(client as never, { schema })

    await pglite.query(`UPDATE subscription_plans SET file_storage_cap_bytes = $1 WHERE code = 'standard'`, [
      PLAN_CAP_BYTES,
    ])
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES
         ($1, 'Under Limit', 'quota-reader-under', 'under@example.com'),
         ($2, 'Over Limit', 'quota-reader-over', 'over@example.com'),
         ($3, 'With Override', 'quota-reader-override', 'override@example.com')`,
      [UNDER_LIMIT, OVER_LIMIT, WITH_OVERRIDE],
    )
    await pglite.query(`UPDATE tenants SET file_storage_cap_override_bytes = $1 WHERE id = $2`, [
      2000,
      WITH_OVERRIDE,
    ])
    // The trigger of the insert created the usage row of every company.
    await pglite.query(
      `UPDATE tenant_usage SET file_storage_bytes = CASE tenant_id
         WHEN $1 THEN 400
         WHEN $2 THEN 1200
         ELSE 900 END
       WHERE tenant_id IN ($1, $2, $3)`,
      [UNDER_LIMIT, OVER_LIMIT, WITH_OVERRIDE],
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    invalidateAllStorageCache()
    globalDbProbe.selects = 0
  })

  it('allows an upload that fits and never reads the global pool', async () => {
    await expect(requireQuota(UNDER_LIMIT, 'file', 100, readerDb)).resolves.toBeNull()
    expect(globalDbProbe.selects).toBe(0)
  })

  it('refuses a company over the cap and never reads the global pool', async () => {
    const response = await requireQuota(OVER_LIMIT, 'file', undefined, readerDb)

    expect(response?.status).toBe(402)
    await expect(response!.json()).resolves.toMatchObject({ code: 'STORAGE_LIMIT', quotaType: 'file' })
    expect(globalDbProbe.selects).toBe(0)
  })

  it('refuses a file larger than the remaining space and never reads the global pool', async () => {
    const response = await requireQuota(WITH_OVERRIDE, 'file', 1500, readerDb)

    expect(response?.status).toBe(402)
    await expect(response!.json()).resolves.toMatchObject({ code: 'STORAGE_LIMIT', quotaType: 'file' })
    expect(globalDbProbe.selects).toBe(0)
  })

  it('reads the numbers of the quota on the reader', async () => {
    await expect(getStorageQuota(WITH_OVERRIDE, readerDb)).resolves.toMatchObject({
      fileUsedBytes: 900,
      fileLimitBytes: 2000,
      filePercent: 45,
      canUploadFiles: true,
    })
    expect(globalDbProbe.selects).toBe(0)
  })

  it('falls back to the global pool when no reader is given', async () => {
    await expect(requireQuota(UNDER_LIMIT, 'file')).rejects.toThrow('the global pool was read')
    expect(globalDbProbe.selects).toBeGreaterThan(0)
  })
})
