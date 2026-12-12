/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.5, review round 1 findings 1, 2 and 10): the
 * answers that carry an attachment never hand out the URL of the object.
 *
 * The check reads the VALUES of the answer and not the name of a key: every
 * string of the answer, at any depth, is read, and none of them may be an
 * http(s) URL while the private mode is on. A route that answers the URL under
 * another key, inside a nested object or inside a list of lists fails here.
 *
 * The families covered are the six attachment families, the five answers of
 * an inspection (the list, the detail, the damage marks, the responses and the
 * photos, including a photo written before the unified `files` table) and the
 * three answers of the file manager.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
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
  // The CDN base has to be known before the real module is loaded: it maps a
  // stored CDN URL back to the key of the object.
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
import { GET as getPurchaseAttachments, POST as postPurchaseAttachments } from '@/app/api/purchases/[id]/attachments/route'
import { GET as getOrderAttachments, POST as postOrderAttachments } from '@/app/api/purchase-orders/[id]/attachments/route'
import { GET as getRequisitionAttachments, POST as postRequisitionAttachments } from '@/app/api/purchase-requisitions/[id]/attachments/route'
import { GET as getQuotationAttachments, POST as postQuotationAttachments } from '@/app/api/supplier-quotations/[id]/attachments/route'
import { GET as getEstimateAttachments, POST as postEstimateAttachments } from '@/app/api/insurance-estimates/[id]/attachments/route'
import { GET as browseEstimateAttachments } from '@/app/api/insurance-estimates/attachments/browse/route'
import {
  GET as getInspectionPhotos,
  POST as postInspectionPhotos,
} from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'
import { GET as getInspections } from '@/app/api/work-orders/[id]/inspections/route'
import { GET as getInspection, PUT as updateInspection } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import { GET as getDamageMarks } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route'
import { GET as getResponses } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route'
import { GET as listFiles } from '@/app/api/files/route'
import { GET as searchFiles } from '@/app/api/files/search/route'
import { GET as getFile } from '@/app/api/files/[id]/route'
import { GET as listVersions } from '@/app/api/files/[id]/versions/route'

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
const REQUISITION_A = 'a3000000-0000-4000-8000-000000000001'
const QUOTATION_A = 'a4000000-0000-4000-8000-000000000001'
const ESTIMATE_A = 'a5000000-0000-4000-8000-000000000001'
const WORK_ORDER_A = 'a6000000-0000-4000-8000-000000000001'
const INSPECTION_A = 'a7000000-0000-4000-8000-000000000001'
const DAMAGE_MARK = 'a8000000-0000-4000-8000-000000000001'
const RESPONSE = 'a9000000-0000-4000-8000-000000000001'
const TEMPLATE = 'aa000000-0000-4000-8000-000000000001'
const CATEGORY = 'ab000000-0000-4000-8000-000000000001'
const CHECKLIST_ITEM = 'ac000000-0000-4000-8000-000000000001'

const FILE_PURCHASE = 'b1000000-0000-4000-8000-000000000001'
const FILE_ORDER = 'b2000000-0000-4000-8000-000000000001'
const FILE_REQUISITION = 'b3000000-0000-4000-8000-000000000001'
const FILE_QUOTATION = 'b4000000-0000-4000-8000-000000000001'
const FILE_ESTIMATE = 'b5000000-0000-4000-8000-000000000001'
const FILE_PHOTO = 'b6000000-0000-4000-8000-000000000001'
/** A row of the file manager itself: company-only master data. */
const FILE_OWN = 'b7000000-0000-4000-8000-000000000001'

const PHOTO_A = 'c1000000-0000-4000-8000-000000000001'
/** A photo written before the unified files table: no row of its own. */
const PHOTO_LEGACY = 'c1000000-0000-4000-8000-000000000002'
const PHOTO_ON_MARK = 'c1000000-0000-4000-8000-000000000003'
const PHOTO_ON_RESPONSE = 'c1000000-0000-4000-8000-000000000004'

