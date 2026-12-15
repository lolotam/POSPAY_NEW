/** @jest-environment node */

/**
 * A URL that comes from a request body is proven before a row of the company
 * names it (round-1 review of fix/body-url-lock):
 *
 *   - POST /api/items takes `imageUrl` from the body, like PUT /api/items/[id];
 *   - the vehicle documents (POST and PUT) and the logo of the setup seed take
 *     their URL from the body too, so they can no longer plant a row that later
 *     "proves" an object of another company;
 *   - the URL has to be on the configured storage host, and the row stores the
 *     canonical form of it;
 *   - the proof is a trusted row (the files table, or a table whose every
 *     writer verifies), and every naming row is locked;
 *   - a per-key advisory lock is taken before the reference scan, by the reuse
 *     and by the release, so the two serialize.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type Recorded = { text: string; values: unknown[] }
const recorded: Recorded[] = []

/** Runs once, on the connection of the request, right before the first locked read. */
let beforeLockedRead: ((run: (text: string, values?: unknown[]) => Promise<unknown>) => Promise<void>) | null = null

/** Runs once, on the connection of the request, right before the update of a document. */
let beforeDocumentUpdate: ((run: (text: string, values?: unknown[]) => Promise<unknown>) => Promise<void>) | null = null

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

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
  auth: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkPriceChangeAnomalies: jest.fn() }))
jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
  }
})

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { POST as createItem } from '@/app/api/items/route'
import { POST as createDocument } from '@/app/api/vehicle-documents/route'
import { PUT as updateDocument } from '@/app/api/vehicle-documents/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-0000000b0001'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-0000000b0002'
const USER_ID = '22222222-2222-4222-8222-0000000b0001'
const OTHER_ITEM_ID = '55555555-5555-4555-8555-5555555b0002'
const OWN_FILE_ID = 'b2600000-0000-4000-8000-0000000000a1'
const DOCUMENT_ID = '77777777-7777-4777-8777-7777777b0001'
const LEGACY_DOCUMENT_ID = '77777777-7777-4777-8777-7777777b0002'
const STAFF_DOCUMENT_ID = '88888888-8888-4888-8888-8888888b0001'
const SLUG = 'trust-chain'

const OWN_URL = 'https://cdn.example.com/trust-chain/ab/own.png'
const ITEMS_NAMED_URL = 'https://cdn.example.com/trust-chain/cd/from-item.png'
const FOREIGN_URL = 'https://cdn.example.com/other-co/ab/own.png'
const UNNAMED_URL = 'https://cdn.example.com/trust-chain/zz/nobody.png'
const FOREIGN_HOST_URL = 'https://evil.example.com/trust-chain/ab/own.png'
const PRIVATE_ON_PUBLIC_HOST = 'https://cdn.example.com/private/trust-chain/ab/secret.png'
const DOCUMENT_URL = 'https://cdn.example.com/trust-chain/ef/document.pdf'

function ownFileRow() {
  return {
    id: OWN_FILE_ID, tenantId: TENANT_ID, fileName: 'own.png', fileType: 'image/png', fileSize: 10,
    isPrivate: false, isFolder: false, fileUrl: OWN_URL, contentHash: 'own-hash', uploadedBy: USER_ID,
  }
}

function createItemRequest(body: Record<string, unknown>) {
  return createItem(new NextRequest('http://localhost/api/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Created item', sellingPrice: '1.000', ...body }),
  }))
}

function createDocumentRequest(body: Record<string, unknown>) {
  return createDocument(new NextRequest('http://localhost/api/vehicle-documents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ documentType: 'other', name: 'Document', ...body }),
  }))
}

function updateDocumentRequest(body: Record<string, unknown>) {
  return updateDocument(
    new NextRequest('http://localhost/api/vehicle-documents/' + DOCUMENT_ID, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: DOCUMENT_ID }) },
  )
}

async function itemsNamed(name: string) {
  return withoutTenant((tx) => tx.select({ id: schema.items.id, imageUrl: schema.items.imageUrl })
    .from(schema.items).where(eq(schema.items.name, name)))
}

