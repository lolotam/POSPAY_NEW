/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 2, findings 2 and 6): the rollback of the
 * private attachments, and the legacy photos of an inspection.
 *
 * The copy script no longer rewrites `files.file_url`: the original url stays
 * in the row for the grace period and the private object is recorded in
 * `files.private_file_url`. Turning the switch off therefore answers the url
 * the client rendered before the station for a copied row, and a protected
 * route url for a row that was BORN private (there is no public original to
 * fall back to, and `/storage/private/...` is not a url the CDN serves).
 *
 * The same rule holds for a photo written before the unified `files` table:
 * the copy script records the private object in
 * `inspection_photos.private_photo_url`, so the protected read keeps working
 * after the public original was purged.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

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
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/files/audit', () => ({
  logFileAudit: jest.fn(async () => {}),
  getRequestMeta: jest.fn(() => ({ ip: '127.0.0.1', userAgent: 'jest' })),
}))

/** The objects of the bucket of the test. */
const mockObjectStore = new Map<string, { buffer: Buffer; contentType: string }>()

jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string, buffer: Buffer, contentType: string) => {
      mockObjectStore.set(key, { buffer, contentType })
      return actual.cdnUrl(key)
    }),
    getFromR2: jest.fn(async (key: string) => mockObjectStore.get(key) ?? null),
    deleteFromR2: jest.fn(async (key: string) => {
      mockObjectStore.delete(key)
      return true
    }),
    existsInR2: jest.fn(async (key: string) => mockObjectStore.has(key)),
    listByPrefix: jest.fn(async () => []),
    deleteManyFromR2: jest.fn(async () => 0),
  }
})

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getPurchaseAttachments } from '@/app/api/purchases/[id]/attachments/route'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SCOPED_A_USER_ID = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const VEHICLE_ID = '77777777-7777-4777-8777-777777777771'

const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'
const WORK_ORDER_A = 'a6000000-0000-4000-8000-000000000001'
const INSPECTION_A = 'a7000000-0000-4000-8000-000000000001'

const FILE_COPIED = 'b1000000-0000-4000-8000-000000000001'
const FILE_BORN_PRIVATE = 'b1000000-0000-4000-8000-000000000002'
const PHOTO_LEGACY = 'c1000000-0000-4000-8000-000000000001'

