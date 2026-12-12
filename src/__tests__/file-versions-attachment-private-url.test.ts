/** @jest-environment node */

/**
 * Station 1.9c.v (review round 1, finding 3): the versions of a file never
 * answer the raw url of an object that lives under `private/`.
 *
 * The route used to decide from the CURRENT row of the file alone. A file that
 * was private when a version was archived, and that is public today, answered
 * the archived version with its stored `/storage/private/...` path — a key of
 * the storage of the server that no screen may receive.
 *
 * The tests drive the real route handler `GET /api/files/[id]/versions` with a
 * mocked database: nothing here opens a connection, talks to a bucket or
 * touches real storage.
 */

import { NextRequest } from 'next/server'
import { GET as listVersions } from '@/app/api/files/[id]/versions/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_SLUG = 'acme'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const FILE_ID = '33333333-3333-4333-8333-333333333333'
const VERSION_ID = '66666666-6666-4666-8666-666666666666'

const CDN = 'https://cdn.example.com'
const PRIVATE_STORED_PATH = '/storage/private/acme/ab/old.png'
const PRIVATE_RAW_KEY = 'private/acme/ab/older.png'
const PUBLIC_URL = `${CDN}/acme/ab/new.png`

const mockSession = {
  user: { id: USER_ID, tenantId: TENANT_ID, tenantSlug: TENANT_SLUG, role: 'owner' },
}

const mockRows: {
  file: Record<string, unknown> | null
  versions: Array<Record<string, unknown>>
} = { file: null, versions: [] }

const mockDb = {
  query: {
    files: { findFirst: async () => mockRows.file },
    fileVersions: { findMany: async () => mockRows.versions },
  },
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

jest.mock('@/lib/files', () => ({
  validateFile: () => ({ valid: true }),
  storeFile: async () => {
    throw new Error('GET never stores a file')
  },
  computeFileHash: () => 'hash',
  generateThumbnail: async () => null,
  logFileAudit: async () => undefined,
  getRequestMeta: () => ({ ip: '127.0.0.1', userAgent: 'jest' }),
}))

/** The row of the file whose versions are listed. */
function fileRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: FILE_ID,
    fileName: 'contract.png',
    versionNumber: 2,
    attachedToType: null,
    fileUrl: PUBLIC_URL,
    privateFileUrl: null,
    ...overrides,
  }
}

/** An archived version, as the route reads it. */
function versionRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: VERSION_ID,
    tenantId: TENANT_ID,
    fileId: FILE_ID,
    versionNumber: 1,
    fileUrl: PUBLIC_URL,
    fileSize: 12,
    contentHash: 'old-hash',
    changeDescription: 'first version',
    uploadedBy: USER_ID,
    createdAt: '2026-11-01T10:00:00.000Z',
    uploadedByUser: { id: USER_ID, fullName: 'Ada' },
    ...overrides,
  }
}

interface VersionsAnswer {
  file: { id: string; fileName: string; currentVersion: number }
  versions: Array<Record<string, unknown>>
}

/** Read the versions of the file. */
async function readVersions(): Promise<VersionsAnswer> {
  const request = new NextRequest(`https://acme.example.com/api/files/${FILE_ID}/versions`)
  const response = await listVersions(request, { params: Promise.resolve({ id: FILE_ID }) })
  expect(response.status).toBe(200)
  return (await response.json()) as VersionsAnswer
}

describe('Station 1.9c.v (review round 1, finding 3): the stored url of a version', () => {
  beforeEach(() => {
    mockRows.file = fileRow()
    mockRows.versions = []
  })

  it('never answers the private path of an archived version of a file that is public today', async () => {
    // The file was private when version 1 was archived, and it is public now:
    // the decision of the current row says nothing about the archived object.
    mockRows.file = fileRow({ fileUrl: PUBLIC_URL, privateFileUrl: null, attachedToType: null })
    mockRows.versions = [versionRow({ fileUrl: PRIVATE_STORED_PATH })]

    const body = await readVersions()

    expect(body.versions).toHaveLength(1)
    expect(body.versions[0].fileUrl).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('private/')
    // The rest of the version is still answered.
    expect(body.versions[0].versionNumber).toBe(1)
    expect(body.versions[0].changeDescription).toBe('first version')
    expect(body.versions[0].uploadedByUser).toEqual({ id: USER_ID, fullName: 'Ada' })
  })

  it('never answers a version stored as a raw private key', async () => {
    mockRows.versions = [versionRow({ fileUrl: PRIVATE_RAW_KEY })]

    const body = await readVersions()

    expect(body.versions[0].fileUrl).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('private/')
  })

  it('hides one private version and keeps the public one beside it', async () => {
    mockRows.versions = [
      versionRow({ id: VERSION_ID, versionNumber: 2, fileUrl: PUBLIC_URL }),
      versionRow({ versionNumber: 1, fileUrl: PRIVATE_STORED_PATH }),
    ]

    const body = await readVersions()

    expect(body.versions[0].fileUrl).toBe(PUBLIC_URL)
    expect(body.versions[1].fileUrl).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('private/')
  })

  it('keeps the url of a public version of a public row', async () => {
    mockRows.versions = [versionRow({ fileUrl: PUBLIC_URL })]

    const body = await readVersions()

    expect(body.versions[0].fileUrl).toBe(PUBLIC_URL)
  })

  it('hides every version of a row whose object lives under private/', async () => {
    mockRows.file = fileRow({ fileUrl: PRIVATE_STORED_PATH })
    mockRows.versions = [versionRow({ fileUrl: PUBLIC_URL })]

    const body = await readVersions()

    expect(body.versions[0].fileUrl).toBeUndefined()
  })

  it('hides every version of an attachment of a branch document', async () => {
    mockRows.file = fileRow({ attachedToType: 'work_order' })
    mockRows.versions = [versionRow({ fileUrl: PUBLIC_URL })]

    const body = await readVersions()

    expect(body.versions[0].fileUrl).toBeUndefined()
  })
})
