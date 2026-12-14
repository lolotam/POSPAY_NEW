/** @jest-environment node */
/**
 * B3 (2026-12-06) - the upload routes detect the real type of an uploaded file from its
 * magic bytes instead of trusting the MIME type and the file name the client sent.
 *
 * Every route that accepts an upload refuses renamed content (HTML bytes sent as image/png)
 * with 400 and an error code, and stores nothing. A file whose bytes really are an image is
 * stored with the detected type and extension, whatever the client declared or called it.
 *
 * The object storage is mocked: nothing really leaves the process.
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

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const ITEM_ID = '44444444-4444-4444-8444-444444444444'
const PURCHASE_ID = '55555555-5555-4555-8555-555555555555'
const VEHICLE_TYPE_ID = '66666666-6666-4666-8666-666666666666'
const VEHICLE_ID = '77777777-7777-4777-8777-777777777777'
const WORK_ORDER_ID = '88888888-8888-4888-8888-888888888888'
const INSPECTION_ID = '99999999-9999-4999-8999-999999999999'
const ESTIMATE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FILE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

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
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => ({
    user: {
      id: USER_ID,
      tenantId: TENANT_ID,
      tenantSlug: 'signature-company',
      role: 'owner',
      businessType: 'retail',
    },
  })),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({
    user: { accountId: ACCOUNT_ID, email: 'owner@example.com' },
  })),
}))

jest.mock('@/lib/auth/roles', () => ({
  ...jest.requireActual('@/lib/auth/roles'),
  requirePermission: jest.fn(() => null),
}))

// The quota has its own regression test; here it only has to let the upload through.
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
  adjustFileStorage: jest.fn(async () => {}),
}))

// The import job runs in the background; it is not part of what these tests check.
jest.mock('@/lib/import-export/run-import-job', () => ({
  runImportJob: jest.fn(async () => {}),
}))

const objectStore = new Map<string, Buffer>()

jest.mock('@/lib/files/r2', () => ({
  // The private bucket is configured in this test (PR #230): its guards pass.
  assertPrivateStorageForUrls: jest.fn(),
  assertPrivateStorageConfigured: jest.fn(),
  isPrivateKey: jest.requireActual('@/lib/files/r2').isPrivateKey,
  normalizeObjectKey: jest.requireActual('@/lib/files/r2').normalizeObjectKey,
  uploadToR2: jest.fn(async (key: string, buffer: Buffer, _contentType?: string) => {
    objectStore.set(key, buffer)
    return `https://r2.test/${key}`
  }),
  deleteFromR2: jest.fn(async (key: string) => {
    objectStore.delete(key)
    return true
  }),
  getFromR2: jest.fn(async (key: string) => {
    const buffer = objectStore.get(key)
    return buffer ? { buffer, contentType: 'image/png' } : null
  }),
  existsInR2: jest.fn(async () => false),
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async () => 0),
  cdnUrl: jest.fn((key: string) => `https://r2.test/${key}`),
  keyFromUrl: jest.fn((url: string) =>
    url.startsWith('https://r2.test/') ? url.slice('https://r2.test/'.length) : null
  ),
  isR2PublicUrlConfigured: jest.fn(() => true),
}))

jest.mock('@/lib/files/thumbnail', () => ({
  generateThumbnail: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// Station 1.9b: the attachment routes and the inspection photos ask for the
// branch scope of the request inside the tenant callback. This test mocks
// `withTenant`, so no scope is ever loaded; the company scope is the answer
// of a company user, so every row of the fixtures stays visible.
jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

import { uploadToR2 } from '@/lib/files/r2'
import { htmlBytes, ooxmlZip, pngBytes, utf8Bytes } from '@/test-utils/file-fixtures'
import { POST as uploadFile } from '@/app/api/files/route'
import { POST as uploadFileVersion } from '@/app/api/files/[id]/versions/route'
import { PUT as updateFile } from '@/app/api/files/[id]/route'
import { GET as getThumbnail } from '@/app/api/files/[id]/thumbnail/route'
import { POST as uploadItemImage } from '@/app/api/items/[id]/image/route'
import { POST as uploadLogo } from '@/app/api/settings/logo/route'
import { POST as uploadEstimateAttachment } from '@/app/api/insurance-estimates/[id]/attachments/route'
import { POST as uploadDiagram } from '@/app/api/vehicle-types/[id]/diagram/route'
import { POST as uploadInspectionPhoto } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'
import { POST as uploadPurchaseAttachment } from '@/app/api/purchases/[id]/attachments/route'
import { POST as uploadAvatar } from '@/app/api/account/avatar/route'
import { POST as previewImport } from '@/app/api/import/preview/route'
import { POST as parseImportHeaders } from '@/app/api/import/parse-headers/route'
import { POST as executeImport } from '@/app/api/import/execute/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockUploadToR2 = uploadToR2 as jest.Mock

const PNG_BYTES = pngBytes()
const HTML_BYTES = htmlBytes()
const CSV_BYTES = utf8Bytes('name,sku,sellingPrice\nWidget,W-1,10.5\n')
const PDF_BYTES = utf8Bytes('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n')

function multipartRequest(
  url: string,
  field: string,
  bytes: Uint8Array<ArrayBuffer>,
  fileName: string,
  type: string
): NextRequest {
  const form = new FormData()
  form.append(field, new File([bytes], fileName, { type }))
  return new NextRequest(url, { method: 'POST', body: form })
}

function importRequest(
  url: string,
  bytes: Uint8Array<ArrayBuffer>,
  fileName: string,
  type: string
): NextRequest {
  const form = new FormData()
  form.append('file', new File([bytes], fileName, { type }))
  form.append('entity', 'items')
  return new NextRequest(url, { method: 'POST', body: form })
}

async function countFiles(): Promise<number> {
  const rows = await testDb.select().from(schema.files)
  return rows.length
}

/** An upload route that accepts an image. */
interface ImageRoute {
  label: string
  post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) => Promise<Response>
  storedType: () => Promise<string | null | undefined>
}

