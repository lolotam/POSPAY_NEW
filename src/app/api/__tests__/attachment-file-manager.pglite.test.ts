/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 1, finding 2): the file manager.
 *
 * The rows of a branch document are attachments: the list, the search and the
 * detail answer the route that streams the object and never the URL of the
 * object. The generic routes refuse what they cannot stamp: an upload that
 * claims a branch-parented type, and a change of the privacy of such a row.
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
    deleteFromR2: jest.fn(async () => true),
    existsInR2: jest.fn(async (key: string) => mockObjectStore.has(key)),
    listByPrefix: jest.fn(async () => []),
    deleteManyFromR2: jest.fn(async () => 0),
  }
})

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listFiles, POST as uploadFile } from '@/app/api/files/route'
import { GET as searchFiles } from '@/app/api/files/search/route'
import { GET as getFile, PUT as updateFile } from '@/app/api/files/[id]/route'
import { POST as starFile } from '@/app/api/files/[id]/star/route'
import { GET as listVersions, POST as createVersion } from '@/app/api/files/[id]/versions/route'
import { POST as bulkCopy } from '@/app/api/files/bulk-copy/route'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'

const FILE_BRANCH = 'b1000000-0000-4000-8000-000000000001'
const FILE_OWN = 'b2000000-0000-4000-8000-000000000001'

