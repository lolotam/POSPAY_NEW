/** @jest-environment node */

/**
 * Station 4.13, T007: the publication of the reminders of the staff file.
 *
 * The claim of a reminder and the record of the inbox it publishes live in the
 * same transaction: the trigger publishes the inbox record of every inserted
 * claim, and a failure of the publication rolls the claim back with it.
 *
 * The suite asserts the descriptor of the claim (the approved key and the
 * approved parameters, and nothing else), the uniqueness of the delivery, the
 * independence of the evidence from the reading and the dismissal of the
 * inbox record, and the exact cleanup of the inbox record when the claim
 * disappears.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { evaluateRemindersForDocument } from '@/lib/staff-documents/reminders'
import { renderStaffReminderCopy } from '@/lib/staff-documents/notification-copy'
import { toAppLocale } from '@/i18n/config'
jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

// Station 4.13, P2-6: the suite may revoke the membership of a recipient
// BETWEEN the read of the candidates and the claim. The claim is written by
// ONE statement that checks the membership of the recipient, so the claim of
// a recipient whose membership was revoked is never written.
jest.mock('@/lib/staff-documents/access', () => {
  const actual = jest.requireActual('@/lib/staff-documents/access')
  return {
    ...actual,
    authorizeStaffDocuments: jest.fn(async (...args: unknown[]) => {
      const decision = await (
        actual.authorizeStaffDocuments as (...a: unknown[]) => Promise<unknown>
      )(...args)
      const state = globalThis as never as {
        __afterAuthorize?: (args: unknown[]) => Promise<void>
      }
      if (state.__afterAuthorize) await state.__afterAuthorize(args)
      return decision
    }),
  }
})

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const TENANT_A = '11111111-1111-4111-8111-111111114615'
const TENANT_B = '22222222-2222-4222-8222-222222224615'
const ACCOUNT_A = '33333333-3333-4333-8333-333333334615'
const ACCOUNT_B = '33333333-3333-4333-8333-333333334616'
const USER_A = '44444444-4444-4444-8444-444444444615'
const USER_B = '55555555-5555-4555-8555-555555555615'
const USER_INACTIVE = '5a5a5a5a-5a5a-45a5-85a5-5a5a5a5a5a62'
const DOC_A = '66666666-6666-4666-8666-666666666615'
const DOC_B = '77777777-7777-4777-8777-777777777615'
const SLUG_A = 'salon-a-4615'
const ACCOUNT_ELIGIBLE = '99999999-9999-4999-8999-999999999615'
const USER_ELIGIBLE = 'ffff1111-1111-4111-8111-111111111615'
const DOC_ELIGIBLE = '66666666-6666-4666-8666-666666666699'
// Station 4.13, P2-6: an account with TWO members of the staff.
const ACCOUNT_TWO_MEMBERS = '33333333-3333-4333-8333-333333334699'
const USER_TWO_MEMBERS_FIRST = '44444444-4444-4444-8444-444444444699'
const USER_TWO_MEMBERS_SECOND = '55555555-5555-4555-8555-555555555699'
const DOC_TWO_MEMBERS = '66666666-6666-4666-8666-666666666698'
const DOC_MEMBERSHIP_REVOKED = '66666666-6666-4666-8666-666666666697'

let pglite: PGliteType

async function q<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]> {
  const res = await pglite.query(text, values)
  return res.rows as unknown as T[]
}

async function exec(text: string): Promise<void> {
  await pglite.exec(text)
}

/** A statement that carries parameters. */
async function execParams(text: string, values: unknown[]): Promise<void> {
  await pglite.query(text, values)
}

/** One claim of a reminder. */
function insertClaim(options: {
  id?: string
  tenantId?: string
  documentId?: string
  recipientUserId?: string
  recipientAccountId?: string
  thresholdDays?: number
  messageKey?: string
  messageParams?: string
}): string {
  const tenantId = options.tenantId ?? TENANT_A
  const documentId = options.documentId ?? DOC_A
  const recipientUserId = options.recipientUserId ?? USER_A
  const recipientAccountId = options.recipientAccountId ?? ACCOUNT_A
  const thresholdDays = options.thresholdDays ?? 30
  const messageKey = options.messageKey ?? 'staff.documents.expiryReminder'
  const messageParams = options.messageParams ?? `{ "thresholdDays": "${thresholdDays}" }`

  return `INSERT INTO public.staff_document_reminders
    (id, tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, message_key, message_params)
  VALUES (gen_random_uuid(), '${tenantId}', '${documentId}', '${recipientUserId}', '${recipientAccountId}',
          ${thresholdDays}, '${messageKey}', '${messageParams}')`
}

afterAll(async () => {
  if (pglite) await pglite.close()
})