/** The upload routes that accept an image. */
const IMAGE_ROUTES: ImageRoute[] = [
  {
    label: 'the file manager',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadFile(multipartRequest('http://localhost/api/files', 'file', bytes, fileName, type)),
    storedType: async () => {
      const rows = await testDb.select().from(schema.files)
      return rows[0]?.fileType
    },
  },
  {
    label: 'a new file version',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadFileVersion(
        multipartRequest('http://localhost/api/files/1/versions', 'file', bytes, fileName, type),
        { params: Promise.resolve({ id: FILE_ID }) }
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.files)
      return rows[0]?.fileType
    },
  },
  {
    label: 'a purchase attachment',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadPurchaseAttachment(
        multipartRequest(
          'http://localhost/api/purchases/1/attachments',
          'file',
          bytes,
          fileName,
          type
        ),
        { params: Promise.resolve({ id: PURCHASE_ID }) }
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.files)
      return rows[0]?.fileType
    },
  },
  {
    label: 'an estimate attachment',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadEstimateAttachment(
        multipartRequest(
          'http://localhost/api/insurance-estimates/1/attachments',
          'file',
          bytes,
          fileName,
          type
        ),
        { params: Promise.resolve({ id: ESTIMATE_ID }) }
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.files)
      return rows[0]?.fileType
    },
  },
  {
    label: 'a vehicle type diagram',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadDiagram(
        multipartRequest('http://localhost/api/vehicle-types/1/diagram', 'file', bytes, fileName, type),
        { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) }
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.files)
      return rows[0]?.fileType
    },
  },
  {
    label: 'an inspection photo',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadInspectionPhoto(
        multipartRequest(
          'http://localhost/api/work-orders/1/inspections/1/photos',
          'file',
          bytes,
          fileName,
          type
        ),
        { params: Promise.resolve({ id: WORK_ORDER_ID, inspectionId: INSPECTION_ID }) }
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.files)
      return rows[0]?.fileType
    },
  },
  {
    label: 'an item image',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadItemImage(
        multipartRequest('http://localhost/api/items/1/image', 'image', bytes, fileName, type),
        { params: Promise.resolve({ id: ITEM_ID }) }
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.items)
      return rows[0]?.imageUrl
    },
  },
  {
    label: 'the company logo',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadLogo(
        multipartRequest('http://localhost/api/settings/logo', 'logo', bytes, fileName, type)
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.tenants)
      return rows[0]?.logoUrl
    },
  },
  {
    label: 'the account avatar',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      uploadAvatar(
        multipartRequest('http://localhost/api/account/avatar', 'avatar', bytes, fileName, type)
      ),
    storedType: async () => {
      const rows = await testDb.select().from(schema.accounts)
      return rows[0]?.avatarUrl
    },
  },
]

