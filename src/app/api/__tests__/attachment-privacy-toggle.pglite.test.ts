/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 5, finding 2): the private pointer of a row
 * follows the object the row points at.
 *
 * `POST /api/files/[id]/versions` records the private object of the new
 * version in `private_file_url`. A change of the storage location of the row —
 * the privacy toggle of the file manager — used to move the object and to
 * leave that pointer behind: the protected read kept answering the object of
 * the previous version (or an object that was just deleted), and the next
 * version was stored privately again against the choice of the user.
 *
 * The tests drive the real routes against a real Postgres (PGlite): the
 * version is created, the privacy is toggled, the content is read back through
 * the route the `contentUrl` of the row names, and the next version is
 * created.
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
/** The keys the routes deleted from the bucket. */
const deletedKeys: string[] = []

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
import { PUT as updateFile } from '@/app/api/files/[id]/route'
import { POST as createVersion } from '@/app/api/files/[id]/versions/route'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const FILE_ID = 'b1000000-0000-4000-8000-000000000001'

const CDN_BASE = 'https://cdn.example.com'
/** The object of a row of the file manager that was born private. */
const FIRST_PRIVATE_KEY = 'private/toggle-test/ab/first.png'
const FIRST_PRIVATE_URL = '/storage/private/toggle-test/ab/first.png'
/** The public original and the private copy the copy script wrote. */
const PUBLIC_KEY = 'toggle-test/ab/copied.png'
const PRIVATE_KEY = 'private/toggle-test/ab/copied.png'
const PUBLIC_URL = `${CDN_BASE}/${PUBLIC_KEY}`
const PRIVATE_URL = '/storage/private/toggle-test/ab/copied.png'

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
const FIRST_BYTES = Buffer.concat([PNG_HEAD, Buffer.from('first-version')])
const SECOND_BYTES = Buffer.concat([PNG_HEAD, Buffer.from('second-version')])
const THIRD_BYTES = Buffer.concat([PNG_HEAD, Buffer.from('third-version')])
/** The bytes of a private copy that no longer matches its public original. */
const STALE_COPY_BYTES = Buffer.concat([PNG_HEAD, Buffer.from('stale-private-copy')])

const FORTY_DAYS_AGO = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@toggle.test`,
      name: `User ${userId}`,
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'toggle-test',
      tenantName: 'Toggle Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
}

function makeReq(url: string, method = 'GET'): NextRequest {
  return new NextRequest(url, { method })
}

function makeJsonReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Upload the next version of the row. */
async function uploadVersion(bytes: typeof SECOND_BYTES, name: string): Promise<Response> {
  const form = new FormData()
  form.append('file', new File([bytes], name, { type: 'image/png' }))
  return createVersion(
    new NextRequest(`http://localhost/api/files/${FILE_ID}/versions`, {
      method: 'POST',
      body: form,
    }),
    { params: Promise.resolve({ id: FILE_ID }) }
  )
}

/** Read the object of the row through the route its `contentUrl` names. */
async function readContent(): Promise<Response> {
  return getAttachment(makeReq(`http://localhost/api/attachments/${FILE_ID}`), {
    params: Promise.resolve({ fileId: FILE_ID }),
  })
}

interface FileRow {
  file_url: string
  private_file_url: string | null
  private_copied_at: Date | null
  is_private: boolean
}

async function readRow(): Promise<FileRow> {
  const result = await pglite.query(
    'SELECT file_url, private_file_url, private_copied_at, is_private FROM files WHERE id = $1',
    [FILE_ID]
  )
  return (result.rows as FileRow[])[0]
}

