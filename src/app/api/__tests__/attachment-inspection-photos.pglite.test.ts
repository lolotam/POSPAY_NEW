/** @jest-environment node */

/**
 * Station 1.9c.iv (R-A7, review round 1 finding 1): every answer of an
 * inspection goes through the one serializer.
 *
 * The list, the detail, the damage marks, the responses and the photos of an
 * inspection answer `contentUrl` and never the URL of the object. A photo
 * written before the unified `files` table has no row of its own: it is
 * served through the protected route by the id of the photo, behind the
 * session and the branch check.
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
import { GET as getInspections } from '@/app/api/work-orders/[id]/inspections/route'
import { GET as getInspection } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import { GET as getDamageMarks } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route'
import { GET as getResponses } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route'
import { GET as getPhotos } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SCOPED_A_USER_ID = '22222222-2222-4222-8222-222222222222'
const SCOPED_B_USER_ID = '22222222-2222-4222-8222-222222222223'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const VEHICLE_ID = '77777777-7777-4777-8777-777777777771'

const WORK_ORDER_A = 'a6000000-0000-4000-8000-000000000001'
const INSPECTION_A = 'a7000000-0000-4000-8000-000000000001'
const DAMAGE_MARK = 'a8000000-0000-4000-8000-000000000001'
const RESPONSE = 'a9000000-0000-4000-8000-000000000001'
const TEMPLATE = 'aa000000-0000-4000-8000-000000000001'
const CATEGORY = 'ab000000-0000-4000-8000-000000000001'
const CHECKLIST_ITEM = 'ac000000-0000-4000-8000-000000000001'

const FILE_PHOTO = 'b6000000-0000-4000-8000-000000000001'
const PHOTO_WITH_FILE = 'c1000000-0000-4000-8000-000000000001'
const PHOTO_LEGACY = 'c1000000-0000-4000-8000-000000000002'
const PHOTO_ON_MARK = 'c1000000-0000-4000-8000-000000000003'
const PHOTO_ON_RESPONSE = 'c1000000-0000-4000-8000-000000000004'

const CDN = 'https://cdn.example.com/insp-test/ab/photo.png'
const LEGACY_URL = 'https://cdn.example.com/insp-test/ab/legacy.png'
const MARK_URL = 'https://cdn.example.com/insp-test/ab/mark.png'
const RESPONSE_URL = 'https://cdn.example.com/insp-test/ab/response.png'

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@insp.test`,
      name: `User ${userId}`,
      role: 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'insp-test',
      tenantName: 'Insp Test',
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

/** Every key of an answer, with the path that reaches it. */
function collectKeys(value: unknown, path = '$', out: Array<[string, string]> = []): Array<[string, string]> {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectKeys(item, `${path}[${index}]`, out))
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out.push([`${path}.${key}`, key])
      collectKeys(child, `${path}.${key}`, out)
    }
  }
  return out
}

