/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.5, review round 1 findings 4 and 5): the storage
 * of a new attachment of a branch document.
 *
 * An upload of one of the five branch-parented types is stored under the
 * `private/` prefix of the bucket, the row carries the private flag and the
 * branch of its parent (R-A3). The link route copies the private flag and the
 * branch of the source row (R-A5) and refuses a link that would widen the
 * scope of the source (finding 4).
 *
 * The de-duplication never mixes the two classes of objects (finding 5): a
 * private row stores its own object when the bytes already exist as a public
 * object, and the diagram of a vehicle type — master data every branch
 * renders — never points at an object under `private/`.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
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
  // The CDN base has to be known before the real module is loaded: a public
  // object is stored as a CDN URL and mapped back to its key.
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string, buffer: Buffer, contentType: string) => {
      mockObjectStore.set(key, { buffer, contentType })
      return actual.cdnUrl(key)
    }),
    getFromR2: jest.fn(async (key: string) => mockObjectStore.get(key) ?? null),
    deleteFromR2: jest.fn(async () => true),
    existsInR2: jest.fn(async (key: string) => mockObjectStore.has(key)),
    listByPrefix: jest.fn(async () => []),
    deleteManyFromR2: jest.fn(async () => 0),
  }
})

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { computeFileHash } from '@/lib/files'
import { POST as postPurchaseAttachments } from '@/app/api/purchases/[id]/attachments/route'
import { POST as postOrderAttachments } from '@/app/api/purchase-orders/[id]/attachments/route'
import { POST as postEstimateAttachments } from '@/app/api/insurance-estimates/[id]/attachments/route'
import { POST as postInspectionPhotos } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'
import { POST as postLinkAttachments } from '@/app/api/insurance-estimates/[id]/attachments/link/route'
import { POST as postDiagram } from '@/app/api/vehicle-types/[id]/diagram/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SCOPED_A_USER_ID = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const VEHICLE_ID = '77777777-7777-4777-8777-777777777771'
const VEHICLE_TYPE_ID = '88888888-8888-4888-8888-888888888881'

const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'
const ORDER_A = 'a2000000-0000-4000-8000-000000000001'
const ESTIMATE_A = 'a5000000-0000-4000-8000-000000000001'
const ESTIMATE_B = 'a5000000-0000-4000-8000-000000000002'
/** An estimate of the stock location of branch B. */
const ESTIMATE_C = 'a5000000-0000-4000-8000-000000000003'
const WORK_ORDER_A = 'a6000000-0000-4000-8000-000000000001'
const INSPECTION_A = 'a7000000-0000-4000-8000-000000000001'

const SOURCE_FILE = 'b1000000-0000-4000-8000-000000000001'
/** A public row whose bytes are uploaded again, privately. */
const PUBLIC_DUP_FILE = 'b2000000-0000-4000-8000-000000000001'
/** A private row whose bytes are uploaded again, as a public diagram. */
const PRIVATE_DUP_FILE = 'b3000000-0000-4000-8000-000000000001'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
const DUP_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x02])
const DIAGRAM_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x03])

