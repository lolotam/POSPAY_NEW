/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.5): the scope of the object of an attachment.
 *
 * The route GET /api/attachments/[fileId] streams the object of an attachment
 * (R-A2). The answers are:
 *
 *   - 200 for the attachment of a document of a branch of the scope;
 *   - 404 for the attachment of a document of another branch, with the body of
 *     a row that does not exist (K4: the existence must not leak);
 *   - 403 COMPANY_SCOPE_REQUIRED for a company-only family;
 *   - 200 for the master data every branch shares.
 *
 * No answer carries a `Location` header: the object never leaves the server
 * as a CDN URL.
 *
 * Review round 1, finding 9: a conditional answer is a read that was granted,
 * so the audit log is written before it; the validators of `If-None-Match`
 * follow RFC 9110 (weak comparison, lists, `*`); and a refusal carries the
 * same cache policy as the object.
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
import { logFileAudit } from '@/lib/files/audit'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SCOPED_A_USER_ID = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'

const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'
const PURCHASE_B = 'a1000000-0000-4000-8000-000000000002'

const FILE_A = 'b1000000-0000-4000-8000-000000000001'
const FILE_B = 'b1000000-0000-4000-8000-000000000002'
const FILE_REQUISITION = 'b2000000-0000-4000-8000-000000000001'
const FILE_MASTER = 'b3000000-0000-4000-8000-000000000001'
const FILE_MISSING = 'b9000000-0000-4000-8000-000000000009'

