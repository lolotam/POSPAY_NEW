/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 2, finding 3): a linked attachment must never
 * become readable by a branch the source was not in.
 *
 * The link route refuses a source of another branch at request time, but the
 * stock location of the estimate may move afterwards (station 1.7). Before this
 * fix the read followed the CURRENT stock location of the estimate, so the
 * people of the branch the estimate arrived in read the content of a document
 * of the branch the source stayed in.
 *
 * A linked row is marked with `linked_from_file_id`: it keeps the branch stamp
 * of its source, the move re-stamps only the rows that were uploaded directly
 * on the estimate, and the read of a linked row checks its own stamp.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'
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
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'
import { POST as linkAttachments } from '@/app/api/insurance-estimates/[id]/attachments/link/route'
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
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'

const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'
const ESTIMATE_A = 'a5000000-0000-4000-8000-000000000001'

const FILE_SOURCE = 'b1000000-0000-4000-8000-000000000001'
const FILE_ESTIMATE = 'b2000000-0000-4000-8000-000000000001'
/** What the copy script leaves: the public original AND the private copy. */
const FILE_SOURCE_COPIED = 'b3000000-0000-4000-8000-000000000001'

const PUBLIC_COPIED = 'https://cdn.example.com/link-move-test/ab/copied.png'
const PRIVATE_COPIED = '/storage/private/link-move-test/ab/copied.png'

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@linkmove.test`,
      name: `User ${userId}`,
      role: userId === OWNER_ID ? 'owner' : 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'link-move-test',
      tenantName: 'Link Move Test',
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

function makeJsonReq(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function readObject(fileId: string): Promise<Response> {
  return getAttachment(makeReq(`http://localhost/api/attachments/${fileId}`), {
    params: Promise.resolve({ fileId }),
  })
}

