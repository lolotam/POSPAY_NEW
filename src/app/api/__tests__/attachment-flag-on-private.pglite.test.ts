/** @jest-environment node */

/**
 * Station 1.9c.v (item 2): the switch decides the storage of a NEW upload.
 *
 * `ATTACHMENTS_PRIVATE` stays OFF when it is unset (the owner-approved
 * rollout of section 2.6): nothing changes for a deploy that never sets it.
 * While it is `true`, every new upload of the five branch-parented types of
 * OD-A5 lands under the `private/` prefix of the bucket and its answer
 * carries the route that streams the object, never the URL of the object.
 *
 * The routes that write a row of the five types are driven for real against a
 * real Postgres (PGlite):
 *
 *   - purchase, purchase-order, estimate: the upload route of the document;
 *   - inspection: the photo route of the inspection (its parent is the work
 *     order);
 *   - work_order: no document uploads a work order attachment, so the only
 *     route that can put new bytes on such a row is
 *     `POST /api/files/[id]/versions`.
 *
 * The generic upload of the file manager is driven for the five types as well:
 * it refuses to create a row of a branch document, whatever the switch says,
 * so no upload of a branch document can be stored publicly through it.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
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
import { POST as postPurchaseAttachments } from '@/app/api/purchases/[id]/attachments/route'
import { POST as postOrderAttachments } from '@/app/api/purchase-orders/[id]/attachments/route'
import { POST as postEstimateAttachments } from '@/app/api/insurance-estimates/[id]/attachments/route'
import { POST as postInspectionPhotos } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'
import { POST as createVersion } from '@/app/api/files/[id]/versions/route'
import { POST as uploadFile } from '@/app/api/files/route'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SCOPED_A_USER_ID = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const WH_A = '55555555-5555-4555-8555-555555555551'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const VEHICLE_ID = '77777777-7777-4777-8777-777777777771'

const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'
const ORDER_A = 'a2000000-0000-4000-8000-000000000001'
const ESTIMATE_A = 'a5000000-0000-4000-8000-000000000001'
const WORK_ORDER_A = 'a6000000-0000-4000-8000-000000000001'
const INSPECTION_A = 'a7000000-0000-4000-8000-000000000001'

/** The work order attachment whose new version is uploaded while the switch is on. */
const FILE_WORK_ORDER_ON = 'b1000000-0000-4000-8000-000000000001'
/** The work order attachment whose new version is uploaded while the switch is unset. */
const FILE_WORK_ORDER_OFF = 'b2000000-0000-4000-8000-000000000002'