const CDN_COPIED = 'https://cdn.example.com/rollback-test/ab/copied.png'
const PRIVATE_COPIED = '/storage/private/rollback-test/ab/copied.png'
const PRIVATE_BORN = '/storage/private/rollback-test/ab/born.png'
const CDN_LEGACY = 'https://cdn.example.com/rollback-test/ab/legacy.png'
const PRIVATE_LEGACY = '/storage/private/rollback-test/ab/legacy.png'

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@rollback.test`,
      name: `User ${userId}`,
      role: userId === OWNER_ID ? 'owner' : 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'rollback-test',
      tenantName: 'Rollback Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: userId === OWNER_ID,
      mode: userId === OWNER_ID ? ('company' as const) : ('scoped' as const),
    },
  }))
}

function makeReq(url: string): NextRequest {
  return new NextRequest(url)
}

function collectStrings(value: unknown, path = '$', out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof value === 'string') out.push([path, value])
  else if (Array.isArray(value)) value.forEach((item, index) => collectStrings(item, `${path}[${index}]`, out))
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      collectStrings(child, `${path}.${key}`, out)
    }
  }
  return out
}

/** No value of the answer is a raw path of the private storage. */
function expectNoPrivateStoragePath(answer: unknown) {
  const paths = collectStrings(answer).filter(([, value]) => /^\/storage\/private\//.test(value))
  expect(paths).toEqual([])
}

describe('Station 1.9c.iv: the rollback of the private attachments (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const originalPrivate = process.env.ATTACHMENTS_PRIVATE
  const originalTenants = process.env.ATTACHMENTS_PRIVATE_TENANTS

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Rollback Co',
        slug: 'rollback-test',
        email: 'owner@rollback.test',
        businessType: 'auto_service',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_A,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch A',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values([
        {
          id: OWNER_ID,
          tenantId: TENANT_ID,
          email: 'owner@rollback.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@rollback.test',
          passwordHash: 'h',
          fullName: 'Mgr A',
          role: 'manager',
          accessMode: 'scoped',
          isActive: true,
        },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: SCOPED_A_USER_ID,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Rollback Supplier',
      })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_A,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-000001',
        supplierId: SUPPLIER_ID,
        branchId: BRANCH_A,
        status: 'draft',
      })
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        make: 'Toyota',
        model: 'Corolla',
        licensePlate: 'RB-1',
      })
      await tx.insert(schema.workOrders).values({
        id: WORK_ORDER_A,
        tenantId: TENANT_ID,
        orderNo: 'WO-000001',
        branchId: BRANCH_A,
        status: 'draft',
      })
      await tx.insert(schema.vehicleInspections).values({
        id: INSPECTION_A,
        tenantId: TENANT_ID,
        workOrderId: WORK_ORDER_A,
        vehicleId: VEHICLE_ID,
      })
      await tx.insert(schema.files).values([
        {
          // What the copy script leaves: the original url AND the private copy.
          id: FILE_COPIED,
          tenantId: TENANT_ID,
          fileName: 'copied.png',
          fileUrl: CDN_COPIED,
          privateFileUrl: PRIVATE_COPIED,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'a'.repeat(64),
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
        {
          // Uploaded while the private mode was on: there is no public original.
          id: FILE_BORN_PRIVATE,
          tenantId: TENANT_ID,
          fileName: 'born.png',
          fileUrl: PRIVATE_BORN,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
      ])
      await tx.insert(schema.inspectionPhotos).values({
        id: PHOTO_LEGACY,
        tenantId: TENANT_ID,
        inspectionId: INSPECTION_A,
        photoUrl: CDN_LEGACY,
        privatePhotoUrl: PRIVATE_LEGACY,
        caption: 'legacy',
        fileId: null,
      })
    })

    mockObjectStore.set('rollback-test/ab/copied.png', {
      buffer: Buffer.from('bytes-public-original'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/rollback-test/ab/copied.png', {
      buffer: Buffer.from('bytes-private-copy'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/rollback-test/ab/born.png', {
      buffer: Buffer.from('bytes-born'),
      contentType: 'image/png',
    })
    mockObjectStore.set('rollback-test/ab/legacy.png', {
      buffer: Buffer.from('bytes-legacy-public'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/rollback-test/ab/legacy.png', {
      buffer: Buffer.from('bytes-legacy-private'),
      contentType: 'image/png',
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (originalPrivate === undefined) delete process.env.ATTACHMENTS_PRIVATE
    else process.env.ATTACHMENTS_PRIVATE = originalPrivate
    if (originalTenants === undefined) delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    else process.env.ATTACHMENTS_PRIVATE_TENANTS = originalTenants
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.ATTACHMENTS_PRIVATE = 'true'
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    jest.clearAllMocks()
    actAs(SCOPED_A_USER_ID)
  })

  async function listRows(): Promise<Array<Record<string, unknown>>> {
    const res = await getPurchaseAttachments(
      makeReq(`http://localhost/api/purchases/${PURCHASE_A}/attachments`),
      { params: Promise.resolve({ id: PURCHASE_A }) }
    )
    expect(res.status).toBe(200)
    return (await res.json()) as Array<Record<string, unknown>>
  }

  async function openFile(fileId: string): Promise<Response> {
    return getAttachment(makeReq(`http://localhost/api/attachments/${fileId}`), {
      params: Promise.resolve({ fileId }),
    })
  }

  it('while the private mode is on, every row is answered through the protected route', async () => {
    const rows = await listRows()
    for (const row of rows) {
      expect(typeof row.contentUrl).toBe('string')
      expect(row.filePath).toBeUndefined()
    }

    const copied = await openFile(FILE_COPIED)
    expect(copied.status).toBe(200)
    // The private copy is read, not the public original.
    expect(Buffer.from(await copied.arrayBuffer()).toString()).toBe('bytes-private-copy')
  })

  it('after the switch is off, a copied row answers the original url and a row born private the protected route', async () => {
    delete process.env.ATTACHMENTS_PRIVATE

    const rows = await listRows()
    const copied = rows.find((row) => row.id === FILE_COPIED)
    const born = rows.find((row) => row.id === FILE_BORN_PRIVATE)

    // The rollback is a real rollback: the client renders what it rendered
    // before the station.
    expect(copied?.filePath).toBe(CDN_COPIED)
    expect(copied?.contentUrl).toBeUndefined()

    // A row born private has no public original: it is never answered as a raw
    // /storage/private/... path.
    expect(born?.contentUrl).toBe(`/api/attachments/${FILE_BORN_PRIVATE}`)
    expect(born?.filePath).toBeUndefined()
    expectNoPrivateStoragePath(rows)
  })

  it('after the switch is off, the file still opens through the protected route', async () => {
    delete process.env.ATTACHMENTS_PRIVATE
    // The public original was purged after the grace period.
    mockObjectStore.delete('rollback-test/ab/copied.png')

    const copied = await openFile(FILE_COPIED)
    expect(copied.status).toBe(200)
    expect(Buffer.from(await copied.arrayBuffer()).toString()).toBe('bytes-private-copy')

    const born = await openFile(FILE_BORN_PRIVATE)
    expect(born.status).toBe(200)
    expect(Buffer.from(await born.arrayBuffer()).toString()).toBe('bytes-born')
  })

  it('a tenant removed from the allowlist falls back to the original url and keeps its protected read', async () => {
    delete process.env.ATTACHMENTS_PRIVATE
    process.env.ATTACHMENTS_PRIVATE_TENANTS = 'rollback-test'

    const onRows = await listRows()
    expect(onRows.find((row) => row.id === FILE_COPIED)?.contentUrl).toBe(
      `/api/attachments/${FILE_COPIED}`
    )

    // The tenant leaves the allowlist.
    process.env.ATTACHMENTS_PRIVATE_TENANTS = 'another-tenant'

    const offRows = await listRows()
    expect(offRows.find((row) => row.id === FILE_COPIED)?.filePath).toBe(CDN_COPIED)
    expect(offRows.find((row) => row.id === FILE_BORN_PRIVATE)?.contentUrl).toBe(
      `/api/attachments/${FILE_BORN_PRIVATE}`
    )
    expectNoPrivateStoragePath(offRows)

    const opened = await openFile(FILE_COPIED)
    expect(opened.status).toBe(200)
    expect(Buffer.from(await opened.arrayBuffer()).toString()).toBe('bytes-private-copy')
  })

  it('a photo written before the unified files table keeps its protected read after the public original is removed', async () => {
    mockObjectStore.delete('rollback-test/ab/legacy.png')

    const photo = await openFile(PHOTO_LEGACY)
    expect(photo.status).toBe(200)
    expect(Buffer.from(await photo.arrayBuffer()).toString()).toBe('bytes-legacy-private')
  })
})
