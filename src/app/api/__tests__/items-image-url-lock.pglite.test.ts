/** @jest-environment node */

/**
 * The image URL of an item on PUT /api/items/[id]: the URL comes from the
 * request body, so it has to name an object a row of THIS company stores, and
 * the row that names it has to be locked before the item is written (the lock
 * of lockRowForReuse, on the source of the url).
 *
 * PGlite has one connection, so two transactions never interleave here: the
 * tests check the outcome of each url and the ORDER of the statements (the
 * locked read of the source comes before the update that names its object).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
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
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkPriceChangeAnomalies: jest.fn() }))
jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
  }
})
jest.mock('@/lib/files/storage-lifecycle', () => ({
  ...jest.requireActual('@/lib/files/storage-lifecycle'),
  deleteObjectIfUnreferenced: jest.fn(async () => {}),
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { PUT as updateItem } from '@/app/api/items/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-0000000c0001'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-0000000c0002'
const USER_ID = '22222222-2222-4222-8222-0000000c0001'
const ITEM_ID = '55555555-5555-4555-8555-5555555c0001'
const OWN_FILE_ID = 'c2600000-0000-4000-8000-0000000000a1'
const SLUG = 'items-url-lock'

const IMAGE = 'https://cdn.example.com/items-url-lock/ab/photo.webp'
const NEXT_URL = 'https://cdn.example.com/items-url-lock/cd/other.webp'
const FOREIGN_URL = 'https://cdn.example.com/other-co/ab/photo.webp'
const UNNAMED_URL = 'https://cdn.example.com/items-url-lock/zz/nobody.webp'

const mockRelease = deleteObjectIfUnreferenced as jest.Mock

function put(body: Record<string, unknown>) {
  return updateItem(
    new NextRequest('http://localhost/api/items/' + ITEM_ID, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Photo item', sellingPrice: '1.000', ...body }),
    }),
    { params: Promise.resolve({ id: ITEM_ID }) },
  )
}

async function stored() {
  const [row] = await withoutTenant((tx) =>
    tx.select({ imageUrl: schema.items.imageUrl, imageSize: schema.items.imageSize })
      .from(schema.items).where(eq(schema.items.id, ITEM_ID)))
  return row
}

function ownFileRow() {
  return {
    id: OWN_FILE_ID, tenantId: TENANT_ID, fileName: 'other.webp', fileType: 'image/webp', fileSize: 10,
    isPrivate: false, isFolder: false, fileUrl: NEXT_URL, contentHash: 'own-hash', uploadedBy: USER_ID,
  }
}

/** The index of the first statement matching the pattern, from a start. */
function indexOf(pattern: RegExp, from = 0): number {
  return recorded.findIndex((statement, index) => index >= from && pattern.test(statement.text))
}