describe('the publication of the reminders of the staff file (station 4.13)', () => {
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
       VALUES ('${TENANT_A}', 'Salon A', '${SLUG_A}', 'a@salon4615.test', 'salon', 'KWD'),
              ('${TENANT_B}', 'Salon B', 'salon-b-4615', 'b@salon4615.test', 'salon', 'KWD')`,
    )
    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_A}', 'hr-a@salon4615.test', 'h', 'HR A'),
              ('${ACCOUNT_B}', 'hr-b@salon4615.test', 'h', 'HR B')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, is_active)
       VALUES ('${USER_A}', '${TENANT_A}', '${ACCOUNT_A}', 'a@salon4615.test', 'h', 'Staff A', 'hr_manager', true),
              ('${USER_B}', '${TENANT_B}', '${ACCOUNT_B}', 'b@salon4615.test', 'h', 'Staff B', 'hr_manager', true),
              ('${USER_INACTIVE}', '${TENANT_A}', '${ACCOUNT_A}', 'gone@salon4615.test', 'h', 'Former', 'hr_manager', false)`,
    )

    // Station 4.13, P2-7: the membership of the account in the company is
    // part of the recipient: the trigger refuses a claim whose account is
    // not a member of the company of the claim.
    await exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active)
       VALUES ('${ACCOUNT_A}', '${TENANT_A}', 'hr_manager', true)`,
    )
    await exec(
      `INSERT INTO public.staff_documents
        (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       VALUES ('${DOC_A}', '${TENANT_A}', '${USER_A}', 'residence_permit', '2027-01-12',
               'private/staff-documents/${TENANT_A}/${DOC_A}.pdf', 'application/pdf', 'pdf', 245760, '${USER_A}'),
              ('${DOC_B}', '${TENANT_B}', '${USER_B}', 'residence_permit', '2027-01-12',
               'private/staff-documents/${TENANT_B}/${DOC_B}.pdf', 'application/pdf', 'pdf', 245760, '${USER_B}')`,
    )
  }, 300_000)

  it('publishes one inbox record for one claim, inside the same transaction', async () => {
    await exec("SELECT set_config('app.tenant_id', ${TENANT_A}, false)".replace('${TENANT_A}', `'${TENANT_A}'`))
    await exec(insertClaim({ thresholdDays: 30 }))

    const rows = await q<{
      id: string
      account_id: string
      type: string
      title: string
      message: string
      link: string
      is_read: boolean
      metadata: Record<string, unknown>
    }>(
      `SELECT id, account_id, type, title, message, link, is_read, metadata
         FROM public.account_notifications WHERE type = 'staff_document_expiry'`,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].account_id).toBe(ACCOUNT_A)
    expect(rows[0].type).toBe('staff_document_expiry')
    // The stored values are the TRANSLATION KEYS and the approved parameters,
    // never a rendered text.
    expect(rows[0].title).toBe('staff.documents.expiryReminder.title')
    expect(rows[0].message).toBe('staff.documents.expiryReminder.message')
    expect(rows[0].metadata).toEqual({ thresholdDays: '30' })
    expect(rows[0].is_read).toBe(false)
    // The destination carries the routing of the company and nothing else.
    expect(rows[0].link).toBe(`/c/${SLUG_A}/login?destination=staff-documents&company=${TENANT_A}`)
    expect(rows[0].link).not.toContain(DOC_A)
    expect(rows[0].link).not.toContain(USER_A)
  })

  it('keeps the identity of the notification and the identity of the claim together', async () => {
    const rows = await q<{ claim_id: string; notification_id: string }>(
      `SELECT r.id AS claim_id, r.notification_id
         FROM public.staff_document_reminders r WHERE r.tenant_id = '${TENANT_A}'`,
    )
    expect(rows).toHaveLength(1)

    const inbox = await q<{ id: string }>(
      `SELECT id FROM public.account_notifications WHERE id = '${rows[0].notification_id}'`,
    )
    expect(inbox).toHaveLength(1)
  })

  it('refuses a second delivery of the same revision, account and threshold', async () => {
    await expect(exec(insertClaim({ thresholdDays: 30 }))).rejects.toThrow(
      /staff_document_reminders_delivery_key/,
    )
  })

  it('accepts the two thresholds of the same revision', async () => {
    await exec(insertClaim({ thresholdDays: 7 }))
    const rows = await q<{ threshold_days: number; count: number }>(
      `SELECT threshold_days, count(*)::int AS count FROM public.staff_document_reminders
        GROUP BY threshold_days ORDER BY threshold_days DESC`,
    )
    expect(rows).toEqual([
      { threshold_days: 30, count: 1 },
      { threshold_days: 7, count: 1 },
    ])
  })

  it('refuses a threshold outside the two of the station', async () => {
    await expect(exec(insertClaim({ thresholdDays: 14 }))).rejects.toThrow(
      /staff_document_reminders_threshold_check/,
    )
  })

  it('refuses a key of message outside the approved one', async () => {
    await expect(
      exec(insertClaim({ thresholdDays: 30, messageKey: 'staff.documents.somethingElse' })),
    ).rejects.toThrow(/staff_document_reminders_message_key_check/)
  })

  it('refuses a descriptor with an additional parameter', async () => {
    await expect(
      exec(
        insertClaim({
          thresholdDays: 30,
          messageParams: '{ "thresholdDays": "30", "employee": "Ali" }',
        }),
      ),
    ).rejects.toThrow(/staff_document_reminders_message_params_check/)
  })

  it('refuses a descriptor without the parameter of the threshold', async () => {
    await expect(exec(insertClaim({ thresholdDays: 30, messageParams: '{ }' }))).rejects.toThrow(
      /staff_document_reminders_message_params_check/,
    )
  })

  it('refuses a descriptor whose parameter is not a string', async () => {
    await expect(exec(insertClaim({ thresholdDays: 30, messageParams: '{ "thresholdDays": 30 }' }))).rejects.toThrow(
      /staff_document_reminders_message_params_check/,
    )
  })

  it('refuses a descriptor whose parameter is not the threshold of the row', async () => {
    await expect(exec(insertClaim({ thresholdDays: 30, messageParams: '{ "thresholdDays": "7" }' }))).rejects.toThrow(
      /staff_document_reminders_message_params_check/,
    )
  })

  it('refuses a descriptor that is not an object', async () => {
    await expect(exec(insertClaim({ thresholdDays: 30, messageParams: '"30"' }))).rejects.toThrow(
      /staff_document_reminders_message_params_check/,
    )
  })

  it('refuses a descriptor whose parameter is an array or a nested object', async () => {
    await expect(
      exec(insertClaim({ thresholdDays: 30, messageParams: '{ "thresholdDays": ["30"] }' })),
    ).rejects.toThrow(/staff_document_reminders_message_params_check/)
    await expect(
      exec(insertClaim({ thresholdDays: 30, messageParams: '{ "thresholdDays": { "a": "30" } }' })),
    ).rejects.toThrow(/staff_document_reminders_message_params_check/)
  })

  it('refuses a descriptor whose parameter is empty or too long', async () => {
    await expect(exec(insertClaim({ thresholdDays: 30, messageParams: '{ "thresholdDays": "" }' }))).rejects.toThrow(
      /staff_document_reminders_message_params_check/,
    )
    const long = 'x'.repeat(501)
    await expect(
      exec(insertClaim({ thresholdDays: 30, messageParams: `{ "thresholdDays": "${long}" }` })),
    ).rejects.toThrow(/staff_document_reminders_message_params_check/)
  })

  it('refuses a claim of a revision that does not exist', async () => {
    await expect(
      exec(insertClaim({ documentId: '88888888-8888-4888-8888-888888888615' })),
    ).rejects.toThrow(/staff_document_reminders_document_fk/)
  })

  it('refuses a claim whose recipient is not an active member of the company', async () => {
    await expect(
      exec(insertClaim({ recipientUserId: USER_INACTIVE, recipientAccountId: ACCOUNT_B })),
    ).rejects.toThrow(/active member of the company/)
  })

  it('refuses a claim whose account is not the account of the member of the staff', async () => {
    // Station 4.13, P2-7: the trigger binds the recipient to the company AND
    // to the account of the claim. A claim that names an account of another
    // company, or an account that the member of the staff does not hold, is
    // refused BEFORE the inbox of that account is written: the trigger never
    // publishes a reminder outside the company of the claim.
    //
    // The claim is written by the role of the application.
    let refused = false

    await exec('BEGIN')
    try {
      await exec('SET LOCAL ROLE app_user')
      await exec(`SELECT set_config('app.tenant_id', '${TENANT_A}', true)`)
      await exec(insertClaim({ recipientUserId: USER_A, recipientAccountId: ACCOUNT_B }))
    } catch {
      refused = true
    } finally {
      await exec('ROLLBACK')
    }

    expect(refused).toBe(true)

    const rows = await q<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.account_notifications WHERE account_id = '" +
      ACCOUNT_B +
      "'",
    )
    expect(rows[0].count).toBe(0)
  })
  it('refuses a claim of another company and publishes nothing', async () => {
    await expect(
      exec(
        insertClaim({
          tenantId: TENANT_B,
          documentId: DOC_B,
          recipientUserId: USER_B,
          recipientAccountId: ACCOUNT_B,
        }),
      ),
    ).rejects.toThrow(/another company/)

    const rows = await q<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.account_notifications WHERE type = 'staff_document_expiry'",
    )
    expect(rows[0].count).toBe(2)
  })

  it('keeps the evidence of the delivery when the inbox record is read or dismissed', async () => {
    await exec("UPDATE public.account_notifications SET is_read = true WHERE type = 'staff_document_expiry'")
    await exec("DELETE FROM public.account_notifications WHERE type = 'staff_document_expiry'")
    // The trigger of the cleanup removes the record of the claim that is
    // deleted, not the record of the reading: the reading keeps the claim.
    const claims = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_document_reminders',
    )
    expect(claims[0].count).toBe(2)
  })

  it('removes the inbox record of a claim that disappears, and only that one', async () => {
    // The claims of the suite are cleared first, so the test reads the inbox
    // record of ONE claim.
    await exec('DELETE FROM public.staff_document_reminders')
    await exec(insertClaim({ thresholdDays: 30 }))
    const inbox = await q<{ id: string }>(
      `SELECT id FROM public.account_notifications WHERE type = 'staff_document_expiry'`,
    )
    expect(inbox).toHaveLength(1)

    await exec("DELETE FROM public.staff_document_reminders WHERE threshold_days = 30")

    const left = await q<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.account_notifications WHERE type = 'staff_document_expiry'",
    )
    expect(left[0].count).toBe(0)

    const claims = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_document_reminders',
    )
    expect(claims[0].count).toBe(0)
  })
})

/**
 * Station 4.13, T048: the evaluation of the reminders of the staff file.
 *
 * The evaluator is ONE routine: the filing of a document and the hourly run
 * of the scheduler share it, so the rules of the windows, of the recipients
 * and of the publication are the same in both.
 */
const ACCOUNT_HR = '33333333-3333-4333-8333-333333334617'
const ACCOUNT_HR_B = '33333333-3333-4333-8333-333333334618'
const USER_HR = '44444444-4444-4444-8444-444444444617'
const USER_HR_B = '44444444-4444-4444-8444-444444444618'
const USER_SUBJECT = '44444444-4444-4444-8444-444444444619'
const USER_SUBJECT_TWO = '44444444-4444-4444-8444-444444444621'
const USER_SUBJECT_THREE = '44444444-4444-4444-8444-444444444622'
const USER_SUBJECT_FOUR = '44444444-4444-4444-8444-444444444623'
const USER_SUBJECT_FIVE = '44444444-4444-4444-8444-444444444624'
const USER_SUBJECT_SIX = '44444444-4444-4444-8444-444444444625'
const USER_SUBJECT_SEVEN = '44444444-4444-4444-8444-444444444626'
const USER_SUBJECT_EIGHT = '44444444-4444-4444-8444-444444444627'
const USER_SUBJECT_NINE = '44444444-4444-4444-8444-444444444628'
const USER_SUBJECT_GONE = '44444444-4444-4444-8444-444444444620'
const DOC_SEVEN = '66666666-6666-4666-8666-666666666617'
const DOC_SIX = '66666666-6666-4666-8666-666666666618'
const DOC_ONE = '66666666-6666-4666-8666-666666666619'
const DOC_ZERO = '66666666-6666-4666-8666-666666666620'
const DOC_FIVE = '66666666-6666-4666-8666-666666666621'
const DOC_REVOKED = '66666666-6666-4666-8666-666666666622'
const DOC_HR_CLOSED = '66666666-6666-4666-8666-666666666623'
const DOC_MEMBERSHIP = '66666666-6666-4666-8666-666666666624'
const DOC_SUBJECT_GONE = '66666666-6666-4666-8666-666666666625'
const DOC_UNAVAILABLE = '66666666-6666-4666-8666-666666666626'
const USER_SUBJECT_TEN = '44444444-4444-4444-8444-444444444629'
const DOC_TWENTY = '66666666-6666-4666-8666-666666666627'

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

describe('the evaluation of the reminders of the staff file (station 4.13, T048)', () => {
  const today = { year: 2026, month: 12, day: 13 }

  beforeAll(async () => {
    // The suite of the publication of the reminders above gave the company the
    // membership of another account, and that account is a recipient of the
    // company: the membership is removed, and the company of this suite has
    // the two recipients it expects.
    await exec(`DELETE FROM public.account_tenants WHERE account_id = '${ACCOUNT_A}'`)

    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_HR}', 'rem-hr@salon4615.test', 'h', 'HR A'),
              ('${ACCOUNT_HR_B}', 'rem-hr-b@salon4615.test', 'h', 'HR B')`,
    )
    const subjects = [
      USER_SUBJECT,
      USER_SUBJECT_TWO,
      USER_SUBJECT_THREE,
      USER_SUBJECT_FOUR,
      USER_SUBJECT_FIVE,
      USER_SUBJECT_SIX,
      USER_SUBJECT_SEVEN,
      USER_SUBJECT_EIGHT,
      USER_SUBJECT_NINE,
    ]
    const subjectRows = subjects
      .map(
        (id, index) =>
          "('" +
          id +
          "', '" +
          TENANT_A +
          "', NULL, 'subject-" +
          index +
          "@salon4615.test', 'h', 'Subject " +
          index +
          "', 'technician', 'company', true)",
      )
      .join(',')
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${USER_HR}', '${TENANT_A}', '${ACCOUNT_HR}', 'rem-hr@salon4615.test', 'h', 'HR A', 'hr_manager', 'company', true),
              ('${USER_HR_B}', '${TENANT_A}', '${ACCOUNT_HR_B}', 'rem-hr-b@salon4615.test', 'h', 'HR B', 'hr_manager', 'company', true),
              ('${USER_SUBJECT_GONE}', '${TENANT_A}', NULL, 'gone-subject@salon4615.test', 'h', 'Gone', 'technician', 'company', false),
              ${subjectRows}`,
    )
    await exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active)
       VALUES ('${ACCOUNT_HR}', '${TENANT_A}', 'hr_manager', true),
              ('${ACCOUNT_HR_B}', '${TENANT_A}', 'hr_manager', true)`,
    )
    const documentRows = [
      [DOC_SEVEN, subjects[0], '2026-12-20'],
      [DOC_SIX, subjects[1], '2026-12-19'],
      [DOC_ONE, subjects[2], '2026-12-14'],
      [DOC_ZERO, subjects[3], '2026-12-13'],
      [DOC_FIVE, subjects[4], '2026-12-18'],
      [DOC_REVOKED, subjects[5], '2026-12-20'],
      [DOC_HR_CLOSED, subjects[6], '2026-12-20'],
      [DOC_MEMBERSHIP, subjects[7], '2026-12-20'],
      [DOC_UNAVAILABLE, subjects[8], '2026-12-20'],
      [DOC_SUBJECT_GONE, USER_SUBJECT_GONE, '2026-12-20'],
    ]
      .map(
        ([id, userId, expiresOn]) =>
          "('" +
          id +
          "', '" +
          TENANT_A +
          "', '" +
          userId +
          "', 'residence_permit', '" +
          expiresOn +
          "', 'private/staff-documents/" +
          TENANT_A +
          "/" +
          id +
          ".pdf', 'application/pdf', 'pdf', 245760, '" +
          USER_HR +
          "')",
      )
      .join(',')
    await exec(
      `INSERT INTO public.staff_documents
        (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       VALUES ${documentRows}`,
    )
  })

  // The two suites below add an account and a revision to the company of the
  // suite: the suite leaves the database as it found it, so the other suites
  // of the file see the two recipients they expect.
  afterEach(async () => {
    const state = globalThis as never as {
      __afterAuthorize?: (args: unknown[]) => Promise<void>
    }
    state.__afterAuthorize = undefined
    await exec(
      `UPDATE public.account_tenants SET is_active = true WHERE account_id = '${ACCOUNT_HR_B}'`,
    )
    for (const documentId of [DOC_TWO_MEMBERS, DOC_MEMBERSHIP_REVOKED]) {
      await exec(
        `DELETE FROM public.account_notifications WHERE id IN (SELECT notification_id FROM public.staff_document_reminders WHERE document_id = '${documentId}')`,
      )
      await exec(
        `DELETE FROM public.staff_document_reminders WHERE document_id = '${documentId}'`,
      )
      await exec(`DELETE FROM public.staff_documents WHERE id = '${documentId}'`)
    }
    await exec(`DELETE FROM public.users WHERE account_id = '${ACCOUNT_TWO_MEMBERS}'`)
    await exec(`DELETE FROM public.account_tenants WHERE account_id = '${ACCOUNT_TWO_MEMBERS}'`)
    await exec(`DELETE FROM public.accounts WHERE id = '${ACCOUNT_TWO_MEMBERS}'`)
  })

  it('publishes the two windows at once when the filing happens with seven days left', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_SEVEN, tenantId: TENANT_A, userId: USER_SUBJECT, expiresOn: '2026-12-20' },
        today,
      ),
    )

    expect(result.claimsCreated).toBe(4)
    expect(result.accountIds.sort()).toEqual([ACCOUNT_HR, ACCOUNT_HR_B].sort())

    const claims = await q<{ threshold_days: number; recipient_account_id: string }>(
      'SELECT threshold_days, recipient_account_id FROM public.staff_document_reminders WHERE document_id = $1',
      [DOC_SEVEN],
    )
    expect(claims.map((row) => row.threshold_days).sort()).toEqual([30, 30, 7, 7])
  })

  it('rechecks the day of the company inside the claim', async () => {
    // Station 4.13, P2-6: the day that is read at the beginning of the
    // evaluation is not the day of the claim. An evaluation that crosses
    // midnight never publishes a reminder of a day that is over: the day is
    // read again inside the claim, and the claim of the day of the expiry
    // is not written.
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_SIX, tenantId: TENANT_A, userId: USER_SUBJECT_TWO, expiresOn: '2026-12-19' },
        today,
        // The clock of the claim: the day of the expiry of the revision.
        { now: () => new Date('2026-12-19T12:00:00.000Z') },
      ),
    )

    expect(result.claimsCreated).toBe(0)

    const claims = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_document_reminders WHERE document_id = $1',
      [DOC_SIX],
    )
    expect(claims[0].count).toBe(0)
  })

  it('keeps an account whose first member of the staff holds no permission', async () => {
    // Station 4.13, P2-6 (decision of the platform lead, 2026-12-14): the
    // eligibility of the ACCOUNT is decided by its own members of the
    // staff. An account that has TWO rows in the table of the members of the
    // staff keeps its eligibility while ONE of them holds the permission:
    // the account is never dropped because the first row of the account is
    // not the one that holds it.
    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_TWO_MEMBERS}', 'two-members@salon4615.test', 'h', 'Two Members')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${USER_TWO_MEMBERS_FIRST}', '${TENANT_A}', '${ACCOUNT_TWO_MEMBERS}', 'two-members-1@salon4615.test', 'h', 'Two Members One', 'technician', 'company', true),
              ('${USER_TWO_MEMBERS_SECOND}', '${TENANT_A}', '${ACCOUNT_TWO_MEMBERS}', 'two-members-2@salon4615.test', 'h', 'Two Members Two', 'hr_manager', 'company', true)`,
    )
    await exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active)
       VALUES ('${ACCOUNT_TWO_MEMBERS}', '${TENANT_A}', 'hr_manager', true)`,
    )
    await exec(
      `INSERT INTO public.staff_documents
        (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       VALUES ('${DOC_TWO_MEMBERS}', '${TENANT_A}', '${USER_SUBJECT}', 'health_certificate', '2026-12-20',
               'private/staff-documents/${TENANT_A}/${DOC_TWO_MEMBERS}.pdf', 'application/pdf', 'pdf', 245760, '${USER_HR}')`,
    )

    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_TWO_MEMBERS, tenantId: TENANT_A, userId: USER_SUBJECT, expiresOn: '2026-12-20' },
        today,
      ),
    )

    expect(result.accountIds).toContain(ACCOUNT_TWO_MEMBERS)

    const claims = await q<{ recipient_account_id: string; recipient_user_id: string }>(
      'SELECT recipient_account_id, recipient_user_id FROM public.staff_document_reminders WHERE document_id = $1 AND recipient_account_id = $2',
      [DOC_TWO_MEMBERS, ACCOUNT_TWO_MEMBERS],
    )
    expect(claims).toHaveLength(2)
    expect(claims.every((row) => row.recipient_account_id === ACCOUNT_TWO_MEMBERS)).toBe(true)
    // The claim names the member of the staff that holds the permission.
    expect(claims.every((row) => row.recipient_user_id === USER_TWO_MEMBERS_SECOND)).toBe(true)
  })

  it('writes no claim when the membership of the recipient was revoked before the claim', async () => {
    // Station 4.13, P2-6 (decision of the platform lead, 2026-12-14): the
    // membership of the recipient and the day of the company are checked by
    // the database in the SAME statement that writes the claim. A membership
    // that was revoked between the read of the candidates and the claim stops
    // the claim of that recipient.
    const state = globalThis as never as {
      __afterAuthorize?: (args: unknown[]) => Promise<void>
    }
    // The membership is revoked at the SECOND decision of that account: the
    // first one belongs to the read of the candidates and the second one
    // belongs to the loop of the claim, that is to the moment between the
    // read of the candidates and the statement that writes the claim.
    let decisionsOfTheRecipient = 0
    state.__afterAuthorize = async (args: unknown[]) => {
      const request = args[1] as { accountId?: string } | undefined
      if (request?.accountId !== ACCOUNT_HR_B) return
      decisionsOfTheRecipient += 1
      if (decisionsOfTheRecipient < 2) return
      const tx = args[0] as { execute: (chunk: unknown) => Promise<unknown> }
      await tx.execute(
        sql`UPDATE public.account_tenants SET is_active = false
             WHERE account_id = ${ACCOUNT_HR_B} AND tenant_id = ${TENANT_A}`,
      )
    }

    await exec(
      `INSERT INTO public.staff_documents
        (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       VALUES ('${DOC_MEMBERSHIP_REVOKED}', '${TENANT_A}', '${USER_SUBJECT_TWO}', 'health_certificate', '2026-12-20',
               'private/staff-documents/${TENANT_A}/${DOC_MEMBERSHIP_REVOKED}.pdf', 'application/pdf', 'pdf', 245760, '${USER_HR}')`,
    )

    try {
      const result = await inTenantTransaction(TENANT_A, (tx) =>
        evaluateRemindersForDocument(
          tx,
          { id: DOC_MEMBERSHIP_REVOKED, tenantId: TENANT_A, userId: USER_SUBJECT_TWO, expiresOn: '2026-12-20' },
          today,
        ),
      )

      expect(result.accountIds).not.toContain(ACCOUNT_HR_B)

      const claims = await q<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.staff_document_reminders WHERE document_id = $1 AND recipient_account_id = $2",
        [DOC_MEMBERSHIP_REVOKED, ACCOUNT_HR_B],
      )
      expect(claims[0].count).toBe(0)
    } finally {
      state.__afterAuthorize = undefined
      await exec(
        `UPDATE public.account_tenants SET is_active = true WHERE account_id = '${ACCOUNT_HR_B}'`,
      )
    }
  })

  it('publishes the two windows at once when the filing happens with six days left', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_SIX, tenantId: TENANT_A, userId: USER_SUBJECT_TWO, expiresOn: '2026-12-19' },
        today,
      ),
    )

    expect(result.claimsCreated).toBe(4)
  })

  it('publishes the two windows at once when the filing happens with one day left', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_ONE, tenantId: TENANT_A, userId: USER_SUBJECT_THREE, expiresOn: '2026-12-14' },
        today,
      ),
    )

    expect(result.claimsCreated).toBe(4)
  })

  it('publishes nothing on the day of the expiry', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_ZERO, tenantId: TENANT_A, userId: USER_SUBJECT_FOUR, expiresOn: '2026-12-13' },
        today,
      ),
    )

    expect(result.claimsCreated).toBe(0)
    expect(result.accountIds).toEqual([])
  })

  it('publishes only the window of seven days when the window of thirty days was already delivered', async () => {
    await exec(insertClaim({ documentId: DOC_FIVE, recipientUserId: USER_HR, recipientAccountId: ACCOUNT_HR, thresholdDays: 30 }))
    await exec(insertClaim({ documentId: DOC_FIVE, recipientUserId: USER_HR_B, recipientAccountId: ACCOUNT_HR_B, thresholdDays: 30 }))

    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_FIVE, tenantId: TENANT_A, userId: USER_SUBJECT_FIVE, expiresOn: '2026-12-18' },
        today,
      ),
    )

    expect(result.claimsCreated).toBe(2)
  })

  it('gives the window of thirty days to the account that did not receive it', async () => {
    // Station 4.13, P2-5: the windows are counted for EVERY ACCOUNT on its
    // own. The owner that received the window of thirty days does not
    // silence the window of thirty days of a manager that became eligible
    // later.
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${USER_SUBJECT_TEN}', '${TENANT_A}', NULL, 'subject-ten@salon4615.test', 'h', 'Subject Ten', 'technician', 'company', true)`,
    )
    await exec(
      `INSERT INTO public.staff_documents
        (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       VALUES ('${DOC_TWENTY}', '${TENANT_A}', '${USER_SUBJECT_TEN}', 'residence_permit', '2027-01-02',
               'private/staff-documents/${TENANT_A}/${DOC_TWENTY}.pdf', 'application/pdf', 'pdf', 245760, '${USER_HR}')`,
    )
    await exec(
      insertClaim({
        documentId: DOC_TWENTY,
        recipientUserId: USER_HR,
        recipientAccountId: ACCOUNT_HR,
        thresholdDays: 30,
      }),
    )

    try {
      const result = await inTenantTransaction(TENANT_A, (tx) =>
        evaluateRemindersForDocument(
          tx,
          { id: DOC_TWENTY, tenantId: TENANT_A, userId: USER_SUBJECT_TEN, expiresOn: '2027-01-02' },
          today,
        ),
      )

      // The window of thirty days went to the account that did not receive
      // it, and the owner that already received it receives nothing.
      expect(result.claimsCreated).toBe(1)
      expect(result.accountIds).toEqual([ACCOUNT_HR_B])
    } finally {
      await exec(`DELETE FROM public.staff_document_reminders WHERE document_id = '${DOC_TWENTY}'`)
      await exec(`DELETE FROM public.staff_documents WHERE id = '${DOC_TWENTY}'`)
      await exec(`DELETE FROM public.users WHERE id = '${USER_SUBJECT_TEN}'`)
    }
  })

  it('publishes nothing when the member of the staff of the document is inactive', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_SUBJECT_GONE, tenantId: TENANT_A, userId: USER_SUBJECT_GONE, expiresOn: '2026-12-20' },
        today,
      ),
    )

    expect(result.claimsCreated).toBe(0)
  })

  it('publishes nothing when the company is not available for the station', async () => {
    await execParams("UPDATE public.tenants SET business_type = 'retail' WHERE id = $1", [TENANT_A])
    try {
      const result = await inTenantTransaction(TENANT_A, (tx) =>
        evaluateRemindersForDocument(
          tx,
          { id: DOC_UNAVAILABLE, tenantId: TENANT_A, userId: USER_SUBJECT_NINE, expiresOn: '2026-12-20' },
          today,
        ),
      )
      expect(result.claimsCreated).toBe(0)
    } finally {
      await execParams("UPDATE public.tenants SET business_type = 'salon' WHERE id = $1", [TENANT_A])
    }
  })

  it('publishes nothing when the permission of the station was revoked for the role', async () => {
    await exec(
      `INSERT INTO public.role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ('${TENANT_A}', 'hr_manager', 'manageStaffDocuments', false)`,
    )
    try {
      const result = await inTenantTransaction(TENANT_A, (tx) =>
        evaluateRemindersForDocument(
          tx,
          { id: DOC_REVOKED, tenantId: TENANT_A, userId: USER_SUBJECT_SIX, expiresOn: '2026-12-20' },
          today,
        ),
      )
      expect(result.claimsCreated).toBe(0)
    } finally {
      await execParams('DELETE FROM public.role_permission_overrides WHERE tenant_id = $1', [TENANT_A])
    }
  })

  it('publishes nothing when the module of the station is closed for the role', async () => {
    await exec(
      `INSERT INTO public.module_access (tenant_id, module_key, role, is_enabled)
       VALUES ('${TENANT_A}', 'hr', 'hr_manager', false)`,
    )
    try {
      const result = await inTenantTransaction(TENANT_A, (tx) =>
        evaluateRemindersForDocument(
          tx,
          { id: DOC_HR_CLOSED, tenantId: TENANT_A, userId: USER_SUBJECT_SEVEN, expiresOn: '2026-12-20' },
          today,
        ),
      )
      expect(result.claimsCreated).toBe(0)
    } finally {
      await execParams('DELETE FROM public.module_access WHERE tenant_id = $1', [TENANT_A])
    }
  })

  it('publishes only to the recipient whose membership is active', async () => {
    await execParams(
      'UPDATE public.account_tenants SET is_active = false WHERE account_id = $1 AND tenant_id = $2',
      [ACCOUNT_HR, TENANT_A],
    )
    try {
      const result = await inTenantTransaction(TENANT_A, (tx) =>
        evaluateRemindersForDocument(
          tx,
          { id: DOC_MEMBERSHIP, tenantId: TENANT_A, userId: USER_SUBJECT_EIGHT, expiresOn: '2026-12-20' },
          today,
        ),
      )
      expect(result.claimsCreated).toBe(2)
      expect(result.accountIds).toEqual([ACCOUNT_HR_B])
    } finally {
      await execParams(
        'UPDATE public.account_tenants SET is_active = true WHERE account_id = $1 AND tenant_id = $2',
        [ACCOUNT_HR, TENANT_A],
      )
    }
  })

  it('finds a recipient that is beyond the first page of the candidates', async () => {
    // Station 4.13, P2-6: the page of the candidates never decides who is
    // a recipient. Fifty-five members of the staff that cannot receive a
    // reminder are seeded first, and the one that can is seeded last: the
    // conditions that the database can answer are part of the query.
    const bulk: string[] = []
    for (let index = 0; index < 55; index += 1) {
      bulk.push(
        `('bbbb1111-1111-4111-8111-${String(index).padStart(12, '0')}', '${TENANT_A}', NULL, 'bulk-${index}@salon4615.test', 'h', 'Bulk ${index}', 'technician', 'company', true)`,
      )
    }
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active) VALUES ${bulk.join(', ')}`,
    )

    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name) VALUES ('${ACCOUNT_ELIGIBLE}', 'eligible@salon4615.test', 'h', 'Eligible')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active) VALUES ('${USER_ELIGIBLE}', '${TENANT_A}', '${ACCOUNT_ELIGIBLE}', 'eligible@salon4615.test', 'h', 'Eligible', 'hr_manager', 'company', true)`,
    )
    await exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active) VALUES ('${ACCOUNT_ELIGIBLE}', '${TENANT_A}', 'hr_manager', true)`,
    )
    await exec(
      `INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES ('${DOC_ELIGIBLE}', '${TENANT_A}', '${USER_ELIGIBLE}', 'residence_permit', '2026-12-20', 'private/staff-documents/${TENANT_A}/${DOC_ELIGIBLE}.pdf', 'application/pdf', 'pdf', 245760, '${USER_ELIGIBLE}')`,
    )

    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_ELIGIBLE, tenantId: TENANT_A, userId: USER_ELIGIBLE, expiresOn: '2026-12-20' },
        today,
      ),
    )

    // The recipient that is beyond the first page is a recipient.
    expect(result.accountIds).toContain(ACCOUNT_ELIGIBLE)

    // The suite leaves the database as it found it.
    await exec(
      `DELETE FROM public.account_notifications WHERE metadata->>'documentId' = '${DOC_ELIGIBLE}'`,
    )
    await exec(
      `DELETE FROM public.staff_document_reminders WHERE document_id = '${DOC_ELIGIBLE}'`,
    )
    await exec(`DELETE FROM public.staff_documents WHERE id = '${DOC_ELIGIBLE}'`)
    await exec(`DELETE FROM public.users WHERE id = '${USER_ELIGIBLE}'`)
    await exec(`DELETE FROM public.account_tenants WHERE account_id = '${ACCOUNT_ELIGIBLE}'`)
    await exec(`DELETE FROM public.accounts WHERE id = '${ACCOUNT_ELIGIBLE}'`)
    await exec(`DELETE FROM public.users WHERE email LIKE 'bulk-%@salon4615.test'`)
  })

  it('publishes nothing again when the evaluation is repeated', async () => {
    const result = await inTenantTransaction(TENANT_A, (tx) =>
      evaluateRemindersForDocument(
        tx,
        { id: DOC_SEVEN, tenantId: TENANT_A, userId: USER_SUBJECT, expiresOn: '2026-12-20' },
        today,
      ),
    )

    expect(result.claimsCreated).toBe(0)
    expect(result.accountIds).toEqual([])
  })

  it('keeps the evidence of the delivery when the inbox record is read and dismissed', async () => {
    await exec(
      "UPDATE public.account_notifications SET is_read = true WHERE type = 'staff_document_expiry' AND metadata->>'thresholdDays' = '7'",
    )
    await exec(
      "DELETE FROM public.account_notifications WHERE type = 'staff_document_expiry' AND metadata->>'thresholdDays' = '7'",
    )

    const claims = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_document_reminders WHERE document_id = $1',
      [DOC_SEVEN],
    )
    expect(claims[0].count).toBe(4)
  })

  it('rolls the claim back with the transaction that failed', async () => {
    await expect(
      pglite.transaction(async (pgTx) => {
        await pgTx.exec('SET LOCAL ROLE app_user')
        await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT_A])
        await pgTx.exec(
          `INSERT INTO public.staff_document_reminders
            (id, tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, message_key, message_params)
           VALUES (gen_random_uuid(), '${TENANT_A}', '${DOC_ZERO}', '${USER_HR}', '${ACCOUNT_HR}', 30,
                   'staff.documents.expiryReminder', '{ "thresholdDays": "30" }')`,
        )
        throw new Error('the filing failed')
      }),
    ).rejects.toThrow(/the filing failed/)

    const claims = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_document_reminders WHERE document_id = $1',
      [DOC_ZERO],
    )
    expect(claims[0].count).toBe(0)

    const inbox = await q<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.account_notifications WHERE type = 'staff_document_expiry' AND metadata->>'thresholdDays' = '30' AND id NOT IN (SELECT notification_id FROM public.staff_document_reminders)",
    )
    expect(inbox[0].count).toBe(0)
  })
})

describe('the reading of a reminder of the staff file (station 4.13, T050)', () => {
  it('renders the words of the reminder in the language of the recipient', async () => {
    const rows = await q<{
      id: string
      title: string
      message: string
      metadata: Record<string, unknown>
      account_id: string
    }>(
      `SELECT id, title, message, metadata, account_id FROM public.account_notifications
       WHERE type = 'staff_document_expiry' ORDER BY created_at ASC LIMIT 1`,
    )

    expect(rows.length).toBeGreaterThan(0)
    const row = rows[0]

    // The record stores the keys of the words, never the words.
    expect(row.title).toBe('staff.documents.expiryReminder.title')
    expect(row.message).toBe('staff.documents.expiryReminder.message')

    await execParams('UPDATE public.accounts SET language = $1 WHERE id = $2', [
      'en',
      row.account_id,
    ])
    const [account] = await q<{ language: string }>(
      'SELECT language FROM public.accounts WHERE id = $1',
      [row.account_id],
    )

    const copy = await renderStaffReminderCopy(toAppLocale(account.language), {
      title: row.title,
      message: row.message,
      metadata: row.metadata,
    })

    expect(copy.title).toBe('A document of the staff file is about to expire')
    expect(copy.message).toContain('30')
    expect(copy.metadata).toEqual({ thresholdDays: '30' })
  })

  it('follows the language the recipient saved later', async () => {
    const rows = await q<{
      title: string
      message: string
      metadata: Record<string, unknown>
      account_id: string
    }>(
      `SELECT title, message, metadata, account_id FROM public.account_notifications
       WHERE type = 'staff_document_expiry' ORDER BY created_at ASC LIMIT 1`,
    )
    const row = rows[0]

    await execParams('UPDATE public.accounts SET language = $1 WHERE id = $2', [
      'ar',
      row.account_id,
    ])
    const [account] = await q<{ language: string }>(
      'SELECT language FROM public.accounts WHERE id = $1',
      [row.account_id],
    )

    const copy = await renderStaffReminderCopy(toAppLocale(account.language), {
      title: row.title,
      message: row.message,
      metadata: row.metadata,
    })

    expect(copy.title).toBe('مستند في ملف الموظفين على وشك الانتهاء')
    expect(copy.metadata).toEqual({ thresholdDays: '30' })

    // The delivery of the record is not changed by the language.
    const claims = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_document_reminders',
    )
    expect(claims[0].count).toBeGreaterThan(0)
  })

  it('fails closed to a safe generic reminder when the descriptor is not the approved one', async () => {
    const copy = await renderStaffReminderCopy('en', {
      title: 'staff.documents.expiryReminder.title',
      message: 'staff.documents.expiryReminder.message',
      metadata: { thresholdDays: '15' },
    })

    expect(copy.title).toBe('A document of the staff file is about to expire')
    expect(copy.message).toBe('A document of the staff file needs to be renewed.')
    expect(copy.metadata).toEqual({})
  })

  it('fails closed when the record carries an unknown key', async () => {
    const copy = await renderStaffReminderCopy('en', {
      title: 'some.other.key',
      message: 'some.other.key',
      metadata: { thresholdDays: '30' },
    })

    expect(copy.message).toBe('A document of the staff file needs to be renewed.')
    expect(copy.metadata).toEqual({})
  })
})
