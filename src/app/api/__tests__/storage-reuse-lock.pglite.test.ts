/** @jest-environment node */

/**
 * #243 review, P1: a writer that names an object copied from another row
 * locks that row in its own transaction before it writes, so a removal of the
 * last row and the release that follows cannot take the object from under it.
 *
 * PGlite has one connection, so two transactions never interleave here. The
 * tests check the ORDER of the statements (the locked read of the source comes
 * before the insert that names its object) and the outcome of the re-upload
 * of a vehicle-type diagram, whose old object the route used to remove while
 * the new row named it. The real two-connection race is not exercised.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { pngBytes } from '@/test-utils/file-fixtures'
import { computeFileHash } from '@/lib/files'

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
  invalidateStorageCache: jest.fn(),
}))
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
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
    getFromR2: jest.fn(async () => ({ buffer: Buffer.from('%PDF-1.4 privacy'), contentType: 'application/pdf' })),
  }
})

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { deleteFromR2, uploadToR2 } from '@/lib/files/r2'
import { POST as uploadDiagram, DELETE as deleteDiagram } from '@/app/api/vehicle-types/[id]/diagram/route'
import { POST as bulkCopy } from '@/app/api/files/bulk-copy/route'
import { POST as uploadFile } from '@/app/api/files/route'
import { PUT as updateFile, DELETE as deleteFile } from '@/app/api/files/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-0000000243a1'
const OWNER_ID = '22222222-2222-4222-8222-0000000243a1'
const VEHICLE_TYPE_ID = '66666666-6666-4666-8666-0000000243a1'
const FOLDER_ID = 'd2430000-0000-4000-8000-0000000000f1'
const SOURCE_FILE = 'd2430000-0000-4000-8000-000000000001'
const SLUG = 'reuse-lock'

const mockDelete = deleteFromR2 as jest.Mock
const mockUpload = uploadToR2 as jest.Mock

function diagramRequest(): NextRequest {
  const form = new FormData()
  form.append('file', new File([pngBytes()], 'diagram.png', { type: 'image/png' }))
  return new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'POST', body: form })
}

function uploadRequest(): NextRequest {
  const form = new FormData()
  form.append('file', new File([pngBytes()], 'again.png', { type: 'image/png' }))
  return new NextRequest('http://localhost/api/files', { method: 'POST', body: form })
}

/** The index of the first statement matching the pattern, from a start. */
function indexOf(pattern: RegExp, from = 0): number {
  return recorded.findIndex((statement, index) => index >= from && pattern.test(statement.text))
}