/** An import route: it reads a spreadsheet or a CSV. */
interface ImportRoute {
  label: string
  post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) => Promise<Response>
}

/** The import routes: they read a spreadsheet or a CSV. */
const IMPORT_ROUTES: ImportRoute[] = [
  {
    label: 'the import preview',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      previewImport(
        importRequest('http://localhost/api/import/preview', bytes, fileName, type)
      ),
  },
  {
    label: 'the import header parser',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      parseImportHeaders(
        importRequest('http://localhost/api/import/parse-headers', bytes, fileName, type)
      ),
  },
  {
    label: 'the import executor',
    post: (bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string) =>
      executeImport(
        importRequest('http://localhost/api/import/execute', bytes, fileName, type)
      ),
  },
]

describe('the upload routes detect the real file type from the magic bytes (B3, 2026-12-06)', () => {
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
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    objectStore.clear()

    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM file_audit_logs;
      DELETE FROM file_versions;
      DELETE FROM files;
      DELETE FROM items;
      DELETE FROM users;
      DELETE FROM branches;
      DELETE FROM activities;
      DELETE FROM tenants;
      DELETE FROM accounts;
      DELETE FROM purchases;
      DELETE FROM vehicle_inspections;
      DELETE FROM work_orders;
      DELETE FROM vehicles;
      DELETE FROM vehicle_types;
      DELETE FROM insurance_estimates;
      COMMIT;
    `)

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Signature Company',
      slug: 'signature-company',
      email: 'signature@example.com',
      primaryOwnerId: USER_ID,
    })
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@example.com',
      fullName: 'Signature Owner',
      passwordHash: 'hash',
      role: 'owner',
    })
    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: 'hash',
      fullName: 'Signature Owner',
      phone: '+96550000001',
    })
    await testDb.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Test Widget',
      sku: 'W-1',
    })
    await testDb.insert(schema.purchases).values({
      id: PURCHASE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      purchaseNo: 'PO-1',
    })
    await testDb.insert(schema.vehicleTypes).values({
      id: VEHICLE_TYPE_ID,
      tenantId: TENANT_ID,
      name: 'Test Sedan',
      bodyType: 'sedan',
    })
    await testDb.insert(schema.vehicles).values({
      id: VEHICLE_ID,
      tenantId: TENANT_ID,
      make: 'Toyota',
      model: 'Corolla',
    })
    await testDb.insert(schema.workOrders).values({
      id: WORK_ORDER_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      orderNo: 'WO-1',
    })
    await testDb.insert(schema.vehicleInspections).values({
      id: INSPECTION_ID,
      tenantId: TENANT_ID,
      workOrderId: WORK_ORDER_ID,
      vehicleId: VEHICLE_ID,
    })
    await testDb.insert(schema.insuranceEstimates).values({
      id: ESTIMATE_ID,
      tenantId: TENANT_ID,
      estimateNo: 'EST-1',
    })
    // A file to add a version to (with an existing thumbnail that must reset on a non-image version).
    await testDb.insert(schema.files).values({
      id: FILE_ID,
      tenantId: TENANT_ID,
      fileName: 'photo.png',
      fileUrl: 'https://r2.test/signature-company/aa/aaaaaaaaaaaa-1.png',
      fileSize: PNG_BYTES.length,
      fileType: 'image/png',
      contentHash: 'a'.repeat(64),
      thumbnailUrl: 'https://r2.test/signature-company/aa/aaaaaaaaaaaa-1-thumb.jpg',
      imageWidth: 200,
      imageHeight: 150,
      uploadedBy: USER_ID,
    })
  })

  describe('the routes that accept an image', () => {
    test.each(IMAGE_ROUTES)(
      '$label refuses HTML bytes sent as image/png and stores nothing',
      async (route) => {
        const storedBefore = await countFiles()

        const res = await route.post(HTML_BYTES, 'evil.png', 'image/png')

        expect(res.status).toBe(400)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('INVALID_FILE_TYPE')

        expect(mockUploadToR2).not.toHaveBeenCalled()
        expect(await countFiles()).toBe(storedBefore)
      }
    )

    test.each(IMAGE_ROUTES)(
      '$label stores a real PNG with the detected type, whatever the client declared',
      async (route) => {
        // The client sends a misleading name and a generic type: the content decides.
        const res = await route.post(PNG_BYTES, 'report.pdf', 'application/octet-stream')

        expect(res.status).toBe(200)

        expect(mockUploadToR2).toHaveBeenCalledTimes(1)
        const [key, , contentType] = mockUploadToR2.mock.calls[0]
        expect(key.endsWith('.png')).toBe(true)
        expect(contentType).toBe('image/png')

        const stored = await route.storedType()
        if (stored && (stored.startsWith('http') || stored.startsWith('/storage'))) {
          expect(stored.endsWith('.png')).toBe(true)
        } else {
          expect(stored).toBe('image/png')
        }
      }
    )

    it('refuses PNG bytes the client declared as a GIF', async () => {
      const storedBefore = await countFiles()

      const res = await uploadFile(
        multipartRequest('http://localhost/api/files', 'file', PNG_BYTES, 'photo.gif', 'image/gif')
      )

      expect(res.status).toBe(400)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('FILE_TYPE_MISMATCH')
      expect(await countFiles()).toBe(storedBefore)
    })
  })

  describe('the import routes', () => {
    test.each(IMPORT_ROUTES)(
      '$label refuses HTML bytes sent as a CSV and imports nothing',
      async (route) => {
        const res = await route.post(HTML_BYTES, 'items.csv', 'text/csv')

        expect(res.status).toBe(400)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('INVALID_FILE_TYPE')

        const rows = await testDb.select().from(schema.items)
        expect(rows).toHaveLength(1)
      }
    )

    test.each(IMPORT_ROUTES)(
      '$label refuses HTML bytes named .png declared image/png and imports nothing',
      async (route) => {
        const res = await route.post(HTML_BYTES, 'evil.png', 'image/png')

        expect(res.status).toBe(400)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('INVALID_FILE_TYPE')

        const rows = await testDb.select().from(schema.items)
        expect(rows).toHaveLength(1)
      }
    )

    test.each(IMPORT_ROUTES)(
      '$label accepts a real CSV the client sent without a MIME type',
      async (route) => {
        const res = await route.post(CSV_BYTES, 'items.csv', 'application/octet-stream')

        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.items)
        expect(rows).toHaveLength(1)
      }
    )

    it('refuses a spreadsheet whose bytes are named .csv', async () => {
      const spreadsheet = ooxmlZip('xl/workbook.xml')
      const res = await previewImport(
        importRequest('http://localhost/api/import/preview', spreadsheet, 'items.csv', 'text/csv')
      )

      expect(res.status).toBe(400)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('FILE_TYPE_MISMATCH')
    })
  })

  describe('file versioning and privacy toggle', () => {
    it('resets thumbnail dimensions when a new version is uploaded as a non-image', async () => {
      const res = await uploadFileVersion(
        multipartRequest(
          'http://localhost/api/files/1/versions',
          'file',
          PDF_BYTES,
          'report.pdf',
          'application/pdf'
        ),
        { params: Promise.resolve({ id: FILE_ID }) }
      )

      expect(res.status).toBe(200)
      const row = await testDb.query.files.findFirst({
        where: eq(schema.files.id, FILE_ID),
      })
      expect(row?.fileType).toBe('application/pdf')
      expect(row?.thumbnailUrl).toBeNull()
      expect(row?.imageWidth).toBeNull()
      expect(row?.imageHeight).toBeNull()
    })

    it('keeps the stored type and the stored key when renamed first and toggled private later', async () => {
      const upload = await uploadFile(
        multipartRequest('http://localhost/api/files', 'file', PNG_BYTES, 'photo.png', 'image/png')
      )
      expect(upload.status).toBe(200)
      const created = (await upload.json()) as { id: string }

      // Rename the display name in one request.
      const renameRes = await updateFile(
        new NextRequest(`http://localhost/api/files/${created.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: 'holiday.html' }),
        }),
        { params: Promise.resolve({ id: created.id }) }
      )
      expect(renameRes.status).toBe(200)

      // Toggle privacy in a separate later request; the new key must still follow stored fileType.
      const privacyRes = await updateFile(
        new NextRequest(`http://localhost/api/files/${created.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isPrivate: true }),
        }),
        { params: Promise.resolve({ id: created.id }) }
      )
      expect(privacyRes.status).toBe(200)

      const row = await testDb.query.files.findFirst({
        where: eq(schema.files.id, created.id),
      })
      expect(row?.fileName).toBe('holiday.html')
      expect(row?.fileType).toBe('image/png')
      expect(row?.fileUrl.endsWith('.png')).toBe(true)
      expect(row?.isPrivate).toBe(true)
    })

    it('redirects thumbnail fallback to CDN only for safe inline images and serves others with attachment + nosniff', async () => {
      const safeId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
      const svgId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
      const safeKey = 'signature-company/bb/safe.png'
      const svgKey = 'signature-company/bb/legacy.svg'
      objectStore.set(safeKey, Buffer.from(PNG_BYTES))
      objectStore.set(svgKey, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))

      await testDb.insert(schema.files).values([
        {
          id: safeId,
          tenantId: TENANT_ID,
          fileName: 'safe.png',
          fileUrl: `https://r2.test/${safeKey}`,
          fileSize: PNG_BYTES.length,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          thumbnailUrl: null,
          isPrivate: false,
          uploadedBy: USER_ID,
        },
        {
          id: svgId,
          tenantId: TENANT_ID,
          fileName: 'legacy.svg',
          fileUrl: `https://r2.test/${svgKey}`,
          fileSize: 64,
          fileType: 'image/svg+xml',
          contentHash: 'c'.repeat(64),
          thumbnailUrl: null,
          isPrivate: false,
          uploadedBy: USER_ID,
        },
      ])

      const safeRes = await getThumbnail(
        new NextRequest(`http://localhost/api/files/${safeId}/thumbnail`),
        { params: Promise.resolve({ id: safeId }) }
      )
      expect(safeRes.status).toBe(307)
      expect(safeRes.headers.get('location')).toBe(`https://r2.test/${safeKey}`)

      const svgRes = await getThumbnail(
        new NextRequest(`http://localhost/api/files/${svgId}/thumbnail`),
        { params: Promise.resolve({ id: svgId }) }
      )
      expect(svgRes.status).toBe(200)
      expect(svgRes.headers.get('content-disposition')).toMatch(/^attachment;/)
      expect(svgRes.headers.get('x-content-type-options')).toBe('nosniff')
    })
  })
})
