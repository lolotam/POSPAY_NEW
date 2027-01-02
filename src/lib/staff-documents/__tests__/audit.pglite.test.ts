/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * Station 4.13, T023: the trace of the operations of the staff file.
 *
 * Every operation of the file leaves a trace of the company: the company,
 * the person who acted, the operation, the revision and the time of the
 * database.
 *
 * The trace never carries a file name, a storage key, the content of a
 * document or anything about the member of the staff, and a write that
 * never happened leaves no trace at all.
 */

import fs from 'node:fs'
import path from 'node:path'
import { eq, sql } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import type { PGlite as PGliteType } from '@electric-sql/pglite'


jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  invalidateStorageCache: jest.fn(),
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => undefined),
}))

jest.mock('@/lib/staff-documents/storage', () => {
  const actual = jest.requireActual('@/lib/staff-documents/storage')
  return {
    ...actual,
    readStaffDocumentObject: jest.fn(async () => ({
      buffer: Buffer.from('%PDF-1.7 station 4.13', 'ascii'),
      contentType: 'application/pdf',
    })),
  }
})

import { writeStaffDocumentAudit } from '@/lib/staff-documents/audit'
import {
  fileStaffDocument,
  readStaffDocumentForDownload,
  removeStaffDocument,
} from '@/lib/staff-documents/documents'
import { readStaffDocumentObject } from '@/lib/staff-documents/storage'
import {
  inTenantTransaction,
  seedStaffFixture,
  type StaffFixtureIds,
} from '@/lib/staff-documents/test-support/tenant-transaction'

const ids: StaffFixtureIds = {
  tenantA: '11111111-1111-4111-8111-111111114630',
  tenantB: '22222222-2222-4222-8222-222222224630',
  ownerA: '44444444-4444-4444-8444-444444444630',
  ownerB: '44444444-4444-4444-8444-444444444632',
  staffA: '55555555-5555-4555-8555-555555555630',
  staffB: '55555555-5555-4555-8555-555555555632',
  accountOwnerA: '33333333-3333-4333-8333-333333334630',
}

const NOW = new Date('2026-12-13T08:00:00.000Z')

let pglite: PGliteType

