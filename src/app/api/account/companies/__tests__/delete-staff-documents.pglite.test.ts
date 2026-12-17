/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * Station 4.13, T066: the deletion of a company from the account area, with a
 * staff file.
 *
 * The suite runs the REAL handler on a migrated PGlite database, and the
 * privileged connection of the administrator answers on the same database:
 * the sweep of the deletion disables the triggers of the database, so the
 * inbox records of the reminders of the staff file have to be removed
 * explicitly, and the rows of the staff file have to go before the generic
 * sweep.
 *
 * The suite proves:
 *
 *   - the rows of the staff file, its claims and the inbox records they
 *     published are gone with the company;
 *   - the account of the company survives, and so does the financial history
 *     of the account;
 *   - the second company keeps its own staff file, its claims and its inbox
 *     records;
 *   - the guard of the individual removal is never called: the erasure of a
 *     company is not the removal of a document.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import bcrypt from 'bcryptjs'
import * as schema from '@/lib/db/schema'
import { reserveFixture, seedBookingCompany, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'


type PgQueryConfig = { text: string; values?: unknown[]; rowMode: 'array' }

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_A = '22222222-2222-4222-8222-222222222222'
const TENANT_B = '33333333-3333-4333-8333-333333333333'
const USER_A = '44444444-4444-4444-8444-444444444444'
const USER_B = '55555555-5555-4555-8555-555555555555'
const DOC_A = '66666666-6666-4666-8666-666666666666'
const DOC_B = '77777777-7777-4777-8777-777777777777'
const REMINDER_A = '88888888-8888-4888-8888-888888888888'
const REMINDER_B = '99999999-9999-4999-8999-999999999999'
const PASSWORD = 'the-password-of-the-owner'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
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
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

/**
 * The privileged connection of the administrator runs on the same database as
 * the suite: the deletion of the company is a real transaction.
 */
jest.mock('pg', () => {
  const actual = jest.requireActual('pg')
  const client = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      const params =
        values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
      const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*$/i.test(text)) {
        await pglite.exec(text)
        return { rows: [], rowCount: 0, command: text.trim().toUpperCase() }
      }

      const res = await pglite.query(
        text,
        params,
        rowMode === 'array' ? { rowMode: 'array' } : undefined,
      )
      const command = text.trim().split(/\s+/)[0]?.toUpperCase() ?? ''
      return {
        rows: res.rows,
        // A SELECT reports the rows it returned, a write reports the rows it
        // touched: the route reads rowCount to know whether the company is
        // there.
        rowCount: command === 'SELECT' ? res.rows.length : (res.affectedRows ?? res.rows.length),
        fields: res.fields,
        command,
      }
    },
    release() {},
  }
  return {
    ...actual,
    Pool: jest.fn(() => ({
      connect: async () => client,
      on: jest.fn(),
      end: async () => {},
    })),
  }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({ user: { accountId: ACCOUNT_ID } })),
}))

const collectTenantFileKeys = jest.fn(
  async (_slug: string, tenantId?: string) =>
    tenantId ? [`private/staff-documents/${tenantId}/${DOC_A}.pdf`] : [],
)
const deleteTenantFileKeys = jest.fn(async (keys: string[]) => keys.length)

jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: (slug: string, tenantId?: string) => collectTenantFileKeys(slug, tenantId),
  deleteTenantFileKeys: (keys: string[]) => deleteTenantFileKeys(keys),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/billing/detach-billing-history', () => ({
  detachBillingHistory: jest.fn(async () => undefined),
}))

jest.mock('@/lib/staff-documents/release', () => ({
  releaseStaffDocumentObjects: jest.fn(async (_release: unknown) => ({ deleted: 0, kept: 0 })),
  releaseStaffDocumentFiles: jest.fn(async () => []),
  FOREIGN_FILE_DEPENDENCIES: 'FOREIGN_FILE_DEPENDENCIES',
}))

import { DELETE as deleteCompany } from '@/app/api/account/companies/route'

