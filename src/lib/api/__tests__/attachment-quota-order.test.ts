/** @jest-environment node */
/**
 * D6 PR 2b - the attachment upload checks the file quota before the tenant transaction opens.
 *
 * The quota lookup reads the usage and the plan cap through the pool, so it must not run
 * while the tenant transaction already holds a connection: a second checkout from a pool
 * with no free connection deadlocks the request. The test models that pool here - one
 * connection - and fails the query when the unscoped pool is used inside the transaction.
 *
 * Only the object storage (R2) is mocked; the quota logic, the database and the route are
 * the real ones. A file that does not fit in the remaining space must be refused before it
 * reaches the bucket, and a file that fits must be stored.
 */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const MEGABYTE = 1024 * 1024
const CAP_BYTES = 2 * MEGABYTE
const USED_BYTES = 1 * MEGABYTE
const TENANT_FULL = '22222222-2222-4222-8222-222222222201'
const TENANT_ROOMY = '22222222-2222-4222-8222-222222222202'
const USER_FULL = '33333333-3333-4333-8333-333333333301'
const USER_ROOMY = '33333333-3333-4333-8333-333333333302'
const ENTITY_ID = '44444444-4444-4444-8444-444444444401'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let sessionTenantId = ''

// The pool model: the tenant transaction holds the only connection while it runs.
let tenantTransactionOpen = false
const poolEvents: string[] = []

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  const params =
    values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(
    text,
    params,
    rowMode === 'array' ? { rowMode: 'array' } : undefined
  )

  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        // The unscoped pool: a second checkout while the tenant transaction holds the
        // only connection is the deadlock this test guards against.
        if (tenantTransactionOpen) {
          poolEvents.push('unscoped-query-inside-transaction')
          throw new Error('POOL_EXHAUSTED: a second connection was requested while the tenant transaction holds the only one')
        }
        poolEvents.push('unscoped-query')
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      }
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) => {
      poolEvents.push('tenant-transaction-open')
      tenantTransactionOpen = true
      try {
        return await cb(getTestDb())
      } finally {
        tenantTransactionOpen = false
      }
    }),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => ({
    user: {
      id: sessionTenantId === TENANT_FULL ? USER_FULL : USER_ROOMY,
      tenantId: sessionTenantId,
      tenantSlug: 'quota-company',
      role: 'owner',
    },
  })),
}))

jest.mock('@/lib/auth/roles', () => ({
  ...jest.requireActual('@/lib/auth/roles'),
  requirePermission: jest.fn(() => null),
}))

// The object storage is the boundary of this test: nothing is really uploaded.
jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(async (key: string) => `https://cdn.example.com/${key}`),
  deleteFromR2: jest.fn(async () => true),
  getFromR2: jest.fn(async () => null),
  existsInR2: jest.fn(async () => false),
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async () => 0),
  cdnUrl: jest.fn((key: string) => `https://cdn.example.com/${key}`),
  keyFromUrl: jest.fn((url: string) => url.replace('https://cdn.example.com/', '')),
  isR2PublicUrlConfigured: jest.fn(() => true),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
}))

// Station 1.9b: the attachment handler now asks for the branch scope of the
// request inside the tenant callback. This test mocks `withTenant`, so no
// scope is ever loaded; the company scope is the answer of a company user.
jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

import { uploadToR2 } from '@/lib/files/r2'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import { createAttachmentHandler } from '@/lib/api/attachment-handler'
import { pngBytes } from '@/test-utils/file-fixtures'

const mockUploadToR2 = uploadToR2 as jest.Mock

const handler = createAttachmentHandler({
  entityType: 'product',
  broadcastEntityType: 'product' as never,
  permission: 'products.create' as never,
  hiddenParentOnRead: 'not-found',
  validateEntity: async () => true,
})

// A valid PNG (the shared fixture), padded to the size the test needs: the upload is only
// accepted when the bytes really are a PNG (B3, 2026-12-06).
const PNG_BYTES = pngBytes()

