/** @jest-environment node */

/**
 * Station 1.9c.iv (review round 5, finding 1): the purge deletes only the
 * public originals the database proves no row names any more.
 *
 * The copy log NOMINATES the candidate keys and proves nothing. Before a key is
 * deleted the script re-reads the CURRENT database, inside the transaction that
 * deletes the object and under the lock of the five tables that may hold the
 * url of an object: every column that may hold the key is scanned, across
 * every row of the tenant, whatever the log says about the row. One remaining
 * reference refuses the delete and is reported with its key, table, column and
 * row id.
 *
 * The tests run the real module (`scripts/migrate-private-attachments.mjs`,
 * loaded through Node's own loader because Jest runs CommonJS) against a real
 * Postgres (PGlite) that carries the real schema, so the SQL that scans the
 * database here is the SQL the runbook runs.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import Module from 'node:module'
import path from 'node:path'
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
import { POST as createVersion } from '@/app/api/files/[id]/versions/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const VEHICLE_ID = '77777777-7777-4777-8777-777777777771'
const WORK_ORDER_A = 'a6000000-0000-4000-8000-000000000001'
const INSPECTION_A = 'a7000000-0000-4000-8000-000000000001'
const ESTIMATE_A = 'f1000000-0000-4000-8000-000000000001'

const FILE_ID = 'b1000000-0000-4000-8000-000000000001'
const PHOTO_ID = 'c1000000-0000-4000-8000-000000000001'
const VERSION_ID = 'd1000000-0000-4000-8000-000000000001'
const DOCUMENT_ID = 'e1000000-0000-4000-8000-000000000001'
const ESTIMATE_ATTACHMENT_ID = 'f2000000-0000-4000-8000-000000000001'

const CDN_BASE = 'https://cdn.example.com'
/** The public original the copy script copied and the purge is about to delete. */
const PUBLIC_KEY = 'purge-test/ab/original.png'
const PRIVATE_KEY = 'private/purge-test/ab/original.png'
const ORIGINAL_URL = `${CDN_BASE}/${PUBLIC_KEY}`
const PRIVATE_URL = '/storage/private/purge-test/ab/original.png'
/** The object the row of the log points at after its content was replaced. */
const MOVED_KEY = 'purge-test/cd/moved.png'
const MOVED_PRIVATE_KEY = 'private/purge-test/cd/moved.png'
const MOVED_URL = `${CDN_BASE}/${MOVED_KEY}`
const MOVED_PRIVATE_URL = '/storage/private/purge-test/cd/moved.png'

const ORIGINAL_BYTES = Buffer.from('the-bytes-of-the-public-original')
const NEW_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]),
  Buffer.from('version-2'),
])

const FORTY_DAYS_AGO = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString()

/** A reference the scan of the database reported. */
interface PurgeReference {
  key: string
  table: string
  column: string
  rowId: string
}

interface PurgeDecision {
  action: string
  reason: string
  publicKey?: string
  references?: PurgeReference[]
}

interface ScriptModule {
  purgeEntry: (input: {
    client: { query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }> }
    s3: { send: (command: unknown) => Promise<unknown> }
    copy: Record<string, unknown>
    siblings?: Array<Record<string, unknown>>
    tenantId: string
    days: number
    isDryRun: boolean
  }) => Promise<PurgeDecision>
  groupCopiesByPublicKey: (
    copies: Array<Record<string, unknown>>
  ) => Map<string, Array<Record<string, unknown>>>
  keyFromUrl: (url: string | null | undefined) => string | null
  storedUrlsOfKey: (key: string) => string[]
}

/**
 * The real script module.
 *
 * Jest runs CommonJS, and the script is an ES module: it is loaded through
 * Node's own loader, the way the PGlite helper loads its own dependency. That
 * loader evaluates the module in the real Node context, so the CDN base the
 * script reads when it loads has to be set on the real process environment and
 * not on the copy Jest gives the sandbox.
 */
function loadScript(): ScriptModule {
  const load = (
    Module as unknown as {
      _load: (request: string, parent: unknown, isMain: boolean) => unknown
    }
  )._load
  const realProcess = load('node:process', null, false) as {
    env: Record<string, string | undefined>
  }
  realProcess.env.R2_PUBLIC_URL = CDN_BASE
  return load(
    path.join(process.cwd(), 'scripts', 'migrate-private-attachments.mjs'),
    null,
    false
  ) as ScriptModule
}