describe('Station 1.9c.iv: the privacy toggle of the file manager (PGlite)', () => {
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
        name: 'Toggle Co',
        slug: 'toggle-test',
        email: 'owner@toggle.test',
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
        email: 'owner@toggle.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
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

  beforeEach(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    delete process.env.ATTACHMENTS_PRIVATE
    jest.clearAllMocks()
    actAs(OWNER_ID)
    mockObjectStore.clear()
    deletedKeys.length = 0
    await pglite.query('DELETE FROM file_versions')
    await pglite.query('DELETE FROM files')
  })

  it('leaves no stale private pointer when a file of the file manager goes public after a new version', async () => {
    // A row of the file manager itself: no branch document, born private.
    await withoutTenant(async (tx) => {
      await tx.insert(schema.files).values({
        id: FILE_ID,
        tenantId: TENANT_ID,
        fileName: 'contract.png',
        fileUrl: FIRST_PRIVATE_URL,
        isPrivate: true,
        attachedToType: null,
        attachedToId: null,
        branchId: null,
        fileSize: FIRST_BYTES.length,
        fileType: 'image/png',
        contentHash: 'a'.repeat(64),
        uploadedBy: OWNER_ID,
      })
    })
    mockObjectStore.set(FIRST_PRIVATE_KEY, { buffer: FIRST_BYTES, contentType: 'image/png' })

    // A new version: the row points at the private object of the new content
    // and records it in `private_file_url`.
    const second = await uploadVersion(SECOND_BYTES, 'v2.png')
    expect(second.status).toBe(200)
    const afterVersion = await readRow()
    expect(afterVersion.private_file_url).toBe(afterVersion.file_url)
    expect(afterVersion.file_url.startsWith('/storage/private/')).toBe(true)

    // The user makes the file public.
    const toggled = await updateFile(
      makeJsonReq(`http://localhost/api/files/${FILE_ID}`, { isPrivate: false }),
      { params: Promise.resolve({ id: FILE_ID }) }
    )
    expect(toggled.status).toBe(200)

    // The private pointer follows the object the row points at now, in the same
    // update as the storage change, and the moment of the previous copy goes
    // with it.
    const row = await readRow()
    expect(row.is_private).toBe(false)
    expect(row.file_url.startsWith(CDN_BASE)).toBe(true)
    expect(row.private_file_url).toBeNull()
    expect(row.private_copied_at).toBeNull()

    // The protected read answers the PUBLIC bytes of the row.
    const read = await readContent()
    expect(read.status).toBe(200)
    expect(Buffer.from(await read.arrayBuffer()).toString()).toBe(SECOND_BYTES.toString())

    // The next version respects the choice of the user: it is stored publicly.
    const third = await uploadVersion(THIRD_BYTES, 'v3.png')
    expect(third.status).toBe(200)
    const next = await readRow()
    expect(next.is_private).toBe(false)
    expect(next.private_file_url).toBeNull()
    expect(next.file_url.startsWith(CDN_BASE)).toBe(true)

    const readNext = await readContent()
    expect(readNext.status).toBe(200)
    expect(Buffer.from(await readNext.arrayBuffer()).toString()).toBe(THIRD_BYTES.toString())
  })

  it('records the new private object when a row that holds a private copy goes private', async () => {
    // The row as the copy script left it: `file_url` keeps the public
    // original for the rollback and `private_file_url` holds the private copy
    // the script verified.
    await withoutTenant(async (tx) => {
      await tx.insert(schema.files).values({
        id: FILE_ID,
        tenantId: TENANT_ID,
        fileName: 'copied.png',
        fileUrl: PUBLIC_URL,
        privateFileUrl: PRIVATE_URL,
        privateCopiedAt: FORTY_DAYS_AGO,
        isPrivate: false,
        attachedToType: null,
        attachedToId: null,
        branchId: null,
        fileSize: FIRST_BYTES.length,
        fileType: 'image/png',
        contentHash: 'b'.repeat(64),
        uploadedBy: OWNER_ID,
      })
    })
    mockObjectStore.set(PUBLIC_KEY, { buffer: FIRST_BYTES, contentType: 'image/png' })
    mockObjectStore.set(PRIVATE_KEY, { buffer: STALE_COPY_BYTES, contentType: 'image/png' })

    const toggled = await updateFile(
      makeJsonReq(`http://localhost/api/files/${FILE_ID}`, { isPrivate: true }),
      { params: Promise.resolve({ id: FILE_ID }) }
    )
    expect(toggled.status).toBe(200)

    // The pointer names the object the row points at now — the one this route
    // stored — and no moment of a copy this route never verified is claimed.
    const row = await readRow()
    expect(row.is_private).toBe(true)
    expect(row.file_url.startsWith('/storage/private/')).toBe(true)
    expect(row.private_file_url).toBe(row.file_url)
    expect(row.private_copied_at).toBeNull()

    const read = await readContent()
    expect(read.status).toBe(200)
    expect(Buffer.from(await read.arrayBuffer()).toString()).toBe(FIRST_BYTES.toString())
  })
})
