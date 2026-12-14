/** @jest-environment node */

/**
 * Station 4.13, T004: the schema of the staff file.
 *
 * The suite replays the journal of the migrations on a fresh database and
 * asserts the descriptor of the two tables of the station: the enum of the
 * types, the defaults, the named constraints, the indexes, the composite
 * foreign keys, the two unique keys of the file, the forced row level
 * security with its standard policy, and the privileges of the application.
 *
 * The behaviour of the other tables of the product is asserted as well: the
 * station changes nothing of the general attachments.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const TENANT_A = '11111111-1111-4111-8111-111111114614'
const TENANT_B = '22222222-2222-4222-8222-222222224614'
const ACCOUNT = '33333333-3333-4333-8333-333333334614'
const USER_A = '44444444-4444-4444-8444-444444444614'
const USER_B = '55555555-5555-4555-8555-555555555614'
const USER_C = '5a5a5a5a-5a5a-45a5-85a5-5a5a5a5a5a61'
const DOC_A = '66666666-6666-4666-8666-666666666614'

let pglite: PGliteType

async function q<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]> {
  const res = await pglite.query(text, values)
  return res.rows as unknown as T[]
}

async function exec(text: string): Promise<void> {
  await pglite.exec(text)
}

/** The object key the server generates for a revision. */
function keyFor(tenantId: string, documentId: string, extension: string): string {
  return `private/staff-documents/${tenantId}/${documentId}.${extension}`
}

interface DocumentOptions {
  id: string
  tenantId?: string
  userId?: string
  documentType?: string
  expiresOn?: string
  mimeType?: string
  extension?: string
  fileSize?: number
  uploadedBy?: string
  objectKey?: string
}

/**
 * The insert of one document. The key is derived from the identity of the
 * row, so the constraint of the key never hides the constraint under test.
 */
function insertDocument(options: DocumentOptions): string {
  const tenantId = options.tenantId ?? TENANT_A
  const userId = options.userId ?? USER_A
  const documentType = options.documentType ?? 'residence_permit'
  const expiresOn = options.expiresOn ?? '2027-01-12'
  const mimeType = options.mimeType ?? 'application/pdf'
  const extension = options.extension ?? 'pdf'
  const fileSize = options.fileSize ?? 245760
  const uploadedBy = options.uploadedBy ?? USER_A
  const objectKey = options.objectKey ?? keyFor(tenantId, options.id, extension)

  return `INSERT INTO public.staff_documents
    (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
  VALUES ('${options.id}', '${tenantId}', '${userId}', '${documentType}', '${expiresOn}',
          '${objectKey}', '${mimeType}', '${extension}', ${fileSize}, '${uploadedBy}')`
}