let script: ScriptModule
/** The keys the purge deleted from the bucket. */
const purgeDeletes: string[] = []
/** What the purge did, in order: its statements and its commands. */
const purgeOrder: string[] = []

/** Run the purge of one nominated key against the real database. */
async function runPurge(entries: Array<Record<string, unknown>>, days = 30): Promise<PurgeDecision> {
  purgeDeletes.length = 0
  purgeOrder.length = 0
  const client = {
    query: async (text: string, values?: unknown[]) => {
      const trimmed = text.trim()
      if (trimmed === 'BEGIN') purgeOrder.push('BEGIN')
      else if (trimmed.startsWith('LOCK TABLE')) purgeOrder.push('LOCK')
      else if (trimmed === 'COMMIT') purgeOrder.push('COMMIT')
      else if (trimmed.startsWith('SELECT')) purgeOrder.push('SCAN')
      const result = await pglite.query(text, values ?? [])
      return { rows: result.rows as unknown[] }
    },
  }
  const s3 = {
    send: async (command: unknown) => {
      const name = (command as { constructor: { name: string } }).constructor.name
      const key = (command as { input: { Key: string } }).input.Key
      if (name === 'HeadObjectCommand') {
        purgeOrder.push('COPY_CHECK')
        if (!mockObjectStore.has(key)) throw new Error('NotFound')
        return {}
      }
      if (name === 'DeleteObjectCommand') {
        purgeOrder.push('DELETE_OBJECT')
        purgeDeletes.push(key)
        mockObjectStore.delete(key)
        return {}
      }
      return {}
    },
  }
  return script.purgeEntry({
    client,
    s3,
    copy: entries[0],
    siblings: entries.slice(1),
    tenantId: TENANT_ID,
    days,
    isDryRun: false,
  })
}

/** The entry of the copy log for the public original of this test. */
function logEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'file',
    fileId: FILE_ID,
    photoId: null,
    tenantId: TENANT_ID,
    tenantSlug: 'purge-test',
    publicKey: PUBLIC_KEY,
    privateKey: PRIVATE_KEY,
    copiedAt: FORTY_DAYS_AGO,
    ...overrides,
  }
}

function actAs(userId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@purge.test`,
      name: `User ${userId}`,
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'purge-test',
      tenantName: 'Purge Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
}

/** Insert a row of `files` as the copy script left it. */
async function insertFile(overrides: Record<string, unknown> = {}) {
  const row = {
    id: FILE_ID,
    fileName: 'damage.png',
    fileUrl: ORIGINAL_URL,
    privateFileUrl: PRIVATE_URL,
    privateCopiedAt: FORTY_DAYS_AGO,
    isPrivate: true,
    attachedToType: 'inspection',
    attachedToId: INSPECTION_A,
    branchId: BRANCH_A,
    contentHash: 'a'.repeat(64),
    fileSize: ORIGINAL_BYTES.length,
    fileType: 'image/png',
    versionNumber: 1,
    ...overrides,
  }
  await pglite.query(
    `INSERT INTO files (id, tenant_id, file_name, file_url, private_file_url, private_copied_at,
        is_private, attached_to_type, attached_to_id, branch_id, content_hash, file_size, file_type,
        version_number, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [
      row.id,
      TENANT_ID,
      row.fileName,
      row.fileUrl,
      row.privateFileUrl,
      row.privateCopiedAt,
      row.isPrivate,
      row.attachedToType,
      row.attachedToId,
      row.branchId,
      row.contentHash,
      row.fileSize,
      row.fileType,
      row.versionNumber,
      OWNER_ID,
    ]
  )
}

