/** @jest-environment node */

/**
 * Station 1.9c.v (item 3): a row of the file manager that is NOT tied to a
 * branch document but whose object lives under `private/`.
 *
 * Such a row used to answer the raw path of the private storage
 * (`/storage/private/…`) in every answer of the file manager — the list, the
 * search, the detail, the answer of an upload and the answer of an update —
 * whatever the switch `ATTACHMENTS_PRIVATE` said. That path is a key of the
 * storage of the server: it is never answered, and the row is served through
 * the route that streams the object (`contentUrl`), behind the session.
 *
 * A public row of the file manager keeps its fields: it is company-only master
 * data the station leaves public on purpose (R-A6, OD-A5).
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
import { GET as listFiles, POST as uploadFile } from '@/app/api/files/route'
import { GET as searchFiles } from '@/app/api/files/search/route'
import { GET as getFile, PUT as updateFile } from '@/app/api/files/[id]/route'
import { GET as listVersions } from '@/app/api/files/[id]/versions/route'
import { GET as getAttachment } from '@/app/api/attachments/[fileId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const PURCHASE_A = 'a1000000-0000-4000-8000-000000000001'
const REQUISITION_A = 'a3000000-0000-4000-8000-000000000001'

/** A row of the file manager itself, stored privately. */
const FILE_OWN_PRIVATE = 'b1000000-0000-4000-8000-000000000001'
/** A row of a company-only family, stored privately. */
const FILE_COMPANY_PRIVATE = 'b2000000-0000-4000-8000-000000000002'
/** A row of the file manager itself, public. */
const FILE_OWN_PUBLIC = 'b3000000-0000-4000-8000-000000000003'
/** A second private row of the file manager itself: the row an update renames. */
const FILE_RENAME_PRIVATE = 'b4000000-0000-4000-8000-000000000004'

const TENANT_SLUG = 'fmprivate-test'
const CDN_BASE = 'https://cdn.example.com'

const PRIVATE_KEY = `private/${TENANT_SLUG}/ab/contract.png`
const PRIVATE_URL = `/storage/private/${TENANT_SLUG}/ab/contract.png`
const PRIVATE_THUMB_URL = `/storage/private/thumbnails/${TENANT_SLUG}/ab/contract_thumb.jpg`
const COMPANY_PRIVATE_URL = `/storage/private/${TENANT_SLUG}/ab/contract-requisition.png`
const RENAME_PRIVATE_URL = `/storage/private/${TENANT_SLUG}/ab/rename-me.png`
const PUBLIC_URL = `${CDN_BASE}/${TENANT_SLUG}/ab/public.png`
const PUBLIC_THUMB_URL = `${CDN_BASE}/thumbnails/${TENANT_SLUG}/ab/public_thumb.jpg`

