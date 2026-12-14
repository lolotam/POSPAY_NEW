/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 4, finding 1): a new version of an attachment
 * never moves it back to the public prefix.
 *
 * The copy script fills `private_file_url` of a row that was uploaded while
 * the rollout was off, and that row may still say `is_private = false`. A new
 * version used to be stored by `is_private` alone and to clear
 * `private_file_url`, so the attachment ended up depending on a public object
 * the CDN serves to anyone who has its URL.
 *
 * The tests drive the real route handlers: `POST /api/files/[id]/versions`
 * writes the new content, and `GET /api/attachments/[fileId]` — the
 * `contentUrl` of the row — reads it back. The bucket is a map, so nothing
 * here talks to R2 or to a database.
 */

import { NextRequest } from 'next/server'
import { POST as postVersion } from '@/app/api/files/[id]/versions/route'
import { GET as readAttachment } from '@/app/api/attachments/[fileId]/route'
import { isPrivateStoredUrl } from '@/lib/files/attachment-storage'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_SLUG = 'acme'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const FILE_ID = '33333333-3333-4333-8333-333333333333'
const BRANCH_ID = '44444444-4444-4444-8444-444444444444'
const PARENT_ID = '55555555-5555-4555-8555-555555555555'

/**
 * The CDN base of the storage helper. It is spelled out inside the mock
 * factory on purpose: a `jest.mock` factory runs before the body of this file
 * is evaluated, so it may not read a constant declared here.
 */
const CDN = 'https://cdn.example.com'

const OLD_BYTES = Buffer.from('the-bytes-of-the-first-version')
const NEW_BYTES = Buffer.from('the-bytes-of-the-new-version')

interface BucketObject {
  buffer: Buffer
  contentType: string
}

const mockBucket = new Map<string, BucketObject>()
const mockStoreCalls: Array<{ isPrivate: boolean; tenantSlug: string }> = []
const mockThumbnailCalls: Array<{ r2KeyBase: string; isPrivate: boolean }> = []
const mockRows: {
  file: Record<string, unknown> | null
  versions: Array<Record<string, unknown>>
} = { file: null, versions: [] }
const mockSession = {
  user: { id: USER_ID, tenantId: TENANT_ID, tenantSlug: TENANT_SLUG, role: 'owner' },
}

const mockDb = {
  // The locked read of the row (#243 review, P1): select().from().where().for().limit().
  select: () => {
    const chain = {
      from: () => chain,
      where: () => chain,
      for: () => chain,
      limit: async () => (mockRows.file ? [mockRows.file] : []),
    }
    return chain
  },
  query: {
    files: { findFirst: async () => mockRows.file },
    fileVersions: { findMany: async () => mockRows.versions },
    inspectionPhotos: { findFirst: async () => null },
  },
  insert: () => ({
    values: (values: Record<string, unknown>) => {
      mockRows.versions.push(values)
      return Promise.resolve(undefined)
    },
  }),
  update: () => ({
    set: (values: Record<string, unknown>) => ({
      where: () => ({
        returning: async () => {
          mockRows.file = { ...(mockRows.file as Record<string, unknown>), ...values }
          return [mockRows.file]
        },
      }),
    }),
  }),
}

jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => mockSession,
}))

jest.mock('@/lib/auth/roles', () => ({
  requirePermission: () => null,
}))

jest.mock('@/lib/db', () => {
  const { setRequestScope } = jest.requireActual<typeof import('@/lib/branches/scope')>(
    '@/lib/branches/scope'
  )
  return {
    withTenant: async (session: object, fn: (db: unknown) => unknown) => {
      setRequestScope(session, { mode: 'company' })
      return fn(mockDb)
    },
  }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: () => undefined,
  broadcastChange: () => undefined,
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: () => undefined,
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: async () => null,
  invalidateStorageCache: () => undefined,
}))

jest.mock('@/lib/uploads/file-signature', () => ({
  checkUploadedFileType: () => ({
    valid: true,
    mime: 'image/png',
    extension: 'png',
    detected: {},
  }),
  MANAGED_FILE_TYPES: ['image/png'],
}))

