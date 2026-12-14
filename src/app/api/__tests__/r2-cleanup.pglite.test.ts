/** @jest-environment node */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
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

let pglite: PGliteType

const fakeClient = {
  async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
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
      rowCount: res.affectedRows ?? res.rows.length,
      fields: res.fields,
      command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
    }
  },
  release: () => {},
}

const fakePool = {
  connect: async () => fakeClient,
  query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
    fakeClient.query(queryOrText, values),
}

// In-memory R2 bucket and recorded delete calls controlled by each test
const bucketKeys = new Set<string>()
let recordedDeleteKeys: string[] = []

class MockListObjectsV2Command {
  readonly commandName = 'ListObjectsV2Command'
  constructor(public readonly input: { Bucket?: string; Prefix?: string; ContinuationToken?: string; MaxKeys?: number }) {}
}

class MockDeleteObjectsCommand {
  readonly commandName = 'DeleteObjectsCommand'
  constructor(
    public readonly input: {
      Bucket?: string
      Delete?: { Objects?: Array<{ Key?: string }>; Quiet?: boolean }
    }
  ) {}
}

class MockDeleteObjectCommand {
  readonly commandName = 'DeleteObjectCommand'
  constructor(public readonly input: { Bucket?: string; Key?: string }) {}
}

class MockPutObjectCommand {
  readonly commandName = 'PutObjectCommand'
  constructor(public readonly input: Record<string, unknown>) {}
}

class MockHeadObjectCommand {
  readonly commandName = 'HeadObjectCommand'
  constructor(public readonly input: Record<string, unknown>) {}
}

class MockGetObjectCommand {
  readonly commandName = 'GetObjectCommand'
  constructor(public readonly input: Record<string, unknown>) {}
}

class MockS3Client {
  async send(command: unknown) {
    if (command instanceof MockListObjectsV2Command) {
      const prefix = command.input.Prefix ?? ''
      const matching = [...bucketKeys].filter((key) => key.startsWith(prefix))
      return {
        Contents: matching.map((Key) => ({ Key })),
        IsTruncated: false,
      }
    }

    if (command instanceof MockDeleteObjectsCommand) {
      const objects = command.input.Delete?.Objects ?? []
      const deleted: Array<{ Key: string }> = []
      for (const obj of objects) {
        if (obj.Key) {
          recordedDeleteKeys.push(obj.Key)
          bucketKeys.delete(obj.Key)
          deleted.push({ Key: obj.Key })
        }
      }
      return { Deleted: deleted, Errors: [] }
    }

    if (command instanceof MockDeleteObjectCommand) {
      const key = command.input.Key
      if (key) {
        recordedDeleteKeys.push(key)
        bucketKeys.delete(key)
      }
      return {}
    }

    throw new Error(`Unexpected S3 command in test: ${String(command)}`)
  }
}

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: MockS3Client,
  ListObjectsV2Command: MockListObjectsV2Command,
  DeleteObjectsCommand: MockDeleteObjectsCommand,
  DeleteObjectCommand: MockDeleteObjectCommand,
  PutObjectCommand: MockPutObjectCommand,
  HeadObjectCommand: MockHeadObjectCommand,
  GetObjectCommand: MockGetObjectCommand,
}))

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => fakePool,
  getTenantPool: () => fakePool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
}))

jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': '203.0.113.9',
      'user-agent': 'jest-r2-cleanup',
    }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}))

jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSession: jest.fn(),
}))

jest.mock('@/lib/admin/rate-limit', () => ({
  ...jest.requireActual('@/lib/admin/rate-limit'),
  withRateLimit: jest.fn().mockResolvedValue(null),
}))

const SUPER_ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const MISSING_SUPER_ADMIN_ID = '99999999-9999-4999-8999-999999999999'

type AuditRow = {
  id: string
  super_admin_id: string
  action: string
  resource: string
  resource_id: string | null
  details: Record<string, unknown>
}

async function readAuditRows(): Promise<AuditRow[]> {
  const res = await pglite.query<AuditRow>(
    `SELECT id, super_admin_id, action, resource, resource_id, details
     FROM admin_audit_logs
     ORDER BY created_at ASC, id ASC`
  )
  return res.rows
}

