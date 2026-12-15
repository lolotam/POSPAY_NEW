/** @jest-environment node */

/**
 * The image of an item on PUT /api/items/[id]: an omitted imageUrl leaves the
 * image as it is (a client that did not send the field used to clear it and
 * orphan its object), an explicit null removes it. The image taken off is
 * released after the commit through the reference scan, and its size leaves
 * the storage counter.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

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
// The real module stays: the route locks the row that names the image of the
// body through its reference scan, and only the removal is replaced here.
jest.mock('@/lib/files/storage-lifecycle', () => ({
  ...jest.requireActual('@/lib/files/storage-lifecycle'),
  deleteObjectIfUnreferenced: jest.fn(async () => {}),
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { adjustFileStorage } from '@/lib/db/storage-quota'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { PUT as updateItem } from '@/app/api/items/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-11111111a1e1'
const USER_ID = '22222222-2222-4222-8222-22222222a1e1'
const ITEM_ID = '55555555-5555-4555-8555-55555555a1e1'
const IMAGE = 'https://cdn.example.com/items-image/ab/photo.webp'

const mockRelease = deleteObjectIfUnreferenced as jest.Mock
const mockAdjust = adjustFileStorage as jest.Mock

function put(body: Record<string, unknown>) {
  return updateItem(
    new NextRequest(`http://localhost/api/items/${ITEM_ID}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Photo item', sellingPrice: '1.000', ...body }),
    }),
    { params: Promise.resolve({ id: ITEM_ID }) },
  )
}

async function stored() {
  const [row] = await withoutTenant((tx) =>
    tx.select({ imageUrl: schema.items.imageUrl, imageSize: schema.items.imageSize }).from(schema.items).where(eq(schema.items.id, ITEM_ID)))
  return row
}

async function resetImage() {
  await withoutTenant((tx) => tx.update(schema.items).set({ imageUrl: IMAGE, imageSize: 2048 }).where(eq(schema.items.id, ITEM_ID)))
}

/**
 * The release names the tenant, the url, the slug and the operation, and runs
 * its scan in the caller's transaction (the fifth argument). The arguments are
 * compared one by one: a mismatch printed with the transaction object in it
 * never finishes.
 */
function expectReleased(url: string) {
  expect(mockRelease).toHaveBeenCalledTimes(1)
  const [tenantId, released, slug, operation, options] = mockRelease.mock.calls[0]
  expect([tenantId, released, slug, operation]).toEqual([TENANT_ID, url, 'items-image', 'items.image_update'])
  expect(options?.db).toBeDefined()
}

describe('the image of an item on update (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    testPool = pgliteAsPool(pglite)
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: USER_ID, email: 'owner@items-image.test', name: 'Owner', role: 'owner', tenantId: TENANT_ID,
        tenantSlug: 'items-image', businessType: 'retail', isOwner: true, mode: 'company',
      },
    })
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID, name: 'Items Image', slug: 'items-image', email: 'owner@items-image.test',
        businessType: 'retail', currency: 'KWD',
      })
      await tx.insert(schema.users).values({
        id: USER_ID, tenantId: TENANT_ID, email: 'owner@items-image.test', passwordHash: 'h',
        fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true,
      })
      await tx.insert(schema.items).values({ id: ITEM_ID, tenantId: TENANT_ID, name: 'Photo item', sellingPrice: '1.000' })
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await resetImage()
    mockRelease.mockClear()
    mockAdjust.mockClear()
  })

  it('keeps the image when the body does not name it', async () => {
    const response = await put({})
    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: IMAGE, imageSize: 2048 })
    expect(mockRelease).not.toHaveBeenCalled()
  })

  it('keeps the image when the body names the same one', async () => {
    const response = await put({ imageUrl: IMAGE })
    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: IMAGE, imageSize: 2048 })
    expect(mockRelease).not.toHaveBeenCalled()
  })

  it('removes the image on an explicit null and releases it after the commit', async () => {
    // The release runs after the commit: the row it scans no longer names the
    // image. (The route swallows a failure of the release, so the row is read
    // here and checked below.)
    let seenByRelease: unknown
    mockRelease.mockImplementationOnce(async () => {
      seenByRelease = await stored()
    })
    const response = await put({ imageUrl: null })
    expect(response.status).toBe(200)
    expect(seenByRelease).toEqual({ imageUrl: null, imageSize: null })
    expect(await stored()).toEqual({ imageUrl: null, imageSize: null })
    expectReleased(IMAGE)
    expect(mockAdjust).toHaveBeenCalledWith(TENANT_ID, -2048)
  })

  it('removes the image on an empty string too', async () => {
    const response = await put({ imageUrl: '' })
    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: null, imageSize: null })
    expectReleased(IMAGE)
  })

  it('replaces the image with another url and releases the old one', async () => {
    const next = 'https://cdn.example.com/items-image/cd/other.webp'
    // A url taken from the body has to name an object a row of the company
    // stores, so the new image is one this company uploaded to the files table.
    await withoutTenant((tx) => tx.insert(schema.files).values({
      tenantId: TENANT_ID, fileName: 'other.webp', fileType: 'image/webp', fileSize: 10,
      isPrivate: false, isFolder: false, fileUrl: next, contentHash: 'other-hash', uploadedBy: USER_ID,
    }))
    const response = await put({ imageUrl: next })
    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: next, imageSize: null })
    expectReleased(IMAGE)
  })

  it('keeps an object the row names again by the time of the release', async () => {
    // The image route stored a new image under the same key after the update
    // committed: the release looks again under the lock of the row.
    mockAdjust.mockImplementationOnce(async () => {
      await withoutTenant((tx) => tx.update(schema.items).set({ imageUrl: IMAGE, imageSize: 4096 }).where(eq(schema.items.id, ITEM_ID)))
    })
    const response = await put({ imageUrl: null })
    expect(response.status).toBe(200)
    expect(mockRelease).not.toHaveBeenCalled()
  })

  it('clears a size an older update left on a row without an image', async () => {
    await withoutTenant((tx) => tx.update(schema.items).set({ imageUrl: null, imageSize: 2048 }).where(eq(schema.items.id, ITEM_ID)))
    const response = await put({ imageUrl: null })
    expect(response.status).toBe(200)
    expect(await stored()).toEqual({ imageUrl: null, imageSize: null })
    expect(mockAdjust).toHaveBeenCalledWith(TENANT_ID, -2048)
    expect(mockRelease).not.toHaveBeenCalled()
  })
})