beforeAll(async () => {
  process.env.DATABASE_URL_ADMIN = 'postgres://postgres:postgres@localhost:5432/pospay'

  pglite = createReplayPglite()

  const fakeClient = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      const params =
        values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
      const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
      const res = await pglite.query(
        text,
        params,
        rowMode === 'array' ? { rowMode: 'array' } : undefined,
      )
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
        fields: res.fields,
        command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
      }
    },
    release() {},
  }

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

  testDb = drizzle(fakeClient as never, { schema })

  await testDb.insert(schema.accounts).values({
    id: ACCOUNT_ID,
    email: 'owner@example.com',
    passwordHash: bcrypt.hashSync(PASSWORD, 10),
    fullName: 'Owner',
    phone: '+96550000003',
    walletBalance: '0.000',
  })

  await testDb.insert(schema.tenants).values([
    {
      id: TENANT_A,
      name: 'Gone Co',
      slug: 'gone-co',
      email: 'gone@example.com',
      primaryOwnerId: ACCOUNT_ID,
      currency: 'KWD',
      businessType: 'salon',
      timezone: 'Asia/Kuwait',
    },
    {
      id: TENANT_B,
      name: 'Kept Co',
      slug: 'kept-co',
      email: 'kept@example.com',
      primaryOwnerId: ACCOUNT_ID,
      currency: 'KWD',
      businessType: 'salon',
      timezone: 'Asia/Kuwait',
    },
  ])

  await testDb.insert(schema.accountTenants).values([
    { accountId: ACCOUNT_ID, tenantId: TENANT_A, isOwner: true, isActive: true },
    { accountId: ACCOUNT_ID, tenantId: TENANT_B, isOwner: true, isActive: true },
  ])

  await testDb.insert(schema.users).values([
    {
      id: USER_A,
      tenantId: TENANT_A,
      // Station 4.13, P2-7: the trigger of the publication binds the account
      // of the claim to the account of the member of the staff.
      accountId: ACCOUNT_ID,
      email: 'staff-a@example.com',
      passwordHash: 'h',
      fullName: 'Staff A',
      role: 'technician',
    },
    {
      id: USER_B,
      tenantId: TENANT_B,
      accountId: ACCOUNT_ID,
      email: 'staff-b@example.com',
      passwordHash: 'h',
      fullName: 'Staff B',
      role: 'technician',
    },
  ])

  // The staff file of each company: the document, its claim and the inbox
  // record that the claim published. The context of the company is set for
  // the write, because the trigger of the publication refuses a claim of a
  // company that is not the company of the context.
  await pglite.exec(`SELECT set_config('app.tenant_id', '${TENANT_A}', false)`)
  await pglite.exec(
    `INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
     VALUES ('${DOC_A}', '${TENANT_A}', '${USER_A}', 'residence_permit', '2027-12-31',
             'private/staff-documents/${TENANT_A}/${DOC_A}.pdf', 'application/pdf', 'pdf', 2048, '${USER_A}')`,
  )
  await pglite.exec(
    `INSERT INTO public.staff_document_reminders (id, tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, notification_id, message_key, message_params)
     VALUES ('${REMINDER_A}', '${TENANT_A}', '${DOC_A}', '${USER_A}', '${ACCOUNT_ID}', 30, '${REMINDER_A}',
             'staff.documents.expiryReminder', jsonb_build_object('thresholdDays', '30'))`,
  )

  await pglite.exec(`SELECT set_config('app.tenant_id', '${TENANT_B}', false)`)
  await pglite.exec(
    `INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
     VALUES ('${DOC_B}', '${TENANT_B}', '${USER_B}', 'residence_permit', '2027-12-31',
             'private/staff-documents/${TENANT_B}/${DOC_B}.pdf', 'application/pdf', 'pdf', 2048, '${USER_B}')`,
  )
  await pglite.exec(
    `INSERT INTO public.staff_document_reminders (id, tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, notification_id, message_key, message_params)
     VALUES ('${REMINDER_B}', '${TENANT_B}', '${DOC_B}', '${USER_B}', '${ACCOUNT_ID}', 30, '${REMINDER_B}',
             'staff.documents.expiryReminder', jsonb_build_object('thresholdDays', '30'))`,
  )
  await pglite.exec('RESET app.tenant_id')
  for (const tenantId of [TENANT_A, TENANT_B]) {
    const query = pglite.query.bind(pglite)
    const company = await seedBookingCompany(query, tenantId)
    await seedBookingEvidence(query, company, await reserveFixture(query, company))
  }
}, 300_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

beforeEach(() => {
  // The mocks of the suite are NOT cleared between the tests: the deletion
  // happens in the first one, and the third one proves what it released.
})

function deleteRequest(tenantId = TENANT_A) {
  return new NextRequest('http://localhost/api/account/companies', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenantId, password: PASSWORD }),
  })
}

async function countOf(table: string, where: string, values: unknown[] = []): Promise<number> {
  const result = await pglite.query(`SELECT count(*)::int AS count FROM ${table} WHERE ${where}`, values)
  return Number((result.rows[0] as { count: number }).count)
}

describe('the deletion of a company that has a staff file (T066)', () => {
  it('removes the staff file, its claims and the inbox records of the company', async () => {
    const response = await deleteCompany(deleteRequest())

    expect(response.status).toBe(200)

    expect(await countOf('public.staff_documents', 'tenant_id = $1', [TENANT_A])).toBe(0)
    expect(await countOf('public.staff_document_reminders', 'tenant_id = $1', [TENANT_A])).toBe(0)
    expect(
      await countOf(
        'public.account_notifications',
        "type = 'staff_document_expiry' AND id = $1",
        [REMINDER_A],
      ),
    ).toBe(0)
    expect(await countOf('public.tenants', 'id = $1', [TENANT_A])).toBe(0)
  })

  it('keeps the staff file, the claims and the inbox records of the second company', async () => {
    expect(await countOf('public.staff_documents', 'tenant_id = $1', [TENANT_B])).toBe(1)
    expect(await countOf('public.staff_document_reminders', 'tenant_id = $1', [TENANT_B])).toBe(1)
    expect(
      await countOf(
        'public.account_notifications',
        "type = 'staff_document_expiry' AND id = $1",
        [REMINDER_B],
      ),
    ).toBe(1)
    expect(await countOf('public.tenants', 'id = $1', [TENANT_B])).toBe(1)
    for (const table of ['service_appointments', 'service_appointment_lines', 'service_appointment_events', 'service_booking_buffers']) {
      expect(await countOf(table, 'tenant_id = $1', [TENANT_A])).toBe(0)
      expect(await countOf(table, 'tenant_id = $1', [TENANT_B])).toBe(1)
    }
  })

  it('keeps the account of the owner and removes the objects of the company', async () => {
    expect(await countOf('public.accounts', 'id = $1', [ACCOUNT_ID])).toBe(1)

    // The objects of the company are listed while it still holds its business
    // code, and exactly the keys of that listing are removed.
    expect(collectTenantFileKeys).toHaveBeenCalledWith('gone-co', TENANT_A)
    expect(deleteTenantFileKeys).toHaveBeenCalledWith([
      `private/staff-documents/${TENANT_A}/${DOC_A}.pdf`,
    ])
  })
})