jest.mock('@/lib/files', () => {
  // The real key helpers read the CDN base when their module loads.
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const crypto = jest.requireActual<typeof import('node:crypto')>('node:crypto')
  const r2 = jest.requireActual<typeof import('@/lib/files/r2')>('@/lib/files/r2')
  const storage = jest.requireActual<typeof import('@/lib/files/storage')>('@/lib/files/storage')

  return {
    keyFromUrl: r2.keyFromUrl,
    validateFile: storage.validateFile,
    computeFileHash: storage.computeFileHash,
    getFromR2: async (key: string) => {
      const object = mockBucket.get(key)
      return object ? { buffer: object.buffer, contentType: object.contentType } : null
    },
    storeFile: async (
      buffer: Buffer,
      originalName: string,
      options: { tenantSlug: string; isPrivate?: boolean }
    ) => {
      const isPrivate = options.isPrivate === true
      mockStoreCalls.push({ isPrivate, tenantSlug: options.tenantSlug })
      const contentHash = crypto.createHash('sha256').update(buffer).digest('hex')
      const extension = originalName.split('.').pop() || 'bin'
      const name = `${contentHash.substring(0, 12)}-${Date.now()}.${extension}`
      const prefix = `${options.tenantSlug}/${contentHash.substring(0, 2)}`
      const key = isPrivate ? `private/${prefix}/${name}` : `${prefix}/${name}`
      mockBucket.set(key, { buffer, contentType: 'image/png' })
      return {
        fileUrl: isPrivate ? `/storage/private/${prefix}/${name}` : `https://cdn.example.com/${key}`,
        contentHash,
        fileSize: buffer.length,
      }
    },
    generateThumbnail: async (
      _buffer: Buffer,
      _fileType: string,
      r2KeyBase: string,
      isPrivate: boolean
    ) => {
      mockThumbnailCalls.push({ r2KeyBase, isPrivate })
      return null
    },
    logFileAudit: async () => undefined,
    getRequestMeta: () => ({ ip: '127.0.0.1', userAgent: 'jest' }),
  }
})

/** The row of an attachment of a branch document, before the new version. */
function attachmentRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: FILE_ID,
    tenantId: TENANT_ID,
    fileName: 'damage.png',
    fileUrl: `${CDN}/acme/ab/old.png`,
    privateFileUrl: null,
    privateCopiedAt: null,
    isPrivate: false,
    isFolder: false,
    attachedToType: 'work_order',
    attachedToId: PARENT_ID,
    branchId: BRANCH_ID,
    linkedFromFileId: null,
    linkSourceBranchId: null,
    versionNumber: 1,
    fileSize: OLD_BYTES.length,
    contentHash: 'old-hash',
    fileType: 'image/png',
    thumbnailUrl: null,
    imageWidth: null,
    imageHeight: null,
    ...overrides,
  }
}

/** Upload the new content as the next version of the row. */
async function uploadNewVersion() {
  const formData = new FormData()
  formData.set('file', new File([NEW_BYTES], 'damage-v2.png', { type: 'image/png' }))
  formData.set('changeDescription', 'second version')
  const request = new NextRequest(`https://acme.example.com/api/files/${FILE_ID}/versions`, {
    method: 'POST',
    body: formData,
  })
  return postVersion(request, { params: Promise.resolve({ id: FILE_ID }) })
}

/** Read the object of the row through the route its `contentUrl` names. */
async function readThroughContentUrl() {
  const request = new NextRequest(`https://acme.example.com/api/attachments/${FILE_ID}`)
  return readAttachment(request, { params: Promise.resolve({ fileId: FILE_ID }) })
}

