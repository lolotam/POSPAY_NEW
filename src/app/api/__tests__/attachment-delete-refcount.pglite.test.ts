/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 2, finding 7): the delete of an attachment
 * counts the references by STORAGE KEY and not by content hash.
 *
 * After the station the same bytes may live twice: once as a public object and
 * once as its private copy. Counting by hash, the delete of the first row finds
 * the other row and leaves its own object orphaned; counting by key, every
 * object of the row is deleted only when no row, version or photo points at it.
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
/** The keys the routes deleted. */
const deletedKeys: string[] = []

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
      deletedKeys.push(key)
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
import { DELETE as deletePurchaseAttachment } from '@/app/api/purchases/[id]/attachments/route'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'

const PURCHASE_1 = 'a1000000-0000-4000-8000-000000000001'
const PURCHASE_2 = 'a1000000-0000-4000-8000-000000000002'

const FILE_PUBLIC_1 = 'b1000000-0000-4000-8000-000000000001'
const FILE_PRIVATE_1 = 'b1000000-0000-4000-8000-000000000002'
const FILE_PUBLIC_2 = 'b1000000-0000-4000-8000-000000000003'
const FILE_PRIVATE_2 = 'b1000000-0000-4000-8000-000000000004'
const FILE_SHARED_1 = 'b1000000-0000-4000-8000-000000000005'
const FILE_SHARED_2 = 'b1000000-0000-4000-8000-000000000006'

/** The same bytes for both rows of a pair: the hash is shared, the object is not. */
const HASH_1 = 'a'.repeat(64)
const HASH_2 = 'b'.repeat(64)
const HASH_3 = 'c'.repeat(64)

const CDN_1 = 'https://cdn.example.com/refcount-test/ab/one.png'
const PRIVATE_1 = '/storage/private/refcount-test/ab/one.png'
const CDN_2 = 'https://cdn.example.com/refcount-test/ab/two.png'
const PRIVATE_2 = '/storage/private/refcount-test/ab/two.png'
const CDN_SHARED = 'https://cdn.example.com/refcount-test/ab/shared.png'

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@refcount.test`,
      name: `User ${userId}`,
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'refcount-test',
      tenantName: 'Refcount Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
}

async function remove(purchaseId: string, attachmentId: string): Promise<Response> {
  return deletePurchaseAttachment(
    new NextRequest(
      `http://localhost/api/purchases/${purchaseId}/attachments?attachmentId=${attachmentId}`,
      { method: 'DELETE' }
    ),
    { params: Promise.resolve({ id: purchaseId }) }
  )
}

async function openFile(fileId: string): Promise<Response> {
  return getAttachment(new NextRequest(`http://localhost/api/attachments/${fileId}`), {
    params: Promise.resolve({ fileId }),
  })
}

