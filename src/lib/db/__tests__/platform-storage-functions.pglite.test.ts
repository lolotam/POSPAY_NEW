/** @jest-environment node */

/**
 * Station 4.13, the PLATFORM-WIDE block of the migration of the station.
 *
 * The block changes three functions of the platform:
 *
 *   - update_tenant_storage and update_all_tenant_storage count the bytes of
 *     the staff documents of the company, because the documents retain their
 *     own bytes;
 *   - track_storage_bytes does not create the usage row of a company that no
 *     longer exists, because the erasure of a company deletes its usage row
 *     and the trigger of that deletion used to insert a new row for a company
 *     the erasure had already removed.
 *
 * The suite proves:
 *
 *   (a) the totals of a company WITHOUT staff documents are the totals of
 *       main: the suite runs the body of main beside the body of the station
 *       and compares the numbers;
 *   (b) the totals of a company WITH staff documents carry the bytes of the
 *       documents;
 *   (c) the erasure of a company succeeds with the normal triggers of the
 *       database: no trigger is switched off, and no foreign key of the usage
 *       refuses the erasure.
 *
 * The privileges of the three functions are the ones of main: the suite of
 * the privileges (src/lib/db/__tests__/app-user-grants.pglite.test.ts) is
 * unchanged and green.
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

const TENANT_A = '11111111-1111-4111-8111-111111114617'
const TENANT_B = '22222222-2222-4222-8222-222222224617'
const USER_A = '33333333-3333-4333-8333-333333334617'
const ITEM_A = '44444444-4444-4444-8444-444444444617'
const FILE_A = '55555555-5555-4555-8555-555555555617'
const DOC_A = '66666666-6666-4666-8666-666666666617'

let pglite: PGliteType

/**
 * The body of main, verbatim, under another name: the reference of the
 * comparison. It is the body of migration 0096 of main.
 */
const MAIN_UPDATE_TENANT_STORAGE = [
  'CREATE OR REPLACE FUNCTION public.main_update_tenant_storage(p_tenant_id UUID)',
  'RETURNS void',
  'SECURITY DEFINER',
  'AS $func$',
  'DECLARE',
  '  file_bytes BIGINT := 0;',
  'BEGIN',
  '  SELECT',
  '    COALESCE((SELECT SUM(file_size) FROM files WHERE tenant_id = p_tenant_id), 0) +',
  '    COALESCE((SELECT SUM(image_size) FROM items WHERE tenant_id = p_tenant_id), 0) +',
  '    COALESCE((SELECT logo_size FROM tenants WHERE id = p_tenant_id), 0)',
  '  INTO file_bytes;',
  '',
  '  UPDATE tenant_usage',
  '  SET',
  '    storage_bytes = calculate_tenant_storage_bytes(p_tenant_id),',
  '    file_storage_bytes = file_bytes,',
  '    updated_at = NOW()',
  '  WHERE tenant_id = p_tenant_id;',
  'END;',
  '$func$ LANGUAGE plpgsql;',
].join('\n')

async function rows<T = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const result = await pglite.query(text, values)
  return result.rows as unknown as T[]
}

async function fileStorageBytes(tenantId: string): Promise<number> {
  const found = await rows<{ file_storage_bytes: number }>(
    'SELECT file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1',
    [tenantId],
  )
  return Number(found[0]?.file_storage_bytes ?? 0)
}

beforeAll(async () => {
  pglite = new PGlite()

  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(
    fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> }

  for (const entry of journal.entries) {
    const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
    for (const piece of rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)) {
      await pglite.exec(piece)
    }
  }

  await pglite.exec(MAIN_UPDATE_TENANT_STORAGE)

  await pglite.exec(
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone, logo_size)' +
      " VALUES ('" + TENANT_A + "', 'Salon A', 'salon-a-4617', 'a@salon4617.test', 'salon', 'KWD', 'Asia/Kuwait', 700)," +
      " ('" + TENANT_B + "', 'Salon B', 'salon-b-4617', 'b@salon4617.test', 'salon', 'KWD', 'Asia/Kuwait', 0)",
  )

  await pglite.exec(
    'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)' +
      " VALUES ('" + USER_A + "', '" + TENANT_A + "', 'staff-a@salon4617.test', 'h', 'Staff A', 'technician', 'company', true)",
  )

  await pglite.exec(
    'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, image_size)' +
      " VALUES ('" + ITEM_A + "', '" + TENANT_A + "', 'Hair Cut', '10.000', '0', 'service', 45, false, 1500)",
  )

  await pglite.exec(
    'INSERT INTO public.files (id, tenant_id, file_name, file_url, file_size, file_type)' +
      " VALUES ('" + FILE_A + "', '" + TENANT_A + "', 'invoice.pdf', 'private/invoice.pdf', 2500, 'application/pdf')",
  )
}, 300_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

describe('the platform-wide block of the storage functions (station 4.13)', () => {
  it('keeps the totals of a company without staff documents the totals of main', async () => {
    await pglite.query('SELECT public.update_tenant_storage($1)', [TENANT_A])
    const ofTheStation = await fileStorageBytes(TENANT_A)

    await pglite.query('SELECT public.main_update_tenant_storage($1)', [TENANT_A])
    const ofMain = await fileStorageBytes(TENANT_A)

    // The general files, the images of the items and the logo of the company.
    expect(ofMain).toBe(2500 + 1500 + 700)
    expect(ofTheStation).toBe(ofMain)
  })

  it('counts the bytes of the staff documents of the company', async () => {
    await pglite.exec(
      'INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)' +
        " VALUES ('" + DOC_A + "', '" + TENANT_A + "', '" + USER_A + "', 'residence_permit', '2027-12-31'," +
        " 'private/staff-documents/" + TENANT_A + "/" + DOC_A + ".pdf', 'application/pdf', 'pdf', 4096, '" + USER_A + "')",
    )

    await pglite.query('SELECT public.update_tenant_storage($1)', [TENANT_A])
    const ofTheStation = await fileStorageBytes(TENANT_A)

    expect(ofTheStation).toBe(2500 + 1500 + 700 + 4096)

    await pglite.exec('SELECT public.update_all_tenant_storage()')
    const ofTheBatch = await fileStorageBytes(TENANT_A)

    expect(ofTheBatch).toBe(ofTheStation)
  })

  it('erases a company with the normal triggers of the database', async () => {
    const triggers = await rows<{ tgname: string; tgenabled: string }>(
      "SELECT tgname, tgenabled::text FROM pg_trigger WHERE tgname = 'track_storage' AND NOT tgisinternal",
    )
    expect(triggers.length).toBeGreaterThan(0)
    // 'O' means the trigger is enabled: the suite never switches it off.
    expect(triggers.every((row) => row.tgenabled === 'O')).toBe(true)

    // The erasure of the company deletes its usage row, and the trigger of
    // that deletion must not create a new usage row for a company that no
    // longer exists: the foreign key of the usage would refuse the insert.
    await pglite.query('DELETE FROM public.tenants WHERE id = $1', [TENANT_B])

    const gone = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.tenants WHERE id = $1',
      [TENANT_B],
    )
    expect(gone[0].count).toBe(0)

    const usage = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.tenant_usage WHERE tenant_id = $1',
      [TENANT_B],
    )
    expect(usage[0].count).toBe(0)
  })
})