describe('the trace of the staff file (station 4.13)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: Array<{ tag: string }> }
    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    await seedStaffFixture(pglite, ids)
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  async function tracesOf(tenantId: string) {
    return inTenantTransaction(pglite, tenantId, async (tx) =>
      tx
        .select({
          action: schema.fileAuditLogs.action,
          userId: schema.fileAuditLogs.userId,
          fileId: schema.fileAuditLogs.fileId,
          fileName: schema.fileAuditLogs.fileName,
          details: schema.fileAuditLogs.details,
          createdAt: schema.fileAuditLogs.createdAt,
        })
        .from(schema.fileAuditLogs)
        .where(eq(schema.fileAuditLogs.tenantId, tenantId)),
    )
  }

  it('writes the company, the person, the operation and the revision of the trace', async () => {
    const usesTransactionTime = await inTenantTransaction(pglite, ids.tenantA, async (tx) => {
      await writeStaffDocumentAudit(tx, {
        tenantId: ids.tenantA,
        userId: ids.ownerA,
        action: 'staff_document_uploaded',
        documentId: '66666666-6666-4666-8666-666666666630',
      })

      const [trace] = await tx
        .select({ usesTransactionTime: sql<boolean>`${schema.fileAuditLogs.createdAt} = transaction_timestamp()::timestamp` })
        .from(schema.fileAuditLogs)
        .where(eq(schema.fileAuditLogs.tenantId, ids.tenantA))
      return trace?.usesTransactionTime
    })

    const traces = await tracesOf(ids.tenantA)
    expect(traces).toHaveLength(1)
    expect(traces[0].action).toBe('staff_document_uploaded')
    expect(traces[0].userId).toBe(ids.ownerA)
    expect(traces[0].details).toEqual({ documentId: '66666666-6666-4666-8666-666666666630' })
    expect(traces[0].createdAt).toBeTruthy()
    expect(usesTransactionTime).toBe(true)
  })

  it('leaves the generic fields of a file empty', async () => {
    const traces = await tracesOf(ids.tenantA)
    expect(traces[0].fileId).toBeNull()
    expect(traces[0].fileName).toBeNull()
  })

  it('keeps the trace free of the name of the file, of its key and of the person', async () => {
    const traces = await tracesOf(ids.tenantA)
    const details = JSON.stringify(traces[0].details)
    expect(details).not.toContain('private/staff-documents')
    expect(details).not.toContain('.pdf')
    expect(details).not.toContain('Staff A')
    expect(details).not.toContain(ids.staffA)
  })

  it('keeps the trace of one company away from the trace of another company', async () => {
    const other = await tracesOf(ids.tenantB)
    expect(other).toHaveLength(0)
  })

  it('leaves no trace when the operation never happened', async () => {
    const before = (await tracesOf(ids.tenantA)).length

    await expect(
      inTenantTransaction(pglite, ids.tenantA, async (tx) => {
        await writeStaffDocumentAudit(tx, {
          tenantId: ids.tenantA,
          userId: ids.ownerA,
          action: 'staff_document_uploaded',
          documentId: '77777777-7777-4777-8777-777777777630',
        })
        throw new Error('the operation failed after the trace')
      }),
    ).rejects.toThrow('the operation failed after the trace')

    expect((await tracesOf(ids.tenantA)).length).toBe(before)
  })

  it('writes the trace of a filing and of its removal', async () => {
    const filed = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      fileStaffDocument(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: ids.staffA,
        documentType: 'residence_permit',
        expiresOn: '2028-01-12',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        now: NOW,
      }),
    )

    await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      removeStaffDocument(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: ids.staffA,
        documentId: filed.document.id,
        documentType: 'residence_permit',
      }),
    )

    const traces = await tracesOf(ids.tenantA)
    const removal = traces.find((trace) => trace.action === 'staff_document_deleted')
    expect(removal?.details).toEqual({ documentId: filed.document.id })
    expect(
      traces.some(
        (trace) =>
          trace.action === 'staff_document_uploaded' &&
          JSON.stringify(trace.details) === JSON.stringify({ documentId: filed.document.id }),
      ),
    ).toBe(true)
  })

  it('writes the trace of a download before it releases the bytes', async () => {
    const filed = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      fileStaffDocument(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: ids.staffA,
        documentType: 'residence_permit',
        expiresOn: '2028-01-12',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        now: NOW,
      }),
    )

    const before = (await tracesOf(ids.tenantA)).filter(
      (trace) => trace.action === 'staff_document_downloaded',
    ).length

    const document = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      readStaffDocumentForDownload(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: ids.staffA,
        documentId: filed.document.id,
      }),
    )

    expect(document.fileName).toBe('residence-permit.pdf')

    const after = (await tracesOf(ids.tenantA)).filter(
      (trace) => trace.action === 'staff_document_downloaded',
    )
    expect(after).toHaveLength(before + 1)
    expect(after[after.length - 1].details).toEqual({ documentId: filed.document.id })
  })

  it('writes no trace of a download whose object is gone', async () => {
    const staffB = ids.staffB
    if (!staffB) throw new Error('the fixture of the suite needs a second member of the staff')
    ;(readStaffDocumentObject as jest.Mock).mockResolvedValueOnce(null)

    const filed = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      fileStaffDocument(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: staffB,
        documentType: 'residence_permit',
        expiresOn: '2028-01-12',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        now: NOW,
      }),
    )

    const before = (await tracesOf(ids.tenantA)).filter(
      (trace) => trace.action === 'staff_document_downloaded',
    ).length

    await expect(
      inTenantTransaction(pglite, ids.tenantA, (tx) =>
        readStaffDocumentForDownload(tx, {
          tenantId: ids.tenantA,
          actorUserId: ids.ownerA,
          userId: staffB,
          documentId: filed.document.id,
        }),
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_UNAVAILABLE', status: 503 })

    const after = (await tracesOf(ids.tenantA)).filter(
      (trace) => trace.action === 'staff_document_downloaded',
    )
    expect(after).toHaveLength(before)
  })

  it('writes the previous revision of a replacement and of nothing else', async () => {
    const filed = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      fileStaffDocument(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: ids.staffA,
        documentType: 'health_certificate',
        expiresOn: '2028-01-12',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        now: NOW,
      }),
    )

    const replaced = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      fileStaffDocument(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: ids.staffA,
        documentType: 'health_certificate',
        expiresOn: '2029-01-12',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 2048,
        expectedDocumentId: filed.document.id,
        now: NOW,
      }),
    )

    const traces = await tracesOf(ids.tenantA)
    const replacement = traces.find((trace) => trace.action === 'staff_document_replaced')
    expect(replacement?.details).toEqual({
      documentId: replaced.document.id,
      previousDocumentId: filed.document.id,
    })

    for (const trace of traces) {
      if (trace.action === 'staff_document_replaced') continue
      expect(Object.keys(trace.details as object)).not.toContain('previousDocumentId')
    }
  })
})
