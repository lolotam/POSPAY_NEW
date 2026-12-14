/** @jest-environment node */

/**
 * Station 4.13, T083: the baseline of the inherited permanent deletion.
 *
 * The suite runs the REAL cascade of the company with the normal storage
 * triggers of the database: the trigger 'track_storage' is NOT switched off,
 * because a fixture that disables it cannot establish the normal behaviour
 * that the acceptance of the station asks for.
 *
 * The baseline is taken against the schema that exists before the station, so
 * the outcome does not depend on the tables of the staff documents. Two
 * companies are seeded: the erasure of the first one must leave the second
 * one untouched.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode: 'array' }

const TENANT_A = '11111111-1111-4111-8111-111111114613'
const TENANT_B = '22222222-2222-4222-8222-222222224613'
const ACT_A = 'aaaa1111-1111-4111-8111-111111114613'
const ACT_B = 'aaaa2222-2222-4222-8222-222222224613'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111114613'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222224613'
const USER_A = 'cccc1111-1111-4111-8111-111111114613'
const USER_B = 'cccc2222-2222-4222-8222-222222224613'
const ITEM_A = 'dddd1111-1111-4111-8111-111111114613'
const ITEM_B = 'dddd2222-2222-4222-8222-222222224613'
const ACCOUNT_A = 'eeee1111-1111-4111-8111-111111114613'
const ACCOUNT_B = 'eeee2222-2222-4222-8222-222222224613'
const DOC_A = 'ffff1111-1111-4111-8111-111111114613'
const DOC_B = 'ffff2222-2222-4222-8222-222222224613'
const REMINDER_A = '99991111-1111-4111-8111-111111114613'
const REMINDER_B = '99992222-2222-4222-8222-222222224613'

/**
 * The bucket of the objects is in memory, and every removal is recorded: the
 * suite proves WHICH objects the erasure of a company takes, and not only
 * that the rows of the second company survive.
 */
const bucketKeys = new Set<string>()
const deletedKeys: string[] = []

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
      const deleted: Array<{ Key?: string }> = []
      for (const obj of objects) {
        if (obj.Key) {
          deletedKeys.push(obj.Key)
          bucketKeys.delete(obj.Key)
          deleted.push({ Key: obj.Key })
        }
      }
      return { Deleted: deleted, Errors: [] }
    }

    if (command instanceof MockDeleteObjectCommand) {
      const key = command.input.Key
      if (key) {
        deletedKeys.push(key)
        bucketKeys.delete(key)
      }
      return {}
    }

    throw new Error(`Unexpected S3 command in test: ${String(command)}`)
  }
}

/**
 * The scan of the references of the platform runs in the context of the
 * company, through the connection of the tenant: the suite answers it on
 * the database of the test, so the removal that follows the scan is the real
 * one.
 */
jest.mock('@/lib/db/tenant-context', () => {
  const actual = jest.requireActual('@/lib/db/tenant-context')
  return {
    ...actual,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
  }
})

// The objects of the staff file live in the private bucket (PR #230): its
// configuration is present, so the removal reaches the in-memory bucket.
process.env.R2_PRIVATE_BUCKET_NAME = 'test-private-bucket'
process.env.R2_PRIVATE_ACCESS_KEY_ID = 'test-private-key'
process.env.R2_PRIVATE_SECRET_ACCESS_KEY = 'test-private-secret'

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: MockS3Client,
  ListObjectsV2Command: MockListObjectsV2Command,
  DeleteObjectsCommand: MockDeleteObjectsCommand,
  DeleteObjectCommand: MockDeleteObjectCommand,
  PutObjectCommand: MockPutObjectCommand,
  HeadObjectCommand: MockHeadObjectCommand,
  GetObjectCommand: MockGetObjectCommand,
}))

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  const params = values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)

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
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0]),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

import { cascadeDeleteTenant } from '@/lib/billing/delete-tenant'

