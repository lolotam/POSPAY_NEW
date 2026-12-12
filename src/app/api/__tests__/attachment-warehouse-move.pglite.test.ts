/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 1, finding 3): the branch of the attachments of
 * an estimate whose stock location moved.
 *
 * An estimate reaches its branch through its stock location, and a stock
 * location may be moved to another branch (station 1.7). The stamp of an
 * attachment is written when the row is written, so after such a move it names
 * the branch the estimate left.
 *
 * Two things keep the access true:
 *
 *   - the resolver reads the branch of an estimate from its CURRENT stock
 *     location and ignores the stamp of the row, so an upload or a link that
 *     raced with the move and stamped the old branch cannot widen the access
 *     of anybody;
 *   - the move re-stamps the rows of the estimates of the moved stock location
 *     in the same transaction, so every other reader of the stamp reads the
 *     truth.
 *
 * The test moves the stock location through the real route
 * PATCH /api/branches/[id]/assignments and checks the access of the people of
 * the two branches before and after the move.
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
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'
import { PATCH as moveAssignments } from '@/app/api/branches/[id]/assignments/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SCOPED_A_USER_ID = '22222222-2222-4222-8222-222222222222'
const SCOPED_B_USER_ID = '22222222-2222-4222-8222-222222222223'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_A = '55555555-5555-4555-8555-555555555551'

const ESTIMATE_A = 'a5000000-0000-4000-8000-000000000001'
const FILE_EST = 'b5000000-0000-4000-8000-000000000001'
/** The row of an upload that raced with the move and stamped the old branch. */
const FILE_RACE = 'b5000000-0000-4000-8000-000000000002'

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@move.test`,
      name: `User ${userId}`,
      role: userId === OWNER_ID ? 'owner' : 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'move-test',
      tenantName: 'Move Test',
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

function makePatchReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function readObject(fileId: string): Promise<Response> {
  return getAttachment(makeReq(`http://localhost/api/attachments/${fileId}`), {
    params: Promise.resolve({ fileId }),
  })
}

describe('Station 1.9c.iv: the branch of the attachments of an estimate that moved (PGlite)', () => {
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
        name: 'Move Co',
        slug: 'move-test',
        email: 'owner@move.test',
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
          email: 'owner@move.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@move.test',
          passwordHash: 'h',
          fullName: 'Mgr A',
          role: 'manager',
          accessMode: 'scoped',
          isActive: true,
        },
        {
          id: SCOPED_B_USER_ID,
          tenantId: TENANT_ID,
          email: 'b@move.test',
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
      await tx.insert(schema.insuranceEstimates).values({
        id: ESTIMATE_A,
        tenantId: TENANT_ID,
        estimateNo: 'EST-000001',
        warehouseId: WH_A,
        status: 'draft',
      })
      await tx.insert(schema.files).values({
        id: FILE_EST,
        tenantId: TENANT_ID,
        fileName: 'estimate.png',
        fileUrl: '/storage/private/move-test/ab/estimate.png',
        fileSize: 1024,
        fileType: 'image/png',
        contentHash: 'e'.repeat(64),
        isPrivate: true,
        attachedToType: 'estimate',
        attachedToId: ESTIMATE_A,
        branchId: BRANCH_A,
      })
    })

    mockObjectStore.set('private/move-test/ab/estimate.png', {
      buffer: Buffer.from('bytes-estimate'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/move-test/ab/race.png', {
      buffer: Buffer.from('bytes-race'),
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

  it('before the move, the people of branch A read the attachment and the people of branch B do not', async () => {
    const inScope = await readObject(FILE_EST)
    expect(inScope.status).toBe(200)
    expect(Buffer.from(await inScope.arrayBuffer()).toString()).toBe('bytes-estimate')

    actAs(SCOPED_B_USER_ID)
    const otherBranch = await readObject(FILE_EST)
    expect(otherBranch.status).toBe(404)
    expect(await otherBranch.json()).toEqual({ error: 'File not found' })
  })

  it('after the move of the stock location, A loses the access and B gains it', async () => {
    actAs(OWNER_ID)
    const moved = await moveAssignments(
      makePatchReq(`http://localhost/api/branches/${BRANCH_B}/assignments`, {
        warehouseIds: [WH_A],
      }),
      { params: Promise.resolve({ id: BRANCH_B }) }
    )
    expect(moved.status).toBe(200)

    // The people of the branch the estimate left lose the object.
    actAs(SCOPED_A_USER_ID)
    const left = await readObject(FILE_EST)
    expect(left.status).toBe(404)
    expect(await left.json()).toEqual({ error: 'File not found' })

    // The people of the branch it moved to read it.
    actAs(SCOPED_B_USER_ID)
    const arrived = await readObject(FILE_EST)
    expect(arrived.status).toBe(200)
    expect(Buffer.from(await arrived.arrayBuffer()).toString()).toBe('bytes-estimate')

    // The stamp of the row follows the move, in the same transaction.
    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.files).where(eq(schema.files.id, FILE_EST))
    )
    expect(row.branchId).toBe(BRANCH_B)
  })

  it('a row that stamped the branch the estimate left follows the current stock location', async () => {
    // An upload that raced with the move: the row is written after it, with
    // the branch the estimate left.
    await withoutTenant(async (tx) => {
      await tx.insert(schema.files).values({
        id: FILE_RACE,
        tenantId: TENANT_ID,
        fileName: 'race.png',
        fileUrl: '/storage/private/move-test/ab/race.png',
        fileSize: 1024,
        fileType: 'image/png',
        contentHash: 'r'.repeat(64),
        isPrivate: true,
        attachedToType: 'estimate',
        attachedToId: ESTIMATE_A,
        branchId: BRANCH_A,
      })
    })

    // The stamp says branch A: the access check does not trust it.
    actAs(SCOPED_A_USER_ID)
    const stale = await readObject(FILE_RACE)
    expect(stale.status).toBe(404)

    actAs(SCOPED_B_USER_ID)
    const current = await readObject(FILE_RACE)
    expect(current.status).toBe(200)
    expect(Buffer.from(await current.arrayBuffer()).toString()).toBe('bytes-race')
  })
})