describe('the image url of an item on update (PGlite)', () => {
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
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: USER_ID, email: 'owner@items-url-lock.test', name: 'Owner', role: 'owner', tenantId: TENANT_ID,
        tenantSlug: SLUG, businessType: 'retail', isOwner: true, mode: 'company',
      },
    })
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_ID, name: 'Items URL Lock', slug: SLUG, email: 'owner@items-url-lock.test', businessType: 'retail', currency: 'KWD' },
        { id: OTHER_TENANT_ID, name: 'Other Co', slug: 'other-co', email: 'owner@other.test', businessType: 'retail', currency: 'KWD' },
      ])
      await tx.insert(schema.users).values({
        id: USER_ID, tenantId: TENANT_ID, email: 'owner@items-url-lock.test', passwordHash: 'h',
        fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true,
      })
      await tx.insert(schema.items).values({
        id: ITEM_ID, tenantId: TENANT_ID, name: 'Photo item', sellingPrice: '1.000', imageUrl: IMAGE, imageSize: 2048,
      })
      // An object this company stores in a row of the files table, and the
      // object of another company.
      await tx.insert(schema.files).values([
        ownFileRow(),
        {
          tenantId: OTHER_TENANT_ID, fileName: 'photo.webp', fileType: 'image/webp', fileSize: 10,
          isPrivate: false, isFolder: false, fileUrl: FOREIGN_URL, contentHash: 'foreign-hash',
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    mockRelease.mockClear()
    await withoutTenant((tx) => tx.update(schema.items)
      .set({ imageUrl: IMAGE, imageSize: 2048 }).where(eq(schema.items.id, ITEM_ID)))
    // Cleared after the reset, so only the statements of the request are read.
    recorded.length = 0
  })

  it('refuses an image url that names the object of another company', async () => {
    const response = await put({ imageUrl: FOREIGN_URL })

    expect(response.status).toBe(400)
    expect(await stored()).toEqual({ imageUrl: IMAGE, imageSize: 2048 })
    expect(mockRelease).not.toHaveBeenCalled()
  })

  it('refuses an image url that no row of the company names', async () => {
    const response = await put({ imageUrl: UNNAMED_URL })

    expect(response.status).toBe(400)
    expect(await stored()).toEqual({ imageUrl: IMAGE, imageSize: 2048 })
    expect(mockRelease).not.toHaveBeenCalled()
  })

  it('refuses an image url whose row was released before the request', async () => {
    await withoutTenant((tx) => tx.delete(schema.files).where(eq(schema.files.id, OWN_FILE_ID)))
    try {
      recorded.length = 0
      const response = await put({ imageUrl: NEXT_URL })

      expect(response.status).toBe(400)
      expect(await stored()).toEqual({ imageUrl: IMAGE, imageSize: 2048 })
    } finally {
      await withoutTenant((tx) => tx.insert(schema.files).values(ownFileRow()))
    }
  })

  it('does not prove the url the item already carries', async () => {
    // The form resends the image it loaded: nothing is written to the image,
    // so the update of the item is never refused by a row another writer holds.
    // The lock of the key is still the first lock of the transaction (round-2
    // review: the key is locked before the row of the item), and the scan of
    // the references never runs.
    const response = await put({ imageUrl: IMAGE })

    expect(response.status).toBe(200)
    expect(indexOf(/from "files"/i)).toBe(-1)
    expect(indexOf(/for share skip locked/i)).toBe(-1)
    expect(await stored()).toEqual({ imageUrl: IMAGE, imageSize: 2048 })
  })

  it('takes the lock of the key before it locks the row of the item', async () => {
    const response = await put({ imageUrl: NEXT_URL })

    expect(response.status).toBe(200)
    const advisory = indexOf(/pg_advisory_xact_lock/i)
    const rowLock = indexOf(/from "items"[\s\S]*for update/i)
    expect(advisory).toBeGreaterThanOrEqual(0)
    expect(rowLock).toBeGreaterThan(advisory)
  })

  it('reads and updates the item with the tenant in the predicate', async () => {
    const response = await put({ imageUrl: NEXT_URL })

    expect(response.status).toBe(200)
    const read = recorded.find((statement) => /from "items"/i.test(statement.text) && /for update/i.test(statement.text))
    expect(read).toBeDefined()
    expect(read?.values).toContain(TENANT_ID)
    const update = recorded.find((statement) => /update "items"/i.test(statement.text))
    expect(update).toBeDefined()
    expect(update?.values).toContain(TENANT_ID)
  })

  it('keeps the image when the body names the url the item already carries', async () => {
    const response = await put({ imageUrl: IMAGE })

    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: IMAGE, imageSize: 2048 })
    expect(mockRelease).not.toHaveBeenCalled()
  })

  it('replaces the image with a url a row of the company names', async () => {
    const response = await put({ imageUrl: NEXT_URL })

    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: NEXT_URL, imageSize: null })
    expect(mockRelease).toHaveBeenCalledTimes(1)
  })

  it('locks the row that names the new image before it writes the item', async () => {
    const response = await put({ imageUrl: NEXT_URL })

    expect(response.status).toBe(200)
    const lock = indexOf(/from "files"[\s\S]*for share skip locked/i)
    const update = indexOf(/update "items"/i)
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(update).toBeGreaterThan(lock)
  })

  it('removes the image on an explicit null', async () => {
    const response = await put({ imageUrl: null })

    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: null, imageSize: null })
  })

  it('removes the image on an empty string', async () => {
    const response = await put({ imageUrl: '' })

    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: null, imageSize: null })
  })

  it('reads the rows of the company with the tenant in the predicate', async () => {
    const response = await put({ imageUrl: NEXT_URL })

    expect(response.status).toBe(200)
    const scans = recorded.filter((statement) => /from "files"/i.test(statement.text))
    expect(scans.length).toBeGreaterThan(0)
    for (const scan of scans) expect(scan.values).toContain(TENANT_ID)
    const foreign = recorded.find((statement) => statement.values.includes(OTHER_TENANT_ID))
    expect(foreign).toBeUndefined()
  })
})
