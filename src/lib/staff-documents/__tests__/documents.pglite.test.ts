/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * Station 4.13, T019: the persistence of the staff file.
 *
 * The suite runs the real domain of the station on a migrated PGlite
 * database, with two companies and the application role enforcing the RLS:
 *
 *   - the selection carries the staff of the company and nothing else;
 *   - a filing writes ONE revision, with its own key, and its trace;
 *   - the two types of document are INDEPENDENT slots;
 *   - an occupied slot, a stale revision, an inactive member of the staff
 *     and a foreign identifier are refused;
 *   - a replacement writes a NEW revision and removes the previous one;
 *   - the removal erases the revision and keeps its trace;
 *   - the quota of the company is read inside the transaction;
 *   - a company never sees the file of another company.
 */

import fs from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { authWithCompany } from '@/lib/auth'
import { __resetAppRoleCheckForTests, type TenantDb } from '@/lib/db/tenant-context'
import { PUT as putUserScope } from '@/app/api/users/[id]/scope/route'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const mockAuthWithCompany = authWithCompany as jest.Mock


const TENANT_A = '11111111-1111-4111-8111-111111114613'
const TENANT_B = '22222222-2222-4222-8222-222222224613'
const ACCOUNT_OWNER_A = '33333333-3333-4333-8333-333333334613'
const ACCOUNT_OWNER_B = '33333333-3333-4333-8333-333333334623'
const OWNER_A = '44444444-4444-4444-8444-444444444613'
const OWNER_B = '44444444-4444-4444-8444-444444444623'
const STAFF_A = '55555555-5555-4555-8555-555555555613'
const STAFF_INACTIVE_A = '66666666-6666-4666-8666-666666666613'
const STAFF_B = '77777777-7777-4777-8777-777777777613'
const STAFF_P3 = '12121212-1212-4121-8121-121212121213'

let pglite: PGliteType
let previousAppRole: string | undefined

async function exec(text: string): Promise<void> {
  await pglite.exec(text)
}

/**
 * One transaction of the application role, with the company in the context of
 * the transaction.
 */
async function inTenantTransaction<T>(
  tenantId: string,
  callback: (tx: TenantDb) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])

    const client = {
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const result = await pgTx.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )
        return {
          rows: result.rows,
          rowCount: result.affectedRows ?? result.rows.length,
          fields: result.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const tx = drizzle({ query: client.query.bind(client), release: () => {} } as never, { schema })
    return callback(tx as unknown as TenantDb)
  })
}

import {
  fileStaffDocument,
  listStaffMembers,
  loadStaffFile,
  locateStaffDocument,
  removeStaffDocument,
} from '@/lib/staff-documents/documents'

const NOW = new Date('2026-12-13T08:00:00.000Z')