const CONTENT_HASH_A = 'a'.repeat(64)

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@attachments.test`,
      name: `User ${userId}`,
      role: 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'attachments-test',
      tenantName: 'Attachments Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: userId === OWNER_ID,
      mode: userId === OWNER_ID ? ('company' as const) : ('scoped' as const),
    },
  }))
}

function makeReq(url: string, headers?: Record<string, string>): NextRequest {
  return new NextRequest(url, { headers })
}

describe('Station 1.9c.iv: the scope of the object of an attachment (PGlite)', () => {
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
        name: 'Attachments Co',
        slug: 'attachments-test',
        email: 'owner@attachments.test',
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
          email: 'owner@attachments.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@attachments.test',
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
        name: 'Attachments Supplier',
      })
      await tx.insert(schema.purchases).values([
        {
          id: PURCHASE_A,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-000001',
          supplierId: SUPPLIER_ID,
          branchId: BRANCH_A,
          status: 'draft',
        },
        {
          id: PURCHASE_B,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-000002',
          supplierId: SUPPLIER_ID,
          branchId: BRANCH_B,
          status: 'draft',
        },
      ])

      // The attachments, with the branch stamp the migration writes.
      await tx.insert(schema.files).values([
        {
          id: FILE_A,
          tenantId: TENANT_ID,
          fileName: 'purchase-a.png',
          fileUrl: '/storage/private/attachments-test/ab/purchase-a.png',
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: CONTENT_HASH_A,
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
        {
          id: FILE_B,
          tenantId: TENANT_ID,
          fileName: 'purchase-b.png',
          fileUrl: '/storage/private/attachments-test/ab/purchase-b.png',
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_B,
          branchId: BRANCH_B,
        },
        {
          id: FILE_REQUISITION,
          tenantId: TENANT_ID,
          fileName: 'requisition.pdf',
          fileUrl: '/storage/private/attachments-test/ab/requisition.pdf',
          fileSize: 1024,
          fileType: 'application/pdf',
          contentHash: 'c'.repeat(64),
          isPrivate: true,
          attachedToType: 'purchase-requisition',
          attachedToId: null,
          branchId: null,
        },
        {
          id: FILE_MASTER,
          tenantId: TENANT_ID,
          fileName: 'diagram.png',
          fileUrl: '/storage/private/attachments-test/ab/diagram.png',
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'd'.repeat(64),
          isPrivate: true,
          attachedToType: 'vehicle-type',
          attachedToId: null,
          branchId: null,
        },
      ])
    })

    // The objects of the bucket of the test.
    mockObjectStore.set('private/attachments-test/ab/purchase-a.png', {
      buffer: Buffer.from('bytes-a'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/attachments-test/ab/purchase-b.png', {
      buffer: Buffer.from('bytes-b'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/attachments-test/ab/requisition.pdf', {
      buffer: Buffer.from('bytes-r'),
      contentType: 'application/pdf',
    })
    mockObjectStore.set('private/attachments-test/ab/diagram.png', {
      buffer: Buffer.from('bytes-m'),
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
    jest.clearAllMocks()
    actAs(SCOPED_A_USER_ID)
  })

  it('answers 200 with the bytes of an attachment of a document of the scope', async () => {
    const res = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_A}`), {
      params: Promise.resolve({ fileId: FILE_A }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('location')).toBeNull()
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('bytes-a')

    // The download is written to the audit log of the files module.
    expect(logFileAudit).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: FILE_A, action: 'downloaded' })
    )
  })

  it('answers 404 with the body of a row that does not exist for another branch', async () => {
    const res = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_B}`), {
      params: Promise.resolve({ fileId: FILE_B }),
    })

    expect(res.status).toBe(404)
    expect(res.headers.get('location')).toBeNull()
    const body = await res.json()
    expect(body).toEqual({ error: 'File not found' })

    // The body of a random id is the same body.
    const random = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_MISSING}`), {
      params: Promise.resolve({ fileId: FILE_MISSING }),
    })
    expect(random.status).toBe(404)
    expect(await random.json()).toEqual(body)
  })

  it('answers 403 COMPANY_SCOPE_REQUIRED for a company-only family', async () => {
    const res = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_REQUISITION}`),
      { params: Promise.resolve({ fileId: FILE_REQUISITION }) }
    )

    expect(res.status).toBe(403)
    expect(res.headers.get('location')).toBeNull()
    expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
  })

  it('answers 200 for the master data every branch shares', async () => {
    const res = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_MASTER}`), {
      params: Promise.resolve({ fileId: FILE_MASTER }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('bytes-m')
  })

  it('answers 304 when the browser already holds the object', async () => {
    const res = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_A}`, {
        'if-none-match': `"${CONTENT_HASH_A}"`,
      }),
      { params: Promise.resolve({ fileId: FILE_A }) }
    )

    expect(res.status).toBe(304)
    expect(res.headers.get('etag')).toBe(`"${CONTENT_HASH_A}"`)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('location')).toBeNull()
  })

  it('writes the authorized read to the audit log before a conditional answer', async () => {
    const res = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_A}`, {
        'if-none-match': `"${CONTENT_HASH_A}"`,
      }),
      { params: Promise.resolve({ fileId: FILE_A }) }
    )

    expect(res.status).toBe(304)
    // A 304 is a read that was granted: the audit trail may not lose it.
    expect(logFileAudit).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: FILE_A, action: 'downloaded' })
    )
  })

  it('answers 304 for a weak validator, for a list of validators and for the wildcard', async () => {
    // RFC 9110, section 13.1.2: the comparison of If-None-Match is the weak
    // comparison function, and the header may be a list or `*`.
    const weak = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_A}`, {
        'if-none-match': `W/"${CONTENT_HASH_A}"`,
      }),
      { params: Promise.resolve({ fileId: FILE_A }) }
    )
    expect(weak.status).toBe(304)
    expect(weak.headers.get('etag')).toBe(`"${CONTENT_HASH_A}"`)

    const list = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_A}`, {
        'if-none-match': `"other", "${CONTENT_HASH_A}"`,
      }),
      { params: Promise.resolve({ fileId: FILE_A }) }
    )
    expect(list.status).toBe(304)

    const wildcard = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_A}`, { 'if-none-match': '*' }),
      { params: Promise.resolve({ fileId: FILE_A }) }
    )
    expect(wildcard.status).toBe(304)

    // A list that does not hold the object answers the bytes.
    const miss = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_A}`, {
        'if-none-match': '"other", W/"second"',
      }),
      { params: Promise.resolve({ fileId: FILE_A }) }
    )
    expect(miss.status).toBe(200)
    expect(Buffer.from(await miss.arrayBuffer()).toString()).toBe('bytes-a')
  })

  it('keeps the private cache policy on a refusal', async () => {
    const otherBranch = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_B}`), {
      params: Promise.resolve({ fileId: FILE_B }),
    })
    expect(otherBranch.status).toBe(404)
    expect(otherBranch.headers.get('cache-control')).toBe('private, no-store')

    const companyOnly = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_REQUISITION}`),
      { params: Promise.resolve({ fileId: FILE_REQUISITION }) }
    )
    expect(companyOnly.status).toBe(403)
    expect(companyOnly.headers.get('cache-control')).toBe('private, no-store')
  })

  it('leaves the company person unchanged', async () => {
    actAs(OWNER_ID)

    const inScope = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_A}`), {
      params: Promise.resolve({ fileId: FILE_A }),
    })
    expect(inScope.status).toBe(200)

    // The company person reaches the attachment of the other branch.
    const other = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_B}`), {
      params: Promise.resolve({ fileId: FILE_B }),
    })
    expect(other.status).toBe(200)
    expect(other.headers.get('location')).toBeNull()

    // And the company-only family answers the object as well.
    const companyOnly = await getAttachment(
      makeReq(`http://localhost/api/attachments/${FILE_REQUISITION}`),
      { params: Promise.resolve({ fileId: FILE_REQUISITION }) }
    )
    expect(companyOnly.status).toBe(200)
  })
})