const PUBLIC_DUP_URL = 'https://cdn.example.com/storage-test/ab/public-dup.png'
const PRIVATE_DUP_URL = '/storage/private/storage-test/ab/private-dup.png'

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@storage.test`,
      name: `User ${userId}`,
      role: userId === OWNER_ID ? 'owner' : 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'storage-test',
      tenantName: 'Storage Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: userId === OWNER_ID,
      mode: userId === OWNER_ID ? ('company' as const) : ('scoped' as const),
    },
  }))
}

function makeUploadReq(url: string, bytes: Buffer = PNG_BYTES, name = 'photo.png'): NextRequest {
  const form = new FormData()
  // The bytes are copied into a plain Uint8Array: a Buffer parameter is a
  // Buffer<ArrayBufferLike>, which is not a BlobPart.
  form.append('file', new File([new Uint8Array(bytes)], name, { type: 'image/png' }))
  return new NextRequest(url, { method: 'POST', body: form })
}

function makeJsonReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('Station 1.9c.iv: the storage of a new attachment of a branch document (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const originalPrivate = process.env.ATTACHMENTS_PRIVATE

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
        name: 'Storage Co',
        slug: 'storage-test',
        email: 'owner@storage.test',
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
      await tx.insert(schema.branches).values([
        {
          id: BRANCH_A,
          tenantId: TENANT_ID,
          activityId: ACT_ID,
          name: 'Branch A',
          code: 'BR-A',
          isDefault: true,
          isActive: true,
        },
        {
          id: BRANCH_B,
          tenantId: TENANT_ID,
          activityId: ACT_ID,
          name: 'Branch B',
          code: 'BR-B',
          isDefault: false,
          isActive: true,
        },
      ])
      await tx.insert(schema.warehouses).values([
        {
          id: WH_A,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          name: 'WH A',
          code: 'WH-A',
          isDefault: true,
          isActive: true,
        },
        {
          id: WH_B,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          name: 'WH B',
          code: 'WH-B',
          isDefault: false,
          isActive: true,
        },
      ])
      await tx.insert(schema.users).values([
        {
          id: OWNER_ID,
          tenantId: TENANT_ID,
          email: 'owner@storage.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@storage.test',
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
        name: 'Storage Supplier',
      })
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        make: 'Toyota',
        model: 'Corolla',
        licensePlate: 'STORE-1',
      })
      await tx.insert(schema.vehicleTypes).values({
        id: VEHICLE_TYPE_ID,
        tenantId: TENANT_ID,
        name: 'Sedan',
        bodyType: 'sedan',
        isSystemDefault: false,
        isActive: true,
      })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_A,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-000001',
        supplierId: SUPPLIER_ID,
        branchId: BRANCH_A,
        status: 'draft',
      })
      await tx.insert(schema.purchaseOrders).values({
        id: ORDER_A,
        tenantId: TENANT_ID,
        orderNo: 'PO-000001',
        supplierId: SUPPLIER_ID,
        warehouseId: WH_A,
        branchId: BRANCH_A,
        status: 'draft',
      })
      await tx.insert(schema.insuranceEstimates).values([
        {
          id: ESTIMATE_A,
          tenantId: TENANT_ID,
          estimateNo: 'EST-000001',
          warehouseId: WH_A,
          status: 'draft',
        },
        {
          id: ESTIMATE_B,
          tenantId: TENANT_ID,
          estimateNo: 'EST-000002',
          warehouseId: WH_A,
          status: 'draft',
        },
        {
          id: ESTIMATE_C,
          tenantId: TENANT_ID,
          estimateNo: 'EST-000003',
          warehouseId: WH_B,
          status: 'draft',
        },
      ])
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

      // The source of the link: an attachment of the first estimate, stored
      // privately with the branch of its parent.
      await tx.insert(schema.files).values([
        {
          id: SOURCE_FILE,
          tenantId: TENANT_ID,
          fileName: 'source.png',
          fileUrl: '/storage/private/storage-test/ab/source.png',
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'f'.repeat(64),
          isPrivate: true,
          attachedToType: 'estimate',
          attachedToId: ESTIMATE_A,
          branchId: BRANCH_A,
        },
        // A public row of the file manager: the same bytes uploaded as an
        // attachment of a branch document may not reuse its object.
        {
          id: PUBLIC_DUP_FILE,
          tenantId: TENANT_ID,
          fileName: 'public-dup.png',
          fileUrl: PUBLIC_DUP_URL,
          fileSize: DUP_BYTES.length,
          fileType: 'image/png',
          contentHash: computeFileHash(DUP_BYTES),
          isPrivate: false,
          attachedToType: null,
          attachedToId: null,
          branchId: null,
        },
        // A private row of a branch document: a diagram of a vehicle type may
        // not reuse its object, the CDN does not serve that prefix.
        {
          id: PRIVATE_DUP_FILE,
          tenantId: TENANT_ID,
          fileName: 'private-dup.png',
          fileUrl: PRIVATE_DUP_URL,
          fileSize: DIAGRAM_BYTES.length,
          fileType: 'image/png',
          contentHash: computeFileHash(DIAGRAM_BYTES),
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (originalPrivate === undefined) delete process.env.ATTACHMENTS_PRIVATE
    else process.env.ATTACHMENTS_PRIVATE = originalPrivate
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    // The private mode is off by default (section 2.6): the storage of a
    // branch document is private only after the switch is turned on.
    process.env.ATTACHMENTS_PRIVATE = 'true'
    jest.clearAllMocks()
    actAs(SCOPED_A_USER_ID)
    mockObjectStore.clear()
  })

  it('stores the upload of a purchase invoice privately and stamps the branch', async () => {
    const res = await postPurchaseAttachments(
      makeUploadReq(`http://localhost/api/purchases/${PURCHASE_A}/attachments`),
      { params: Promise.resolve({ id: PURCHASE_A }) }
    )
    expect(res.status).toBe(200)
    const answer = await res.json()

    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.files).where(eq(schema.files.id, answer.id))
    )
    expect(row.isPrivate).toBe(true)
    expect(row.branchId).toBe(BRANCH_A)
    expect(row.fileUrl.startsWith('/storage/private/storage-test/')).toBe(true)

    // The object of the bucket lives under the private prefix.
    const keys = [...mockObjectStore.keys()]
    expect(keys.length).toBe(1)
    expect(keys[0].startsWith('private/storage-test/')).toBe(true)
  })

  it('stores the upload of a purchase order privately and stamps the branch', async () => {
    const res = await postOrderAttachments(
      makeUploadReq(`http://localhost/api/purchase-orders/${ORDER_A}/attachments`),
      { params: Promise.resolve({ id: ORDER_A }) }
    )
    expect(res.status).toBe(200)
    const answer = await res.json()

    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.files).where(eq(schema.files.id, answer.id))
    )
    expect(row.isPrivate).toBe(true)
    expect(row.branchId).toBe(BRANCH_A)
    expect(row.fileUrl.startsWith('/storage/private/storage-test/')).toBe(true)
  })

  it('stores the upload of an insurance estimate privately and stamps the branch', async () => {
    const res = await postEstimateAttachments(
      makeUploadReq(`http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments`),
      { params: Promise.resolve({ id: ESTIMATE_A }) }
    )
    expect(res.status).toBe(200)
    const answer = await res.json()

    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.files).where(eq(schema.files.id, answer.id))
    )
    expect(row.isPrivate).toBe(true)
    // The estimate reaches its branch through its stock location.
    expect(row.branchId).toBe(BRANCH_A)
    expect(row.fileUrl.startsWith('/storage/private/storage-test/')).toBe(true)
  })

  it('stores the upload of a photo of an inspection privately and stamps the branch', async () => {
    const res = await postInspectionPhotos(
      makeUploadReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const answer = await res.json()

    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.files).where(eq(schema.files.id, answer.fileId))
    )
    expect(row.isPrivate).toBe(true)
    // The inspection reaches its branch through the work order.
    expect(row.branchId).toBe(BRANCH_A)
    expect(row.fileUrl.startsWith('/storage/private/storage-test/')).toBe(true)
  })

  it('the link route copies the private flag and the branch of the source', async () => {
    const res = await postLinkAttachments(
      makeJsonReq(`http://localhost/api/insurance-estimates/${ESTIMATE_B}/attachments/link`, {
        attachmentIds: [SOURCE_FILE],
      }),
      { params: Promise.resolve({ id: ESTIMATE_B }) }
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ linked: 1 })

    const copies = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.files)
        .where(
          and(
            eq(schema.files.attachedToType, 'estimate'),
            eq(schema.files.attachedToId, ESTIMATE_B)
          )
        )
    )
    expect(copies).toHaveLength(1)
    const copy = copies[0]
    expect(copy.id).not.toBe(SOURCE_FILE)
    expect(copy.isPrivate).toBe(true)
    expect(copy.branchId).toBe(BRANCH_A)
    expect(copy.fileUrl).toBe('/storage/private/storage-test/ab/source.png')
  })

  it('refuses a link that would widen the scope: a source of branch A onto an estimate of branch B', async () => {
    // The person of the company may read both branches: the refusal comes from
    // the rule of the scopes, not from the scope of the person.
    actAs(OWNER_ID)

    const res = await postLinkAttachments(
      makeJsonReq(`http://localhost/api/insurance-estimates/${ESTIMATE_C}/attachments/link`, {
        attachmentIds: [SOURCE_FILE],
      }),
      { params: Promise.resolve({ id: ESTIMATE_C }) }
    )
    // Spec 007, T036: a source that is not available to this request is
    // refused with the generic 400 of the contract. The non-widening rule and
    // the no-copy assertion are unchanged.
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Validation failed' })

    // Nothing was written on the estimate of the other branch.
    const copies = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.files)
        .where(
          and(
            eq(schema.files.attachedToType, 'estimate'),
            eq(schema.files.attachedToId, ESTIMATE_C)
          )
        )
    )
    expect(copies).toEqual([])
  })

  it('stores its own private object when the bytes of a public row are uploaded privately', async () => {
    const res = await postEstimateAttachments(
      makeUploadReq(
        `http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments`,
        DUP_BYTES,
        'dup.png'
      ),
      { params: Promise.resolve({ id: ESTIMATE_A }) }
    )
    expect(res.status).toBe(200)
    const answer = await res.json()

    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.files).where(eq(schema.files.id, answer.id))
    )
    expect(row.isPrivate).toBe(true)
    // The row does not point at the public object of the other row.
    expect(row.fileUrl).not.toBe(PUBLIC_DUP_URL)
    expect(row.fileUrl.startsWith('/storage/private/storage-test/')).toBe(true)

    // And the bytes were stored again, under the private prefix.
    const keys = [...mockObjectStore.keys()]
    expect(keys.length).toBe(1)
    expect(keys[0].startsWith('private/storage-test/')).toBe(true)
  })

  it('never gives the diagram of a vehicle type a private path', async () => {
    actAs(OWNER_ID)

    const res = await postDiagram(
      makeUploadReq(
        `http://localhost/api/vehicle-types/${VEHICLE_TYPE_ID}/diagram`,
        DIAGRAM_BYTES,
        'diagram.png'
      ),
      { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) }
    )
    expect(res.status).toBe(200)
    const answer = await res.json()

    // The object of the private row with the same bytes is not reused.
    expect(answer.imageUrl).not.toBe(PRIVATE_DUP_URL)
    expect(answer.imageUrl).not.toContain('private/')

    const [row] = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.files)
        .where(
          and(
            eq(schema.files.attachedToType, 'vehicle-type'),
            eq(schema.files.attachedToId, VEHICLE_TYPE_ID)
          )
        )
    )
    expect(row.isPrivate).toBe(false)
    expect(row.fileUrl).not.toContain('private/')

    // The object of the bucket is a public object.
    const keys = [...mockObjectStore.keys()]
    expect(keys.length).toBe(1)
    expect(keys[0].startsWith('private/')).toBe(false)
  })
})