describe('cascadeDeleteTenant with the normal storage triggers (T083 baseline)', () => {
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

    testDb = drizzle({ query: runPgliteQuery, release: () => {} } as never, { schema })

    const seed = [
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency) VALUES" +
        " ('" + TENANT_A + "', 'Salon A', 'salon-a-4613', 'a@salon4613.test', 'salon', 'KWD')" +
        ", ('" + TENANT_B + "', 'Salon B', 'salon-b-4613', 'b@salon4613.test', 'salon', 'KWD')",
      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
        " ('" + ACT_A + "', '" + TENANT_A + "', 'Salon', 'salon', true)" +
        ", ('" + ACT_B + "', '" + TENANT_B + "', 'Salon', 'salon', true)",
      "INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES" +
        " ('" + BRANCH_A + "', '" + TENANT_A + "', '" + ACT_A + "', 'A1', 'A1', 'Asia/Kuwait')" +
        ", ('" + BRANCH_B + "', '" + TENANT_B + "', '" + ACT_B + "', 'B1', 'B1', 'Asia/Kuwait')",
      "INSERT INTO public.accounts (id, email, password_hash, full_name) VALUES" +
        " ('" + ACCOUNT_A + "', 'a-account@salon4613.test', 'h', 'Account A')" +
        ", ('" + ACCOUNT_B + "', 'b-account@salon4613.test', 'h', 'Account B')",
      // Station 4.13, P2-7: the publication of a reminder names the ACCOUNT of
      // the member of the staff, and that account has to be an active member
      // of the company of the claim.
      "INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active) VALUES" +
        " ('" + ACCOUNT_A + "', '" + TENANT_A + "', 'hr_manager', true)" +
        ", ('" + ACCOUNT_B + "', '" + TENANT_B + "', 'hr_manager', true)",
      "INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role) VALUES" +
        " ('" + USER_A + "', '" + TENANT_A + "', '" + ACCOUNT_A + "', 'a-staff@salon4613.test', 'h', 'Staff A', 'hr_manager')" +
        ", ('" + USER_B + "', '" + TENANT_B + "', '" + ACCOUNT_B + "', 'b-staff@salon4613.test', 'h', 'Staff B', 'hr_manager')",
      // A tracked table of each company: the deletion of the rows moves the
      // storage counter of the company.
      "INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock) VALUES" +
        " ('" + ITEM_A + "', '" + TENANT_A + "', 'Hair Cut', '10.000', '0', 'service', 45, false)" +
        ", ('" + ITEM_B + "', '" + TENANT_B + "', 'Hair Cut', '10.000', '0', 'service', 45, false)",
    ]

    for (const statement of seed) {
      await pglite.exec(statement)
    }

    // The staff file of each company (station 4.13, T065): a document of the
    // file, its claim of a reminder and the inbox record that the claim
    // published. The context of the company is set for the write, because the
    // trigger of the publication refuses a claim of a company that is not the
    // company of the context.
    await pglite.exec("SELECT set_config('app.tenant_id', '" + TENANT_A + "', false)")
    await pglite.exec(
      "INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES" +
        " ('" + DOC_A + "', '" + TENANT_A + "', '" + USER_A + "', 'residence_permit', '2027-12-31', 'private/staff-documents/" + TENANT_A + "/" + DOC_A + ".pdf', 'application/pdf', 'pdf', 2048, '" + USER_A + "')",
    )
    await pglite.exec(
      "INSERT INTO public.staff_document_reminders (id, tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, notification_id, message_key, message_params) VALUES" +
        " ('" + REMINDER_A + "', '" + TENANT_A + "', '" + DOC_A + "', '" + USER_A + "', '" + ACCOUNT_A + "', 30, '" + REMINDER_A + "', 'staff.documents.expiryReminder', jsonb_build_object('thresholdDays', '30'))",
    )

    await pglite.exec("SELECT set_config('app.tenant_id', '" + TENANT_B + "', false)")
    await pglite.exec(
      "INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES" +
        " ('" + DOC_B + "', '" + TENANT_B + "', '" + USER_B + "', 'residence_permit', '2027-12-31', 'private/staff-documents/" + TENANT_B + "/" + DOC_B + ".pdf', 'application/pdf', 'pdf', 2048, '" + USER_B + "')",
    )
    await pglite.exec(
      "INSERT INTO public.staff_document_reminders (id, tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, notification_id, message_key, message_params) VALUES" +
        " ('" + REMINDER_B + "', '" + TENANT_B + "', '" + DOC_B + "', '" + USER_B + "', '" + ACCOUNT_B + "', 30, '" + REMINDER_B + "', 'staff.documents.expiryReminder', jsonb_build_object('thresholdDays', '30'))",
    )
    await pglite.exec('RESET app.tenant_id')

    // The bucket holds the object of the staff file of BOTH companies: the
    // erasure of the first one must take only its own object.
    bucketKeys.add('private/staff-documents/' + TENANT_A + '/' + DOC_A + '.pdf')
    bucketKeys.add('private/staff-documents/' + TENANT_B + '/' + DOC_B + '.pdf')

    // The bucket holds the OTHER objects of both companies as well: the logo
    // of the company (under its identifier) and a public file of the company
    // (under its business code). The erasure of a company through this path
    // removes the objects of its staff file ONLY: the retention of the other
    // objects of a company is reserved to the owner of the product.
    bucketKeys.add('logos/' + TENANT_A + '.png')
    bucketKeys.add('salon-a-4613/invoice.pdf')
    bucketKeys.add('logos/' + TENANT_B + '.png')
    bucketKeys.add('salon-b-4613/invoice.pdf')
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('keeps the storage tracking triggers enabled', async () => {
    const triggers = await pglite.query<{ tgname: string; tgenabled: string }>(
      "SELECT tgname, tgenabled::text FROM pg_trigger WHERE tgname = 'track_storage' AND NOT tgisinternal",
    )
    expect(triggers.rows.length).toBeGreaterThan(0)
    // 'O' means the trigger is enabled: the baseline never switches it off.
    expect(triggers.rows.every((row) => row.tgenabled === 'O')).toBe(true)
  })

  it('publishes the inbox record of the claim of each company', async () => {
    const published = await pglite.query<{ id: string; account_id: string }>(
      "SELECT id, account_id FROM public.account_notifications WHERE type = 'staff_document_expiry' ORDER BY id",
    )
    expect(published.rows).toHaveLength(2)
    expect(published.rows.map((row) => row.account_id).sort()).toEqual(
      [ACCOUNT_A, ACCOUNT_B].sort(),
    )
  })

  it('erases the company with the normal triggers', async () => {
    try {
      await cascadeDeleteTenant(TENANT_A)
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause
      console.log('T083_DIAG', cause?.message ?? String(error))
      throw error
    }
  }, 300_000)

  it('keeps the objects of the staff file when the caller does not ask for their removal', () => {
    // Owner decision of 2026-12-14: the erasure of a company deletes the ROWS
    // of the staff file, and the objects of the bucket stay by default. The
    // retention of the objects of a company is a decision of the owner of the
    // product.
    const keyA = 'private/staff-documents/' + TENANT_A + '/' + DOC_A + '.pdf'
    const keyB = 'private/staff-documents/' + TENANT_B + '/' + DOC_B + '.pdf'

    expect(deletedKeys).not.toContain(keyA)
    expect(deletedKeys).not.toContain(keyB)

    // The object of the erased company is still in the bucket, and so is the
    // object of the second company.
    expect(bucketKeys.has(keyA)).toBe(true)
    expect(bucketKeys.has(keyB)).toBe(true)
  })

  it('leaves the other objects of the erased company in the bucket', () => {
    // Station 4.13, T072 (decision of the platform lead, 2026-12-13): the
    // erasure of a company through this path removes the objects of its staff
    // file ONLY. The logo of the company and its public files are NOT
    // removed: the retention of the objects of a company is reserved to the
    // owner of the product.
    const logoA = 'logos/' + TENANT_A + '.png'
    const publicFileA = 'salon-a-4613/invoice.pdf'
    const logoB = 'logos/' + TENANT_B + '.png'
    const publicFileB = 'salon-b-4613/invoice.pdf'

    for (const key of [logoA, publicFileA, logoB, publicFileB]) {
      expect(deletedKeys).not.toContain(key)
      expect(bucketKeys.has(key)).toBe(true)
    }
  })

  it('removes the staff file of the company and leaves the second one untouched', async () => {
    const left = await pglite.query<{
      documents: number
      claims: number
      notifications: number
    }>(
      "SELECT (SELECT count(*)::int FROM public.staff_documents WHERE tenant_id = '" + TENANT_A + "') AS documents," +
        " (SELECT count(*)::int FROM public.staff_document_reminders WHERE tenant_id = '" + TENANT_A + "') AS claims," +
        " (SELECT count(*)::int FROM public.account_notifications WHERE account_id = '" + ACCOUNT_A + "') AS notifications",
    )
    expect(left.rows).toEqual([{ documents: 0, claims: 0, notifications: 0 }])

    const kept = await pglite.query<{ documents: number; claims: number; notifications: number }>(
      "SELECT (SELECT count(*)::int FROM public.staff_documents WHERE tenant_id = '" + TENANT_B + "') AS documents," +
        " (SELECT count(*)::int FROM public.staff_document_reminders WHERE tenant_id = '" + TENANT_B + "') AS claims," +
        " (SELECT count(*)::int FROM public.account_notifications WHERE account_id = '" + ACCOUNT_B + "') AS notifications",
    )
    expect(kept.rows).toEqual([{ documents: 1, claims: 1, notifications: 1 }])

    // The account of the company survives: the money of the account and the
    // financial history of the account belong to the account.
    const accounts = await pglite.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.accounts',
    )
    expect(accounts.rows[0].count).toBe(2)
  })

  it('removes the company and leaves the second one untouched', async () => {
    const left = await pglite.query<{ tenants: number; branches: number; items: number; usage: number }>(
      "SELECT (SELECT count(*)::int FROM public.tenants WHERE id = '" + TENANT_A + "') AS tenants," +
        " (SELECT count(*)::int FROM public.branches WHERE tenant_id = '" + TENANT_A + "') AS branches," +
        " (SELECT count(*)::int FROM public.items WHERE tenant_id = '" + TENANT_A + "') AS items," +
        " (SELECT count(*)::int FROM public.tenant_usage WHERE tenant_id = '" + TENANT_A + "') AS usage",
    )
    expect(left.rows).toEqual([{ tenants: 0, branches: 0, items: 0, usage: 0 }])

    const kept = await pglite.query<{ tenants: number; branches: number; items: number }>(
      "SELECT (SELECT count(*)::int FROM public.tenants WHERE id = '" + TENANT_B + "') AS tenants," +
        " (SELECT count(*)::int FROM public.branches WHERE tenant_id = '" + TENANT_B + "') AS branches," +
        " (SELECT count(*)::int FROM public.items WHERE tenant_id = '" + TENANT_B + "') AS items",
    )
    expect(kept.rows).toEqual([{ tenants: 1, branches: 1, items: 1 }])
  })

  it('removes the objects of the staff file only when the caller asks for it', async () => {
    // Owner decision of 2026-12-14: the caller that asks for the removal gets
    // it, and the removal takes the objects of the staff file of THIS company
    // only. The objects of the company that was erased before (its object of
    // the staff file stayed in the bucket) and the other objects of the
    // company are never touched.
    const keyA = 'private/staff-documents/' + TENANT_A + '/' + DOC_A + '.pdf'
    const keyB = 'private/staff-documents/' + TENANT_B + '/' + DOC_B + '.pdf'

    await cascadeDeleteTenant(TENANT_B, { deleteStaffDocuments: true })

    // The object of the staff file of the second company is gone.
    expect(deletedKeys).toContain(keyB)
    expect(bucketKeys.has(keyB)).toBe(false)

    // The object of the first company is still in the bucket: its erasure did
    // not ask for the removal of the objects.
    expect(deletedKeys).not.toContain(keyA)
    expect(bucketKeys.has(keyA)).toBe(true)

    // The other objects of the company are never touched by this path.
    expect(deletedKeys).not.toContain('logos/' + TENANT_B + '.png')
    expect(deletedKeys).not.toContain('salon-b-4613/invoice.pdf')
    expect(bucketKeys.has('logos/' + TENANT_B + '.png')).toBe(true)
    expect(bucketKeys.has('salon-b-4613/invoice.pdf')).toBe(true)

    // Every removed key is a key of the staff file of the company that asked
    // for the removal.
    for (const key of deletedKeys) {
      expect(key.startsWith('private/staff-documents/' + TENANT_B + '/')).toBe(true)
    }
  })
})