const CDN = 'https://cdn.example.com/files-test/ab/doc.png'
const THUMB = 'https://cdn.example.com/files-test/ab/doc-thumb.png'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@files.test`,
      name: `User ${userId}`,
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'files-test',
      tenantName: 'Files Test',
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

function makeUploadReq(url: string, attachedToType?: string): NextRequest {
  const form = new FormData()
  form.append('file', new File([PNG_BYTES], 'doc.png', { type: 'image/png' }))
  if (attachedToType) form.append('attachedToType', attachedToType)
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

/** The answer carries no URL of an object and no fileUrl. */
function expectNoObjectUrl(answer: unknown) {
  const urls = collectStrings(answer).filter(([, value]) => /^https?:\/\//.test(value))
  expect(urls).toEqual([])
}

describe('Station 1.9c.iv: the file manager (PGlite)', () => {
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
        name: 'Files Co',
        slug: 'files-test',
        email: 'owner@files.test',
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
        email: 'owner@files.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })
      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Files Supplier',
      })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_A,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-000001',
        supplierId: SUPPLIER_ID,
        branchId: BRANCH_A,
        status: 'draft',
      })
      await tx.insert(schema.files).values([
        {
          id: FILE_BRANCH,
          tenantId: TENANT_ID,
          fileName: 'doc-branch.png',
          fileUrl: CDN,
          thumbnailUrl: THUMB,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'a'.repeat(64),
          isPrivate: false,
          attachedToType: 'purchase',
          attachedToId: PURCHASE_A,
          branchId: BRANCH_A,
        },
        {
          id: FILE_OWN,
          tenantId: TENANT_ID,
          fileName: 'doc-own.png',
          fileUrl: CDN,
          thumbnailUrl: THUMB,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          isPrivate: false,
          attachedToType: null,
          attachedToId: null,
          branchId: null,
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
    process.env.ATTACHMENTS_PRIVATE = 'true'
    jest.clearAllMocks()
    actAs(OWNER_ID)
  })

  it('the list answers contentUrl for a branch row and keeps the rows of the file manager', async () => {
    const res = await listFiles(makeReq('http://localhost/api/files?search=doc&all=true'))
    expect(res.status).toBe(200)
    const rows = (await res.json()) as Array<Record<string, unknown>>

    const branch = rows.find((row) => row.id === FILE_BRANCH)
    const own = rows.find((row) => row.id === FILE_OWN)
    expect(branch).toBeDefined()
    expect(own).toBeDefined()

    expect(branch!.contentUrl).toBe(`/api/attachments/${FILE_BRANCH}`)
    expect(branch!.fileUrl).toBeUndefined()
    expect(branch!.thumbnailUrl).toBeUndefined()

    // The file manager keeps its own rows: they are company-only master data.
    expect(own!.fileUrl).toBe(CDN)
    expect(own!.contentUrl).toBeUndefined()
  })

  it('the search answers contentUrl for a branch row', async () => {
    const res = await searchFiles(makeReq('http://localhost/api/files/search?q=doc'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: Array<Record<string, unknown>> }

    const branch = body.data.find((row) => row.id === FILE_BRANCH)
    expect(branch).toBeDefined()
    expect(branch!.contentUrl).toBe(`/api/attachments/${FILE_BRANCH}`)
    expect(branch!.fileUrl).toBeUndefined()
  })

  it('the detail answers contentUrl for a branch row', async () => {
    const res = await getFile(makeReq(`http://localhost/api/files/${FILE_BRANCH}`), {
      params: Promise.resolve({ id: FILE_BRANCH }),
    })
    expect(res.status).toBe(200)
    const row = (await res.json()) as Record<string, unknown>

    expect(row.contentUrl).toBe(`/api/attachments/${FILE_BRANCH}`)
    expectNoObjectUrl(row)
  })

  it('refuses an upload that claims a branch-parented type', async () => {
    const res = await uploadFile(makeUploadReq('http://localhost/api/files', 'purchase'))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ reason: 'BRANCH_ATTACHMENT_NOT_ALLOWED' })
  })

  it('refuses a change of the privacy of a branch row', async () => {
    const res = await updateFile(
      makeJsonReq(`http://localhost/api/files/${FILE_BRANCH}`, { isPrivate: true }),
      { params: Promise.resolve({ id: FILE_BRANCH }) }
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ reason: 'BRANCH_ATTACHMENT_PRIVACY_LOCKED' })
  })

  it('still renames a branch row', async () => {
    const res = await updateFile(
      makeJsonReq(`http://localhost/api/files/${FILE_BRANCH}`, { fileName: 'renamed.png' }),
      { params: Promise.resolve({ id: FILE_BRANCH }) }
    )
    expect(res.status).toBe(200)
    const row = (await res.json()) as Record<string, unknown>
    expect(row.fileName).toBe('renamed.png')
    expect(row.contentUrl).toBe(`/api/attachments/${FILE_BRANCH}`)
    expectNoObjectUrl(row)
  })

  it('the star answer is bounded and never carries the url of the object', async () => {
    const res = await starFile(makeReq(`http://localhost/api/files/${FILE_BRANCH}`, 'POST'), {
      params: Promise.resolve({ id: FILE_BRANCH }),
    })
    expect(res.status).toBe(200)
    const row = (await res.json()) as Record<string, unknown>

    expect(row.id).toBe(FILE_BRANCH)
    expect(row.isStarred).toBe(true)
    // Only what the toggle changed: the whole row carried the stored url of
    // the object of a branch document.
    expect(Object.keys(row).sort()).toEqual(['fileName', 'id', 'isStarred', 'updatedAt'])
    expectNoObjectUrl(row)
  })

  it('never answers the stored url of the versions of a branch attachment', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.fileVersions).values([
        {
          tenantId: TENANT_ID,
          fileId: FILE_BRANCH,
          versionNumber: 1,
          fileUrl: CDN,
          fileSize: 1024,
          contentHash: 'a'.repeat(64),
          uploadedBy: OWNER_ID,
        },
        {
          tenantId: TENANT_ID,
          fileId: FILE_OWN,
          versionNumber: 1,
          fileUrl: CDN,
          fileSize: 1024,
          contentHash: 'b'.repeat(64),
          uploadedBy: OWNER_ID,
        },
      ])
    })

    const branch = await listVersions(makeReq(`http://localhost/api/files/${FILE_BRANCH}/versions`), {
      params: Promise.resolve({ id: FILE_BRANCH }),
    })
    expect(branch.status).toBe(200)
    const branchBody = (await branch.json()) as { versions: Array<Record<string, unknown>> }
    expect(branchBody.versions).toHaveLength(1)
    expect(branchBody.versions[0].fileUrl).toBeUndefined()
    expectNoObjectUrl(branchBody)

    // The rows of the file manager itself keep their url.
    const own = await listVersions(makeReq(`http://localhost/api/files/${FILE_OWN}/versions`), {
      params: Promise.resolve({ id: FILE_OWN }),
    })
    expect(own.status).toBe(200)
    const ownBody = (await own.json()) as { versions: Array<Record<string, unknown>> }
    expect(ownBody.versions[0].fileUrl).toBe(CDN)
  })

  it('refuses to copy an attachment of a branch document from the file manager', async () => {
    const FOLDER_ID = 'd1000000-0000-4000-8000-000000000001'
    await withoutTenant(async (tx) => {
      await tx.insert(schema.files).values({
        id: FOLDER_ID,
        tenantId: TENANT_ID,
        fileName: 'Copies',
        fileUrl: '',
        isFolder: true,
        uploadedBy: OWNER_ID,
      })
    })

    const refused = await bulkCopy(
      new NextRequest('http://localhost/api/files/bulk-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: [FILE_BRANCH], targetFolderId: FOLDER_ID }),
      })
    )
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ reason: 'BRANCH_ATTACHMENT_COPY_NOT_ALLOWED' })

    // A row of the file manager itself is still copied.
    const allowed = await bulkCopy(
      new NextRequest('http://localhost/api/files/bulk-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: [FILE_OWN], targetFolderId: FOLDER_ID }),
      })
    )
    expect(allowed.status).toBe(200)
    expect(await allowed.json()).toMatchObject({ success: true, affected: 1 })
  })

  it('a new version of a copied attachment serves the new bytes and archives the object of the old one', async () => {
    // Review round 3, finding 3: the row keeps the public original in
    // `fileUrl` and the private copy in `privateFileUrl`, and the read prefers
    // the private copy. A new version replaced `fileUrl`, the hash and the
    // metadata and left the private copy of the old content in place, so the
    // read served the bytes of the previous version under the data of the new
    // one.
    const FILE_COPIED = 'b3000000-0000-4000-8000-000000000001'
    const COPIED_PUBLIC = 'https://cdn.example.com/files-test/ab/copied.png'
    const COPIED_PRIVATE = '/storage/private/files-test/ab/copied.png'

    await withoutTenant(async (tx) => {
      await tx.insert(schema.files).values({
        id: FILE_COPIED,
        tenantId: TENANT_ID,
        fileName: 'copied.png',
        fileUrl: COPIED_PUBLIC,
        privateFileUrl: COPIED_PRIVATE,
        fileSize: 1024,
        fileType: 'image/png',
        contentHash: 'c'.repeat(64),
        isPrivate: true,
        attachedToType: 'purchase',
        attachedToId: PURCHASE_A,
        branchId: BRANCH_A,
      })
    })
    mockObjectStore.set('files-test/ab/copied.png', {
      buffer: Buffer.from('bytes-public-original'),
      contentType: 'image/png',
    })
    mockObjectStore.set('private/files-test/ab/copied.png', {
      buffer: Buffer.from('bytes-of-version-1'),
      contentType: 'image/png',
    })

    const NEW_BYTES = Buffer.concat([PNG_BYTES, Buffer.from('version-2')])
    const form = new FormData()
    form.append('file', new File([NEW_BYTES], 'v2.png', { type: 'image/png' }))
    const res = await createVersion(
      new NextRequest(`http://localhost/api/files/${FILE_COPIED}/versions`, {
        method: 'POST',
        body: form,
      }),
      { params: Promise.resolve({ id: FILE_COPIED }) }
    )
    expect(res.status).toBe(200)

    const read = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_COPIED}`), {
      params: Promise.resolve({ fileId: FILE_COPIED }),
    })
    expect(read.status).toBe(200)
    expect(Buffer.from(await read.arrayBuffer()).toString()).toBe(NEW_BYTES.toString())

    // The archived version records the object the reads served before: the
    // private copy, not the public original the row kept for the rollback.
    const [archived] = await withoutTenant((tx) =>
      tx.select().from(schema.fileVersions).where(eq(schema.fileVersions.fileId, FILE_COPIED))
    )
    expect(archived.fileUrl).toBe(COPIED_PRIVATE)
  })

  it('answers the legacy fileUrl of a branch row while the private mode is off', async () => {
    delete process.env.ATTACHMENTS_PRIVATE

    const res = await getFile(makeReq(`http://localhost/api/files/${FILE_BRANCH}`), {
      params: Promise.resolve({ id: FILE_BRANCH }),
    })
    expect(res.status).toBe(200)
    const row = (await res.json()) as Record<string, unknown>
    expect(row.fileUrl).toBe(CDN)
    expect(row.contentUrl).toBeUndefined()
  })
})