const CDN_PURCHASE = 'https://cdn.example.com/list-test/ab/purchase.png'
const CDN_ORDER = 'https://cdn.example.com/list-test/ab/order.png'
const CDN_REQUISITION = 'https://cdn.example.com/list-test/ab/requisition.png'
const CDN_QUOTATION = 'https://cdn.example.com/list-test/ab/quotation.png'
const CDN_ESTIMATE = 'https://cdn.example.com/list-test/ab/estimate.png'
const CDN_PHOTO = 'https://cdn.example.com/list-test/ab/photo.png'
const CDN_OWN = 'https://cdn.example.com/list-test/ab/own.png'
const CDN_LEGACY = 'https://cdn.example.com/list-test/ab/legacy.png'
const CDN_MARK = 'https://cdn.example.com/list-test/ab/mark.png'
const CDN_RESPONSE = 'https://cdn.example.com/list-test/ab/response.png'

/** What the copy script writes: the private copy of the object of a row. */
const PRIVATE_PURCHASE = '/storage/private/list-test/ab/purchase.png'
const PRIVATE_LEGACY = '/storage/private/list-test/ab/legacy.png'

/** The eight bytes of the signature of a PNG. */
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@list.test`,
      name: `User ${userId}`,
      role: userId === OWNER_ID ? 'owner' : 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'list-test',
      tenantName: 'List Test',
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

function makeUploadReq(url: string): NextRequest {
  const form = new FormData()
  form.append('file', new File([PNG_BYTES], 'photo.png', { type: 'image/png' }))
  return new NextRequest(url, { method: 'POST', body: form })
}

/** Every string of an answer, with the path that reaches it. */
function collectStrings(value: unknown, path = '$', out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof value === 'string') {
    out.push([path, value])
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => collectStrings(item, `${path}[${index}]`, out))
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      collectStrings(child, `${path}.${key}`, out)
    }
  }
  return out
}

/**
 * No VALUE of the answer, at any depth, is the URL of an object.
 *
 * The check reads the values and not the names of the keys: a URL answered
 * under another key, inside a nested object or inside a list of lists fails
 * here, and so does a URL that a regex anchored on `key=value` would miss.
 */
function expectNoObjectUrl(answer: unknown) {
  // A CDN url, a legacy `/uploads/` path and a `/storage/private/` path are all
  // the url of an object: a relative storage path is answered just as easily
  // as an absolute one, and the client renders it as a link (review round 2,
  // finding 8).
  const urls = collectStrings(answer).filter(
    ([, value]) =>
      /^(https?:)?\/\//i.test(value) ||
      /^\/(uploads|storage\/private)\//.test(value) ||
      /^private\//.test(value)
  )
  expect(urls).toEqual([])
}

/** No value of the answer, at any depth, is a key of the private storage. */
function expectNoPrivateStoragePath(answer: unknown) {
  const paths = collectStrings(answer).filter(
    ([, value]) => /^\/storage\/private\//.test(value) || /^private\//.test(value)
  )
  expect(paths).toEqual([])
}

/** Every row of a list carries the route that streams the object. */
function expectContentRows(rows: unknown) {
  expect(Array.isArray(rows)).toBe(true)
  const list = rows as Array<Record<string, unknown>>
  expect(list.length).toBeGreaterThan(0)
  for (const row of list) {
    expect(typeof row.contentUrl).toBe('string')
    expect(row.contentUrl).toMatch(/^\/api\/attachments\/[0-9a-fA-F-]{36}$/)
  }
}

describe('Station 1.9c.iv: the answers that carry an attachment never hand out the URL of the object (PGlite)', () => {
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
        name: 'List Co',
        slug: 'list-test',
        email: 'owner@list.test',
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
          email: 'owner@list.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@list.test',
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
        name: 'List Supplier',
      })
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        make: 'Toyota',
        model: 'Corolla',
        licensePlate: 'LIST-1',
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
      await tx.insert(schema.purchaseRequisitions).values({
        id: REQUISITION_A,
        tenantId: TENANT_ID,
        requisitionNo: 'PR-000001',
        status: 'draft',
      })
      await tx.insert(schema.supplierQuotations).values({
        id: QUOTATION_A,
        tenantId: TENANT_ID,
        quotationNo: 'SQ-000001',
        supplierId: SUPPLIER_ID,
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
      await tx.insert(schema.inspectionDamageMarks).values({
        id: DAMAGE_MARK,
        tenantId: TENANT_ID,
        inspectionId: INSPECTION_A,
        positionX: '10',
        positionY: '20',
        damageType: 'scratch',
        severity: 'minor',
        isPreExisting: false,
      })
      await tx.insert(schema.inspectionTemplates).values({
        id: TEMPLATE,
        tenantId: TENANT_ID,
        name: 'Check in',
        inspectionType: 'check_in',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.inspectionCategories).values({
        id: CATEGORY,
        tenantId: TENANT_ID,
        templateId: TEMPLATE,
        name: 'Exterior',
        sortOrder: 0,
      })
      await tx.insert(schema.inspectionChecklistItems).values({
        id: CHECKLIST_ITEM,
        tenantId: TENANT_ID,
        categoryId: CATEGORY,
        itemName: 'Front bumper',
        sortOrder: 0,
      })
      await tx.insert(schema.inspectionResponses).values({
        id: RESPONSE,
        tenantId: TENANT_ID,
        inspectionId: INSPECTION_A,
        checklistItemId: CHECKLIST_ITEM,
        response: 'ok',
      })

      // The attachments, with the public URL of the object in the row: no
      // answer may carry it.
      await tx.insert(schema.files).values([
        {
          id: FILE_PURCHASE,
          tenantId: TENANT_ID,
          fileName: 'purchase.png',
          fileUrl: CDN_PURCHASE,
          fileSize: 1024,
          fileType: 'image/png',
          isPrivate: false,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
        {
          id: FILE_ORDER,
          tenantId: TENANT_ID,
          fileName: 'order.png',
          fileUrl: CDN_ORDER,
          fileSize: 1024,
          fileType: 'image/png',
          isPrivate: false,
          attachedToType: 'purchase-order',
          attachedToId: ORDER_A,
          branchId: BRANCH_A,
        },
        {
          id: FILE_REQUISITION,
          tenantId: TENANT_ID,
          fileName: 'requisition.png',
          fileUrl: CDN_REQUISITION,
          fileSize: 1024,
          fileType: 'image/png',
          isPrivate: false,
          attachedToType: 'purchase-requisition',
          attachedToId: REQUISITION_A,
          branchId: null,
        },
        {
          id: FILE_QUOTATION,
          tenantId: TENANT_ID,
          fileName: 'quotation.png',
          fileUrl: CDN_QUOTATION,
          fileSize: 1024,
          fileType: 'image/png',
          isPrivate: false,
          attachedToType: 'supplier-quotation',
          attachedToId: QUOTATION_A,
          branchId: null,
        },
        {
          id: FILE_ESTIMATE,
          tenantId: TENANT_ID,
          fileName: 'estimate.png',
          fileUrl: CDN_ESTIMATE,
          fileSize: 1024,
          fileType: 'image/png',
          isPrivate: false,
          attachedToType: 'estimate',
          attachedToId: ESTIMATE_A,
          branchId: BRANCH_A,
        },
        {
          id: FILE_PHOTO,
          tenantId: TENANT_ID,
          fileName: 'photo.png',
          fileUrl: CDN_PHOTO,
          fileSize: 1024,
          fileType: 'image/png',
          isPrivate: false,
          attachedToType: 'inspection',
          attachedToId: INSPECTION_A,
          branchId: BRANCH_A,
        },
        {
          id: FILE_OWN,
          tenantId: TENANT_ID,
          fileName: 'own.png',
          fileUrl: CDN_OWN,
          fileSize: 1024,
          fileType: 'image/png',
          isPrivate: false,
          attachedToType: null,
          attachedToId: null,
          branchId: null,
        },
      ])

      await tx.insert(schema.inspectionPhotos).values([
        {
          id: PHOTO_A,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          photoUrl: CDN_PHOTO,
          fileId: FILE_PHOTO,
        },
        {
          id: PHOTO_LEGACY,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          photoUrl: CDN_LEGACY,
          fileId: null,
        },
        {
          id: PHOTO_ON_MARK,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          damageMarkId: DAMAGE_MARK,
          photoUrl: CDN_MARK,
          fileId: null,
        },
        {
          id: PHOTO_ON_RESPONSE,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          responseId: RESPONSE,
          photoUrl: CDN_RESPONSE,
          fileId: null,
        },
      ])

      // A saved version of an attachment of a branch document: the list of the
      // versions is a list of the file manager.
      await tx.insert(schema.fileVersions).values({
        tenantId: TENANT_ID,
        fileId: FILE_PURCHASE,
        versionNumber: 1,
        fileUrl: CDN_PURCHASE,
        fileSize: 1024,
        contentHash: 'a'.repeat(64),
        uploadedBy: OWNER_ID,
      })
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
    process.env.ATTACHMENTS_PRIVATE = 'true'
    jest.clearAllMocks()
    actAs(SCOPED_A_USER_ID)
  })

  /**
   * The state the copy script leaves: the row keeps the public original and
   * carries the private copy of the object in its own column.
   *
   * The columns are written with SQL so this file reads the same way on every
   * commit it is proved against.
   */
  async function writePrivateCopies(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.execute(
        sql`UPDATE files SET private_file_url = ${PRIVATE_PURCHASE} WHERE id = ${FILE_PURCHASE}`
      )
      await tx.execute(
        sql`UPDATE inspection_photos SET private_photo_url = ${PRIVATE_LEGACY} WHERE id = ${PHOTO_LEGACY}`
      )
    })
  }

  it('flags a relative storage path as well as a CDN url', () => {
    // A relative path of the storage is the url of an object too: the client
    // renders it as a link, and nobody guards it (review round 2, finding 8).
    expect(() => expectNoObjectUrl({ filePath: '/storage/private/acme/ab/x.png' })).toThrow()
    expect(() => expectNoObjectUrl({ filePath: '/uploads/acme/ab/x.png' })).toThrow()
    expect(() => expectNoObjectUrl({ filePath: 'private/acme/ab/x.png' })).toThrow()
    // The protected route is not a path of the storage.
    expect(() => expectNoObjectUrl({ contentUrl: '/api/attachments/1' })).not.toThrow()
  })

  it('no value of the lists of the six families is the URL of an object', async () => {
    const purchase = await getPurchaseAttachments(
      makeReq(`http://localhost/api/purchases/${PURCHASE_A}/attachments`),
      { params: Promise.resolve({ id: PURCHASE_A }) }
    )
    expect(purchase.status).toBe(200)
    const purchaseRows = await purchase.json()
    expectNoObjectUrl(purchaseRows)
    expectContentRows(purchaseRows)
    expect(purchaseRows[0].contentUrl).toBe(`/api/attachments/${FILE_PURCHASE}`)

    const order = await getOrderAttachments(
      makeReq(`http://localhost/api/purchase-orders/${ORDER_A}/attachments`),
      { params: Promise.resolve({ id: ORDER_A }) }
    )
    expect(order.status).toBe(200)
    const orderRows = await order.json()
    expectNoObjectUrl(orderRows)
    expectContentRows(orderRows)

    const estimate = await getEstimateAttachments(
      makeReq(`http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments`),
      { params: Promise.resolve({ id: ESTIMATE_A }) }
    )
    expect(estimate.status).toBe(200)
    const estimateRows = await estimate.json()
    expectNoObjectUrl(estimateRows)
    expectContentRows(estimateRows)

    // The company-only families answer the company person.
    actAs(OWNER_ID)

    const requisition = await getRequisitionAttachments(
      makeReq(`http://localhost/api/purchase-requisitions/${REQUISITION_A}/attachments`),
      { params: Promise.resolve({ id: REQUISITION_A }) }
    )
    expect(requisition.status).toBe(200)
    const requisitionRows = await requisition.json()
    expectNoObjectUrl(requisitionRows)
    expectContentRows(requisitionRows)

    const quotation = await getQuotationAttachments(
      makeReq(`http://localhost/api/supplier-quotations/${QUOTATION_A}/attachments`),
      { params: Promise.resolve({ id: QUOTATION_A }) }
    )
    expect(quotation.status).toBe(200)
    const quotationRows = await quotation.json()
    expectNoObjectUrl(quotationRows)
    expectContentRows(quotationRows)
  })

  it('no value of the browse answer of the estimates is the URL of an object', async () => {
    const res = await browseEstimateAttachments(
      makeReq('http://localhost/api/insurance-estimates/attachments/browse')
    )
    expect(res.status).toBe(200)
    const groups = (await res.json()) as Array<{ attachments: unknown }>
    expect(groups.length).toBeGreaterThan(0)
    expectNoObjectUrl(groups)
    for (const group of groups) expectContentRows(group.attachments)
  })

  it('no value of the answers of an inspection is the URL of an object', async () => {
    const list = await getInspections(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections`),
      { params: Promise.resolve({ id: WORK_ORDER_A }) }
    )
    expect(list.status).toBe(200)
    const inspections = await list.json()
    expectNoObjectUrl(inspections)
    expectContentRows((inspections as Array<{ photos: unknown }>)[0].photos)

    const detail = await getInspection(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(detail.status).toBe(200)
    const answer = (await detail.json()) as { photos: unknown }
    expectNoObjectUrl(answer)
    expectContentRows(answer.photos)

    const marks = await getDamageMarks(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/damage-marks`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(marks.status).toBe(200)
    const markRows = (await marks.json()) as Array<{ photos: unknown }>
    expectNoObjectUrl(markRows)
    for (const mark of markRows) expectContentRows(mark.photos)

    const responses = await getResponses(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/responses`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(responses.status).toBe(200)
    const responseRows = (await responses.json()) as Array<{ photos: unknown }>
    expectNoObjectUrl(responseRows)
    for (const response of responseRows) expectContentRows(response.photos)

    const photos = await getInspectionPhotos(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(photos.status).toBe(200)
    const photoRows = await photos.json()
    expectNoObjectUrl(photoRows)
    expectContentRows(photoRows)
  })

  it('the answer of an update of an inspection carries no url of an object', async () => {
    const res = await updateInspection(
      new NextRequest(
        `http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notes: 'checked' }),
        }
      ),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const answer = (await res.json()) as { photos: unknown }
    expectNoObjectUrl(answer)
    expectContentRows(answer.photos)
  })

  it('a photo without a row of the files table is answered through the protected route', async () => {
    const res = await getInspectionPhotos(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const rows = (await res.json()) as Array<Record<string, unknown>>

    const legacy = rows.find((row) => row.id === PHOTO_LEGACY)
    expect(legacy).toBeDefined()
    // The id of the photo, not the id of a files row, and no CDN URL.
    expect(legacy!.contentUrl).toBe(`/api/attachments/${PHOTO_LEGACY}`)
    expectNoObjectUrl(legacy)

    const backed = rows.find((row) => row.id === PHOTO_A)
    expect(backed!.contentUrl).toBe(`/api/attachments/${FILE_PHOTO}`)
  })

  it('no value of the answers of the file manager is the URL of an object of a branch document', async () => {
    actAs(OWNER_ID)

    const list = await listFiles(makeReq('http://localhost/api/files?search=purchase&all=true'))
    expect(list.status).toBe(200)
    const rows = (await list.json()) as Array<Record<string, unknown>>
    const branchRow = rows.find((row) => row.id === FILE_PURCHASE)
    expect(branchRow).toBeDefined()
    expect(branchRow!.contentUrl).toBe(`/api/attachments/${FILE_PURCHASE}`)
    expectNoObjectUrl(branchRow)

    const search = await searchFiles(makeReq('http://localhost/api/files/search?q=purchase'))
    expect(search.status).toBe(200)
    const searchBody = (await search.json()) as { data: Array<Record<string, unknown>> }
    const searchRow = searchBody.data.find((row) => row.id === FILE_PURCHASE)
    expect(searchRow).toBeDefined()
    expect(searchRow!.contentUrl).toBe(`/api/attachments/${FILE_PURCHASE}`)
    expectNoObjectUrl(searchRow)

    const detail = await getFile(makeReq(`http://localhost/api/files/${FILE_PURCHASE}`), {
      params: Promise.resolve({ id: FILE_PURCHASE }),
    })
    expect(detail.status).toBe(200)
    const detailRow = (await detail.json()) as Record<string, unknown>
    expect(detailRow.contentUrl).toBe(`/api/attachments/${FILE_PURCHASE}`)
    expectNoObjectUrl(detailRow)
  })

  it('no value of the versions of an attachment of a branch document is the URL of an object', async () => {
    // The versions of a file are a list of the file manager: the stored url of
    // a version of a branch document used to leave the server with the answer.
    actAs(OWNER_ID)
    const res = await listVersions(makeReq(`http://localhost/api/files/${FILE_PURCHASE}/versions`), {
      params: Promise.resolve({ id: FILE_PURCHASE }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { versions: Array<Record<string, unknown>> }
    expect(body.versions.length).toBeGreaterThan(0)
    expectNoObjectUrl(body)
  })

  it('no answer carries the private copy of the object while the private mode is on', async () => {
    // Review round 3, finding 1: a row the copy script copied carries the
    // private object in its own column, and the serializers answered it
    // through `...rest` beside `contentUrl`.
    await writePrivateCopies()

    actAs(OWNER_ID)
    const detail = await getFile(makeReq(`http://localhost/api/files/${FILE_PURCHASE}`), {
      params: Promise.resolve({ id: FILE_PURCHASE }),
    })
    expect(detail.status).toBe(200)
    const detailRow = (await detail.json()) as Record<string, unknown>
    expect(detailRow.privateFileUrl).toBeUndefined()
    expectNoObjectUrl(detailRow)

    const photos = await getInspectionPhotos(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(photos.status).toBe(200)
    const photoRows = (await photos.json()) as Array<Record<string, unknown>>
    const legacy = photoRows.find((row) => row.id === PHOTO_LEGACY)
    expect(legacy).toBeDefined()
    expect(legacy!.privatePhotoUrl).toBeUndefined()
    expectNoObjectUrl(photoRows)
  })

  it('no answer carries the private copy of the object while the private mode is off', async () => {
    // The rollback answers the url the client rendered before the station and
    // nothing else: the private copy is a key of the storage of the server.
    delete process.env.ATTACHMENTS_PRIVATE
    await writePrivateCopies()

    actAs(OWNER_ID)
    const detail = await getFile(makeReq(`http://localhost/api/files/${FILE_PURCHASE}`), {
      params: Promise.resolve({ id: FILE_PURCHASE }),
    })
    expect(detail.status).toBe(200)
    const detailRow = (await detail.json()) as Record<string, unknown>
    // The rollback answers the url the client rendered before the station.
    expect(detailRow.fileUrl).toBe(CDN_PURCHASE)
    expect(detailRow.privateFileUrl).toBeUndefined()
    expectNoPrivateStoragePath(detailRow)

    const photos = await getInspectionPhotos(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(photos.status).toBe(200)
    const photoRows = (await photos.json()) as Array<Record<string, unknown>>
    const legacy = photoRows.find((row) => row.id === PHOTO_LEGACY)
    expect(legacy).toBeDefined()
    expect(legacy!.photoUrl).toBe(CDN_LEGACY)
    expect(legacy!.privatePhotoUrl).toBeUndefined()
    expectNoPrivateStoragePath(photoRows)
  })

  it('the answer of an upload carries contentUrl and no URL of an object', async () => {
    const purchase = await postPurchaseAttachments(
      makeUploadReq(`http://localhost/api/purchases/${PURCHASE_A}/attachments`),
      { params: Promise.resolve({ id: PURCHASE_A }) }
    )
    expect(purchase.status).toBe(200)
    const purchaseRow = (await purchase.json()) as Record<string, unknown>
    expect(purchaseRow.contentUrl).toBe(`/api/attachments/${purchaseRow.id}`)
    expectNoObjectUrl(purchaseRow)

    const order = await postOrderAttachments(
      makeUploadReq(`http://localhost/api/purchase-orders/${ORDER_A}/attachments`),
      { params: Promise.resolve({ id: ORDER_A }) }
    )
    expect(order.status).toBe(200)
    expectNoObjectUrl(await order.json())

    const estimate = await postEstimateAttachments(
      makeUploadReq(`http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments`),
      { params: Promise.resolve({ id: ESTIMATE_A }) }
    )
    expect(estimate.status).toBe(200)
    expectNoObjectUrl(await estimate.json())

    const photo = await postInspectionPhotos(
      makeUploadReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(photo.status).toBe(200)
    expectNoObjectUrl(await photo.json())

    actAs(OWNER_ID)

    const requisition = await postRequisitionAttachments(
      makeUploadReq(`http://localhost/api/purchase-requisitions/${REQUISITION_A}/attachments`),
      { params: Promise.resolve({ id: REQUISITION_A }) }
    )
    expect(requisition.status).toBe(200)
    expectNoObjectUrl(await requisition.json())

    const quotation = await postQuotationAttachments(
      makeUploadReq(`http://localhost/api/supplier-quotations/${QUOTATION_A}/attachments`),
      { params: Promise.resolve({ id: QUOTATION_A }) }
    )
    expect(quotation.status).toBe(200)
    expectNoObjectUrl(await quotation.json())
  })

  it('while the private mode is off, the answers carry the legacy field again', async () => {
    // The rollback of section 2.6: the client renders the path it rendered
    // before the station.
    delete process.env.ATTACHMENTS_PRIVATE

    const purchase = await getPurchaseAttachments(
      makeReq(`http://localhost/api/purchases/${PURCHASE_A}/attachments`),
      { params: Promise.resolve({ id: PURCHASE_A }) }
    )
    expect(purchase.status).toBe(200)
    const purchaseRows = (await purchase.json()) as Array<Record<string, unknown>>
    const seeded = purchaseRows.find((row) => row.id === FILE_PURCHASE)
    expect(seeded).toBeDefined()
    expect(seeded!.filePath).toBe(CDN_PURCHASE)
    expect(seeded!.contentUrl).toBeUndefined()

    const photos = await getInspectionPhotos(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(photos.status).toBe(200)
    const photoRows = (await photos.json()) as Array<Record<string, unknown>>
    const legacy = photoRows.find((row) => row.id === PHOTO_LEGACY)
    expect(legacy!.photoUrl).toBe(CDN_LEGACY)
    expect(legacy!.contentUrl).toBeUndefined()

    actAs(OWNER_ID)
    const detail = await getFile(makeReq(`http://localhost/api/files/${FILE_PURCHASE}`), {
      params: Promise.resolve({ id: FILE_PURCHASE }),
    })
    expect(detail.status).toBe(200)
    const detailRow = (await detail.json()) as Record<string, unknown>
    expect(detailRow.fileUrl).toBe(CDN_PURCHASE)
    expect(detailRow.contentUrl).toBeUndefined()
  })
})