async function seedTenantLogo(id: string, slug: string, logoUrl: string): Promise<void> {
  await pglite.query(
    `INSERT INTO tenants (id, name, slug, email, logo_url)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, `Tenant ${slug}`, slug, `${slug}@example.com`, logoUrl]
  )
}

function getRequest(prefix?: string) {
  const url = prefix
    ? `http://localhost/api/sys-control/r2-cleanup?prefix=${encodeURIComponent(prefix)}`
    : 'http://localhost/api/sys-control/r2-cleanup'
  return new NextRequest(url, { method: 'GET' })
}

function postRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/sys-control/r2-cleanup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/**
 * Reset Jest module registry and import the route with the desired R2_PUBLIC_URL,
 * because src/lib/files/r2.ts captures PUBLIC_URL as a module-level const at import time.
 */
async function loadRouteWithPublicUrl(
  publicUrl: string | undefined,
  superAdminId = SUPER_ADMIN_ID
) {
  if (publicUrl === undefined) {
    delete process.env.R2_PUBLIC_URL
  } else {
    process.env.R2_PUBLIC_URL = publicUrl
  }
  process.env.R2_BUCKET_NAME = 'test-bucket'
  process.env.R2_ENDPOINT = 'https://r2.example.invalid'
  process.env.R2_ACCESS_KEY_ID = 'test-access-key'
  process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key'

  jest.resetModules()

  const { validateAdminSession } = await import('@/lib/admin/session')
  const { withRateLimit } = await import('@/lib/admin/rate-limit')
  ;(withRateLimit as jest.Mock).mockResolvedValue(null)
  ;(validateAdminSession as jest.Mock).mockResolvedValue({
    id: 'session-1',
    superAdminId,
    sessionToken: 'token',
    lastActivityAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
  })

  const route = await import('@/app/api/sys-control/r2-cleanup/route')
  // The module is returned whole: the test drives the real planning path, not
  // only the answer of the route.
  return { ...route, GET: route.GET, POST: route.POST }
}

describe('sys-control R2 cleanup route (PGlite)', () => {
  const originalEnv = {
    R2_PUBLIC_URL: process.env.R2_PUBLIC_URL,
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
    R2_ENDPOINT: process.env.R2_ENDPOINT,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
  }
  let consoleErrorSpy: jest.SpyInstance

  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    await pglite.exec('BEGIN')
    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }
    await pglite.exec('COMMIT')

    await pglite.query(
      `INSERT INTO super_admins (id, email, password_hash, full_name)
       VALUES ($1, 'root@platform.test', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Platform Root')`,
      [SUPER_ADMIN_ID]
    )
  }, 240_000)

  afterAll(async () => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    bucketKeys.clear()
    recordedDeleteKeys = []
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    await pglite.exec('TRUNCATE TABLE admin_audit_logs, tenants CASCADE')
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
  })

  // SC4 regression: when R2_PUBLIC_URL changes to a new CDN host, DB URLs still pointing at
  // the old CDN host must still protect their R2 keys from being treated as orphans and deleted.
  it('SC4_regression_old_cdn_host_url_protects_live_object_and_deletes_only_orphan', async () => {
    const slug = 'acme-shop'
    const liveKey = `${slug}/ab/live.png`
    const orphanKey = `${slug}/ab/orphan.png`

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111101',
      slug,
      `https://old-cdn.example.com/${liveKey}`
    )
    bucketKeys.add(liveKey)
    bucketKeys.add(orphanKey)

    const { GET, POST } = await loadRouteWithPublicUrl('https://new-cdn.example.com')

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as {
      plan: { keys: string[]; count: number; digest: string }
    }
    expect(getBody.plan.keys).toEqual([orphanKey])

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(200)
    const postBody = (await postRes.json()) as { deleted: number }
    expect(postBody.deleted).toBe(1)

    expect(recordedDeleteKeys).not.toContain(liveKey)
    expect(recordedDeleteKeys).toEqual([orphanKey])
    expect(bucketKeys.has(liveKey)).toBe(true)
    expect(bucketKeys.has(orphanKey)).toBe(false)
  })

  it('never_plans_or_deletes_an_object_of_the_reserved_staff_document_space', async () => {
    // Station 4.13, P1-1: the object of a live document of the staff file is
    // not named by any column of the generic scan (the key lives in
    // staff_documents.object_key), and the generic cleanup would take it for
    // a leftover. The reserved key space is excluded from the plan, and the
    // removal of those objects belongs to the dedicated path of the station.
    const staffKey =
      'private/staff-documents/33333333-3333-4333-8333-333333333333/' +
      '55555555-5555-4555-8555-555555555555.pdf'
    const orphanKey = 'orphan-tenant/ab/orphan.png'

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111109',
      'orphan-tenant',
      'https://cdn.example.com/orphan-tenant/ab/live.png'
    )
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ('33333333-3333-4333-8333-333333333333', 'Salon', 'salon-reserved', 'r@salon.test')`
    )
    await pglite.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES ('44444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333', 'staff@salon.test', 'h', 'Staff', 'technician')`
    )
    await pglite.query(
      `INSERT INTO staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       VALUES ('55555555-5555-4555-8555-555555555555', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444',
               'residence_permit', '2027-01-12', '${staffKey}', 'application/pdf', 'pdf', 4096, '44444444-4444-4444-8444-444444444444')`
    )
    bucketKeys.add(staffKey)
    bucketKeys.add(orphanKey)
    // Station 4.13, P1-1: the health of the mapping is the intersection of
    // the objects that are NOT of a reserved space with the references of
    // the database. The bucket holds a live object here, so the mapping is
    // healthy and the cleanup runs; the case of a bucket that holds NO live
    // object outside the reserved space is refused, and it is covered by the
    // test below.
    bucketKeys.add('orphan-tenant/ab/live.png')

    const { GET, POST } = await loadRouteWithPublicUrl('https://cdn.example.com')

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as {
      plan: { keys: string[]; count: number; digest: string }
    }
    expect(getBody.plan.keys).toEqual([orphanKey])
    expect(getBody.plan.keys).not.toContain(staffKey)

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(200)

    expect(recordedDeleteKeys).toEqual([orphanKey])
    expect(recordedDeleteKeys).not.toContain(staffKey)
    expect(bucketKeys.has(staffKey)).toBe(true)
  })

  it('keeps_the_key_of_a_live_staff_document_as_a_live_reference_of_the_cleanup', async () => {
    // Station 4.13, P1-1: the key of a document of the staff file lives in
    // staff_documents.object_key, a column that is named neither _url nor
    // _path, so the generic scan of the columns never reads it. The column
    // is read EXPLICITLY: the key of a live document is a live reference of
    // the cleanup, and not only an object of a reserved space that the plan
    // skips.
    const staffKey =
      'private/staff-documents/33333333-3333-4333-8333-333333333333/' +
      '55555555-5555-4555-8555-555555555555.pdf'

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ('33333333-3333-4333-8333-333333333333', 'Salon', 'salon-live-ref', 'r@salon.test')`
    )
    await pglite.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role) VALUES ('44444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333', 'staff@salon.test', 'h', 'Staff', 'technician')`
    )
    await pglite.query(
      `INSERT INTO staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES ('55555555-5555-4555-8555-555555555555', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', 'residence_permit', '2027-01-12', '${staffKey}', 'application/pdf', 'pdf', 4096, '44444444-4444-4444-8444-444444444444')`
    )
    bucketKeys.add(staffKey)

    const { analyzeBucket, collectReferencedKeys } = await loadRouteWithPublicUrl(
      'https://cdn.example.com',
    )

    // The column is read: the key of the live document is a reference.
    const { keys } = await collectReferencedKeys()
    expect(keys.has(staffKey)).toBe(true)

    // The planning path keeps it: it is in the keep-set and it is not an
    // orphan.
    const analysis = await analyzeBucket()
    expect(analysis.keepKeys.has(staffKey)).toBe(true)
    expect(analysis.orphanedKeys).not.toContain(staffKey)
    expect(analysis.allKeys).toContain(staffKey)
  })

  it('r2_public_url_unset_returns_503_and_sends_no_delete', async () => {
    const slug = 'unset-cdn'
    const liveKey = `${slug}/ab/live.png`
    const orphanKey = `${slug}/ab/orphan.png`

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111102',
      slug,
      `https://cdn.example.com/${liveKey}`
    )
    bucketKeys.add(liveKey)
    bucketKeys.add(orphanKey)

    const { POST } = await loadRouteWithPublicUrl(undefined)

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: '0'.repeat(64),
      })
    )
    expect(postRes.status).toBe(503)
    expect(recordedDeleteKeys).toHaveLength(0)
    expect(bucketKeys.has(liveKey)).toBe(true)
    expect(bucketKeys.has(orphanKey)).toBe(true)
  })

  it('mapping_broken_returns_409_and_reports_mapping_unhealthy', async () => {
    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111103',
      'mapped-tenant',
      'https://cdn.example.com/other-prefix/ab/referenced.png'
    )
    bucketKeys.add('unmatched-prefix/ab/obj1.png')
    bucketKeys.add('unmatched-prefix/ab/obj2.png')

    const { GET, POST } = await loadRouteWithPublicUrl('https://cdn.example.com')

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as {
      config: { publicUrlConfigured: boolean; mappingHealthy: boolean }
      plan: { digest: string }
    }
    expect(getBody.config.mappingHealthy).toBe(false)

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(409)
    expect(recordedDeleteKeys).toHaveLength(0)
    expect(bucketKeys.size).toBe(2)
  })

  it('reserved_keys_never_prove_that_the_mapping_of_the_bucket_is_healthy', async () => {
    // Station 4.13, P1-1: the health of the mapping is the REAL intersection
    // of the objects of the bucket and the references of the database, and
    // the reserved key spaces are not part of that intersection: a bucket
    // that holds a reserved key and leftovers, and no object that a row
    // names, is a bucket whose mapping is broken. The reserved key is never
    // a proof that the mapping works, and NOTHING is deleted.
    const staffKey =
      'private/staff-documents/33333333-3333-4333-8333-333333333333/' +
      '55555555-5555-4555-8555-555555555555.pdf'
    const orphanKey = 'reserved-only-tenant/ab/orphan.png'

    // The database holds a reference that names no object of the bucket: the
    // keep-set is not empty, and it matches no object of the bucket.
    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111110',
      'reserved-only-tenant',
      'https://cdn.example.com/elsewhere/ab/referenced.png'
    )
    bucketKeys.add(staffKey)
    bucketKeys.add(orphanKey)

    const { GET, POST } = await loadRouteWithPublicUrl('https://cdn.example.com')

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as {
      config: { mappingHealthy: boolean }
      summary: { totalR2Objects: number; orphanedObjects: number }
      plan: { keys: string[]; digest: string }
    }
    expect(getBody.config.mappingHealthy).toBe(false)
    expect(getBody.summary.totalR2Objects).toBe(2)
    // The reserved key is never an orphan of the plan.
    expect(getBody.plan.keys).toEqual([orphanKey])

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(409)
    expect(recordedDeleteKeys).toHaveLength(0)
    expect(bucketKeys.size).toBe(2)
  })

  it('stale_digest_after_bucket_change_returns_409_and_deletes_nothing', async () => {
    const slug = 'stale-digest'
    const liveKey = `${slug}/ab/live.png`
    const firstOrphan = `${slug}/ab/orphan-1.png`
    const addedOrphan = `${slug}/ab/orphan-2.png`

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111104',
      slug,
      `https://cdn.example.com/${liveKey}`
    )
    bucketKeys.add(liveKey)
    bucketKeys.add(firstOrphan)

    const { GET, POST } = await loadRouteWithPublicUrl('https://cdn.example.com')

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as { plan: { digest: string } }

    bucketKeys.add(addedOrphan)

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(409)
    expect(recordedDeleteKeys).toHaveLength(0)
    expect(bucketKeys.has(liveKey)).toBe(true)
    expect(bucketKeys.has(firstOrphan)).toBe(true)
    expect(bucketKeys.has(addedOrphan)).toBe(true)
  })

  it('cap_500_deletes_first_500_sorted_orphans_and_leaves_501st', async () => {
    const slug = 'cap-tenant'
    const liveKey = `${slug}/ab/live.png`

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111105',
      slug,
      `https://cdn.example.com/${liveKey}`
    )
    bucketKeys.add(liveKey)

    const allOrphans: string[] = []
    for (let i = 1; i <= 501; i++) {
      const key = `${slug}/orphans/file-${String(i).padStart(3, '0')}.png`
      allOrphans.push(key)
      bucketKeys.add(key)
    }
    const sortedOrphans = [...allOrphans].sort()
    const expectedDeleted = sortedOrphans.slice(0, 500)
    const expectedRemaining = sortedOrphans[500]

    const { GET, POST } = await loadRouteWithPublicUrl('https://cdn.example.com')

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as {
      plan: { count: number; totalOrphansInScope: number; cap: number; digest: string }
    }
    expect(getBody.plan.count).toBe(500)
    expect(getBody.plan.totalOrphansInScope).toBe(501)
    expect(getBody.plan.cap).toBe(500)

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(200)
    const postBody = (await postRes.json()) as { deleted: number }
    expect(postBody.deleted).toBe(500)

    expect(recordedDeleteKeys).toEqual(expectedDeleted)
    expect(bucketKeys.has(expectedRemaining)).toBe(true)
    expect(bucketKeys.has(liveKey)).toBe(true)
    expect(bucketKeys.size).toBe(2)
  })

  it('successful_post_writes_planned_audit_log_with_plan_keys', async () => {
    const slug = 'audit-tenant'
    const liveKey = `${slug}/ab/live.png`
    const orphanA = `${slug}/ab/orphan-a.png`
    const orphanB = `${slug}/ab/orphan-b.png`

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111106',
      slug,
      `https://cdn.example.com/${liveKey}`
    )
    bucketKeys.add(liveKey)
    bucketKeys.add(orphanB)
    bucketKeys.add(orphanA)

    const { GET, POST } = await loadRouteWithPublicUrl('https://cdn.example.com')

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as { plan: { keys: string[]; digest: string } }

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(200)

    const auditRows = await readAuditRows()
    const plannedRow = auditRows.find((row) => row.details.event === 'r2_cleanup_planned')
    expect(plannedRow).toBeDefined()
    expect(plannedRow).toMatchObject({
      super_admin_id: SUPER_ADMIN_ID,
      action: 'delete',
      resource: 'r2_storage',
      details: {
        event: 'r2_cleanup_planned',
        keys: getBody.plan.keys,
      },
    })
  })

  it('audit_insert_failure_aborts_with_500_and_sends_no_delete', async () => {
    const slug = 'audit-fail'
    const liveKey = `${slug}/ab/live.png`
    const orphanKey = `${slug}/ab/orphan.png`

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111107',
      slug,
      `https://cdn.example.com/${liveKey}`
    )
    bucketKeys.add(liveKey)
    bucketKeys.add(orphanKey)

    // Session points to a superAdminId with no row in super_admins so the FK constraint fails
    const { GET, POST } = await loadRouteWithPublicUrl(
      'https://cdn.example.com',
      MISSING_SUPER_ADMIN_ID
    )

    const getRes = await GET(getRequest())
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as { plan: { digest: string } }

    const postRes = await POST(
      postRequest({
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(500)
    expect(recordedDeleteKeys).toHaveLength(0)
    expect(bucketKeys.has(orphanKey)).toBe(true)
    expect(await readAuditRows()).toHaveLength(0)
  })

  it('prefix_scoping_plans_and_deletes_only_matching_prefix', async () => {
    const liveKey = 'live-tenant/ab/live.png'
    const alphaOrphan = 'alpha/ab/orphan.png'
    const betaOrphan = 'beta/ab/orphan.png'

    await seedTenantLogo(
      '11111111-1111-4111-8111-111111111108',
      'live-tenant',
      `https://cdn.example.com/${liveKey}`
    )
    bucketKeys.add(liveKey)
    bucketKeys.add(alphaOrphan)
    bucketKeys.add(betaOrphan)

    const { GET, POST } = await loadRouteWithPublicUrl('https://cdn.example.com')

    const getRes = await GET(getRequest('alpha/'))
    expect(getRes.status).toBe(200)
    const getBody = (await getRes.json()) as {
      plan: { prefix: string; keys: string[]; digest: string }
    }
    expect(getBody.plan.prefix).toBe('alpha/')
    expect(getBody.plan.keys).toEqual([alphaOrphan])

    const postRes = await POST(
      postRequest({
        prefix: 'alpha/',
        confirm: true,
        digest: getBody.plan.digest,
      })
    )
    expect(postRes.status).toBe(200)
    const postBody = (await postRes.json()) as { deleted: number }
    expect(postBody.deleted).toBe(1)

    expect(recordedDeleteKeys).toEqual([alphaOrphan])
    expect(bucketKeys.has(alphaOrphan)).toBe(false)
    expect(bucketKeys.has(betaOrphan)).toBe(true)
    expect(bucketKeys.has(liveKey)).toBe(true)
  })
})
