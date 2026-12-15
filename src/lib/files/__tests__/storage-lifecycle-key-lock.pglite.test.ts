/** @jest-environment node */

/**
 * The release path takes the advisory lock of the key before it scans the
 * references (round-1 review of fix/body-url-lock): a reuse of the same key
 * and the release of that key serialize, so the scan of the release cannot
 * read the tables one by one while a writer adds a row that names the key.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type Recorded = { text: string; values: unknown[] }
const recorded: Recorded[] = []

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  auth: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))
jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
  }
})

import { withoutTenant } from '@/lib/db'
import { deleteFromR2 } from '@/lib/files/r2'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'

const TENANT_ID = '11111111-1111-4111-8111-0000000e0001'
const USER_ID = '22222222-2222-4222-8222-0000000e0001'
const FILE_ID = 'e2600000-0000-4000-8000-0000000000a1'
const SLUG = 'key-lock'
const URL = 'https://cdn.example.com/key-lock/ab/own.png'

const mockDelete = deleteFromR2 as jest.Mock

function indexOf(pattern: RegExp, from = 0): number {
  return recorded.findIndex((statement, index) => index >= from && pattern.test(statement.text))
}

describe('the release of a stored object (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const base = pgliteAsPool(pglite)
    testPool = {
      ...base,
      connect: async () => {
        const client = (await base.connect()) as { query: (...args: unknown[]) => Promise<unknown> }
        const query = client.query.bind(client)
        client.query = async (...args: unknown[]) => {
          const [first, second] = args as [string | { text: string; values?: unknown[] }, unknown[] | undefined]
          recorded.push({
            text: typeof first === 'string' ? first : first.text,
            values: second ?? (typeof first === 'object' ? first.values : undefined) ?? [],
          })
          return query(...args)
        }
        return client as never
      },
    } as ReturnType<typeof pgliteAsPool>
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'Key Lock', slug: SLUG, email: 'owner@key-lock.test' })
      await tx.insert(schema.users).values({
        id: USER_ID, tenantId: TENANT_ID, email: 'owner@key-lock.test', passwordHash: 'h',
        fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    mockDelete.mockClear()
    await withoutTenant((tx) => tx.delete(schema.files).where(eq(schema.files.tenantId, TENANT_ID)))
    // Cleared after the reset, so only the statements of the release are read.
    recorded.length = 0
  })

  it('takes the lock of the key before it scans the references', async () => {
    const outcome = await deleteObjectIfUnreferenced(TENANT_ID, URL, SLUG, 'test.release')

    const advisory = indexOf(/pg_advisory_xact_lock/i)
    const scan = indexOf(/from "files"/i)
    expect(advisory).toBeGreaterThanOrEqual(0)
    expect(scan).toBeGreaterThan(advisory)
    expect(outcome.deleted).toBe(true)
  })

  it('takes the lock of the key inside the transaction of the caller', async () => {
    await withoutTenant(async (tx) => {
      await deleteObjectIfUnreferenced(TENANT_ID, URL, SLUG, 'test.release', { db: tx })
    })

    const advisory = indexOf(/pg_advisory_xact_lock/i)
    const scan = indexOf(/from "files"/i)
    expect(advisory).toBeGreaterThanOrEqual(0)
    expect(scan).toBeGreaterThan(advisory)
  })

  it('names the tenant and the key in the lock it takes', async () => {
    await deleteObjectIfUnreferenced(TENANT_ID, URL, SLUG, 'test.release')

    const advisory = recorded.find((statement) => /pg_advisory_xact_lock/i.test(statement.text))
    expect(advisory).toBeDefined()
    expect(String(advisory?.values[0] ?? '')).toContain(TENANT_ID)
    expect(String(advisory?.values[0] ?? '')).toContain('key-lock/ab/own.png')
  })

  it('keeps the object while a row of the company names it', async () => {
    await withoutTenant((tx) => tx.insert(schema.files).values({
      id: FILE_ID, tenantId: TENANT_ID, fileName: 'own.png', fileType: 'image/png', fileSize: 10,
      isPrivate: false, isFolder: false, fileUrl: URL, contentHash: 'own-hash', uploadedBy: USER_ID,
    }))

    const outcome = await deleteObjectIfUnreferenced(TENANT_ID, URL, SLUG, 'test.release')

    expect(outcome.referenceCount).toBe(1)
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('keeps the object while a row names it in a form that resolves to the same key', async () => {
    // Round-2 review of fix/body-url-lock: the pre-filter of the scan used to
    // read the RAW value of the column, so a row that names the object with a
    // doubled slash (a legacy value the canonical reader resolves to the same
    // key) was dropped before the exact comparison, and the object was removed
    // while the row still named it.
    await withoutTenant((tx) => tx.insert(schema.files).values({
      id: FILE_ID, tenantId: TENANT_ID, fileName: 'own.png', fileType: 'image/png', fileSize: 10,
      isPrivate: false, isFolder: false, fileUrl: 'https://cdn.example.com/key-lock//ab/own.png',
      contentHash: 'own-hash', uploadedBy: USER_ID,
    }))

    const outcome = await deleteObjectIfUnreferenced(TENANT_ID, URL, SLUG, 'test.release')

    expect(outcome.referenceCount).toBe(1)
    expect(outcome.kept).toBe(true)
    expect(mockDelete).not.toHaveBeenCalled()
  })
})