describe('Station 1.9c.iv: the delete of an attachment counts the references by storage key (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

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
        name: 'Refcount Co',
        slug: 'refcount-test',
        email: 'owner@refcount.test',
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
      await tx.insert(schema.users).values({
        id: OWNER_ID,
        tenantId: TENANT_ID,
        email: 'owner@refcount.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })
      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Refcount Supplier',
      })
      await tx.insert(schema.purchases).values([
        {
          id: PURCHASE_1,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-000001',
          supplierId: SUPPLIER_ID,
          branchId: BRANCH_A,
          status: 'draft',
        },
        {
          id: PURCHASE_2,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-000002',
          supplierId: SUPPLIER_ID,
          branchId: BRANCH_A,
          status: 'draft',
        },
      ])
      await tx.insert(schema.files).values([
        {
          id: FILE_PUBLIC_1,
          tenantId: TENANT_ID,
          fileName: 'one-public.png',
          fileUrl: CDN_1,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: HASH_1,
          isPrivate: false,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_1,
          branchId: BRANCH_A,
        },
        {
          id: FILE_PRIVATE_1,
          tenantId: TENANT_ID,
          fileName: 'one-private.png',
          fileUrl: PRIVATE_1,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: HASH_1,
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_1,
          branchId: BRANCH_A,
        },
        {
          id: FILE_PUBLIC_2,
          tenantId: TENANT_ID,
          fileName: 'two-public.png',
          fileUrl: CDN_2,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: HASH_2,
          isPrivate: false,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_2,
          branchId: BRANCH_A,
        },
        {
          id: FILE_PRIVATE_2,
          tenantId: TENANT_ID,
          fileName: 'two-private.png',
          fileUrl: PRIVATE_2,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: HASH_2,
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_2,
          branchId: BRANCH_A,
        },
        {
          // Two rows that really share ONE object.
          id: FILE_SHARED_1,
          tenantId: TENANT_ID,
          fileName: 'shared-a.png',
          fileUrl: CDN_SHARED,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: HASH_3,
          isPrivate: false,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_2,
          branchId: BRANCH_A,
        },
        {
          id: FILE_SHARED_2,
          tenantId: TENANT_ID,
          fileName: 'shared-b.png',
          fileUrl: CDN_SHARED,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: HASH_3,
          isPrivate: false,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_2,
          branchId: BRANCH_A,
        },
      ])
    })

    mockObjectStore.set('refcount-test/ab/one.png', {
      buffer: Buffer.from('bytes-one-public'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/refcount-test/ab/one.png', {
      buffer: Buffer.from('bytes-one-private'),
      contentType: 'image/png',
    })
    mockObjectStore.set('refcount-test/ab/two.png', {
      buffer: Buffer.from('bytes-two-public'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/refcount-test/ab/two.png', {
      buffer: Buffer.from('bytes-two-private'),
      contentType: 'image/png',
    })
    mockObjectStore.set('refcount-test/ab/shared.png', {
      buffer: Buffer.from('bytes-shared'),
      contentType: 'image/png',
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.ATTACHMENTS_PRIVATE = 'true'
    jest.clearAllMocks()
    deletedKeys.length = 0
    actAs(OWNER_ID)
  })

  it('deletes the public object of the first row and keeps the private object of the second', async () => {
    const res = await remove(PURCHASE_1, FILE_PUBLIC_1)
    expect(res.status).toBe(200)

    // The object of the deleted row is gone: the other row shares the hash,
    // not the object.
    expect(deletedKeys).toEqual(['refcount-test/ab/one.png'])
    expect(mockObjectStore.has('refcount-test/ab/one.png')).toBe(false)
    expect(mockObjectStore.has('private/refcount-test/ab/one.png')).toBe(true)

    const survivor = await openFile(FILE_PRIVATE_1)
    expect(survivor.status).toBe(200)
    expect(Buffer.from(await survivor.arrayBuffer()).toString()).toBe('bytes-one-private')
  })

  it('deletes the private object first and keeps the public object of the other row', async () => {
    const res = await remove(PURCHASE_2, FILE_PRIVATE_2)
    expect(res.status).toBe(200)

    expect(deletedKeys).toEqual(['private/refcount-test/ab/two.png'])
    expect(mockObjectStore.has('private/refcount-test/ab/two.png')).toBe(false)
    expect(mockObjectStore.has('refcount-test/ab/two.png')).toBe(true)

    const survivor = await openFile(FILE_PUBLIC_2)
    expect(survivor.status).toBe(200)
    expect(Buffer.from(await survivor.arrayBuffer()).toString()).toBe('bytes-two-public')
  })

  it('keeps the object while another row really points at it', async () => {
    const res = await remove(PURCHASE_2, FILE_SHARED_1)
    expect(res.status).toBe(200)

    expect(deletedKeys).toEqual([])
    expect(mockObjectStore.has('refcount-test/ab/shared.png')).toBe(true)

    const survivor = await openFile(FILE_SHARED_2)
    expect(survivor.status).toBe(200)
    expect(Buffer.from(await survivor.arrayBuffer()).toString()).toBe('bytes-shared')
  })
})