describe('a writer that reuses a stored object locks its source first (PGlite)', () => {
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
        id: OWNER_ID, email: 'owner@reuse.test', role: 'owner', tenantId: TENANT_ID,
        tenantSlug: SLUG, isOwner: true, mode: 'company',
      },
    })
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'Reuse Co', slug: SLUG, email: 'owner@reuse.test' })
      await tx.insert(schema.users).values({
        id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@reuse.test', passwordHash: 'h',
        fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true,
      })
      await tx.insert(schema.vehicleTypes).values({ id: VEHICLE_TYPE_ID, tenantId: TENANT_ID, name: 'Sedan', bodyType: 'sedan' })
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    mockDelete.mockClear()
    mockUpload.mockClear()
    recorded.length = 0
  })

  it('keeps the object of a diagram uploaded again with the same image', async () => {
    const first = await uploadDiagram(diagramRequest(), { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) })
    expect(first.status).toBe(200)
    const { imageUrl } = await first.json()
    mockDelete.mockClear()

    const again = await uploadDiagram(diagramRequest(), { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) })

    expect(again.status).toBe(200)
    expect((await again.json()).imageUrl).toBe(imageUrl)
    expect(mockDelete).not.toHaveBeenCalled()
    const rows = await withoutTenant((tx) => tx.select().from(schema.files).where(and(
      eq(schema.files.attachedToType, 'vehicle-type'), eq(schema.files.attachedToId, VEHICLE_TYPE_ID),
    )))
    expect(rows.map((row) => row.fileUrl)).toEqual([imageUrl])
  })

  it('the upload de-duplication locks the candidate before the insert that reuses its object', async () => {
    // A row of the tenant that already stores these bytes: the upload reuses it.
    await withoutTenant((tx) => tx.insert(schema.files).values({
      tenantId: TENANT_ID, fileName: 'candidate.png', fileType: 'image/png', fileSize: 10, isPrivate: false,
      fileUrl: `https://cdn.example.com/${SLUG}/cd/candidate.png`, contentHash: computeFileHash(Buffer.from(pngBytes())),
      uploadedBy: OWNER_ID,
    }))
    recorded.length = 0
    const response = await uploadFile(uploadRequest())

    expect(response.status).toBe(200)
    expect(mockUpload).not.toHaveBeenCalled()
    const lock = indexOf(/from "files"[\s\S]*for share skip locked/i)
    const insert = indexOf(/insert into "files"/i)
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(insert).toBeGreaterThan(lock)
  })

  it('the bulk copy locks its sources before the insert that shares their objects', async () => {
    await withoutTenant((tx) => tx.insert(schema.files).values([
      { id: FOLDER_ID, tenantId: TENANT_ID, fileName: 'Copies', fileUrl: '', isFolder: true, uploadedBy: OWNER_ID },
      {
      id: SOURCE_FILE, tenantId: TENANT_ID, fileName: 'source.png', fileType: 'image/png', fileSize: 10,
      fileUrl: `https://cdn.example.com/${SLUG}/ab/source.png`, contentHash: 'source-hash', uploadedBy: OWNER_ID,
      },
    ]))
    recorded.length = 0

    const response = await bulkCopy(new NextRequest('http://localhost/api/files/bulk-copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [SOURCE_FILE], targetFolderId: FOLDER_ID }),
    }))

    expect(response.status).toBe(200)
    const lock = indexOf(/from "files"[\s\S]*for share/i)
    const insert = indexOf(/insert into "files"/i)
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(insert).toBeGreaterThan(lock)
  })

  it('removes the old object of a privacy change only after its commit (#245 review round 2, P1)', async () => {
    process.env.R2_PRIVATE_BUCKET_NAME = 'private'
    process.env.R2_PRIVATE_ACCESS_KEY_ID = 'id'
    process.env.R2_PRIVATE_SECRET_ACCESS_KEY = 'secret'
    const fileId = 'd2430000-0000-4000-8000-0000000000b1'
    const oldUrl = `https://cdn.example.com/${SLUG}/b1/privacy.pdf`
    await withoutTenant((tx) => tx.insert(schema.files).values({
      id: fileId, tenantId: TENANT_ID, fileName: 'privacy.pdf', fileType: 'application/pdf', fileSize: 16,
      isPrivate: false, fileUrl: oldUrl, uploadedBy: OWNER_ID,
    }))
    recorded.length = 0
    mockDelete.mockImplementation(async () => {
      recorded.push({ text: 'R2 DELETE', values: [] })
      return true
    })

    const response = await updateFile(
      new NextRequest(`http://localhost/api/files/${fileId}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ isPrivate: true }) }),
      { params: Promise.resolve({ id: fileId }) },
    )

    expect(response.status).toBe(200)
    const removal = indexOf(/^R2 DELETE$/)
    const commit = indexOf(/^commit/i, indexOf(/update "files"/i))
    expect(removal).toBeGreaterThan(-1)
    expect(commit).toBeGreaterThan(-1)
    expect(removal).toBeGreaterThan(commit)
    mockDelete.mockImplementation(async () => true)
  })

  it('removes the objects of a deleted diagram only after its commit (#245 review round 3, P1)', async () => {
    // Bytes no other row stores, so the object is the diagram's alone.
    const form = new FormData()
    form.append('file', new File([Buffer.concat([Buffer.from(pngBytes()), Buffer.from('delete-only')])], 'own.png', { type: 'image/png' }))
    const upload = await uploadDiagram(
      new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'POST', body: form }),
      { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
    )
    expect(upload.status).toBeLessThan(300)
    recorded.length = 0
    mockDelete.mockImplementation(async () => {
      recorded.push({ text: 'R2 DELETE', values: [] })
      return true
    })

    const response = await deleteDiagram(
      new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
    )

    expect(response.status).toBe(200)
    const removal = indexOf(/^R2 DELETE$/)
    const commit = indexOf(/^commit/i, indexOf(/delete from "files"/i))
    expect(removal).toBeGreaterThan(-1)
    expect(commit).toBeGreaterThan(-1)
    expect(removal).toBeGreaterThan(commit)
    mockDelete.mockImplementation(async () => true)
  })

  it('keeps an object a saved version still names when a file sharing it is deleted (#245 round 4)', async () => {
    const shared = `https://cdn.example.com/${SLUG}/r4/shared.pdf`
    const fileA = 'd2450000-0000-4000-8000-0000000004a1'
    const fileB = 'd2450000-0000-4000-8000-0000000004b1'
    await withoutTenant(async (tx) => {
      await tx.insert(schema.files).values([
        { id: fileA, tenantId: TENANT_ID, fileName: 'a.pdf', fileType: 'application/pdf', fileSize: 16, isPrivate: false, fileUrl: shared, contentHash: 'hash-a', uploadedBy: OWNER_ID },
        { id: fileB, tenantId: TENANT_ID, fileName: 'b.pdf', fileType: 'application/pdf', fileSize: 16, isPrivate: false, fileUrl: `https://cdn.example.com/${SLUG}/r4/b-v2.pdf`, contentHash: 'hash-b2', uploadedBy: OWNER_ID },
      ])
      // B's first version still names the shared object.
      await tx.insert(schema.fileVersions).values({ tenantId: TENANT_ID, fileId: fileB, versionNumber: 1, fileUrl: shared })
    })

    const response = await deleteFile(new NextRequest(`http://localhost/api/files/${fileA}`, { method: 'DELETE' }), { params: Promise.resolve({ id: fileA }) })

    expect(response.status).toBe(200)
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('removes the object of a deleted file only after its commit (#245 round 4)', async () => {
    const fileId = 'd2450000-0000-4000-8000-0000000004c1'
    await withoutTenant((tx) => tx.insert(schema.files).values({
      id: fileId, tenantId: TENANT_ID, fileName: 'own.pdf', fileType: 'application/pdf', fileSize: 16,
      isPrivate: false, fileUrl: `https://cdn.example.com/${SLUG}/r4/own.pdf`, contentHash: 'hash-own', uploadedBy: OWNER_ID,
    }))
    recorded.length = 0
    mockDelete.mockImplementation(async () => {
      recorded.push({ text: 'R2 DELETE', values: [] })
      return true
    })

    const response = await deleteFile(new NextRequest(`http://localhost/api/files/${fileId}`, { method: 'DELETE' }), { params: Promise.resolve({ id: fileId }) })

    expect(response.status).toBe(200)
    const removal = indexOf(/^R2 DELETE$/)
    const commit = indexOf(/^commit/i, indexOf(/delete from "files"/i))
    expect(removal).toBeGreaterThan(-1)
    expect(commit).toBeGreaterThan(-1)
    expect(removal).toBeGreaterThan(commit)
    mockDelete.mockImplementation(async () => true)
  })

  it('refuses to delete a private diagram while the private bucket is missing, keeping the row (#245 follow-up)', async () => {
    const saved = ['R2_PRIVATE_BUCKET_NAME', 'R2_PRIVATE_ACCESS_KEY_ID', 'R2_PRIVATE_SECRET_ACCESS_KEY'].map((k) => [k, process.env[k]] as const)
    for (const [k] of saved) delete process.env[k]
    const rowId = 'd2450000-0000-4000-8000-0000000005f1'
    try {
      await withoutTenant(async (tx) => {
        await tx.delete(schema.files).where(and(eq(schema.files.attachedToType, 'vehicle-type'), eq(schema.files.attachedToId, VEHICLE_TYPE_ID)))
        await tx.insert(schema.files).values({
          id: rowId, tenantId: TENANT_ID, fileName: 'diagram.png', fileType: 'image/png', fileSize: 16, isPrivate: true,
          fileUrl: 'private/' + SLUG + '/diagram-private.png', uploadedBy: OWNER_ID,
          attachedToType: 'vehicle-type', attachedToId: VEHICLE_TYPE_ID, attachedToField: 'diagram',
        })
      })

      const response = await deleteDiagram(
        new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'DELETE' }),
        { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
      )

      expect(response.status).toBe(503)
      expect(mockDelete).not.toHaveBeenCalled()
      const rows = await withoutTenant((tx) => tx.select({ id: schema.files.id }).from(schema.files).where(eq(schema.files.id, rowId)))
      expect(rows).toHaveLength(1)
    } finally {
      for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v
      await withoutTenant((tx) => tx.delete(schema.files).where(eq(schema.files.id, rowId)))
    }
  })

  it('locks the diagram rows before deleting them (#245 follow-up)', async () => {
    const form = new FormData()
    form.append('file', new File([Buffer.concat([Buffer.from(pngBytes()), Buffer.from('lock-order')])], 'lock.png', { type: 'image/png' }))
    const upload = await uploadDiagram(
      new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'POST', body: form }),
      { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
    )
    expect(upload.status).toBeLessThan(300)
    recorded.length = 0

    const response = await deleteDiagram(
      new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
    )

    expect(response.status).toBe(200)
    const lock = indexOf(/from "files"[\s\S]*for update/i)
    const removal = indexOf(/delete from "files"/i)
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(removal).toBeGreaterThan(lock)
  })

  it('releases the objects of the saved versions of a deleted diagram (#262 review)', async () => {
    const rowId = 'd2620000-0000-4000-8000-0000000006a1'
    const versionUrl = `https://cdn.example.com/${SLUG}/r262/diagram-v1.png`
    await withoutTenant(async (tx) => {
      await tx.delete(schema.files).where(and(eq(schema.files.attachedToType, 'vehicle-type'), eq(schema.files.attachedToId, VEHICLE_TYPE_ID)))
      await tx.insert(schema.files).values({
        id: rowId, tenantId: TENANT_ID, fileName: 'diagram.png', fileType: 'image/png', fileSize: 16, isPrivate: false,
        fileUrl: `https://cdn.example.com/${SLUG}/r262/diagram-v2.png`, uploadedBy: OWNER_ID,
        attachedToType: 'vehicle-type', attachedToId: VEHICLE_TYPE_ID, attachedToField: 'diagram',
      })
      await tx.insert(schema.fileVersions).values({ tenantId: TENANT_ID, fileId: rowId, versionNumber: 1, fileUrl: versionUrl })
    })
    mockDelete.mockClear()

    const response = await deleteDiagram(
      new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
    )

    expect(response.status).toBe(200)
    const removedKeys = mockDelete.mock.calls.map((call) => String(call[0]))
    expect(removedKeys.some((key) => key.endsWith('r262/diagram-v1.png'))).toBe(true)
  })

  it('refuses a diagram delete whose view names a private object while the private bucket is missing (#262 review)', async () => {
    const saved = ['R2_PRIVATE_BUCKET_NAME', 'R2_PRIVATE_ACCESS_KEY_ID', 'R2_PRIVATE_SECRET_ACCESS_KEY'].map((k) => [k, process.env[k]] as const)
    for (const [k] of saved) delete process.env[k]
    try {
      await withoutTenant(async (tx) => {
        await tx.delete(schema.files).where(and(eq(schema.files.attachedToType, 'vehicle-type'), eq(schema.files.attachedToId, VEHICLE_TYPE_ID)))
        await tx.delete(schema.vehicleTypeDiagramViews).where(eq(schema.vehicleTypeDiagramViews.vehicleTypeId, VEHICLE_TYPE_ID))
        await tx.insert(schema.vehicleTypeDiagramViews).values({
          tenantId: TENANT_ID, vehicleTypeId: VEHICLE_TYPE_ID, viewName: 'top', imageUrl: '/storage/private/' + SLUG + '/view-only.png', sortOrder: 0,
        })
      })
      mockDelete.mockClear()

      const response = await deleteDiagram(
        new NextRequest(`http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`, { method: 'DELETE' }),
        { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
      )

      expect(response.status).toBe(503)
      expect(mockDelete).not.toHaveBeenCalled()
      const views = await withoutTenant((tx) => tx.select({ id: schema.vehicleTypeDiagramViews.id }).from(schema.vehicleTypeDiagramViews).where(eq(schema.vehicleTypeDiagramViews.vehicleTypeId, VEHICLE_TYPE_ID)))
      expect(views).toHaveLength(1)
    } finally {
      for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v
    }
  })
})