describe('Station 1.9c.iv (review round 4, finding 1): the privacy of a new version', () => {
  const originalPublicUrl = process.env.R2_PUBLIC_URL
  const originalPrivate = process.env.ATTACHMENTS_PRIVATE
  const originalTenants = process.env.ATTACHMENTS_PRIVATE_TENANTS

  beforeEach(() => {
    mockBucket.clear()
    mockStoreCalls.length = 0
    mockThumbnailCalls.length = 0
    mockRows.versions = []
    mockRows.file = attachmentRow()
    mockBucket.set('acme/ab/old.png', { buffer: OLD_BYTES, contentType: 'image/png' })
    delete process.env.ATTACHMENTS_PRIVATE
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS
  })

  afterAll(() => {
    if (originalPublicUrl === undefined) delete process.env.R2_PUBLIC_URL
    else process.env.R2_PUBLIC_URL = originalPublicUrl
    if (originalPrivate === undefined) delete process.env.ATTACHMENTS_PRIVATE
    else process.env.ATTACHMENTS_PRIVATE = originalPrivate
    if (originalTenants === undefined) delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    else process.env.ATTACHMENTS_PRIVATE_TENANTS = originalTenants
  })

  it('keeps the private path of an attachment that already has a private copy', async () => {
    // The rollout was off when the attachment was uploaded, so the row still
    // says is_private = false, and the copy script later filled the private
    // column of the row.
    mockRows.file = attachmentRow({
      privateFileUrl: '/storage/private/acme/ab/old.png',
      privateCopiedAt: '2026-11-01T10:00:00.000Z',
    })
    mockBucket.set('private/acme/ab/old.png', { buffer: OLD_BYTES, contentType: 'image/png' })

    const response = await uploadNewVersion()
    expect(response.status).toBe(200)

    const row = mockRows.file as Record<string, unknown>
    // The row still reads a private object: nothing it points at is served by
    // the CDN.
    expect(isPrivateStoredUrl(row.privateFileUrl as string)).toBe(true)
    expect(isPrivateStoredUrl(row.fileUrl as string)).toBe(true)
    // The flag of the row follows the object it now points at.
    expect(row.isPrivate).toBe(true)
    // The file and the thumbnail were stored with the same decision.
    expect(mockStoreCalls).toEqual([{ isPrivate: true, tenantSlug: TENANT_SLUG }])
    expect(mockThumbnailCalls).toHaveLength(1)
    expect(mockThumbnailCalls[0].isPrivate).toBe(true)
    expect(mockThumbnailCalls[0].r2KeyBase.startsWith('private/')).toBe(true)
    // No object of the new content lives under the public prefix: the only
    // public object left is the original of the first version.
    expect([...mockBucket.keys()].filter((key) => !key.startsWith('private/'))).toEqual([
      'acme/ab/old.png',
    ])
    // The archived version still carries the private copy of the previous
    // content, which the purge needs to see as nothing but a private object.
    expect(mockRows.versions[0]?.fileUrl).toBe('/storage/private/acme/ab/old.png')

    // The answer of the route carries the route that streams the object and
    // no url of an object.
    const body = (await response.json()) as Record<string, unknown>
    expect(body.contentUrl).toBe(`/api/attachments/${FILE_ID}`)
    expect(body.fileUrl).toBeUndefined()
    expect(body.privateFileUrl).toBeUndefined()

    // The read through contentUrl answers the NEW bytes.
    const content = await readThroughContentUrl()
    expect(content.status).toBe(200)
    expect(Buffer.from(await content.arrayBuffer())).toEqual(NEW_BYTES)
  })

  it('stores the new version privately when the rollout policy makes the attachment private', async () => {
    process.env.ATTACHMENTS_PRIVATE = 'true'

    const response = await uploadNewVersion()
    expect(response.status).toBe(200)

    const row = mockRows.file as Record<string, unknown>
    expect(mockStoreCalls).toEqual([{ isPrivate: true, tenantSlug: TENANT_SLUG }])
    expect(mockThumbnailCalls[0]?.isPrivate).toBe(true)
    expect(isPrivateStoredUrl(row.privateFileUrl as string)).toBe(true)
    expect(isPrivateStoredUrl(row.fileUrl as string)).toBe(true)

    const content = await readThroughContentUrl()
    expect(content.status).toBe(200)
    expect(Buffer.from(await content.arrayBuffer())).toEqual(NEW_BYTES)
  })

  it('keeps a row that was born private private', async () => {
    mockRows.file = attachmentRow({
      isPrivate: true,
      fileUrl: '/storage/private/acme/ab/old.png',
    })
    mockBucket.set('private/acme/ab/old.png', { buffer: OLD_BYTES, contentType: 'image/png' })

    const response = await uploadNewVersion()
    expect(response.status).toBe(200)

    const row = mockRows.file as Record<string, unknown>
    expect(mockStoreCalls).toEqual([{ isPrivate: true, tenantSlug: TENANT_SLUG }])
    expect(isPrivateStoredUrl(row.privateFileUrl as string)).toBe(true)

    const content = await readThroughContentUrl()
    expect(content.status).toBe(200)
    expect(Buffer.from(await content.arrayBuffer())).toEqual(NEW_BYTES)
  })

  it('keeps a public row of the file manager public', async () => {
    // A row of the file manager itself: no branch document, no private copy,
    // the rollout off. Its object stays on the public prefix.
    mockRows.file = attachmentRow({ attachedToType: null, attachedToId: null, branchId: null })

    const response = await uploadNewVersion()
    expect(response.status).toBe(200)

    const row = mockRows.file as Record<string, unknown>
    expect(mockStoreCalls).toEqual([{ isPrivate: false, tenantSlug: TENANT_SLUG }])
    expect(mockThumbnailCalls[0]?.isPrivate).toBe(false)
    expect(row.privateFileUrl).toBeNull()
    expect(row.isPrivate).toBe(false)
    expect(isPrivateStoredUrl(row.fileUrl as string)).toBe(false)
  })
})
