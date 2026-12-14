/** @jest-environment node */

/**
 * The bulk delete releases every object the deleted rows named (#230 follow-up).
 *
 * A row of the file manager can carry a private copy of its object
 * (privateFileUrl, written by the private-copy backfill and by a version that
 * went private). The bulk delete used to remove only fileUrl and its thumbnail,
 * and only for a row with a content hash: the private copy stayed in the
 * private bucket with no row naming it. The objects are now released after the
 * transaction commits, each one only when no row of the company still names it.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { inArray } from 'drizzle-orm'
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
jest.mock('@/lib/db/storage-quota', () => ({ invalidateStorageCache: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/files/audit', () => ({
  logFileAudit: jest.fn(),
  getRequestMeta: jest.fn(() => ({ ip: '127.0.0.1', userAgent: 'jest' })),
}))

jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    // The private bucket is configured in this suite.
    assertPrivateStorageForUrls: jest.fn(),
    deleteFromR2: jest.fn(async () => true),
  }
})

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { assertPrivateStorageForUrls, deleteFromR2, PrivateStorageUnavailableError } from '@/lib/files/r2'
import { POST as bulk } from '@/app/api/files/bulk/route'

const TENANT_ID = '11111111-1111-4111-8111-0000000230b1'
const OWNER_ID = '22222222-2222-4222-8222-0000000230b1'
const SLUG = 'bulk-orphan'

const PUBLIC_URL = `https://cdn.example.com/${SLUG}/ab/doc.png`
const PUBLIC_THUMB = `https://cdn.example.com/thumbnails/${SLUG}/ab/doc-thumb.png`
const PRIVATE_COPY = `/storage/private/${SLUG}/ab/doc-copy.png`
const SHARED_URL = `https://cdn.example.com/${SLUG}/cd/shared.png`

const SAME_CONTENT_A = 'c2300000-0000-4000-8000-000000000005'
const SAME_CONTENT_B = 'c2300000-0000-4000-8000-000000000006'
const FAIL_FIRST = 'c2300000-0000-4000-8000-000000000007'
const PRIVATE_ROW = 'c2300000-0000-4000-8000-000000000008'
const PUBLIC_TWIN = 'c2300000-0000-4000-8000-000000000009'
const ROW_REFUSED = 'c2300000-0000-4000-8000-000000000004'
const ROW_WITH_COPY = 'c2300000-0000-4000-8000-000000000001'
const SHARED_A = 'c2300000-0000-4000-8000-000000000002'
const SHARED_B = 'c2300000-0000-4000-8000-000000000003'

const mockDelete = deleteFromR2 as jest.Mock

function bulkDelete(fileIds: string[]): NextRequest {
  return new NextRequest('http://localhost/api/files/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete', fileIds }),
  })
}

function fileRow(id: string, fileUrl: string, extra: Partial<typeof schema.files.$inferInsert> = {}) {
  return {
    id,
    tenantId: TENANT_ID,
    fileName: `${id}.png`,
    fileUrl,
    fileType: 'image/png',
    fileSize: 10,
    contentHash: `hash-${fileUrl}`,
    uploadedBy: OWNER_ID,
    ...extra,
  }
}

async function rowsLeft(ids: string[]): Promise<number> {
  return withoutTenant(async (tx) =>
    (await tx.select({ id: schema.files.id }).from(schema.files).where(inArray(schema.files.id, ids))).length
  )
}

const deletedKeys = () => mockDelete.mock.calls.map(([key]) => key as string)

describe('the bulk delete releases the objects of the deleted rows (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    testPool = pgliteAsPool(pglite)
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: OWNER_ID,
        email: 'owner@bulk.test',
        role: 'owner',
        tenantId: TENANT_ID,
        tenantSlug: SLUG,
        isOwner: true,
        mode: 'company',
      },
    })
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'Bulk Co', slug: SLUG, email: 'owner@bulk.test' })
      await tx.insert(schema.users).values({
        id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@bulk.test', passwordHash: 'h',
        fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => mockDelete.mockClear())

  it('removes the private copy of a deleted row, with its object and thumbnail', async () => {
    await withoutTenant((tx) => tx.insert(schema.files).values(
      // A row of the private-copy backfill: the public object, its thumbnail
      // and a verified private copy. A legacy row may carry no content hash.
      fileRow(ROW_WITH_COPY, PUBLIC_URL, {
        thumbnailUrl: PUBLIC_THUMB,
        privateFileUrl: PRIVATE_COPY,
        privateCopiedAt: new Date(),
        contentHash: null,
      })
    ))

    const response = await bulk(bulkDelete([ROW_WITH_COPY]))

    expect(response.status).toBe(200)
    expect(await rowsLeft([ROW_WITH_COPY])).toBe(0)
    expect(deletedKeys().sort()).toEqual([
      `${SLUG}/ab/doc.png`,
      `private/${SLUG}/ab/doc-copy.png`,
      `thumbnails/${SLUG}/ab/doc-thumb.png`,
    ].sort())
  })

  it('keeps an object another row of the company still names', async () => {
    await withoutTenant((tx) => tx.insert(schema.files).values([
      fileRow(SHARED_A, SHARED_URL),
      fileRow(SHARED_B, SHARED_URL),
    ]))

    const response = await bulk(bulkDelete([SHARED_A]))

    expect(response.status).toBe(200)
    expect(await rowsLeft([SHARED_A, SHARED_B])).toBe(1)
    expect(deletedKeys()).toEqual([])
  })

  it('removes a shared object once when every row naming it is deleted', async () => {
    const both = ['c2300000-0000-4000-8000-00000000000a', 'c2300000-0000-4000-8000-00000000000b']
    const url = `https://cdn.example.com/${SLUG}/mn/both.png`
    await withoutTenant((tx) => tx.insert(schema.files).values(both.map((id) => fileRow(id, url))))

    const response = await bulk(bulkDelete(both))

    expect(response.status).toBe(200)
    expect(deletedKeys()).toEqual([`${SLUG}/mn/both.png`])
  })

  it('removes no object when the delete is refused before it commits', async () => {
    await withoutTenant((tx) => tx.insert(schema.files).values(
      fileRow(ROW_REFUSED, `https://cdn.example.com/${SLUG}/ef/kept.png`, { privateFileUrl: `/storage/private/${SLUG}/ef/kept.png` })
    ))
    ;(assertPrivateStorageForUrls as jest.Mock).mockImplementationOnce(() => {
      throw new PrivateStorageUnavailableError()
    })

    const response = await bulk(bulkDelete([ROW_REFUSED]))

    expect(response.status).toBe(503)
    expect(await rowsLeft([ROW_REFUSED])).toBe(1)
    expect(deletedKeys()).toEqual([])
  })

  it('keeps an object a row left still names under its legacy upload path', async () => {
    await withoutTenant((tx) => tx.insert(schema.files).values([
      fileRow(SAME_CONTENT_A, `https://cdn.example.com/${SLUG}/gh/same.png`, { contentHash: 'same-content' }),
      fileRow(SAME_CONTENT_B, `/uploads/${SLUG}/gh/same.png`, { contentHash: 'same-content' }),
    ]))

    const response = await bulk(bulkDelete([SAME_CONTENT_A]))

    expect(response.status).toBe(200)
    expect(deletedKeys()).toEqual([])
  })

  it('keeps removing the other objects when one removal fails, and still answers the committed delete', async () => {
    await withoutTenant((tx) => tx.insert(schema.files).values(
      fileRow(FAIL_FIRST, `https://cdn.example.com/${SLUG}/ij/one.png`, {
        thumbnailUrl: `https://cdn.example.com/thumbnails/${SLUG}/ij/one-thumb.png`,
        privateFileUrl: `/storage/private/${SLUG}/ij/one.png`,
      })
    ))
    mockDelete.mockRejectedValueOnce(new Error('bucket down'))

    const response = await bulk(bulkDelete([FAIL_FIRST]))

    expect(response.status).toBe(200)
    expect(await rowsLeft([FAIL_FIRST])).toBe(0)
    expect(deletedKeys().sort()).toEqual([
      `${SLUG}/ij/one.png`,
      `private/${SLUG}/ij/one.png`,
      `thumbnails/${SLUG}/ij/one-thumb.png`,
    ].sort())
  })

  it('releases the objects of a private row whose public twin with the same bytes stays', async () => {
    // As the upload and the privacy change write them: a private row names
    // its private object in fileUrl and privateFileUrl, and a public upload of
    // the same bytes never reuses a private object, so it has its own.
    const privateUrl = `/storage/private/${SLUG}/kl/twin.png`
    await withoutTenant((tx) => tx.insert(schema.files).values([
      fileRow(PRIVATE_ROW, privateUrl, {
        isPrivate: true,
        privateFileUrl: privateUrl,
        thumbnailUrl: `/storage/private/thumbnails/${SLUG}/kl/twin-thumb.png`,
        contentHash: 'twin-bytes',
      }),
      fileRow(PUBLIC_TWIN, `https://cdn.example.com/${SLUG}/kl/twin.png`, { contentHash: 'twin-bytes' }),
    ]))

    const response = await bulk(bulkDelete([PRIVATE_ROW]))

    expect(response.status).toBe(200)
    expect(await rowsLeft([PRIVATE_ROW, PUBLIC_TWIN])).toBe(1)
    expect(deletedKeys().sort()).toEqual([
      `private/${SLUG}/kl/twin.png`,
      `private/thumbnails/${SLUG}/kl/twin-thumb.png`,
    ].sort())
  })
})