async function documentRow() {
  const [row] = await withoutTenant((tx) => tx.select({ fileUrl: schema.vehicleDocuments.fileUrl })
    .from(schema.vehicleDocuments).where(eq(schema.vehicleDocuments.id, DOCUMENT_ID)))
  return row
}

async function documentMetadata() {
  const [row] = await withoutTenant((tx) => tx.select({
    fileType: schema.vehicleDocuments.fileType,
    fileSize: schema.vehicleDocuments.fileSize,
  }).from(schema.vehicleDocuments).where(eq(schema.vehicleDocuments.id, DOCUMENT_ID)))
  return row
}

/** The index of the first statement matching the pattern, from a start. */
function indexOf(pattern: RegExp, from = 0): number {
  return recorded.findIndex((statement, index) => index >= from && pattern.test(statement.text))
}

describe('a body url is proven before a row of the company names it (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const base = pgliteAsPool(pglite)
    testPool = {
      ...base,
      connect: async () => {
        const client = (await base.connect()) as { query: (...args: unknown[]) => Promise<unknown> }
        const query = client.query.bind(client)
        client.query = async (...args: unknown[]) => {
          const [first, second] = args as [string | { text: string; values?: unknown[] }, unknown[] | undefined]
          const text = typeof first === 'string' ? first : first.text
          recorded.push({
            text,
            values: second ?? (typeof first === 'object' ? first.values : undefined) ?? [],
          })
          if (beforeLockedRead && /for share skip locked/i.test(text)) {
            const hook = beforeLockedRead
            beforeLockedRead = null
            await hook((statement, values) => query(statement, values))
          }
          if (beforeDocumentUpdate && /update "vehicle_documents"/i.test(text)) {
            const hook = beforeDocumentUpdate
            beforeDocumentUpdate = null
            await hook((statement, values) => query(statement, values))
          }
          return query(...args)
        }
        return client as never
      },
    } as ReturnType<typeof pgliteAsPool>
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: USER_ID, email: 'owner@trust-chain.test', name: 'Owner', role: 'owner', tenantId: TENANT_ID,
        tenantSlug: SLUG, businessType: 'retail', isOwner: true, mode: 'company',
      },
    })
    ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(USER_ID)
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_ID, name: 'Trust Chain', slug: SLUG, email: 'owner@trust-chain.test', businessType: 'retail', currency: 'KWD' },
        { id: OTHER_TENANT_ID, name: 'Other Co', slug: 'other-co', email: 'owner@other.test', businessType: 'retail', currency: 'KWD' },
      ])
      await tx.insert(schema.users).values({
        id: USER_ID, tenantId: TENANT_ID, email: 'owner@trust-chain.test', passwordHash: 'h',
        fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true,
      })
      // The trusted upload record of this company, and the object of another one.
      await tx.insert(schema.files).values([
        ownFileRow(),
        {
          tenantId: OTHER_TENANT_ID, fileName: 'own.png', fileType: 'image/png', fileSize: 10,
          isPrivate: false, isFolder: false, fileUrl: FOREIGN_URL, contentHash: 'foreign-hash',
        },
      ])
      // An item of this company whose row names an object no files row names.
      await tx.insert(schema.items).values({
        id: OTHER_ITEM_ID, tenantId: TENANT_ID, name: 'Naming item', sellingPrice: '1.000',
        imageUrl: ITEMS_NAMED_URL, imageSize: 1024,
      })
      await tx.insert(schema.vehicleDocuments).values({
        id: DOCUMENT_ID, tenantId: TENANT_ID, documentType: 'other', name: 'Document',
        fileUrl: DOCUMENT_URL, uploadedBy: USER_ID,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    beforeLockedRead = null
    beforeDocumentUpdate = null
    await withoutTenant((tx) => tx.delete(schema.items).where(eq(schema.items.name, 'Created item')))
    await withoutTenant((tx) => tx.update(schema.vehicleDocuments)
      .set({ fileUrl: DOCUMENT_URL, fileType: null, fileSize: null })
      .where(eq(schema.vehicleDocuments.id, DOCUMENT_ID)))
    await withoutTenant((tx) => tx.update(schema.files)
      .set({ fileUrl: OWN_URL }).where(eq(schema.files.id, OWN_FILE_ID)))
    recorded.length = 0
  })

  describe('POST /api/items', () => {
    it('refuses an image url that names the object of another company', async () => {
      const response = await createItemRequest({ imageUrl: FOREIGN_URL })

      expect(response.status).toBe(400)
      expect(await itemsNamed('Created item')).toEqual([])
    })

    it('refuses an image url that no row of the company names', async () => {
      const response = await createItemRequest({ imageUrl: UNNAMED_URL })

      expect(response.status).toBe(400)
      expect(await itemsNamed('Created item')).toEqual([])
    })

    it('refuses an image url that only a legacy row of the company names on the object of another company', async () => {
      // Round-2 review of fix/body-url-lock: the tables that take a url from
      // the body accepted one before the proof existed, so a row written then
      // may name an object of another company. A naming row proves a key only
      // when the key belongs to this company.
      await withoutTenant((tx) => tx.insert(schema.vehicleDocuments).values({
        id: LEGACY_DOCUMENT_ID, tenantId: TENANT_ID, documentType: 'other', name: 'Legacy document',
        fileUrl: FOREIGN_URL, uploadedBy: USER_ID,
      }))
      try {
        const response = await createItemRequest({ imageUrl: FOREIGN_URL })

        expect(response.status).toBe(400)
        expect(await itemsNamed('Created item')).toEqual([])
      } finally {
        await withoutTenant((tx) => tx.delete(schema.vehicleDocuments)
          .where(eq(schema.vehicleDocuments.id, LEGACY_DOCUMENT_ID)))
      }
    })

    it('refuses an image url on another host even when a row names the same path', async () => {
      const response = await createItemRequest({ imageUrl: FOREIGN_HOST_URL })

      expect(response.status).toBe(400)
      expect(await itemsNamed('Created item')).toEqual([])
    })

    it('refuses a public address that names a private object', async () => {
      const response = await createItemRequest({ imageUrl: PRIVATE_ON_PUBLIC_HOST })

      expect(response.status).toBe(400)
      expect(await itemsNamed('Created item')).toEqual([])
    })

    it('refuses an image url whose path carries a dot segment', async () => {
      // Round-3 review of fix/body-url-lock: the key of the bucket keeps `..`
      // and the client that fetches the address removes it, so a row that
      // stored it would name one object and point at another. A legacy row of
      // the company that names such an address does not make it a source.
      const dotSegmentUrl = 'https://cdn.example.com/trust-chain/ab/../other-co/own.png'
      await withoutTenant((tx) => tx.insert(schema.vehicleDocuments).values({
        id: LEGACY_DOCUMENT_ID, tenantId: TENANT_ID, documentType: 'other', name: 'Legacy document',
        fileUrl: dotSegmentUrl, uploadedBy: USER_ID,
      }))
      try {
        const response = await createItemRequest({ imageUrl: dotSegmentUrl })

        expect(response.status).toBe(400)
        expect(await itemsNamed('Created item')).toEqual([])
      } finally {
        await withoutTenant((tx) => tx.delete(schema.vehicleDocuments)
          .where(eq(schema.vehicleDocuments.id, LEGACY_DOCUMENT_ID)))
      }
    })

    it('refuses an image url that names a document of the staff file', async () => {
      // Round-3 review of fix/body-url-lock: the objects of the staff file are
      // confidential. A row of the staff_documents table is not a proof for a
      // public body url, so the address of a document never reaches an item.
      const objectKey = `private/staff-documents/${TENANT_ID}/${STAFF_DOCUMENT_ID}.pdf`
      await withoutTenant((tx) => tx.insert(schema.staffDocuments).values({
        id: STAFF_DOCUMENT_ID, tenantId: TENANT_ID, userId: USER_ID, documentType: 'residence_permit',
        expiresOn: '2027-12-13', objectKey, mimeType: 'application/pdf', extension: 'pdf',
        fileSize: 1024, uploadedBy: USER_ID,
      }))
      try {
        const response = await createItemRequest({
          imageUrl: `/storage/private/${objectKey.slice('private/'.length)}`,
        })

        expect(response.status).toBe(400)
        expect(await itemsNamed('Created item')).toEqual([])
      } finally {
        await withoutTenant((tx) => tx.delete(schema.staffDocuments)
          .where(eq(schema.staffDocuments.id, STAFF_DOCUMENT_ID)))
      }
    })

    it('accepts a proven url and stores its canonical form', async () => {
      const response = await createItemRequest({ imageUrl: OWN_URL + '?v=2#top' })

      expect(response.status).toBe(200)
      expect(await itemsNamed('Created item')).toEqual([{ id: expect.any(String), imageUrl: OWN_URL }])
    })

    it('accepts a url named by a row of another table and locks that row', async () => {
      const response = await createItemRequest({ imageUrl: ITEMS_NAMED_URL })

      expect(response.status).toBe(200)
      const lock = indexOf(/from "items"[\s\S]*for share skip locked/i)
      expect(lock).toBeGreaterThanOrEqual(0)
      expect(await itemsNamed('Created item')).toEqual([{ id: expect.any(String), imageUrl: ITEMS_NAMED_URL }])
    })

    it('takes the lock of the key before it scans the references', async () => {
      const response = await createItemRequest({ imageUrl: OWN_URL })

      expect(response.status).toBe(200)
      const advisory = indexOf(/pg_advisory_xact_lock/i)
      const scan = indexOf(/from "files"/i)
      const lock = indexOf(/from "files"[\s\S]*for share skip locked/i)
      expect(advisory).toBeGreaterThanOrEqual(0)
      expect(scan).toBeGreaterThan(advisory)
      expect(lock).toBeGreaterThan(scan)
    })

    it('refuses the url when the naming row changes between the scan and the lock', async () => {
      beforeLockedRead = async (run) => {
        // The object of the row the scan found moves before the locked read:
        // the locked read has to see that the row no longer names it.
        await run('UPDATE "files" SET "file_url" = $1 WHERE "id" = $2', [
          'https://cdn.example.com/trust-chain/zz/moved.png', OWN_FILE_ID,
        ])
      }

      const response = await createItemRequest({ imageUrl: OWN_URL })

      expect(response.status).toBe(400)
      expect(await itemsNamed('Created item')).toEqual([])
    })
  })

  describe('the vehicle documents', () => {
    it('refuses a file url that no trusted row of the company names', async () => {
      const response = await createDocumentRequest({ fileUrl: UNNAMED_URL })

      expect(response.status).toBe(400)
      const rows = await withoutTenant((tx) => tx.select({ id: schema.vehicleDocuments.id })
        .from(schema.vehicleDocuments).where(eq(schema.vehicleDocuments.fileUrl, UNNAMED_URL)))
      expect(rows).toEqual([])
    })

    it('refuses a file url that names the object of another company', async () => {
      const response = await createDocumentRequest({ fileUrl: FOREIGN_URL })

      expect(response.status).toBe(400)
    })

    it('accepts a proven file url and stores its canonical form', async () => {
      const response = await createDocumentRequest({ fileUrl: OWN_URL + '?v=3' })

      expect(response.status).toBe(200)
      const [row] = await withoutTenant((tx) => tx.select({ fileUrl: schema.vehicleDocuments.fileUrl })
        .from(schema.vehicleDocuments).where(eq(schema.vehicleDocuments.fileUrl, OWN_URL)))
      expect(row).toEqual({ fileUrl: OWN_URL })
    })

    it('refuses an unproven file url on update and keeps the row', async () => {
      const response = await updateDocumentRequest({ fileUrl: UNNAMED_URL })

      expect(response.status).toBe(400)
      expect(await documentRow()).toEqual({ fileUrl: DOCUMENT_URL })
    })

    it('accepts a file url the document already carries', async () => {
      const response = await updateDocumentRequest({ fileUrl: DOCUMENT_URL })

      expect(response.status).toBe(200)
      expect(await documentRow()).toEqual({ fileUrl: DOCUMENT_URL })
    })

    it('takes the lock of the key before it locks a row that names it', async () => {
      const response = await updateDocumentRequest({ fileUrl: OWN_URL })

      expect(response.status).toBe(200)
      const advisory = indexOf(/pg_advisory_xact_lock/i)
      const rowLock = indexOf(/for share skip locked/i)
      expect(advisory).toBeGreaterThanOrEqual(0)
      expect(rowLock).toBeGreaterThan(advisory)
    })

    it('locks the key of the body and the key of the file the document carries, in one order', async () => {
      const response = await updateDocumentRequest({ fileUrl: OWN_URL })

      expect(response.status).toBe(200)
      // The pool of the suite hands the same session to every checkout, so a
      // statement is recorded once per checkout: the order of the keys is the
      // order of their first lock.
      const locked = recorded
        .filter((statement) => /pg_advisory_xact_lock/i.test(statement.text))
        .map((statement) => String(statement.values[0] ?? '').split(':').slice(2).join(':'))
      const keys = locked.filter((key, index) => locked.indexOf(key) === index)
      expect(keys).toEqual(['trust-chain/ab/own.png', 'trust-chain/ef/document.pdf'])
    })

    it('does not rewrite the file url when the body names the url the document carried when it was read', async () => {
      beforeDocumentUpdate = async (run) => {
        // Another request changed the file of the document after this one read it.
        await run('UPDATE "vehicle_documents" SET "file_url" = $1 WHERE "id" = $2', [OWN_URL, DOCUMENT_ID])
      }

      const response = await updateDocumentRequest({ fileUrl: DOCUMENT_URL })

      expect(response.status).toBe(200)
      expect(await documentRow()).toEqual({ fileUrl: OWN_URL })
    })

    it('refuses with 409 when the file url changed before the update', async () => {
      beforeDocumentUpdate = async (run) => {
        await run('UPDATE "vehicle_documents" SET "file_url" = $1 WHERE "id" = $2', [OWN_URL, DOCUMENT_ID])
      }

      const response = await updateDocumentRequest({ fileUrl: ITEMS_NAMED_URL })

      expect(response.status).toBe(409)
      expect(await documentRow()).toEqual({ fileUrl: OWN_URL })
    })

    it('refuses with 409 when the file url changed before a metadata update', async () => {
      // Round-3 review of fix/body-url-lock: the type and the size describe
      // the file the request read. A request that writes them after a
      // concurrent change of the file is refused instead of describing a file
      // it never saw.
      beforeDocumentUpdate = async (run) => {
        await run('UPDATE "vehicle_documents" SET "file_url" = $1 WHERE "id" = $2', [OWN_URL, DOCUMENT_ID])
      }

      const response = await updateDocumentRequest({ fileType: 'application/pdf', fileSize: 4096 })

      expect(response.status).toBe(409)
      expect(await documentRow()).toEqual({ fileUrl: OWN_URL })
      expect(await documentMetadata()).toEqual({ fileType: null, fileSize: null })
    })

    it('reads and updates the document with the tenant in the predicate', async () => {
      const response = await updateDocumentRequest({ fileUrl: OWN_URL })

      expect(response.status).toBe(200)
      const read = recorded.find((statement) => /from "vehicle_documents"/i.test(statement.text))
      expect(read).toBeDefined()
      expect(read?.values).toContain(TENANT_ID)
      const update = recorded.find((statement) => /update "vehicle_documents"/i.test(statement.text))
      expect(update).toBeDefined()
      expect(update?.values).toContain(TENANT_ID)
    })
  })
})