describe('the migration of the staff file (station 4.13)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    await exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency)
       VALUES ('${TENANT_A}', 'Salon A', 'salon-a-4614', 'a@salon4614.test', 'salon', 'KWD'),
              ('${TENANT_B}', 'Salon B', 'salon-b-4614', 'b@salon4614.test', 'salon', 'KWD')`,
    )
    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT}', 'hr@salon4614.test', 'h', 'HR')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role)
       VALUES ('${USER_A}', '${TENANT_A}', '${ACCOUNT}', 'a-staff@salon4614.test', 'h', 'Staff A', 'hr_manager'),
              ('${USER_B}', '${TENANT_B}', '${ACCOUNT}', 'b-staff@salon4614.test', 'h', 'Staff B', 'hr_manager'),
              ('${USER_C}', '${TENANT_A}', NULL, 'c-staff@salon4614.test', 'h', 'Staff C', 'hr_manager')`,
    )
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('replays the whole journal without an error', () => {
    expect(true).toBe(true)
  })

  it('carries the enum of the two types of document', async () => {
    const rows = await q<{ enumlabel: string }>(
      `SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'staff_document_type' ORDER BY e.enumsortorder`,
    )
    expect(rows.map((r) => r.enumlabel)).toEqual(['residence_permit', 'health_certificate'])
  })

  it('creates the two tables of the station', async () => {
    const rows = await q<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN ('staff_documents', 'staff_document_reminders')
       ORDER BY table_name`,
    )
    expect(rows.map((r) => r.table_name)).toEqual(['staff_document_reminders', 'staff_documents'])
  })

  it('gives every column of a document its default and its nullability', async () => {
    const rows = await q<{
      column_name: string
      is_nullable: string
      column_default: string | null
      data_type: string
    }>(
      `SELECT column_name, is_nullable, column_default, data_type
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'staff_documents'`,
    )
    const byName = new Map(rows.map((r) => [r.column_name, r]))

    expect(byName.get('id')?.column_default).toContain('gen_random_uuid()')
    expect(byName.get('uploaded_at')?.column_default).toContain('now()')
    expect(byName.get('expires_on')?.data_type).toBe('date')
    expect(byName.get('uploaded_at')?.data_type).toBe('timestamp with time zone')
    for (const name of [
      'id', 'tenant_id', 'user_id', 'document_type', 'expires_on',
      'object_key', 'mime_type', 'extension', 'file_size', 'uploaded_by', 'uploaded_at',
    ]) {
      expect(byName.get(name)?.is_nullable).toBe('NO')
    }
  })

  it('names every constraint of the station', async () => {
    const rows = await q<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conname IN (
        'staff_documents_pkey', 'staff_documents_tenant_id_fkey', 'staff_documents_tenant_id_id_key',
        'staff_documents_user_fk', 'staff_documents_uploader_fk', 'staff_documents_current_key',
        'staff_documents_object_key_key', 'staff_documents_size_check', 'staff_documents_content_check',
        'staff_documents_object_check', 'staff_documents_date_check',
        'staff_document_reminders_pkey', 'staff_document_reminders_tenant_fk',
        'staff_document_reminders_document_fk', 'staff_document_reminders_user_fk',
        'staff_document_reminders_account_fk', 'staff_document_reminders_delivery_key',
        'staff_document_reminders_notification_key', 'staff_document_reminders_threshold_check',
        'staff_document_reminders_message_key_check', 'staff_document_reminders_message_params_check')
      ORDER BY conname`,
    )
    expect(rows).toHaveLength(21)
  })

  it('creates the four indexes of the station', async () => {
    const rows = await q<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
       AND indexname IN (
         'idx_staff_documents_expiry', 'idx_staff_documents_uploader',
         'idx_staff_document_reminders_recipient', 'idx_staff_document_reminders_user')
       ORDER BY indexname`,
    )
    expect(rows.map((r) => r.indexname)).toEqual([
      'idx_staff_document_reminders_recipient',
      'idx_staff_document_reminders_user',
      'idx_staff_documents_expiry',
      'idx_staff_documents_uploader',
    ])
  })

  it('accepts a valid document and keeps the values it was given', async () => {
    await exec(insertDocument({ id: DOC_A }))
    const rows = await q<{ id: string; document_type: string; expires_on: string; file_size: number }>(
      `SELECT id, document_type, expires_on::text AS expires_on, file_size FROM public.staff_documents WHERE id = '${DOC_A}'`,
    )
    expect(rows).toEqual([
      { id: DOC_A, document_type: 'residence_permit', expires_on: '2027-01-12', file_size: 245760 },
    ])
  })

  it('refuses a size outside the range of the station', async () => {
    await expect(
      exec(
        insertDocument({
          id: '77777777-7777-4777-8777-777777777614',
          documentType: 'health_certificate',
          mimeType: 'image/png',
          extension: 'png',
          fileSize: 0,
        }),
      ),
    ).rejects.toThrow(/staff_documents_size_check/)
  })

  it('refuses a size above ten mebibytes', async () => {
    await expect(
      exec(
        insertDocument({
          id: '88888888-8888-4888-8888-888888888614',
          documentType: 'health_certificate',
          mimeType: 'image/png',
          extension: 'png',
          fileSize: 10485761,
        }),
      ),
    ).rejects.toThrow(/staff_documents_size_check/)
  })

  it('accepts exactly ten mebibytes', async () => {
    await exec(
      insertDocument({
        id: '99999999-9999-4999-8999-999999999614',
        documentType: 'health_certificate',
        mimeType: 'image/png',
        extension: 'png',
        fileSize: 10485760,
      }),
    )
    const rows = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_documents WHERE file_size = 10485760',
    )
    expect(rows[0].count).toBe(1)
  })

  it('refuses a MIME type and an extension that do not belong together', async () => {
    await expect(
      exec(
        insertDocument({
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          documentType: 'health_certificate',
          mimeType: 'application/pdf',
          extension: 'png',
        }),
      ),
    ).rejects.toThrow(/staff_documents_content_check/)
  })

  it('refuses an object key that the server did not generate', async () => {
    await expect(
      exec(
        insertDocument({
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          documentType: 'health_certificate',
          mimeType: 'image/png',
          extension: 'png',
          objectKey: 'private/staff-documents/somebody-else/x.png',
        }),
      ),
    ).rejects.toThrow(/staff_documents_object_check/)
  })

  it('accepts the first and the last day of the Gregorian calendar and refuses the year zero', async () => {
    await exec(
      insertDocument({
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        userId: USER_C,
        documentType: 'health_certificate',
        mimeType: 'image/png',
        extension: 'png',
        expiresOn: '0001-01-01',
      }),
    )
    await exec(
      insertDocument({
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        userId: USER_C,
        documentType: 'residence_permit',
        mimeType: 'image/png',
        extension: 'png',
        expiresOn: '9999-12-31',
      }),
    )
    await expect(
      exec(
        insertDocument({
          id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          documentType: 'health_certificate',
          mimeType: 'image/png',
          extension: 'png',
          expiresOn: '0000-01-01',
        }),
      ),
    ).rejects.toThrow()
  })

  it('refuses a member of the staff of another company', async () => {
    await expect(
      exec(
        insertDocument({
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          documentType: 'health_certificate',
          mimeType: 'image/png',
          extension: 'png',
          userId: USER_B,
        }),
      ),
    ).rejects.toThrow(/staff_documents_user_fk/)
  })

  it('refuses a second current revision of the same type', async () => {
    await expect(
      exec(insertDocument({ id: '12121212-1212-4121-8121-121212121212', documentType: 'residence_permit' })),
    ).rejects.toThrow(/staff_documents_current_key/)
  })

  it('forces the row level security of the two tables with the standard policy', async () => {
    const rows = await q<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('staff_documents', 'staff_document_reminders') ORDER BY relname`,
    )
    expect(rows).toEqual([
      { relname: 'staff_document_reminders', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'staff_documents', relrowsecurity: true, relforcerowsecurity: true },
    ])

    const policies = await q<{ tablename: string; policyname: string; qual: string; with_check: string }>(
      `SELECT c.relname AS tablename, p.polname AS policyname,
              pg_get_expr(p.polqual, p.polrelid) AS qual,
              pg_get_expr(p.polwithcheck, p.polrelid) AS with_check
         FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
        WHERE c.relname IN ('staff_documents', 'staff_document_reminders')
        ORDER BY c.relname`,
    )
    expect(policies).toHaveLength(2)
    for (const policy of policies) {
      expect(policy.policyname).toBe('tenant_isolation_policy')
      expect(policy.qual).toContain('current_setting')
      expect(policy.qual).toContain('app.tenant_id')
      expect(policy.with_check).toContain('current_setting')
      expect(policy.with_check).toContain('app.tenant_id')
    }
  })

  it('grants the application the four privileges of a tenant row and nothing more', async () => {
    const rows = await q<{
      table_name: string
      has_select: boolean
      has_insert: boolean
      has_update: boolean
      has_delete: boolean
      has_truncate: boolean
      has_trigger: boolean
      has_references: boolean
    }>(
      `SELECT c.relname AS table_name,
              has_table_privilege('app_user', c.oid, 'SELECT') AS has_select,
              has_table_privilege('app_user', c.oid, 'INSERT') AS has_insert,
              has_table_privilege('app_user', c.oid, 'UPDATE') AS has_update,
              has_table_privilege('app_user', c.oid, 'DELETE') AS has_delete,
              has_table_privilege('app_user', c.oid, 'TRUNCATE') AS has_truncate,
              has_table_privilege('app_user', c.oid, 'TRIGGER') AS has_trigger,
              has_table_privilege('app_user', c.oid, 'REFERENCES') AS has_references
         FROM pg_class c
        WHERE c.relname IN ('staff_documents', 'staff_document_reminders')
        ORDER BY c.relname`,
    )
    expect(rows).toEqual([
      {
        table_name: 'staff_document_reminders',
        has_select: true, has_insert: true, has_update: true, has_delete: true,
        has_truncate: false, has_trigger: false, has_references: false,
      },
      {
        table_name: 'staff_documents',
        has_select: true, has_insert: true, has_update: true, has_delete: true,
        has_truncate: false, has_trigger: false, has_references: false,
      },
    ])
  })

  it('keeps the privileged functions of the station out of the reach of the application', async () => {
    const rows = await q<{ proname: string; public_exec: boolean; app_exec: boolean }>(
      `SELECT p.proname,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
              has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec
         FROM pg_proc p
        WHERE p.proname IN ('pospay_staff_document_reminder_publish', 'pospay_staff_document_reminder_cleanup')
        ORDER BY p.proname`,
    )
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.public_exec).toBe(false)
      expect(row.app_exec).toBe(false)
    }
  })

  it('leaves the general attachments exactly as they were', async () => {
    const columns = await q<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'files'
         AND column_name IN ('file_url', 'is_private', 'file_size')
       ORDER BY column_name`,
    )
    expect(columns.map((c) => c.column_name)).toEqual(['file_size', 'file_url', 'is_private'])
  })
})