/** The answer of an inspection carries no URL of an object and no photoUrl. */
function expectNoObjectUrl(answer: unknown) {
  const urls = collectStrings(answer).filter(([, value]) => /^https?:\/\//.test(value))
  expect(urls).toEqual([])

  const photoUrls = collectKeys(answer).filter(([, key]) => key === 'photoUrl')
  expect(photoUrls).toEqual([])
}

describe('Station 1.9c.iv: the answers of an inspection (PGlite)', () => {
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
        name: 'Insp Co',
        slug: 'insp-test',
        email: 'owner@insp.test',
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
      await tx.insert(schema.users).values([
        {
          id: OWNER_ID,
          tenantId: TENANT_ID,
          email: 'owner@insp.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@insp.test',
          passwordHash: 'h',
          fullName: 'Mgr A',
          role: 'manager',
          accessMode: 'scoped',
          isActive: true,
        },
        {
          id: SCOPED_B_USER_ID,
          tenantId: TENANT_ID,
          email: 'b@insp.test',
          passwordHash: 'h',
          fullName: 'Mgr B',
          role: 'manager',
          accessMode: 'scoped',
          isActive: true,
        },
      ])
      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: SCOPED_A_USER_ID, branchId: BRANCH_A, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: SCOPED_B_USER_ID, branchId: BRANCH_B, createdBy: OWNER_ID },
      ])
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        make: 'Toyota',
        model: 'Corolla',
        licensePlate: 'INSP-1',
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
        status: 'draft',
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

      await tx.insert(schema.files).values({
        id: FILE_PHOTO,
        tenantId: TENANT_ID,
        fileName: 'photo.png',
        fileUrl: '/storage/private/insp-test/ab/photo.png',
        fileSize: 1024,
        fileType: 'image/png',
        contentHash: 'a'.repeat(64),
        isPrivate: true,
        attachedToType: 'inspection',
        attachedToId: INSPECTION_A,
        branchId: BRANCH_A,
      })

      await tx.insert(schema.inspectionPhotos).values([
        {
          id: PHOTO_WITH_FILE,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          photoUrl: CDN,
          caption: 'front',
          fileId: FILE_PHOTO,
        },
        // Written before the unified files table: no row of its own.
        {
          id: PHOTO_LEGACY,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          photoUrl: LEGACY_URL,
          caption: 'legacy',
          fileId: null,
        },
        {
          id: PHOTO_ON_MARK,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          damageMarkId: DAMAGE_MARK,
          photoUrl: MARK_URL,
          caption: 'on mark',
          fileId: null,
        },
        {
          id: PHOTO_ON_RESPONSE,
          tenantId: TENANT_ID,
          inspectionId: INSPECTION_A,
          responseId: RESPONSE,
          photoUrl: RESPONSE_URL,
          caption: 'on response',
          fileId: null,
        },
      ])
    })

    mockObjectStore.set('private/insp-test/ab/photo.png', {
      buffer: Buffer.from('bytes-file'),
      contentType: 'image/png',
    })
    mockObjectStore.set('insp-test/ab/legacy.png', {
      buffer: Buffer.from('bytes-legacy'),
      contentType: 'image/png',
    })
    mockObjectStore.set('insp-test/ab/mark.png', {
      buffer: Buffer.from('bytes-mark'),
      contentType: 'image/png',
    })
    mockObjectStore.set('insp-test/ab/response.png', {
      buffer: Buffer.from('bytes-response'),
      contentType: 'image/png',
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

  it('the list of the inspections answers contentUrl and no URL of an object', async () => {
    const res = await getInspections(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections`),
      { params: Promise.resolve({ id: WORK_ORDER_A }) }
    )
    expect(res.status).toBe(200)
    const rows = await res.json()
    expect(rows).toHaveLength(1)
    expectNoObjectUrl(rows)

    const photos = rows[0].photos as Array<Record<string, unknown>>
    expect(photos).toHaveLength(4)
    for (const photo of photos) {
      expect(typeof photo.contentUrl).toBe('string')
    }
    expect(JSON.stringify(rows)).toContain(`/api/attachments/${FILE_PHOTO}`)
    expect(JSON.stringify(rows)).toContain(`/api/attachments/${PHOTO_LEGACY}`)
  })

  it('the detail of an inspection answers contentUrl and no URL of an object', async () => {
    const res = await getInspection(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const answer = await res.json()
    expectNoObjectUrl(answer)
    // The photos of the inspection are serialized; the marks and the responses
    // of this route carry no photo of their own.
    expect(JSON.stringify(answer.photos)).toContain(`/api/attachments/${FILE_PHOTO}`)
    expect(JSON.stringify(answer.photos)).toContain(`/api/attachments/${PHOTO_LEGACY}`)
  })

  it('the damage marks answer contentUrl and no URL of an object', async () => {
    const res = await getDamageMarks(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/damage-marks`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const marks = await res.json()
    expectNoObjectUrl(marks)
    expect(JSON.stringify(marks)).toContain(`/api/attachments/${PHOTO_ON_MARK}`)
  })

  it('the responses answer contentUrl and no URL of an object', async () => {
    const res = await getResponses(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/responses`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const responses = await res.json()
    expectNoObjectUrl(responses)
    expect(JSON.stringify(responses)).toContain(`/api/attachments/${PHOTO_ON_RESPONSE}`)
  })

  it('the photos answer contentUrl and no URL of an object', async () => {
    const res = await getPhotos(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const photos = await res.json()
    expectNoObjectUrl(photos)

    const legacy = photos.find((photo: Record<string, unknown>) => photo.id === PHOTO_LEGACY)
    expect(legacy.contentUrl).toBe(`/api/attachments/${PHOTO_LEGACY}`)
    const backed = photos.find((photo: Record<string, unknown>) => photo.id === PHOTO_WITH_FILE)
    expect(backed.contentUrl).toBe(`/api/attachments/${FILE_PHOTO}`)
  })

  it('serves a photo without a files row through the protected route', async () => {
    const res = await getAttachment(
      makeReq(`http://localhost/api/attachments/${PHOTO_LEGACY}`),
      { params: Promise.resolve({ fileId: PHOTO_LEGACY }) }
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('location')).toBeNull()
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('bytes-legacy')
  })

  it('refuses a photo of another branch with the body of a row that does not exist', async () => {
    actAs(SCOPED_B_USER_ID)

    const legacy = await getAttachment(
      makeReq(`http://localhost/api/attachments/${PHOTO_LEGACY}`),
      { params: Promise.resolve({ fileId: PHOTO_LEGACY }) }
    )
    expect(legacy.status).toBe(404)
    expect(await legacy.json()).toEqual({ error: 'File not found' })
    expect(legacy.headers.get('location')).toBeNull()

    const backed = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_PHOTO}`),
      { params: Promise.resolve({ fileId: FILE_PHOTO }) }
    )
    expect(backed.status).toBe(404)
  })

  it('answers the legacy photoUrl and no contentUrl while the private mode is off', async () => {
    delete process.env.ATTACHMENTS_PRIVATE

    const res = await getPhotos(
      makeReq(`http://localhost/api/work-orders/${WORK_ORDER_A}/inspections/${INSPECTION_A}/photos`),
      { params: Promise.resolve({ id: WORK_ORDER_A, inspectionId: INSPECTION_A }) }
    )
    expect(res.status).toBe(200)
    const photos = await res.json()

    // The rollback of section 2.6: the client renders the path it rendered
    // before the station.
    const legacy = photos.find((photo: Record<string, unknown>) => photo.id === PHOTO_LEGACY)
    expect(legacy.photoUrl).toBe(LEGACY_URL)
    expect(legacy.contentUrl).toBeUndefined()
  })
})
