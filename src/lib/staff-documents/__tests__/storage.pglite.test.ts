/** @jest-environment node */

/**
 * Station 4.13, T006: the accounting of the bytes of the staff file.
 *
 * The counter of the company is the authoritative one: the bytes of the
 * documents are counted when the row is written, and the two reconciliation
 * functions of the platform count them as well.
 *
 * The suite asserts the exact delta of every write, the rollback of a write
 * that never happened, the preservation of the other contributions of the
 * counter (the general files, the images of the items and the logo of the
 * company) and the privileges of the privileged functions.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { putPrivateObjectToR2, uploadToR2 } from '@/lib/files/r2'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import { storeStaffDocumentObject } from '@/lib/staff-documents/storage'
import { fileStaffDocument, readQuota } from '@/lib/staff-documents/documents'
jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(),
  putPrivateObjectToR2: jest.fn(async () => undefined),
  getFromR2: jest.fn(async () => null),
  deleteFromR2: jest.fn(async () => true),
  listObjectPage: jest.fn(async () => ({ objects: [], nextContinuationToken: null })),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  invalidateStorageCache: jest.fn(),
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => undefined),
}))



const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const TENANT_A = '11111111-1111-4111-8111-111111114617'
const TENANT_B = '22222222-2222-4222-8222-222222224617'
const USER_A = '44444444-4444-4444-8444-444444444617'
const USER_B = '55555555-5555-4555-8555-555555555617'
const ITEM_A = '66666666-6666-4666-8666-666666666617'
const DOC_A = '77777777-7777-4777-8777-777777777617'

let pglite: PGliteType

async function q<T = Record<string, unknown>>(text: string): Promise<T[]> {
  const res = await pglite.query(text)
  return res.rows as unknown as T[]
}

async function exec(text: string): Promise<void> {
  await pglite.exec(text)
}

/** The bytes the counter of a company carries. */
async function usedBytes(tenantId: string): Promise<number> {
  const rows = await q<{ file_storage_bytes: number }>(
    'SELECT COALESCE(file_storage_bytes, 0)::int AS file_storage_bytes FROM public.tenant_usage WHERE tenant_id = ' +
      "'" +
      tenantId +
      "'",
  )
  return rows[0]?.file_storage_bytes ?? 0
}

function insertDocument(id: string, tenantId: string, userId: string, size: number): string {
  return (
    'INSERT INTO public.staff_documents ' +
    '(id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES (' +
    "'" +
    id +
    "', '" +
    tenantId +
    "', '" +
    userId +
    "', 'residence_permit', '2027-01-12', 'private/staff-documents/" +
    tenantId +
    '/' +
    id +
    ".pdf', 'application/pdf', 'pdf', " +
    size +
    ", '" +
    userId +
    "')"
  )
}