function buildUploadRequest(sizeBytes: number): NextRequest {
  const bytes = new Uint8Array(sizeBytes)
  bytes.set(PNG_BYTES.subarray(0, Math.min(PNG_BYTES.length, sizeBytes)))
  const form = new FormData()
  form.append('file', new File([bytes], 'photo.png', { type: 'image/png' }))
  return new NextRequest('http://localhost/api/products/1/attachments', {
    method: 'POST',
    body: form,
  })
}

describe('attachment upload: the file quota is checked before the tenant transaction opens (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })

    for (const [tenantId, userId, slug] of [
      [TENANT_FULL, USER_FULL, 'quota-full'],
      [TENANT_ROOMY, USER_ROOMY, 'quota-roomy'],
    ] as const) {
      await testDb.insert(schema.tenants).values({
        id: tenantId,
        name: slug,
        slug,
        email: `${slug}@example.com`,
        primaryOwnerId: '11111111-1111-4111-8111-111111111111',
        // A cap of 2 MB with 1 MB already used: 1 MB left.
        fileStorageCapOverrideBytes: CAP_BYTES,
      })
      await testDb.insert(schema.users).values({
        id: userId,
        tenantId,
        email: `${slug}-user@example.com`,
        fullName: 'Quota Owner',
        passwordHash: 'hash',
        role: 'owner',
      })
      await testDb
        .insert(schema.tenantUsage)
        .values({
          tenantId,
          fileStorageBytes: USED_BYTES,
        })
        .onConflictDoUpdate({
          target: schema.tenantUsage.tenantId,
          set: { fileStorageBytes: USED_BYTES },
        })
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    poolEvents.length = 0
    // The quota cache would hide the lookup that this test is about.
    invalidateStorageCache(TENANT_FULL)
    invalidateStorageCache(TENANT_ROOMY)
  })

  it('refuses a 2 MB attachment when only 1 MB of file storage is left, and stores nothing', async () => {
    sessionTenantId = TENANT_FULL

    const res = await handler.POST(buildUploadRequest(2 * MEGABYTE), {
      params: Promise.resolve({ id: ENTITY_ID }),
    })

    expect(res.status).toBe(402)
    const body = (await res.json()) as { code?: string }
    expect(body.code).toBe('STORAGE_LIMIT')

    // The quota was read through the pool before any tenant transaction opened.
    expect(poolEvents).not.toContain('unscoped-query-inside-transaction')
    expect(poolEvents).toContain('unscoped-query')

    // Nothing reached the bucket and nothing was written.
    expect(mockUploadToR2).not.toHaveBeenCalled()
    const files = await testDb
      .select()
      .from(schema.files)
      .where(eq(schema.files.tenantId, TENANT_FULL))
    expect(files).toHaveLength(0)
  })

  it('accepts a 0.5 MB attachment when 1 MB of file storage is left, and stores it', async () => {
    sessionTenantId = TENANT_ROOMY

    const res = await handler.POST(buildUploadRequest(MEGABYTE / 2), {
      params: Promise.resolve({ id: ENTITY_ID }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { id?: string; fileSize?: number }
    expect(body.fileSize).toBe(MEGABYTE / 2)

    expect(mockUploadToR2).toHaveBeenCalledTimes(1)

    const files = await testDb
      .select()
      .from(schema.files)
      .where(eq(schema.files.tenantId, TENANT_ROOMY))
    expect(files).toHaveLength(1)
    expect(files[0].fileSize).toBe(MEGABYTE / 2)

    // The quota was read before the transaction opened, never inside it.
    expect(poolEvents).not.toContain('unscoped-query-inside-transaction')
    expect(poolEvents.indexOf('unscoped-query')).toBeLessThan(
      poolEvents.indexOf('tenant-transaction-open')
    )
  })
})