describe('the persistence of the staff file (station 4.13)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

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
    previousAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone)
       VALUES ('${TENANT_A}', 'Salon A', 'salon-a-4613', 'a@salon4613.test', 'salon', 'KWD', 'Asia/Kuwait'),
              ('${TENANT_B}', 'Salon B', 'salon-b-4613', 'b@salon4613.test', 'salon', 'KWD', 'Asia/Kuwait')`,
    )
    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_OWNER_A}', 'owner-a@salon4613.test', 'h', 'Owner A'),
              ('${ACCOUNT_OWNER_B}', 'owner-b@salon4613.test', 'h', 'Owner B')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${OWNER_A}', '${TENANT_A}', '${ACCOUNT_OWNER_A}', 'owner-a@salon4613.test', 'h', 'Owner A', 'owner', 'company', true),
              ('${OWNER_B}', '${TENANT_B}', '${ACCOUNT_OWNER_B}', 'owner-b@salon4613.test', 'h', 'Owner B', 'owner', 'company', true),
              ('${STAFF_A}', '${TENANT_A}', NULL, 'staff-a@salon4613.test', 'h', 'Staff A', 'technician', 'company', true),
              ('${STAFF_INACTIVE_A}', '${TENANT_A}', NULL, 'gone-a@salon4613.test', 'h', 'Inactive A', 'technician', 'company', false),
              ('${STAFF_B}', '${TENANT_B}', NULL, 'staff-b@salon4613.test', 'h', 'Staff B', 'technician', 'company', true)`,
    )
  }, 300_000)

  afterAll(async () => {
    if (previousAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = previousAppRole
    }
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('lists the staff of the company and never the staff of another company', async () => {
    const selection = await inTenantTransaction(TENANT_A, (tx) =>
      listStaffMembers(tx, TENANT_A, { search: '', status: 'all', page: 1, pageSize: 25 }),
    )

    const ids = selection.rows.map((row) => row.userId)
    expect(ids).toContain(STAFF_A)
    expect(ids).toContain(STAFF_INACTIVE_A)
    expect(ids).not.toContain(STAFF_B)
    expect(selection.total).toBe(3)
  })

  it('projects the selection without any private data of the person', async () => {
    const selection = await inTenantTransaction(TENANT_A, (tx) =>
      listStaffMembers(tx, TENANT_A, { search: '', status: 'active', page: 1, pageSize: 25 }),
    )

    expect(selection.rows).toEqual([
      { userId: OWNER_A, fullName: 'Owner A', isActive: true },
      { userId: STAFF_A, fullName: 'Staff A', isActive: true },
    ])
    expect(selection.total).toBe(2)
  })

  it('searches the staff of the company by name', async () => {
    const selection = await inTenantTransaction(TENANT_A, (tx) =>
      listStaffMembers(tx, TENANT_A, { search: 'Staff', status: 'all', page: 1, pageSize: 25 }),
    )

    expect(selection.rows.map((row) => row.userId)).toEqual([STAFF_A])
  })

  it('paginates the selection deterministically', async () => {
    const first = await inTenantTransaction(TENANT_A, (tx) =>
      listStaffMembers(tx, TENANT_A, { search: '', status: 'all', page: 1, pageSize: 1 }),
    )
    const second = await inTenantTransaction(TENANT_A, (tx) =>
      listStaffMembers(tx, TENANT_A, { search: '', status: 'all', page: 2, pageSize: 1 }),
    )

    expect(first.rows).toHaveLength(1)
    expect(second.rows).toHaveLength(1)
    expect(first.rows[0].userId).not.toBe(second.rows[0].userId)
    expect(first.total).toBe(3)
  })

  it('shows one slot per type of document, and a slot without a document is missing', async () => {
    const file = await inTenantTransaction(TENANT_A, (tx) => loadStaffFile(tx, TENANT_A, STAFF_A, NOW))

    expect(file).not.toBeNull()
    expect(file!.documents.map((slot) => slot.documentType)).toEqual([
      'residence_permit',
      'health_certificate',
    ])
    expect(file!.documents.every((slot) => slot.status === 'missing')).toBe(true)
    expect(file!.asOfDate).toBe('2026-12-13')
    expect(file!.timeZone).toBe('Asia/Kuwait')
  })

  it('answers null for a member of the staff that does not exist in the company', async () => {
    const file = await inTenantTransaction(TENANT_A, (tx) =>
      loadStaffFile(tx, TENANT_A, STAFF_B, NOW),
    )

    expect(file).toBeNull()
  })

  it('files a document, writes its own key and leaves a trace', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      fileStaffDocument(tx, {
        tenantId: TENANT_A,
        actorUserId: OWNER_A,
        userId: STAFF_A,
        documentType: 'residence_permit',
        expiresOn: '2027-12-13',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        now: NOW,
      }),
    )

    expect(result.operation).toBe('created')
    expect(result.status).toBe('valid')
    expect(result.previousDocumentId).toBeNull()
    expect(result.document.expiresOn).toBe('2027-12-13')
    expect(result.remindersPublished).toBe(0)

    const rows = await inTenantTransaction(TENANT_A, async (tx) =>
      tx
        .select({
          id: schema.staffDocuments.id,
          objectKey: schema.staffDocuments.objectKey,
          fileSize: schema.staffDocuments.fileSize,
          uploadedBy: schema.staffDocuments.uploadedBy,
        })
        .from(schema.staffDocuments)
        .where(
          eq(schema.staffDocuments.tenantId, TENANT_A),
        ),
    )

    expect(rows).toHaveLength(1)
    expect(rows[0].objectKey).toBe(
      `private/staff-documents/${TENANT_A}/${rows[0].id}.pdf`,
    )
    expect(rows[0].uploadedBy).toBe(OWNER_A)

    const traces = await inTenantTransaction(TENANT_A, async (tx) =>
      tx
        .select({
          action: schema.fileAuditLogs.action,
          fileId: schema.fileAuditLogs.fileId,
          fileName: schema.fileAuditLogs.fileName,
          details: schema.fileAuditLogs.details,
        })
        .from(schema.fileAuditLogs)
        .where(
          eq(schema.fileAuditLogs.tenantId, TENANT_A),
        ),
    )

    expect(traces).toHaveLength(1)
    expect(traces[0].action).toBe('staff_document_uploaded')
    expect(traces[0].fileId).toBeNull()
    expect(traces[0].fileName).toBeNull()
    expect(traces[0].details).toEqual({ documentId: rows[0].id })
  })

  it('refuses an occupied slot', async () => {
    await expect(
      inTenantTransaction(TENANT_A, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: OWNER_A,
          userId: STAFF_A,
          documentType: 'residence_permit',
          expiresOn: '2028-01-01',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 1024,
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_CONFLICT', status: 409 })
  })

  it('files the two types of document independently', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      fileStaffDocument(tx, {
        tenantId: TENANT_A,
        actorUserId: OWNER_A,
        userId: STAFF_A,
        documentType: 'health_certificate',
        expiresOn: '2027-06-01',
        objectKey: '',
        mimeType: 'image/jpeg',
        extension: 'jpg',
        fileSize: 2048,
        now: NOW,
      }),
    )

    expect(result.operation).toBe('created')

    const file = await inTenantTransaction(TENANT_A, (tx) => loadStaffFile(tx, TENANT_A, STAFF_A, NOW))
    const slots = file!.documents
    expect(slots.find((slot) => slot.documentType === 'residence_permit')!.status).toBe('valid')
    expect(slots.find((slot) => slot.documentType === 'health_certificate')!.status).toBe('valid')
  })

  it('refuses a filing for a member of the staff who is not active', async () => {
    await expect(
      inTenantTransaction(TENANT_A, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: OWNER_A,
          userId: STAFF_INACTIVE_A,
          documentType: 'residence_permit',
          expiresOn: '2027-12-13',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 1024,
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: 'STAFF_INACTIVE', status: 409 })
  })

  it('refuses a filing for a member of the staff of another company', async () => {
    await expect(
      inTenantTransaction(TENANT_A, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: OWNER_A,
          userId: STAFF_B,
          documentType: 'residence_permit',
          expiresOn: '2027-12-13',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 1024,
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: 'STAFF_NOT_FOUND', status: 404 })
  })

  it('keeps the file of a company away from another company', async () => {
    const file = await inTenantTransaction(TENANT_B, (tx) => loadStaffFile(tx, TENANT_B, STAFF_B, NOW))

    expect(file!.documents.every((slot) => slot.status === 'missing')).toBe(true)
  })

  it('replaces a revision with a new one and removes the previous revision', async () => {
    const current = await inTenantTransaction(TENANT_A, (tx) =>
      tx
        .select({ id: schema.staffDocuments.id, fileSize: schema.staffDocuments.fileSize })
        .from(schema.staffDocuments)
        .where(
          and(
            eq(schema.staffDocuments.tenantId, TENANT_A),
            eq(schema.staffDocuments.userId, STAFF_A),
            eq(schema.staffDocuments.documentType, 'residence_permit'),
          ),
        ),
    )

    const previousId = current[0].id

    const result = await inTenantTransaction(TENANT_A, (tx) =>
      fileStaffDocument(tx, {
        tenantId: TENANT_A,
        actorUserId: OWNER_A,
        userId: STAFF_A,
        documentType: 'residence_permit',
        expiresOn: '2029-01-31',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 4096,
        expectedDocumentId: previousId,
        now: NOW,
      }),
    )

    expect(result.operation).toBe('replaced')
    expect(result.previousDocumentId).toBe(previousId)
    expect(result.document.id).not.toBe(previousId)

    const rows = await inTenantTransaction(TENANT_A, async (tx) =>
      tx
        .select({ id: schema.staffDocuments.id })
        .from(schema.staffDocuments)
        .where(
          and(
            eq(schema.staffDocuments.tenantId, TENANT_A),
            eq(schema.staffDocuments.userId, STAFF_A),
            eq(schema.staffDocuments.documentType, 'residence_permit'),
          ),
        ),
    )

    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe(result.document.id)

    const traces = await inTenantTransaction(TENANT_A, async (tx) =>
      tx
        .select({ action: schema.fileAuditLogs.action, details: schema.fileAuditLogs.details })
        .from(schema.fileAuditLogs)
        .where(
          and(
            eq(schema.fileAuditLogs.tenantId, TENANT_A),
            eq(schema.fileAuditLogs.action, 'staff_document_replaced'),
          ),
        ),
    )

    expect(traces).toHaveLength(1)
    expect(traces[0].details).toEqual({
      documentId: result.document.id,
      previousDocumentId: previousId,
    })
  })

  it('refuses a replacement whose expected revision is stale', async () => {
    await expect(
      inTenantTransaction(TENANT_A, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: OWNER_A,
          userId: STAFF_A,
          documentType: 'residence_permit',
          expiresOn: '2029-02-28',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 4096,
          expectedDocumentId: '99999999-9999-4999-8999-999999999999',
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_CONFLICT', status: 409 })
  })

  it('publishes no reminder when the filing is outside the window of seven days', async () => {
    // Station 4.13, P3-3: the window of thirty days belongs to the
    // scheduled evaluation. A filing that is twenty days from the expiry
    // publishes nothing, and the filing never fails because of it.
    await exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active) VALUES ('${ACCOUNT_OWNER_A}', '${TENANT_A}', 'owner', true)`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active) VALUES ('${STAFF_P3}', '${TENANT_A}', NULL, 'staff-p3@salon4613.test', 'h', 'Staff P3', 'technician', 'company', true)`,
    )

    let documentId = ''
    try {
      const filed = await inTenantTransaction(TENANT_A, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: OWNER_A,
          userId: STAFF_P3,
          documentType: 'health_certificate',
          expiresOn: '2027-01-02',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 4096,
          now: NOW,
        }),
      )
      documentId = filed.document.id

      const claims = await pglite.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM public.staff_document_reminders WHERE document_id = $1',
        [filed.document.id],
      )
      expect(claims.rows[0].count).toBe(0)
    } finally {
      // The document goes before the staff member: the foreign key of the
      // filing keeps the row of the user alive.
      await exec(`DELETE FROM public.staff_document_reminders WHERE document_id = '${documentId}'`)
      await exec(`DELETE FROM public.staff_documents WHERE id = '${documentId}'`)
      await exec(`DELETE FROM public.users WHERE id = '${STAFF_P3}'`)
      await exec(
        `DELETE FROM public.account_tenants WHERE account_id = '${ACCOUNT_OWNER_A}' AND tenant_id = '${TENANT_A}'`,
      )
    }
  })

  it('removes a revision and keeps its trace', async () => {
    const current = await inTenantTransaction(TENANT_A, (tx) =>
      tx
        .select({ id: schema.staffDocuments.id })
        .from(schema.staffDocuments)
        .where(
          and(
            eq(schema.staffDocuments.tenantId, TENANT_A),
            eq(schema.staffDocuments.userId, STAFF_A),
            eq(schema.staffDocuments.documentType, 'health_certificate'),
          ),
        ),
    )

    const removed = await inTenantTransaction(TENANT_A, (tx) =>
      removeStaffDocument(tx, {
        tenantId: TENANT_A,
        actorUserId: OWNER_A,
        userId: STAFF_A,
        documentId: current[0].id,
        documentType: 'health_certificate',
      }),
    )

    expect(removed.objectKey).toBe(
      `private/staff-documents/${TENANT_A}/${current[0].id}.jpg`,
    )

    const rows = await inTenantTransaction(TENANT_A, async (tx) =>
      tx
        .select({ id: schema.staffDocuments.id })
        .from(schema.staffDocuments)
        .where(
          and(
            eq(schema.staffDocuments.tenantId, TENANT_A),
            eq(schema.staffDocuments.documentType, 'health_certificate'),
          ),
        ),
    )

    expect(rows).toHaveLength(0)

    const traces = await inTenantTransaction(TENANT_A, async (tx) =>
      tx
        .select({ action: schema.fileAuditLogs.action, details: schema.fileAuditLogs.details })
        .from(schema.fileAuditLogs)
        .where(
          and(
            eq(schema.fileAuditLogs.tenantId, TENANT_A),
            eq(schema.fileAuditLogs.action, 'staff_document_deleted'),
          ),
        ),
    )

    expect(traces).toHaveLength(1)
    expect(traces[0].details).toEqual({ documentId: current[0].id })
  })

  it('refuses a removal of a revision that is not the current one', async () => {
    // The revision that does not exist is refused by the first lookup of the
    // route (404 DOCUMENT_NOT_FOUND). The removal itself refuses a revision
    // that is not the current one of the slot: the conflict of the contract.
    await expect(
      inTenantTransaction(TENANT_A, (tx) =>
        removeStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: OWNER_A,
          userId: STAFF_A,
          documentId: '99999999-9999-4999-8999-999999999999',
          documentType: 'residence_permit',
        }),
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_CONFLICT', status: 409 })

    const located = await inTenantTransaction(TENANT_A, (tx) =>
      locateStaffDocument(tx, TENANT_A, STAFF_A, '99999999-9999-4999-8999-999999999999'),
    )
    expect(located).toBeNull()
  })

  it('refuses a filing that does not fit in the quota of the company', async () => {
    await exec(
      `UPDATE public.tenants SET file_storage_cap_override_bytes = 10 WHERE id = '${TENANT_B}'`,
    )

    await expect(
      inTenantTransaction(TENANT_B, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_B,
          actorUserId: OWNER_B,
          userId: STAFF_B,
          documentType: 'residence_permit',
          expiresOn: '2027-12-13',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 1024,
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: 'STORAGE_LIMIT', status: 402 })

    await exec(
      `UPDATE public.tenants SET file_storage_cap_override_bytes = NULL WHERE id = '${TENANT_B}'`,
    )
  })

  it('accepts a filing whose expiry is in the past', async () => {
    const result = await inTenantTransaction(TENANT_B, (tx) =>
      fileStaffDocument(tx, {
        tenantId: TENANT_B,
        actorUserId: OWNER_B,
        userId: STAFF_B,
        documentType: 'residence_permit',
        expiresOn: '2020-01-01',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        now: NOW,
      }),
    )

    expect(result.operation).toBe('created')
    expect(result.status).toBe('expired')
  })

  it('retains the active document revision with fresh scope after branch transfer (010 AC6)', async () => {
    const ACT_A = 'a010ac06-0001-4000-8000-000000000001'
    const BRANCH_EAST = 'b010ac06-0001-4000-8000-000000000001'
    const BRANCH_WEST = 'b010ac06-0002-4000-8000-000000000002'
    const STAFF_TRANSFER = 'c010ac06-0001-4000-8000-000000000001'
    let docId = ''

    const ownerSession = (userId: string, tenantId: string, slug: string) => ({
      user: {
        id: userId,
        accountId: null,
        email: `owner@${slug}.test`,
        name: 'Owner',
        role: 'owner',
        tenantId,
        tenantSlug: slug,
        tenantName: slug,
        businessType: 'salon',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
        sessionVersion: 0,
      },
    })

    const scopePut = (userId: string, body: Record<string, unknown>) =>
      putUserScope(
        new NextRequest(`http://localhost/api/users/${userId}/scope`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: userId }) },
      )

    await exec(
      `INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ('${ACT_A}', '${TENANT_A}', 'Salon Ops', 'salon', true, true)`,
    )
    await exec(
      `INSERT INTO public.branches (id, tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ('${BRANCH_EAST}', '${TENANT_A}', '${ACT_A}', 'East Branch', 'EAST', true, true),
              ('${BRANCH_WEST}', '${TENANT_A}', '${ACT_A}', 'West Branch', 'WEST', false, true)`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${STAFF_TRANSFER}', '${TENANT_A}', NULL, 'transfer@salon4613.test', 'h', 'Transferred Stylist', 'technician', 'scoped', true)`,
    )
    await exec(
      `INSERT INTO public.user_scopes (tenant_id, user_id, branch_id, created_by)
       VALUES ('${TENANT_A}', '${STAFF_TRANSFER}', '${BRANCH_EAST}', '${OWNER_A}')`,
    )

    try {
      const filed = await inTenantTransaction(TENANT_A, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: OWNER_A,
          userId: STAFF_TRANSFER,
          documentType: 'residence_permit',
          expiresOn: '2028-05-01',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 2048,
          now: NOW,
        }),
      )
      docId = filed.document.id

      // Transfer the staff member from East Branch to West Branch via the real PUT route.
      mockAuthWithCompany.mockResolvedValue(ownerSession(OWNER_A, TENANT_A, 'salon-a-4613'))
      const transferRes = await scopePut(STAFF_TRANSFER, {
        accessMode: 'scoped',
        activityIds: [],
        branchIds: [BRANCH_WEST],
      })
      expect(transferRes.status).toBe(200)

      const westScopes = await inTenantTransaction(TENANT_A, (tx) =>
        tx
          .select({ branchId: schema.userScopes.branchId })
          .from(schema.userScopes)
          .where(eq(schema.userScopes.userId, STAFF_TRANSFER)),
      )
      expect(westScopes.map((r) => r.branchId)).toEqual([BRANCH_WEST])
      const [westUser] = await inTenantTransaction(TENANT_A, (tx) =>
        tx
          .select({ accessMode: schema.users.accessMode })
          .from(schema.users)
          .where(eq(schema.users.id, STAFF_TRANSFER)),
      )
      expect(westUser?.accessMode).toBe('scoped')

      const afterTransfer = await inTenantTransaction(TENANT_A, (tx) =>
        loadStaffFile(tx, TENANT_A, STAFF_TRANSFER, NOW),
      )
      expect(afterTransfer).not.toBeNull()
      const permitSlot = afterTransfer!.documents.find(
        (slot) => slot.documentType === 'residence_permit',
      )
      expect(permitSlot?.status).toBe('valid')
      expect(permitSlot?.document).toMatchObject({
        id: docId,
        expiresOn: '2028-05-01',
        fileSize: 2048,
        mimeType: 'application/pdf',
      })

      // Moving the staff member back to company scope via the real PUT route also preserves the revision.
      const companyRes = await scopePut(STAFF_TRANSFER, {
        accessMode: 'company',
        activityIds: [],
        branchIds: [],
      })
      expect(companyRes.status).toBe(200)

      const companyScopes = await inTenantTransaction(TENANT_A, (tx) =>
        tx
          .select({ branchId: schema.userScopes.branchId })
          .from(schema.userScopes)
          .where(eq(schema.userScopes.userId, STAFF_TRANSFER)),
      )
      expect(companyScopes).toEqual([])
      const [companyUser] = await inTenantTransaction(TENANT_A, (tx) =>
        tx
          .select({ accessMode: schema.users.accessMode })
          .from(schema.users)
          .where(eq(schema.users.id, STAFF_TRANSFER)),
      )
      expect(companyUser?.accessMode).toBe('company')

      const afterCompanyScope = await inTenantTransaction(TENANT_A, (tx) =>
        loadStaffFile(tx, TENANT_A, STAFF_TRANSFER, NOW),
      )
      const permitSlotCompany = afterCompanyScope!.documents.find(
        (slot) => slot.documentType === 'residence_permit',
      )
      expect(permitSlotCompany?.document?.id).toBe(docId)

      // Fresh tenant scope check: another company is denied scope mutation and never reads the transferred member or document.
      mockAuthWithCompany.mockResolvedValue(ownerSession(OWNER_B, TENANT_B, 'salon-b-4613'))
      const foreignPutRes = await scopePut(STAFF_TRANSFER, {
        accessMode: 'scoped',
        activityIds: [],
        branchIds: [BRANCH_EAST],
      })
      expect(foreignPutRes.status).toBe(404)

      const foreignFile = await inTenantTransaction(TENANT_B, (tx) =>
        loadStaffFile(tx, TENANT_B, STAFF_TRANSFER, NOW),
      )
      expect(foreignFile).toBeNull()

      const foreignDocs = await inTenantTransaction(TENANT_B, (tx) =>
        tx
          .select({ id: schema.staffDocuments.id })
          .from(schema.staffDocuments)
          .where(eq(schema.staffDocuments.id, docId)),
      )
      expect(foreignDocs).toHaveLength(0)
    } finally {
      mockAuthWithCompany.mockReset()
      if (docId) {
        await exec(`DELETE FROM public.file_audit_logs WHERE details->>'documentId' = '${docId}'`)
        await exec(`DELETE FROM public.staff_documents WHERE id = '${docId}'`)
      }
      await exec(`DELETE FROM public.activity_logs WHERE entity_type = 'user_scope' AND entity_id = '${STAFF_TRANSFER}'`)
      await exec(`DELETE FROM public.user_scopes WHERE user_id = '${STAFF_TRANSFER}'`)
      await exec(`DELETE FROM public.users WHERE id = '${STAFF_TRANSFER}'`)
      await exec(`DELETE FROM public.branches WHERE id IN ('${BRANCH_EAST}', '${BRANCH_WEST}')`)
      await exec(`DELETE FROM public.activities WHERE id = '${ACT_A}'`)
    }
  })
})