describe('the accounting of the bytes of the staff file (station 4.13)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }
    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    await exec(
      'INSERT INTO public.tenants (id, name, slug, email, business_type, currency) VALUES ' +
        "('" + TENANT_A + "', 'Salon A', 'salon-a-4617', 'a@salon4617.test', 'salon', 'KWD')," +
        "('" + TENANT_B + "', 'Salon B', 'salon-b-4617', 'b@salon4617.test', 'salon', 'KWD')",
    )
    await exec(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES ' +
        "('" + USER_A + "', '" + TENANT_A + "', 'a@salon4617.test', 'h', 'A', 'hr_manager')," +
        "('" + USER_B + "', '" + TENANT_B + "', 'b@salon4617.test', 'h', 'B', 'hr_manager')",
    )
    await exec(
      'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, image_size, track_stock) VALUES ' +
        "('" + ITEM_A + "', '" + TENANT_A + "', 'Hair Cut', '10.000', '0', 'service', 45, 4096, false)",
    )
    await exec("UPDATE public.tenants SET logo_size = 2048 WHERE id = '" + TENANT_A + "'")
  }, 300_000)

  it('counts the bytes of a document when the row is written', async () => {
    expect(await usedBytes(TENANT_A)).toBe(0)
    await exec(insertDocument(DOC_A, TENANT_A, USER_A, 200_000))
    expect(await usedBytes(TENANT_A)).toBe(200_000)
  })

  it('counts the bytes of the other company apart', async () => {
    expect(await usedBytes(TENANT_B)).toBe(0)
  })

  it('gives the bytes back when the row is removed', async () => {
    await exec("DELETE FROM public.staff_documents WHERE id = '" + DOC_A + "'")
    expect(await usedBytes(TENANT_A)).toBe(0)
  })

  it('keeps the counter of a write that never happened', async () => {
    await pglite.exec('BEGIN')
    await exec(insertDocument('88888888-8888-4888-8888-888888888617', TENANT_A, USER_A, 111_111))
    await pglite.exec('ROLLBACK')
    expect(await usedBytes(TENANT_A)).toBe(0)
  })

  it('counts the documents of the company in the reconciliation of one company', async () => {
    await exec(insertDocument(DOC_A, TENANT_A, USER_A, 200_000))
    await exec("SELECT public.update_tenant_storage('" + TENANT_A + "')")

    // The counter carries the document, the image of the item and the logo of
    // the company: the contributions of the other sources stay exactly as
    // they were.
    expect(await usedBytes(TENANT_A)).toBe(200_000 + 4096 + 2048)
  })

  it('counts the documents of every company in the reconciliation of all of them', async () => {
    await exec(
      'INSERT INTO public.staff_documents ' +
        '(id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES ' +
        "('99999999-9999-4999-8999-999999999617', '" + TENANT_B + "', '" + USER_B +
        "', 'residence_permit', '2027-01-12', 'private/staff-documents/" + TENANT_B +
        "/99999999-9999-4999-8999-999999999617.pdf', 'application/pdf', 'pdf', 150000, '" + USER_B + "')",
    )
    await exec('SELECT public.update_all_tenant_storage()')

    expect(await usedBytes(TENANT_A)).toBe(200_000 + 4096 + 2048)
    expect(await usedBytes(TENANT_B)).toBe(150_000)
  })

  it('keeps the counting function of the platform out of the reach of the application', async () => {
    const rows = await q<{ proname: string; public_exec: boolean; app_exec: boolean }>(
      "SELECT p.proname, has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec, " +
        "has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec FROM pg_proc p " +
        "WHERE p.proname IN ('update_tenant_storage', 'update_all_tenant_storage', 'update_file_storage_bytes', " +
        "'pospay_staff_document_storage_bytes') ORDER BY p.proname",
    )
    expect(rows).toHaveLength(4)
    for (const row of rows) {
      expect(row.public_exec).toBe(false)
      expect(row.app_exec).toBe(false)
    }
  })

  it('never lets the counter of a company go below zero', async () => {
    await exec("UPDATE public.tenant_usage SET file_storage_bytes = 100 WHERE tenant_id = '" + TENANT_A + "'")
    await exec(
      'INSERT INTO public.staff_documents ' +
        '(id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES ' +
        "('12121212-1212-4121-8121-121212121217', '" + TENANT_A + "', '" + USER_A +
        "', 'health_certificate', '2027-01-12', 'private/staff-documents/" + TENANT_A +
        "/12121212-1212-4121-8121-121212121217.png', 'image/png', 'png', 500000, '" + USER_A + "')",
    )
    expect(await usedBytes(TENANT_A)).toBe(500_100)

    // The counter is put back to a small value on purpose: the removal of the
    // document may not take it below zero.
    await exec("UPDATE public.tenant_usage SET file_storage_bytes = 100 WHERE tenant_id = '" + TENANT_A + "'")
    await exec("DELETE FROM public.staff_documents WHERE id = '12121212-1212-4121-8121-121212121217'")
    expect(await usedBytes(TENANT_A)).toBe(0)
  })
})
describe('the application checks of the storage of the staff file (station 4.13, T021)', () => {
  const DOC_C = '13131313-1313-4131-8131-131313131618'
  const DOC_D = '14141414-1414-4141-8141-141414141618'
  const DOC_E = '15151515-1515-4151-8151-151515151618'
  const BYTES = Buffer.from('%PDF-1.7 station 4.13', 'ascii')

  /** One transaction of the application role, with the company in its context. */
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

  // The documents the first describe left behind are removed: the checks
  // of the application start from an empty file.
  beforeAll(async () => {
    await exec('DELETE FROM public.staff_documents')
  })

  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.ATTACHMENTS_PRIVATE
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS
  })

  it('writes the bytes of a document through the private transport and never builds a public URL', async () => {
    const key = await storeStaffDocumentObject(TENANT_A, DOC_C, 'pdf', BYTES, 'application/pdf')

    expect(key).toBe('private/staff-documents/' + TENANT_A + '/' + DOC_C + '.pdf')
    expect(key).not.toMatch(/^https?:/)
    expect(putPrivateObjectToR2).toHaveBeenCalledTimes(1)
    expect(putPrivateObjectToR2).toHaveBeenCalledWith(
      key,
      BYTES,
      'application/pdf',
    )
    expect(uploadToR2).not.toHaveBeenCalled()
  })

  it('keeps the same confidential behaviour with and without the private rollout', async () => {
    await storeStaffDocumentObject(TENANT_A, DOC_C, 'pdf', BYTES, 'application/pdf')
    const off = (putPrivateObjectToR2 as jest.Mock).mock.calls[0]

    jest.clearAllMocks()
    process.env.ATTACHMENTS_PRIVATE = 'true'
    await storeStaffDocumentObject(TENANT_A, DOC_D, 'pdf', BYTES, 'application/pdf')
    const on = (putPrivateObjectToR2 as jest.Mock).mock.calls[0]

    expect(on[0]).not.toBe(off[0])
    expect(on[2]).toBe(off[2])
    expect(on[3]).toBe(off[3])
    expect(uploadToR2).not.toHaveBeenCalled()
  })

  it('gives two companies two objects for the same bytes', async () => {
    const first = await storeStaffDocumentObject(TENANT_A, DOC_C, 'pdf', BYTES, 'application/pdf')
    const second = await storeStaffDocumentObject(TENANT_B, DOC_E, 'pdf', BYTES, 'application/pdf')

    expect(first).not.toBe(second)
    expect(first).toContain(TENANT_A)
    expect(second).toContain(TENANT_B)
  })

  it('counts the exact bytes the company retains and invalidates its cache', async () => {
    await inTenantTransaction(TENANT_A, (tx) =>
      fileStaffDocument(tx, {
        tenantId: TENANT_A,
        actorUserId: USER_A,
        userId: USER_A,
        documentType: 'residence_permit',
        expiresOn: '2028-01-12',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1234,
        now: new Date('2026-12-13T08:00:00.000Z'),
      }),
    )

    expect(await usedBytes(TENANT_A)).toBe(1234)
    expect(invalidateStorageCache).toHaveBeenCalledWith(TENANT_A)
  })

  it('refuses a filing that does not fit in the quota of the company', async () => {
    await exec("UPDATE public.tenants SET file_storage_cap_override_bytes = 10 WHERE id = '" + TENANT_A + "'")

    await expect(
      inTenantTransaction(TENANT_A, (tx) =>
        fileStaffDocument(tx, {
          tenantId: TENANT_A,
          actorUserId: USER_A,
          userId: USER_A,
          documentType: 'health_certificate',
          expiresOn: '2028-01-12',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: 1234,
          now: new Date('2026-12-13T08:00:00.000Z'),
        }),
      ),
    ).rejects.toMatchObject({ code: 'STORAGE_LIMIT', status: 402 })

    await exec("UPDATE public.tenants SET file_storage_cap_override_bytes = NULL WHERE id = '" + TENANT_A + "'")
  })

  it('reports the quota of the company as unavailable when the plan cannot be read', async () => {
    await exec("DELETE FROM public.subscription_plans WHERE code = 'standard'")

    await expect(
      inTenantTransaction(TENANT_A, (tx) => readQuota(tx, TENANT_A)),
    ).rejects.toThrow()

    await exec(
      "INSERT INTO public.subscription_plans (code, price_yearly, currency, file_storage_cap_bytes) " +
        "VALUES ('standard', 50, 'KWD', 5368709120)",
    )
  })
})

// The database of the suite closes after every describe of the file.
afterAll(async () => {
  if (pglite) await pglite.close()
})