const PRIVATE_BYTES = Buffer.from('bytes-of-the-private-contract')
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@fmprivate.test`,
      name: `User ${userId}`,
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: TENANT_SLUG,
      tenantName: 'File Manager Private Test',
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

function makeUploadReq(url: string, bytes: Buffer, isPrivate: boolean): NextRequest {
  const form = new FormData()
  form.append('file', new File([new Uint8Array(bytes)], 'contract.png', { type: 'image/png' }))
  if (isPrivate) form.append('isPrivate', 'true')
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

/** No value of the answer, at any depth, is a key of the private storage. */
function privatePathsOf(answer: unknown): Array<[string, string]> {
  return collectStrings(answer).filter(
    ([, value]) => /^\/storage\/private\//.test(value) || /^private\//.test(value)
  )
}

describe('Station 1.9c.v: a row of the file manager stored privately (PGlite)', () => {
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
        name: 'FM Private Co',
        slug: TENANT_SLUG,
        email: 'owner@fmprivate.test',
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
        email: 'owner@fmprivate.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })
      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'FM Supplier',
      })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_A,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-000001',
        supplierId: SUPPLIER_ID,
        branchId: BRANCH_A,
        status: 'draft',
      })
      await tx.insert(schema.purchaseRequisitions).values({
        id: REQUISITION_A,
        tenantId: TENANT_ID,
        requisitionNo: 'PR-000001',
        status: 'draft',
      })
      await tx.insert(schema.files).values([
        {
          id: FILE_OWN_PRIVATE,
          tenantId: TENANT_ID,
          fileName: 'contract.png',
          fileUrl: PRIVATE_URL,
          thumbnailUrl: PRIVATE_THUMB_URL,
          fileSize: PRIVATE_BYTES.length,
          fileType: 'image/png',
          contentHash: 'a'.repeat(64),
          isPrivate: true,
          attachedToType: null,
          attachedToId: null,
          branchId: null,
          uploadedBy: OWNER_ID,
        },
        {
          id: FILE_COMPANY_PRIVATE,
          tenantId: TENANT_ID,
          fileName: 'contract-requisition.png',
          fileUrl: COMPANY_PRIVATE_URL,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          isPrivate: true,
          attachedToType: 'purchase-requisition',
          attachedToId: REQUISITION_A,
          branchId: null,
          uploadedBy: OWNER_ID,
        },
        {
          id: FILE_OWN_PUBLIC,
          tenantId: TENANT_ID,
          fileName: 'contract-public.png',
          fileUrl: PUBLIC_URL,
          thumbnailUrl: PUBLIC_THUMB_URL,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'c'.repeat(64),
          isPrivate: false,
          attachedToType: null,
          attachedToId: null,
          branchId: null,
          uploadedBy: OWNER_ID,
        },
        {
          id: FILE_RENAME_PRIVATE,
          tenantId: TENANT_ID,
          fileName: 'rename-me.png',
          fileUrl: RENAME_PRIVATE_URL,
          fileSize: 1024,
          fileType: 'image/png',
          contentHash: 'd'.repeat(64),
          isPrivate: true,
          attachedToType: null,
          attachedToId: null,
          branchId: null,
          uploadedBy: OWNER_ID,
        },
      ])
      await tx.insert(schema.fileVersions).values({
        tenantId: TENANT_ID,
        fileId: FILE_OWN_PRIVATE,
        versionNumber: 1,
        fileUrl: PRIVATE_URL,
        fileSize: PRIVATE_BYTES.length,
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
    if (originalPrivateTenants === undefined) delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    else process.env.ATTACHMENTS_PRIVATE_TENANTS = originalPrivateTenants
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    delete process.env.ATTACHMENTS_PRIVATE
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    jest.clearAllMocks()
    actAs(OWNER_ID)
    mockObjectStore.clear()
    mockObjectStore.set(PRIVATE_KEY, { buffer: PRIVATE_BYTES, contentType: 'image/png' })
  })

  /** The same behaviour in both modes: the switch is the rollback of the branch documents. */
  describe.each([
    ['while the private mode is on', true],
    ['while the private mode is off', false],
  ])('%s', (_label, privateMode) => {
    beforeEach(() => {
      if (privateMode) process.env.ATTACHMENTS_PRIVATE = 'true'
      else delete process.env.ATTACHMENTS_PRIVATE
    })

    it('the list answers contentUrl for a private row and never the raw private path', async () => {
      const res = await listFiles(makeReq('http://localhost/api/files?search=contract&all=true'))
      expect(res.status).toBe(200)
      const rows = (await res.json()) as Array<Record<string, unknown>>

      const own = rows.find((row) => row.id === FILE_OWN_PRIVATE)
      const company = rows.find((row) => row.id === FILE_COMPANY_PRIVATE)
      expect(own).toBeDefined()
      expect(company).toBeDefined()

      for (const row of [own!, company!]) {
        expect(row.contentUrl).toBe(`/api/attachments/${row.id}`)
        expect(row.fileUrl).toBeUndefined()
        expect(row.thumbnailUrl).toBeUndefined()
      }
      expect(privatePathsOf(rows)).toEqual([])

      // A public row of the file manager keeps its fields.
      const publicRow = rows.find((row) => row.id === FILE_OWN_PUBLIC)
      expect(publicRow).toBeDefined()
      expect(publicRow!.fileUrl).toBe(PUBLIC_URL)
      expect(publicRow!.thumbnailUrl).toBe(PUBLIC_THUMB_URL)
      expect(publicRow!.contentUrl).toBeUndefined()
    })

    it('the search answers contentUrl for a private row and never the raw private path', async () => {
      const res = await searchFiles(makeReq('http://localhost/api/files/search?q=contract'))
      expect(res.status).toBe(200)
      const body = (await res.json()) as { data: Array<Record<string, unknown>> }

      const own = body.data.find((row) => row.id === FILE_OWN_PRIVATE)
      expect(own).toBeDefined()
      expect(own!.contentUrl).toBe(`/api/attachments/${FILE_OWN_PRIVATE}`)
      expect(own!.fileUrl).toBeUndefined()
      expect(privatePathsOf(body)).toEqual([])
    })

    it('the detail answers contentUrl for a private row and never the raw private path', async () => {
      const res = await getFile(makeReq(`http://localhost/api/files/${FILE_OWN_PRIVATE}`), {
        params: Promise.resolve({ id: FILE_OWN_PRIVATE }),
      })
      expect(res.status).toBe(200)
      const row = (await res.json()) as Record<string, unknown>

      expect(row.contentUrl).toBe(`/api/attachments/${FILE_OWN_PRIVATE}`)
      expect(row.fileUrl).toBeUndefined()
      expect(row.thumbnailUrl).toBeUndefined()
      expect(privatePathsOf(row)).toEqual([])
    })

    it('the answer of an update of a private row carries no raw private path', async () => {
      const res = await updateFile(
        makeJsonReq(`http://localhost/api/files/${FILE_RENAME_PRIVATE}`, { fileName: 'renamed.png' }),
        { params: Promise.resolve({ id: FILE_RENAME_PRIVATE }) }
      )
      expect(res.status).toBe(200)
      const row = (await res.json()) as Record<string, unknown>

      expect(row.fileName).toBe('renamed.png')
      expect(row.contentUrl).toBe(`/api/attachments/${FILE_RENAME_PRIVATE}`)
      expect(row.fileUrl).toBeUndefined()
      expect(privatePathsOf(row)).toEqual([])
    })

    it('the answer of an upload stored privately carries no raw private path', async () => {
      const res = await uploadFile(
        makeUploadReq('http://localhost/api/files', Buffer.concat([PNG_HEAD, Buffer.from('uploaded')]), true)
      )
      expect(res.status).toBe(200)
      const row = (await res.json()) as Record<string, unknown>

      expect(row.isPrivate).toBe(true)
      expect(row.contentUrl).toBe(`/api/attachments/${row.id}`)
      expect(row.fileUrl).toBeUndefined()
      expect(privatePathsOf(row)).toEqual([])

      // The object was stored under the private prefix.
      const [stored] = await withoutTenant((tx) =>
        tx.select().from(schema.files).where(eq(schema.files.id, row.id as string))
      )
      expect(stored.fileUrl.startsWith('/storage/private/')).toBe(true)
      expect([...mockObjectStore.keys()].some((key) => key.startsWith('private/'))).toBe(true)
    })

    it('the answer of a public upload keeps the URL of the object', async () => {
      const res = await uploadFile(
        makeUploadReq('http://localhost/api/files', Buffer.concat([PNG_HEAD, Buffer.from('public-upload')]), false)
      )
      expect(res.status).toBe(200)
      const row = (await res.json()) as Record<string, unknown>

      expect(row.isPrivate).toBe(false)
      expect(typeof row.fileUrl).toBe('string')
      expect((row.fileUrl as string).startsWith(`${CDN_BASE}/${TENANT_SLUG}/`)).toBe(true)
      expect(row.contentUrl).toBeUndefined()
      expect(privatePathsOf(row)).toEqual([])
    })

    it('the versions of a private row never answer the raw private path', async () => {
      const res = await listVersions(makeReq(`http://localhost/api/files/${FILE_OWN_PRIVATE}/versions`), {
        params: Promise.resolve({ id: FILE_OWN_PRIVATE }),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { versions: Array<Record<string, unknown>> }

      expect(body.versions).toHaveLength(1)
      expect(body.versions[0].fileUrl).toBeUndefined()
      expect(privatePathsOf(body)).toEqual([])
    })

    it('the route the contentUrl names streams the private object', async () => {
      const res = await getAttachment(makeReq(`http://localhost/api/attachments/${FILE_OWN_PRIVATE}`), {
        params: Promise.resolve({ fileId: FILE_OWN_PRIVATE }),
      })
      expect(res.status).toBe(200)
      expect(Buffer.from(await res.arrayBuffer()).toString()).toBe(PRIVATE_BYTES.toString())
      // No redirect to the CDN: the bytes are streamed by the app.
      expect(res.headers.get('location')).toBeNull()
      expect(res.headers.get('cache-control')).toBe('private, no-store')
    })
  })
})