/** Insert a photo of an inspection that still names the public original. */
async function insertPhoto(overrides: Record<string, unknown> = {}) {
  const row = {
    id: PHOTO_ID,
    photoUrl: ORIGINAL_URL,
    privatePhotoUrl: null,
    fileId: FILE_ID,
    caption: 'front',
    ...overrides,
  }
  await pglite.query(
    `INSERT INTO inspection_photos (id, tenant_id, inspection_id, photo_url, private_photo_url, file_id, caption)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [row.id, TENANT_ID, INSPECTION_A, row.photoUrl, row.privatePhotoUrl, row.fileId, row.caption]
  )
}

describe('Station 1.9c.iv: the purge re-checks the database before it deletes (PGlite)', () => {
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
    script = loadScript()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Purge Co',
        slug: 'purge-test',
        email: 'owner@purge.test',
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
        email: 'owner@purge.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        make: 'Toyota',
        model: 'Corolla',
        licensePlate: 'PURGE-1',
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
      await tx.insert(schema.insuranceEstimates).values({
        id: ESTIMATE_A,
        tenantId: TENANT_ID,
        estimateNo: 'EST-000001',
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.clearAllMocks()
    actAs(OWNER_ID)
    mockObjectStore.clear()
    purgeDeletes.length = 0

    // Every test starts from the rows it inserts itself.
    await pglite.query('DELETE FROM file_versions')
    await pglite.query('DELETE FROM inspection_photos')
    await pglite.query('DELETE FROM files')
    await pglite.query('DELETE FROM vehicle_documents')
    await pglite.query('DELETE FROM insurance_estimate_attachments')

    // The public original and the private copy the script verified.
    mockObjectStore.set(PUBLIC_KEY, { buffer: ORIGINAL_BYTES, contentType: 'image/png' })
    mockObjectStore.set(PRIVATE_KEY, { buffer: ORIGINAL_BYTES, contentType: 'image/png' })
  })

  it('looks for every stored form of the key a row may carry', () => {
    // The rows store the CDN url, a legacy path or the bare key: the scan has
    // to see all of them.
    expect(script.storedUrlsOfKey(PUBLIC_KEY)).toEqual(
      expect.arrayContaining([PUBLIC_KEY, ORIGINAL_URL, `/uploads/${PUBLIC_KEY}`])
    )
  })

  it('refuses the original a legacy photo still names after its linked file got a new version (POST /versions)', async () => {
    await insertFile()
    await insertPhoto()

    // The content of the linked file is replaced by a new version: the row of
    // the copy log points at the object of the new version now, so its entry is
    // stale. The photo written before the unified `files` table still names
    // the public original in `photo_url`.
    const form = new FormData()
    form.append('file', new File([NEW_BYTES], 'v2.png', { type: 'image/png' }))
    const created = await createVersion(
      new NextRequest(`http://localhost/api/files/${FILE_ID}/versions`, {
        method: 'POST',
        body: form,
      }),
      { params: Promise.resolve({ id: FILE_ID }) }
    )
    expect(created.status).toBe(200)

    const [moved] = (
      await pglite.query('SELECT file_url, private_file_url FROM files WHERE id = $1', [FILE_ID])
    ).rows as Array<{ file_url: string; private_file_url: string | null }>
    expect(script.keyFromUrl(moved.file_url)).not.toBe(PUBLIC_KEY)
    expect(script.keyFromUrl(moved.private_file_url)).not.toBe(PUBLIC_KEY)

    const decision = await runPurge([logEntry()])

    expect(decision.action).toBe('skip')
    expect(decision.reason).toBe('REFERENCES_REMAIN')
    expect(decision.references).toHaveLength(1)
    expect(decision.references?.[0]).toEqual({
      key: PUBLIC_KEY,
      table: 'inspection_photos',
      column: 'photo_url',
      rowId: PHOTO_ID,
    })
    // The object the photo still names is still in the bucket.
    expect(purgeDeletes).toEqual([])
    expect(mockObjectStore.has(PUBLIC_KEY)).toBe(true)
  })

  it('refuses the original when the row of the log moved and a photo linked to it still names it', async () => {
    // The row of the entry points at another object now: the entry of the log
    // is stale, and nothing in `files` names the original any more.
    await insertFile({ fileUrl: MOVED_URL, privateFileUrl: MOVED_PRIVATE_URL })
    mockObjectStore.set(MOVED_KEY, { buffer: ORIGINAL_BYTES, contentType: 'image/png' })
    mockObjectStore.set(MOVED_PRIVATE_KEY, { buffer: ORIGINAL_BYTES, contentType: 'image/png' })
    await insertPhoto()

    const decision = await runPurge([logEntry()])

    expect(decision.action).toBe('skip')
    expect(decision.reason).toBe('REFERENCES_REMAIN')
    expect(decision.references).toEqual([
      { key: PUBLIC_KEY, table: 'inspection_photos', column: 'photo_url', rowId: PHOTO_ID },
    ])
    expect(purgeDeletes).toEqual([])
    expect(mockObjectStore.has(PUBLIC_KEY)).toBe(true)
  })

  it('refuses a key a row still names when the copy log lost the identity of its entry', async () => {
    // The row of the entry is intact: it still names the public original in
    // `file_url` and holds the verified private copy. The log lost the id of
    // the row (a truncated write, a hand edit), so nothing in the log says
    // which row the copy belongs to.
    await insertFile()

    const decision = await runPurge([logEntry({ fileId: null, photoId: null })])

    expect(decision.action).toBe('skip')
    expect(decision.reason).toBe('REFERENCES_REMAIN')
    expect(decision.references).toEqual([
      { key: PUBLIC_KEY, table: 'files', column: 'file_url', rowId: FILE_ID },
    ])
    expect(purgeDeletes).toEqual([])

    // A log that is gone nominates nothing at all: there is no candidate key,
    // so the purge deletes nothing.
    expect([...script.groupCopiesByPublicKey([]).keys()]).toEqual([])
    expect(purgeDeletes).toEqual([])
    expect(mockObjectStore.has(PUBLIC_KEY)).toBe(true)
  })

  it('refuses while a saved version, a vehicle document or an estimate attachment names the key', async () => {
    await insertFile({ fileUrl: MOVED_URL, privateFileUrl: MOVED_PRIVATE_URL })
    await pglite.query(
      `INSERT INTO file_versions (id, tenant_id, file_id, version_number, file_url, file_size, content_hash, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [VERSION_ID, TENANT_ID, FILE_ID, 1, ORIGINAL_URL, ORIGINAL_BYTES.length, 'a'.repeat(64), OWNER_ID]
    )
    await pglite.query(
      `INSERT INTO vehicle_documents (id, tenant_id, name, document_type, file_url)
       VALUES ($1,$2,$3,$4,$5)`,
      [DOCUMENT_ID, TENANT_ID, 'registration', 'registration_certificate', ORIGINAL_URL]
    )
    await pglite.query(
      `INSERT INTO insurance_estimate_attachments (id, tenant_id, estimate_id, file_name, file_type, file_size, file_path)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [ESTIMATE_ATTACHMENT_ID, TENANT_ID, ESTIMATE_A, 'estimate.png', 'image/png', 1024, ORIGINAL_URL]
    )

    const decision = await runPurge([logEntry()])

    expect(decision.action).toBe('skip')
    expect(decision.reason).toBe('REFERENCES_REMAIN')
    expect(decision.references).toEqual(
      expect.arrayContaining([
        { key: PUBLIC_KEY, table: 'file_versions', column: 'file_url', rowId: VERSION_ID },
        { key: PUBLIC_KEY, table: 'vehicle_documents', column: 'file_url', rowId: DOCUMENT_ID },
        {
          key: PUBLIC_KEY,
          table: 'insurance_estimate_attachments',
          column: 'file_path',
          rowId: ESTIMATE_ATTACHMENT_ID,
        },
      ])
    )
    expect(purgeDeletes).toEqual([])
  })

  it('refuses while a private column of a row names the public key', async () => {
    // A row whose private column names the PUBLIC object: whatever the log
    // says, that row needs the key the purge is about to delete.
    await insertFile({ fileUrl: MOVED_URL, privateFileUrl: ORIGINAL_URL })

    const decision = await runPurge([logEntry()])

    expect(decision.action).toBe('skip')
    expect(decision.reason).toBe('REFERENCES_REMAIN')
    expect(decision.references).toEqual([
      { key: PUBLIC_KEY, table: 'files', column: 'private_file_url', rowId: FILE_ID },
    ])
    expect(purgeDeletes).toEqual([])
  })

  it('scans the database and deletes inside one locked transaction', async () => {
    const decision = await runPurge([logEntry()])

    expect(decision.action).toBe('purge')
    // No reference may be added between the scan and the delete: the lock is
    // taken before the scan and the object is deleted before the commit.
    expect(purgeOrder).toEqual(['BEGIN', 'LOCK', 'SCAN', 'COPY_CHECK', 'DELETE_OBJECT', 'COMMIT'])
  })

  it('deletes the original when no row of the tenant names it', async () => {
    // The row of the entry is gone and nothing else names the key: the
    // database proves the object is not needed any more.
    const decision = await runPurge([logEntry()])

    expect(decision.action).toBe('purge')
    expect(decision.reason).toBe('OK')
    expect(purgeDeletes).toEqual([PUBLIC_KEY])
    expect(mockObjectStore.has(PUBLIC_KEY)).toBe(false)
  })
})
