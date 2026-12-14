/** @jest-environment node */

/**
 * Station 4.13, P2-4: the recount of the storage of every company.
 *
 * The recount walks the companies one at a time, and every company is
 * recounted in its OWN short transaction:
 *
 *   - the recount of one company never holds the counter of another one, so
 *     an upload of one company never waits for the recount of another one;
 *   - a company that fails is written down (logError) and the walk goes on:
 *     the failure of one company never stops the recount of the others.
 *
 * The suite runs the REAL functions of the platform on a migrated PGlite
 * database: the counters it reads are the counters of the database.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

const mockLogError = jest.fn()

jest.mock('@/lib/ai/error-logger', () => ({
  logError: (...args: unknown[]) => mockLogError(...args),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

import { recountAllTenantStorage } from '@/lib/db/recount-storage'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const TENANT_A = '11111111-1111-4111-8111-111111114618'
const TENANT_B = '22222222-2222-4222-8222-222222224618'
const USER_A = '33333333-3333-4333-8333-333333334618'
const ITEM_A = '44444444-4444-4444-8444-444444444618'
const FILE_A = '55555555-5555-4555-8555-555555555618'

let pglite: PGliteType
let db: TenantDb

async function exec(text: string): Promise<void> {
  await pglite.exec(text)
}

async function fileStorageBytes(tenantId: string): Promise<number> {
  const result = await pglite.query(
    'SELECT file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1',
    [tenantId],
  )
  return Number((result.rows[0] as { file_storage_bytes: number }).file_storage_bytes)
}

beforeAll(async () => {
  pglite = new PGlite()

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

  db = drizzlePglite(pglite, { schema }) as unknown as TenantDb

  await exec(
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone, logo_size)' +
      ` VALUES ('${TENANT_A}', 'Salon A', 'salon-a-4618', 'a@salon4618.test', 'salon', 'KWD', 'Asia/Kuwait', 700),` +
      ` ('${TENANT_B}', 'Salon B', 'salon-b-4618', 'b@salon4618.test', 'salon', 'KWD', 'Asia/Kuwait', 0)`,
  )
  await exec(
    'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)' +
      ` VALUES ('${USER_A}', '${TENANT_A}', 'staff-a@salon4618.test', 'h', 'Staff A', 'technician', 'company', true)`,
  )
  await exec(
    'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, image_size)' +
      ` VALUES ('${ITEM_A}', '${TENANT_A}', 'Hair Cut', '10.000', '0', 'service', 45, false, 1500)`,
  )
  await exec(
    'INSERT INTO public.files (id, tenant_id, file_name, file_url, file_size, file_type)' +
      ` VALUES ('${FILE_A}', '${TENANT_A}', 'invoice.pdf', 'private/invoice.pdf', 2500, 'application/pdf')`,
  )
}, 300_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

beforeEach(() => {
  mockLogError.mockClear()
})

describe('the recount of the storage of every company (station 4.13, P2-4)', () => {
  it('recounts every company, one company at a time', async () => {
    // The counters are put out of shape on purpose: the recount writes them
    // back, and the numbers it writes are the numbers of the company.
    await exec('UPDATE public.tenant_usage SET file_storage_bytes = 0, storage_bytes = 0')

    const result = await recountAllTenantStorage(db)

    // Every company is recounted, in the order of the identifiers.
    expect(result.recounted).toEqual([TENANT_A, TENANT_B])
    expect(result.failed).toEqual([])
    expect(mockLogError).not.toHaveBeenCalled()

    // The counter of the company carries the general files, the images of the
    // items and the logo of the company.
    expect(await fileStorageBytes(TENANT_A)).toBe(2500 + 1500 + 700)
    expect(await fileStorageBytes(TENANT_B)).toBe(0)
  })

  it('never stops the recount of the others when one company fails', async () => {
    await exec('UPDATE public.tenant_usage SET file_storage_bytes = 0, storage_bytes = 0')

    // The counter of the second company refuses to be written: the walk goes
    // on and the failure is written down.
    await exec(
      `CREATE OR REPLACE FUNCTION public.fail_one_company() RETURNS trigger AS $fn$
         BEGIN
           IF NEW.tenant_id = '${TENANT_B}' THEN
             RAISE EXCEPTION 'the counter of this company fails';
           END IF;
           RETURN NEW;
         END;
       $fn$ LANGUAGE plpgsql;`,
    )
    await exec(
      'CREATE TRIGGER fail_one_company BEFORE UPDATE ON public.tenant_usage' +
        ' FOR EACH ROW EXECUTE FUNCTION public.fail_one_company()',
    )

    const result = await recountAllTenantStorage(db)

    // The first company is recounted, the second one fails, and the failure is
    // written down.
    expect(result.recounted).toEqual([TENANT_A])
    expect(result.failed.map((entry) => entry.tenantId)).toEqual([TENANT_B])
    expect(mockLogError).toHaveBeenCalled()

    // The counter of the company that succeeded is written, and the counter
    // of the company that failed is left as it was.
    expect(await fileStorageBytes(TENANT_A)).toBe(2500 + 1500 + 700)
    expect(await fileStorageBytes(TENANT_B)).toBe(0)
  })

  it('is never called by a production path', () => {
    // Station 4.13, P2-2: the global recount of the platform rewrites the
    // counters of every company in ONE statement, and it holds every counter
    // of the platform while it does so. The decision of the platform lead
    // keeps the body of main (the function stays, because the migrations of
    // main call it) and removes the CALLERS: no production path calls it
    // anymore. The mention of a comment is not a call.
    const root = path.join(process.cwd(), 'src')
    const offenders: string[] = []

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === '__tests__') continue
          walk(full)
          continue
        }
        if (!/\.(ts|tsx)$/.test(entry.name)) continue
        if (/\.test\.(ts|tsx)$/.test(entry.name)) continue

        fs.readFileSync(full, 'utf8')
          .split('\n')
          .forEach((line, index) => {
            if (!line.includes('update_all_tenant_storage')) return
            const trimmed = line.trim()
            if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
            offenders.push(`${full}:${index + 1}`)
          })
      }
    }
    walk(root)

    expect(offenders).toEqual([])
  })
})