describe('Station 1.9c.iv: a linked attachment after the stock location moved (PGlite)', () => {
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
        name: 'Link Move Co',
        slug: 'link-move-test',
        email: 'owner@linkmove.test',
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
          email: 'owner@linkmove.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SCOPED_A_USER_ID,
          tenantId: TENANT_ID,
          email: 'a@linkmove.test',
          passwordHash: 'h',
          fullName: 'Mgr A',
          role: 'manager',
          accessMode: 'scoped',
          isActive: true,
        },
        {
          id: SCOPED_B_USER_ID,
          tenantId: TENANT_ID,
          email: 'b@linkmove.test',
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
      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Link Move Supplier',
      })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_A,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-000001',
        supplierId: SUPPLIER_ID,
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
      await tx.insert(schema.files).values([
        {
          // The source: an attachment of a purchase of branch A.
          id: FILE_SOURCE,
          tenantId: TENANT_ID,
          fileName: 'source.png',
          fileUrl: '/storage/private/link-move-test/ab/source.png',
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'a'.repeat(64),
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
        {
          // An attachment of a purchase of branch A the copy script copied:
          // the public original is purged after the grace period, and the
          // private copy is what the reads serve afterwards.
          id: FILE_SOURCE_COPIED,
          tenantId: TENANT_ID,
          fileName: 'copied.png',
          fileUrl: PUBLIC_COPIED,
          privateFileUrl: PRIVATE_COPIED,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'c'.repeat(64),
          isPrivate: true,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
        {
          // Uploaded directly on the estimate: it follows the estimate.
          id: FILE_ESTIMATE,
          tenantId: TENANT_ID,
          fileName: 'estimate.png',
          fileUrl: '/storage/private/link-move-test/ab/estimate.png',
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          isPrivate: true,
          attachedToType: 'estimate',
          attachedToId: ESTIMATE_A,
          branchId: BRANCH_A,
        },
      ])
    })

    mockObjectStore.set('private/link-move-test/ab/source.png', {
      buffer: Buffer.from('bytes-source'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/link-move-test/ab/estimate.png', {
      buffer: Buffer.from('bytes-estimate'),
      contentType: 'image/png',
    })
    mockObjectStore.set('link-move-test/ab/copied.png', {
      buffer: Buffer.from('bytes-public-original'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/link-move-test/ab/copied.png', {
      buffer: Buffer.from('bytes-private-copy'),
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
    actAs(SCOPED_A_USER_ID)
  })

  it('links the source while the estimate is in branch A and marks the copy', async () => {
    actAs(OWNER_ID)
    const res = await linkAttachments(
      makeJsonReq(
        `http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments/link`,
        'POST',
        { attachmentIds: [FILE_SOURCE] }
      ),
      { params: Promise.resolve({ id: ESTIMATE_A }) }
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ linked: 1 })

    const [linked] = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.files)
        .where(eq(schema.files.linkedFromFileId, FILE_SOURCE))
    )
    expect(linked).toBeDefined()
    expect(linked.branchId).toBe(BRANCH_A)
    expect(linked.attachedToType).toBe('estimate')
  })

  it('a link carries the private copy of its source and reads it after the public original is gone', async () => {
    // Review round 3, finding 6: the purge removes the public original after
    // the grace period. The source then reads its private copy; a link that
    // kept only the public url of the source pointed at an object that no
    // longer exists and was a broken attachment.
    actAs(OWNER_ID)
    const res = await linkAttachments(
      makeJsonReq(
        `http://localhost/api/insurance-estimates/${ESTIMATE_A}/attachments/link`,
        'POST',
        { attachmentIds: [FILE_SOURCE_COPIED] }
      ),
      { params: Promise.resolve({ id: ESTIMATE_A }) }
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ linked: 1 })

    const [linked] = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.files)
        .where(eq(schema.files.linkedFromFileId, FILE_SOURCE_COPIED))
    )
    expect(linked).toBeDefined()

    // The public original is gone; the link reads the object the source reads.
    mockObjectStore.delete('link-move-test/ab/copied.png')

    actAs(SCOPED_A_USER_ID)
    const read = await readObject(linked.id)
    expect(read.status).toBe(200)
    expect(Buffer.from(await read.arrayBuffer()).toString()).toBe('bytes-private-copy')
  })

  it('after the stock location moved to branch B, B cannot read the linked content and A still can', async () => {
    actAs(OWNER_ID)
    const moved = await moveAssignments(
      makeJsonReq(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
        warehouseIds: [WH_A],
      }),
      { params: Promise.resolve({ id: BRANCH_B }) }
    )
    expect(moved.status).toBe(200)

    const [linked] = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.files)
        .where(eq(schema.files.linkedFromFileId, FILE_SOURCE))
    )

    // The people of the branch the estimate arrived in may not read a document
    // of the branch the source stayed in.
    actAs(SCOPED_B_USER_ID)
    const otherBranch = await readObject(linked.id)
    expect(otherBranch.status).toBe(404)
    expect(await otherBranch.json()).toEqual({ error: 'File not found' })

    // The source is in branch A: its copy stays readable by A.
    actAs(SCOPED_A_USER_ID)
    const sourceBranch = await readObject(linked.id)
    expect(sourceBranch.status).toBe(200)
    expect(Buffer.from(await sourceBranch.arrayBuffer()).toString()).toBe('bytes-source')

    // The stamp of the linked row was not re-stamped by the move.
    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.files).where(eq(schema.files.id, linked.id))
    )
    expect(row.branchId).toBe(BRANCH_A)
  })

  it('the attachment uploaded on the estimate still follows the estimate', async () => {
    actAs(SCOPED_B_USER_ID)
    const arrived = await readObject(FILE_ESTIMATE)
    expect(arrived.status).toBe(200)
    expect(Buffer.from(await arrived.arrayBuffer()).toString()).toBe('bytes-estimate')

    actAs(SCOPED_A_USER_ID)
    const left = await readObject(FILE_ESTIMATE)
    expect(left.status).toBe(404)
  })

  it('after the source is deleted, the link keeps the scope of the branch the source stayed in', async () => {
    // Review round 3, finding 2: `linked_from_file_id` used to be erased by
    // `ON DELETE SET NULL` when the source was deleted, and the linked row then
    // followed the branch of the estimate: the people of the branch the
    // estimate arrived in could read the content of the branch the source
    // stayed in.
    const [linked] = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.files)
        .where(eq(schema.files.linkedFromFileId, FILE_SOURCE))
    )
    expect(linked).toBeDefined()

    await withoutTenant((tx) => tx.delete(schema.files).where(eq(schema.files.id, FILE_SOURCE)))

    // The people of the branch the estimate arrived in still cannot read it.
    actAs(SCOPED_B_USER_ID)
    const refused = await readObject(linked.id)
    expect(refused.status).toBe(404)
    expect(await refused.json()).toEqual({ error: 'File not found' })

    // The branch of the source still can.
    actAs(SCOPED_A_USER_ID)
    const allowed = await readObject(linked.id)
    expect(allowed.status).toBe(200)
    expect(Buffer.from(await allowed.arrayBuffer()).toString()).toBe('bytes-source')

    // The mark of the link and the scope of its source are durable.
    const marks = await withoutTenant((tx) =>
      tx.execute(
        sql`SELECT linked_from_file_id, link_source_branch_id FROM files WHERE id = ${linked.id}`
      )
    )
    const row = (marks as unknown as { rows: Array<Record<string, unknown>> }).rows[0]
    expect(row.linked_from_file_id).toBe(FILE_SOURCE)
    expect(row.link_source_branch_id).toBe(BRANCH_A)
  })
})