const CDN_BASE = 'https://cdn.example.com'
const TENANT_SLUG = 'flag-test'

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Distinct bytes per upload: the routes de-duplicate by content hash. */
function bytesFor(tag: string): Buffer {
  return Buffer.concat([PNG_HEAD, Buffer.from(tag)])
}

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@flag.test`,
      name: `User ${userId}`,
      role: userId === OWNER_ID ? 'owner' : 'manager',
      tenantId: TENANT_ID,
      tenantSlug: TENANT_SLUG,
      tenantName: 'Flag Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: userId === OWNER_ID,
      mode: userId === OWNER_ID ? ('company' as const) : ('scoped' as const),
    },
  }))
}

function makeUploadReq(url: string, bytes: Buffer, name = 'photo.png'): NextRequest {
  const form = new FormData()
  // The bytes are copied into a plain Uint8Array: a Buffer parameter is a
  // Buffer<ArrayBufferLike>, which is not a BlobPart.
  form.append('file', new File([new Uint8Array(bytes)], name, { type: 'image/png' }))
  return new NextRequest(url, { method: 'POST', body: form })
}

/** Every string of an answer, with the path that reaches it. */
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

/**
 * No VALUE of the answer, at any depth, is the URL of an object: a CDN URL, a
 * legacy `/uploads/` path, a `/storage/private/` path and a bare `private/`
 * key are all the URL of an object.
 */
function objectUrlsOf(answer: unknown): Array<[string, string]> {
  return collectStrings(answer).filter(
    ([, value]) =>
      /^(https?:)?\/\//i.test(value) ||
      /^\/(uploads|storage\/private)\//.test(value) ||
      /^private\//.test(value)
  )
}

async function readRow(id: string) {
  const [row] = await withoutTenant((tx) => tx.select().from(schema.files).where(eq(schema.files.id, id)))
  return row
}

/** The keys the routes wrote in the bucket during this test. */
function bucketKeys(): string[] {
  return [...mockObjectStore.keys()]
}

describe('Station 1.9c.v: the switch decides the storage of a new upload (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const originalPrivate = process.env.ATTACHMENTS_PRIVATE
  const originalPrivateTenants = process.env.ATTACHMENTS_PRIVATE_TENANTS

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
        name: 'Flag Co',
        slug: TENANT_SLUG,
        email: 'owner@flag.test',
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
      await tx.insert(schema.warehouses).values({
        id: WH_A,
        tenantId: TENANT_ID,
        branchId: BRANCH_A,
        name: 'WH A',
        code: 'WH-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values([
        {
          id: OWNER_ID,
          tenantId: TENANT_ID,
          email: 'owner@flag.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@flag.test',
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
        name: 'Flag Supplier',
      })
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        make: 'Toyota',
        model: 'Corolla',
        licensePlate: 'FLAG-1',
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
      await tx.insert(schema.insuranceEstimates).values({
        id: ESTIMATE_A,
        tenantId: TENANT_ID,
        estimateNo: 'EST-000001',
        warehouseId: WH_A,
        status: 'draft',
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

      // Two attachments of the work order, uploaded while the switch was off:
      // the new version of each one is uploaded by the tests.
      await tx.insert(schema.files).values([
        {
          id: FILE_WORK_ORDER_ON,
          tenantId: TENANT_ID,
          fileName: 'wo-on.png',
          fileUrl: `${CDN_BASE}/${TENANT_SLUG}/ab/wo-on.png`,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'a'.repeat(64),
          isPrivate: false,
          attachedToType: 'work_order',
          attachedToId: WORK_ORDER_A,
          branchId: BRANCH_A,
          uploadedBy: OWNER_ID,
        },
        {
          id: FILE_WORK_ORDER_OFF,
          tenantId: TENANT_ID,
          fileName: 'wo-off.png',
          fileUrl: `${CDN_BASE}/${TENANT_SLUG}/ab/wo-off.png`,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          isPrivate: false,
          attachedToType: 'work_order',
          attachedToId: WORK_ORDER_A,
          branchId: BRANCH_A,
          uploadedBy: OWNER_ID,
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (originalPrivate === undefined) delete process.env.ATTACHMENTS_PRIVATE
    else process.env.ATTACHMENTS_PRIVATE = originalPrivate
    if (originalPrivateTenants === undefined) delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    else process.env.ATTACHMENTS_PRIVATE_TENANTS = originalPrivateTenants
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    // The switch is OFF unless a test turns it on: a deploy that never sets it
    // keeps the behaviour of today (section 2.6).
    delete process.env.ATTACHMENTS_PRIVATE
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    jest.clearAllMocks()
    actAs(SCOPED_A_USER_ID)
    mockObjectStore.clear()
  })

  describe('while ATTACHMENTS_PRIVATE is true', () => {
    beforeEach(() => {
      process.env.ATTACHMENTS_PRIVATE = 'true'
    })

    it('stores a new upload of a purchase privately and answers no URL of an object', async () => {
      const res = await postPurchaseAttachments(
        makeUploadReq(`http://localhost/api/purchases/${PURCHASE_A}/attachments`, bytesFor('on-purchase')),
        { params: Promise.resolve({ id: PURCHASE_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      expect(answer.contentUrl).toBe(`/api/attachments/${answer.id}`)
      expect(objectUrlsOf(answer)).toEqual([])

      const row = await readRow(answer.id as string)
      expect(row.isPrivate).toBe(true)
      expect(row.branchId).toBe(BRANCH_A)
      expect(row.fileUrl.startsWith(`/storage/private/${TENANT_SLUG}/`)).toBe(true)
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith(`private/${TENANT_SLUG}/`)).toBe(true)
    })

    it('stores a new upload of a purchase order privately and answers no URL of an object', async () => {
      const res = await postOrderAttachments(
        makeUploadReq(`http://localhost/api/purchase-orders/${ORDER_A}/attachments`, bytesFor('on-order')),
        { params: Promise.resolve({ id: ORDER_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      expect(answer.contentUrl).toBe(`/api/attachments/${answer.id}`)
      expect(objectUrlsOf(answer)).toEqual([])

      const row = await readRow(answer.id as string)
      expect(row.isPrivate).toBe(true)
      expect(row.branchId).toBe(BRANCH_A)
      expect(row.fileUrl.startsWith(`/storage/private/${TENANT_SLUG}/`)).toBe(true)
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith(`private/${TENANT_SLUG}/`)).toBe(true)
    })

    it('stores a new upload of an estimate privately and answers no URL of an object', async () => {
      const res = await postEstimateAttachments(
        makeUploadReq(
          `http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments`,
          bytesFor('on-estimate')
        ),
        { params: Promise.resolve({ id: ESTIMATE_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      expect(answer.contentUrl).toBe(`/api/attachments/${answer.id}`)
      expect(objectUrlsOf(answer)).toEqual([])

      const row = await readRow(answer.id as string)
      expect(row.isPrivate).toBe(true)
      // The estimate reaches its branch through its stock location.
      expect(row.branchId).toBe(BRANCH_A)
      expect(row.fileUrl.startsWith(`/storage/private/${TENANT_SLUG}/`)).toBe(true)
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith(`private/${TENANT_SLUG}/`)).toBe(true)
    })

    it('stores a new photo of an inspection privately and answers no URL of an object', async () => {
      const res = await postInspectionPhotos(
        makeUploadReq(
          `http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`,
          bytesFor('on-photo')
        ),
        { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      expect(answer.contentUrl).toBe(`/api/attachments/${answer.fileId}`)
      expect(objectUrlsOf(answer)).toEqual([])

      const row = await readRow(answer.fileId as string)
      expect(row.attachedToType).toBe('inspection')
      expect(row.isPrivate).toBe(true)
      // The inspection reaches its branch through the work order.
      expect(row.branchId).toBe(BRANCH_A)
      expect(row.fileUrl.startsWith(`/storage/private/${TENANT_SLUG}/`)).toBe(true)
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith(`private/${TENANT_SLUG}/`)).toBe(true)
    })

    it('stores a new upload of a work order attachment privately and answers no URL of an object', async () => {
      // The company screen of the file manager: the versions route is the only
      // route that can put new bytes on an attachment of a work order.
      actAs(OWNER_ID)
      const bytes = bytesFor('on-work-order')
      const res = await createVersion(
        makeUploadReq(`http://localhost/api/files/${FILE_WORK_ORDER_ON}/versions`, bytes, 'v2.png'),
        { params: Promise.resolve({ id: FILE_WORK_ORDER_ON }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      expect(answer.contentUrl).toBe(`/api/attachments/${FILE_WORK_ORDER_ON}`)
      expect(objectUrlsOf(answer)).toEqual([])

      const row = await readRow(FILE_WORK_ORDER_ON)
      expect(row.attachedToType).toBe('work_order')
      expect(row.isPrivate).toBe(true)
      expect(row.fileUrl.startsWith(`/storage/private/${TENANT_SLUG}/`)).toBe(true)
      const keys = bucketKeys()
      expect(keys.length).toBeGreaterThan(0)
      for (const key of keys) expect(key.startsWith('private/')).toBe(true)

      // The route the answer names streams the bytes that were just uploaded.
      const read = await getAttachment(
        new NextRequest(`http://localhost/api/attachments/${FILE_WORK_ORDER_ON}`),
        { params: Promise.resolve({ fileId: FILE_WORK_ORDER_ON }) }
      )
      expect(read.status).toBe(200)
      expect(Buffer.from(await read.arrayBuffer()).toString()).toBe(bytes.toString())
    })
  })

  describe('while ATTACHMENTS_PRIVATE is unset', () => {
    it('stores a new upload of a purchase publicly and answers the legacy field', async () => {
      const res = await postPurchaseAttachments(
        makeUploadReq(`http://localhost/api/purchases/${PURCHASE_A}/attachments`, bytesFor('off-purchase')),
        { params: Promise.resolve({ id: PURCHASE_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      const row = await readRow(answer.id as string)
      expect(row.isPrivate).toBe(false)
      expect(row.fileUrl.startsWith(`${CDN_BASE}/${TENANT_SLUG}/`)).toBe(true)
      expect(answer.filePath).toBe(row.fileUrl)
      expect(answer.contentUrl).toBeUndefined()
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith('private/')).toBe(false)
    })

    it('stores a new upload of a purchase order publicly and answers the legacy field', async () => {
      const res = await postOrderAttachments(
        makeUploadReq(`http://localhost/api/purchase-orders/${ORDER_A}/attachments`, bytesFor('off-order')),
        { params: Promise.resolve({ id: ORDER_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      const row = await readRow(answer.id as string)
      expect(row.isPrivate).toBe(false)
      expect(row.fileUrl.startsWith(`${CDN_BASE}/${TENANT_SLUG}/`)).toBe(true)
      expect(answer.filePath).toBe(row.fileUrl)
      expect(answer.contentUrl).toBeUndefined()
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith('private/')).toBe(false)
    })

    it('stores a new upload of an estimate publicly and answers the legacy field', async () => {
      const res = await postEstimateAttachments(
        makeUploadReq(
          `http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments`,
          bytesFor('off-estimate')
        ),
        { params: Promise.resolve({ id: ESTIMATE_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      const row = await readRow(answer.id as string)
      expect(row.isPrivate).toBe(false)
      expect(row.fileUrl.startsWith(`${CDN_BASE}/${TENANT_SLUG}/`)).toBe(true)
      expect(answer.filePath).toBe(row.fileUrl)
      expect(answer.contentUrl).toBeUndefined()
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith('private/')).toBe(false)
    })

    it('stores a new photo of an inspection publicly and answers the legacy field', async () => {
      const res = await postInspectionPhotos(
        makeUploadReq(
          `http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`,
          bytesFor('off-photo')
        ),
        { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      const row = await readRow(answer.fileId as string)
      expect(row.isPrivate).toBe(false)
      expect(row.fileUrl.startsWith(`${CDN_BASE}/${TENANT_SLUG}/`)).toBe(true)
      expect(answer.photoUrl).toBe(row.fileUrl)
      expect(answer.contentUrl).toBeUndefined()
      expect(bucketKeys()).toHaveLength(1)
      expect(bucketKeys()[0].startsWith('private/')).toBe(false)
    })

    it('stores a new upload of a work order attachment publicly and answers the legacy field', async () => {
      actAs(OWNER_ID)
      const res = await createVersion(
        makeUploadReq(`http://localhost/api/files/${FILE_WORK_ORDER_OFF}/versions`, bytesFor('off-work-order'), 'v2.png'),
        { params: Promise.resolve({ id: FILE_WORK_ORDER_OFF }) }
      )
      expect(res.status).toBe(200)
      const answer = (await res.json()) as Record<string, unknown>

      const row = await readRow(FILE_WORK_ORDER_OFF)
      expect(row.isPrivate).toBe(false)
      expect(row.fileUrl.startsWith(`${CDN_BASE}/${TENANT_SLUG}/`)).toBe(true)
      expect(answer.fileUrl).toBe(row.fileUrl)
      expect(answer.contentUrl).toBeUndefined()
      for (const key of bucketKeys()) expect(key.startsWith('private/')).toBe(false)
    })
  })

  describe('whatever the switch says', () => {
    it.each(['purchase', 'purchase-order', 'work_order', 'inspection', 'estimate'])(
      'the generic upload refuses to create a row of the type %s',
      async (attachedToType) => {
        actAs(OWNER_ID)
        // The rows of that type the document routes wrote in the other tests.
        const before = await withoutTenant((tx) =>
          tx
            .select({ id: schema.files.id })
            .from(schema.files)
            .where(eq(schema.files.attachedToType, attachedToType))
        )
        const idsBefore = before.map((row) => row.id)
        const form = new FormData()
        form.append(
          'file',
          new File([new Uint8Array(bytesFor(`generic-${attachedToType}`))], 'doc.png', { type: 'image/png' })
        )
        form.append('attachedToType', attachedToType)

        const res = await uploadFile(
          new NextRequest('http://localhost/api/files', { method: 'POST', body: form })
        )
        expect(res.status).toBe(400)
        expect(await res.json()).toMatchObject({ reason: 'BRANCH_ATTACHMENT_NOT_ALLOWED' })
        // Nothing was stored and no row of that type was written.
        expect(bucketKeys()).toEqual([])
        const rows = await withoutTenant((tx) =>
          tx
            .select({ id: schema.files.id })
            .from(schema.files)
            .where(eq(schema.files.attachedToType, attachedToType))
        )
        expect(rows.map((row) => row.id).sort()).toEqual(idsBefore.sort())
      }
    )
  })
})
