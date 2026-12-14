/** @jest-environment node */

/**
 * Station 4.13, T049: the scheduler of the expiry of the staff file.
 *
 * The scheduler walks the companies one at a time, inside the tenant context
 * of each one of them, and it never reads the documents or the recipients of
 * another company. The suite pins:
 *
 *   - the authentication and the refusal of the parameters of the caller;
 *   - the ascending order of the companies and of the documents;
 *   - the batches of 500 documents and the persisted continuation;
 *   - the restart of the scan after the sweep is complete;
 *   - the isolation of the failure of one company;
 *   - the counters of the answer, and nothing else.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  runStaffDocumentExpirySweep,
  EXPIRY_CURSOR_UPSERT_SQL,
  STAFF_EXPIRY_CURSOR_KEY,
  STAFF_CLEANUP_CURSOR_KEY,
  type SchedulerPorts,
} from '@/lib/staff-documents/scheduler'

// The runtime of the application is replaced by the ports of the suite: the
// route itself is the piece under test.
let mockPorts: SchedulerPorts | null = null
jest.mock('@/lib/staff-documents/scheduler-runtime', () => ({
  createSchedulerPorts: () => mockPorts,
}))

import { POST } from '@/app/api/cron/staff-document-expiry/route'
import { NextRequest } from 'next/server'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const TENANT_A = '11111111-1111-4111-8111-111111114620'
const TENANT_B = '22222222-2222-4222-8222-222222224620'
const TENANT_C = '33333333-3333-4333-8333-333333334620'
const ACCOUNT_HR = '44444444-4444-4444-8444-444444444620'
const USER_HR = '55555555-5555-4555-8555-555555555620'
const USER_SUBJECT = '66666666-6666-4666-8666-666666666620'
const USER_SUBJECT_TWO = '66666666-6666-4666-8666-666666666621'
const USER_SUBJECT_THREE = '66666666-6666-4666-8666-666666666622'
const DOC_SEVEN = '77777777-7777-4777-8777-777777777620'
const DOC_ONE = '77777777-7777-4777-8777-777777777621'
const DOC_ZERO = '77777777-7777-4777-8777-777777777622'
const DOC_EIGHT = '99999999-9999-4999-8999-999999999620'
const USER_EIGHT = '88888888-8888-4888-8888-888888888620'
const ACCOUNT_TWO = '44444444-4444-4444-8444-444444444621'
const USER_TWO = '55555555-5555-4555-8555-555555555621'
const BULK_COUNT = 1001

let pglite: PGliteType

async function q<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]> {
  const res = await pglite.query(text, values)
  return res.rows as unknown as T[]
}

async function exec(text: string): Promise<void> {
  await pglite.exec(text)
}

/** The instant of the run: the 13th of December of 2026 at noon of Kuwait. */
const NOW = new Date('2026-12-13T09:00:00.000Z')

/** The companies the scheduler visited, in the order it visited them. */
let visitedTenants: string[] = []

/** The broadcasts the scheduler issued after the commit. */
let broadcasts: Array<{ accountId: string; notificationId: string }> = []

function createPorts(overrides: Partial<SchedulerPorts> = {}): SchedulerPorts {
  const ports: SchedulerPorts = {
    listTenantIds: async () => {
      const rows = await q<{ id: string }>('SELECT id FROM public.tenants ORDER BY id ASC')
      return rows.map((row) => row.id)
    },

    withTenant: async <T>(tenantId: string, callback: (tx: TenantDb) => Promise<T>): Promise<T> =>
      pglite.transaction(async (pgTx) => {
        visitedTenants.push(tenantId)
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
      }),

    readCheckpoint: async (key: string) => {
      const rows = await q<{ value: unknown }>(
        'SELECT value FROM public.system_settings WHERE key = $1',
        [key],
      )
      return rows[0]?.value ?? null
    },

    writeCheckpoint: async (key: string, value: unknown) => {
      await exec(
        `INSERT INTO public.system_settings (key, value, description)
         VALUES ('${key}', '${JSON.stringify(value)}'::jsonb, 'staff file scheduler')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      )
    },

    tryAcquireCoordination: async () => true,
    releaseCoordination: async () => {},

    now: () => NOW,

    broadcastAccount: (accountId: string, notificationId: string) => {
      broadcasts.push({ accountId, notificationId })
    },

    reconcileObjects: async () => ({
      scanned: 0,
      removed: 0,
      skipped: 0,
      failed: 0,
      nextContinuationToken: null,
    }),
  }

  return { ...ports, ...overrides }
}

/** Clears the claims that an earlier run delivered. */
async function resetDeliveries(): Promise<void> {
  await exec('DELETE FROM public.staff_document_reminders')
}

describe('the scheduler of the expiry of the staff file (station 4.13, T049)', () => {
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

    await exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone, status)
       VALUES ('${TENANT_A}', 'Salon A', 'salon-a-4620', 'a@salon4620.test', 'salon', 'KWD', 'Asia/Kuwait', 'active'),
              ('${TENANT_B}', 'Salon B', 'salon-b-4620', 'b@salon4620.test', 'salon', 'KWD', 'Asia/Kuwait', 'active'),
              ('${TENANT_C}', 'Retail C', 'retail-c-4620', 'c@salon4620.test', 'retail', 'KWD', 'Asia/Kuwait', 'active')`,
    )
    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_HR}', 'hr@salon4620.test', 'h', 'HR A')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${USER_HR}', '${TENANT_A}', '${ACCOUNT_HR}', 'hr@salon4620.test', 'h', 'HR A', 'hr_manager', 'company', true),
              ('${USER_SUBJECT}', '${TENANT_A}', NULL, 'subject@salon4620.test', 'h', 'Subject', 'technician', 'company', true),
              ('${USER_SUBJECT_TWO}', '${TENANT_A}', NULL, 'subject-2@salon4620.test', 'h', 'Subject 2', 'technician', 'company', true),
              ('${USER_SUBJECT_THREE}', '${TENANT_A}', NULL, 'subject-3@salon4620.test', 'h', 'Subject 3', 'technician', 'company', true)`,
    )
    await exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active)
       VALUES ('${ACCOUNT_HR}', '${TENANT_A}', 'hr_manager', true)`,
    )
    await exec(
      `INSERT INTO public.staff_documents
        (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       VALUES ('${DOC_SEVEN}', '${TENANT_A}', '${USER_SUBJECT}', 'residence_permit', '2026-12-20',
               'private/staff-documents/${TENANT_A}/${DOC_SEVEN}.pdf', 'application/pdf', 'pdf', 245760, '${USER_HR}'),
              ('${DOC_ONE}', '${TENANT_A}', '${USER_SUBJECT_TWO}', 'residence_permit', '2026-12-14',
               'private/staff-documents/${TENANT_A}/${DOC_ONE}.pdf', 'application/pdf', 'pdf', 245760, '${USER_HR}'),
              ('${DOC_ZERO}', '${TENANT_A}', '${USER_SUBJECT_THREE}', 'residence_permit', '2026-12-13',
               'private/staff-documents/${TENANT_A}/${DOC_ZERO}.pdf', 'application/pdf', 'pdf', 245760, '${USER_HR}')`,
    )

    // The second company holds more documents than one batch can carry, and it
    // has no recipient: the sweep walks them without publishing anything.
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       SELECT ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, '${TENANT_B}', NULL,
              'bulk-' || i || '@salon4620.test', 'h', 'Bulk ' || i, 'technician', 'company', true
       FROM generate_series(1, ${BULK_COUNT}) i`,
    )
    await exec(
      `INSERT INTO public.staff_documents
        (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)
       SELECT ('11111111-1111-4111-8111-' || lpad(i::text, 12, '0'))::uuid, '${TENANT_B}',
              ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'residence_permit', '2026-12-25',
              'private/staff-documents/${TENANT_B}/' || ('11111111-1111-4111-8111-' || lpad(i::text, 12, '0')) || '.pdf',
              'application/pdf', 'pdf', 245760,
              ('00000000-0000-4000-8000-' || lpad(1::text, 12, '0'))::uuid
       FROM generate_series(1, ${BULK_COUNT}) i`,
    )
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    visitedTenants = []
    broadcasts = []
  })

  it('visits the companies in ascending order and skips the ones that are not available', async () => {
    const result = await runStaffDocumentExpirySweep(createPorts())

    expect(visitedTenants.filter((id, index) => visitedTenants.indexOf(id) === index)).toEqual([
      TENANT_A,
      TENANT_B,
      TENANT_C,
    ])
    expect(result.tenantsEvaluated).toBe(2)
    expect(result.tenantsSkipped).toBe(1)
    expect(result.tenantsFailed).toBe(0)
  })

  it('never reads the documents of another company', async () => {
    await resetDeliveries()
    const result = await runStaffDocumentExpirySweep(createPorts())

    expect(result.documentsEvaluated).toBe(BULK_COUNT + 3)

    const claims = await q<{ tenant_id: string; count: number }>(
      'SELECT tenant_id, count(*)::int AS count FROM public.staff_document_reminders GROUP BY tenant_id',
    )
    expect(claims).toHaveLength(1)
    expect(claims[0].tenant_id).toBe(TENANT_A)
  })

  it('publishes the reminders of the documents that are inside a window', async () => {
    await resetDeliveries()
    const result = await runStaffDocumentExpirySweep(createPorts())

    // The document with seven days left publishes the two windows, the one
    // with a single day publishes them too, and the one of the day of the
    // expiry publishes nothing.
    expect(result.notificationsCreated).toBe(4)
    expect(result.documentsEvaluated).toBe(BULK_COUNT + 3)
    expect(result.batchesCommitted).toBe(4)

    const claims = await q<{ threshold_days: number }>(
      'SELECT threshold_days FROM public.staff_document_reminders ORDER BY threshold_days ASC',
    )
    expect(claims.map((row) => row.threshold_days)).toEqual([7, 7, 30, 30])
  })

  it('recomputes the day of the company for every document of the run', async () => {
    // Station 4.13, P2-7: the day of the company is read again under the
    // lock of the document. The clock of the run moves to the next day
    // before the evaluation: a document that was eight days from its
    // expiry is seven days from it at the moment of the evaluation, and
    // the window of seven days is the one of that moment.
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active) VALUES ('${USER_EIGHT}', '${TENANT_A}', NULL, 'subject-eight@salon4620.test', 'h', 'Subject Eight', 'technician', 'company', true)`,
    )
    await exec(
      `INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by) VALUES ('${DOC_EIGHT}', '${TENANT_A}', '${USER_EIGHT}', 'residence_permit', '2026-12-21', 'private/staff-documents/${TENANT_A}/${DOC_EIGHT}.pdf', 'application/pdf', 'pdf', 245760, '${USER_HR}')`,
    )
    await resetDeliveries()

    let calls = 0
    const ports = createPorts({
      now: () => {
        calls += 1
        return calls === 1 ? NOW : new Date(NOW.getTime() + 24 * 60 * 60 * 1000)
      },
    })

    await runStaffDocumentExpirySweep(ports)

    // The window of thirty days and the window of seven days are both
    // published: the day of the company is the one of the moment of the
    // evaluation, and not the one of the start of the run.
    const claims = await q<{ threshold_days: number }>(
      'SELECT threshold_days FROM public.staff_document_reminders WHERE document_id = $1 ORDER BY threshold_days ASC',
      [DOC_EIGHT],
    )
    expect(claims.map((row) => row.threshold_days)).toEqual([7, 30])

    // The suite leaves the database as it found it: the document of this
    // test and the claims of the run are removed before the next test
    // counts them.
    await exec(`DELETE FROM public.staff_document_reminders WHERE document_id = '${DOC_EIGHT}'`)
    await exec(`DELETE FROM public.account_notifications WHERE metadata->>'documentId' = '${DOC_EIGHT}'`)
    await exec(`DELETE FROM public.staff_documents WHERE id = '${DOC_EIGHT}'`)
    await exec(`DELETE FROM public.users WHERE id = '${USER_EIGHT}'`)
    await resetDeliveries()
  })

  it('refreshes the accounts of the committed publications after the commit', async () => {
    await resetDeliveries()
    await runStaffDocumentExpirySweep(createPorts())

    expect(broadcasts.length).toBe(4)
    expect(broadcasts.every((entry) => entry.accountId === ACCOUNT_HR)).toBe(true)
  })

  it('publishes nothing twice when the run is repeated', async () => {
    await resetDeliveries()
    const first = await runStaffDocumentExpirySweep(createPorts())
    const second = await runStaffDocumentExpirySweep(createPorts())

    expect(first.notificationsCreated).toBe(4)

    expect(second.notificationsCreated).toBe(0)
    expect(second.duplicateClaimsSkipped).toBe(4)

    const claims = await q<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_document_reminders',
    )
    expect(claims[0].count).toBe(4)
  })

  it('keeps the documents of a batch under the limit of five hundred', async () => {
    // The second company holds more documents than one page can carry: the run
    // walks them in three pages and never in one.
    const result = await runStaffDocumentExpirySweep(createPorts())

    expect(result.batchesCommitted).toBe(4)
    expect(result.documentsEvaluated).toBe(BULK_COUNT + 3)
  })

  it('continues from the persisted position on the next run', async () => {
    const first = await runStaffDocumentExpirySweep(createPorts(), { maxBatches: 2 })

    expect(first.batchesCommitted).toBe(2)
    expect(first.documentsEvaluated).toBe(3 + 500)
    expect(first.hasMore).toBe(true)

    const stored = await q<{ value: { lastTenantId: string; lastDocumentId: string } }>(
      'SELECT value FROM public.system_settings WHERE key = $1',
      [STAFF_EXPIRY_CURSOR_KEY],
    )
    expect(stored[0].value.lastTenantId).toBe(TENANT_B)
    expect(stored[0].value.lastDocumentId).toBeTruthy()

    const second = await runStaffDocumentExpirySweep(createPorts(), { maxBatches: 1 })
    expect(second.hasMore).toBe(true)
    expect(second.documentsEvaluated).toBe(500)
  })

  it('keeps the position of the company that still has pages', async () => {
    // Station 4.13, P2-9: the position of the retry is written after EVERY
    // page: a company that keeps pages keeps its own position, and the next
    // run continues where this one stopped.
    await exec(`DELETE FROM public.system_settings WHERE key = '${STAFF_EXPIRY_CURSOR_KEY}'`)
    await exec(
      `INSERT INTO public.system_settings (key, value, description)
       VALUES ('${STAFF_EXPIRY_CURSOR_KEY}',
               '{"version":1,"lastTenantId":null,"lastDocumentId":null,"sweepStartedAt":"2026-12-13T09:00:00.000Z","retryTenants":[{"tenantId":"${TENANT_B}","lastDocumentId":null}]}'::jsonb,
               'staff file scheduler')`,
    )

    try {
      const result = await runStaffDocumentExpirySweep(createPorts(), { maxBatches: 1 })

      expect(result.hasMore).toBe(true)

      const stored = await q<{
        value: { retryTenants: Array<{ tenantId: string; lastDocumentId: string | null }> }
      }>(
        'SELECT value FROM public.system_settings WHERE key = $1',
        [STAFF_EXPIRY_CURSOR_KEY],
      )
      const entry = stored[0].value.retryTenants.find((item) => item.tenantId === TENANT_B)
      expect(entry).toBeDefined()
      expect(entry?.lastDocumentId).toBeTruthy()
    } finally {
      await exec(`DELETE FROM public.system_settings WHERE key = '${STAFF_EXPIRY_CURSOR_KEY}'`)
    }
  })

  it('restarts the ordered scan after the sweep is complete', async () => {
    await runStaffDocumentExpirySweep(createPorts())

    const stored = await q<{ value: { lastTenantId: string | null; lastDocumentId: string | null } }>(
      'SELECT value FROM public.system_settings WHERE key = $1',
      [STAFF_EXPIRY_CURSOR_KEY],
    )
    expect(stored[0].value.lastTenantId).toBeNull()
    expect(stored[0].value.lastDocumentId).toBeNull()
  })

  it('restarts the scan of the companies even when the reconciliation continues', async () => {
    // Station 4.13, P2-8: the continuation of the reconciliation of the
    // objects is a different work: it never keeps the pointer of the
    // reminders from starting again.
    const result = await runStaffDocumentExpirySweep(
      createPorts({
        reconcileObjects: async () => ({
          scanned: 12,
          removed: 2,
          skipped: 9,
          failed: 1,
          nextContinuationToken: 'page-2',
        }),
      }),
    )

    expect(result.cleanupPending).toBe(1)

    try {
      const stored = await q<{ value: { lastTenantId: string | null; lastDocumentId: string | null } }>(
        'SELECT value FROM public.system_settings WHERE key = $1',
        [STAFF_EXPIRY_CURSOR_KEY],
      )
      expect(stored[0].value.lastTenantId).toBeNull()
      expect(stored[0].value.lastDocumentId).toBeNull()
    } finally {
      // The continuation of the reconciliation belongs to no other test.
      await exec("DELETE FROM public.system_settings WHERE key = 'staff_documents.cleanup.cursor'")
    }
  })

  it('continues with the later companies after the failure of one company', async () => {
    const ports = createPorts({
      withTenant: async <T>(tenantId: string, callback: (tx: TenantDb) => Promise<T>): Promise<T> => {
        if (tenantId === TENANT_A) throw new Error('the company of the scheduler failed')
        visitedTenants.push(tenantId)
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
      },
    })

    const result = await runStaffDocumentExpirySweep(ports)

    expect(result.tenantsFailed).toBe(1)
    expect(result.tenantsEvaluated).toBe(1)
    // Station 4.13, P2-9: a company that failed is work that can be done
    // again: the run is not complete.
    expect(result.success).toBe(false)
    expect(visitedTenants.filter((id, index) => visitedTenants.indexOf(id) === index)).toEqual([
      TENANT_B,
      TENANT_C,
    ])

    const stored = await q<{ value: { retryTenants: Array<{ tenantId: string }> } }>(
      'SELECT value FROM public.system_settings WHERE key = $1',
      [STAFF_EXPIRY_CURSOR_KEY],
    )
    expect(stored[0].value.retryTenants.map((entry) => entry.tenantId)).toEqual([TENANT_A])
  })

  it('tells every account about its own inbox record and about no other', async () => {
    // Station 4.13, P2-11: the pair is the answer of the interface. Every
    // account is told about the inbox records it received, and about no
    // other: a record of one account is never announced to another one.
    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_TWO}', 'second-hr@salon4620.test', 'h', 'HR Two')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${USER_TWO}', '${TENANT_A}', '${ACCOUNT_TWO}', 'second-hr@salon4620.test', 'h', 'HR Two', 'hr_manager', 'company', true)`,
    )
    await exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active)
       VALUES ('${ACCOUNT_TWO}', '${TENANT_A}', 'hr_manager', true)`,
    )
    await resetDeliveries()

    broadcasts = []

    try {
      await runStaffDocumentExpirySweep(createPorts())

      const inbox = await q<{ id: string; account_id: string }>(
        "SELECT id, account_id FROM public.account_notifications WHERE type = 'staff_document_expiry'",
      )
      const owner = new Map(inbox.map((row) => [row.id, row.account_id]))

      // Both accounts received the reminder of the two windows.
      expect(broadcasts.length).toBeGreaterThan(0)
      expect(broadcasts.some((entry) => entry.accountId === ACCOUNT_HR)).toBe(true)
      expect(broadcasts.some((entry) => entry.accountId === ACCOUNT_TWO)).toBe(true)

      // Every announcement names the record of that account.
      for (const entry of broadcasts) {
        expect(owner.get(entry.notificationId)).toBe(entry.accountId)
      }
    } finally {
      await exec('DELETE FROM public.staff_document_reminders')
      await exec("DELETE FROM public.account_notifications WHERE type = 'staff_document_expiry'")
      await exec(`DELETE FROM public.account_tenants WHERE account_id = '${ACCOUNT_TWO}'`)
      await exec(`DELETE FROM public.users WHERE id = '${USER_TWO}'`)
      await exec(`DELETE FROM public.accounts WHERE id = '${ACCOUNT_TWO}'`)
      broadcasts = []
    }
  })

  it('keeps the progress of a page that names no document', async () => {
    // Station 4.13, P3-3: the order of the positions is EXPLICIT. A position
    // that names no document (the page of a company was empty) is the
    // position BEFORE the first document of that company, and not an
    // unknown position: the comparison of PostgreSQL between a document and
    // NULL answers NULL, and the row of the progress was never written.
    const key = STAFF_EXPIRY_CURSOR_KEY
    await pglite.query('DELETE FROM public.system_settings WHERE key = $1', [key])
    const position = (lastDocumentId: string | null) => ({
      version: 1,
      lastTenantId: TENANT_A,
      lastDocumentId,
      sweepStartedAt: '2026-12-13T09:00:00.000Z',
      retryTenants: [],
    })
    try {
      // An empty page of the company.
      await pglite.query(EXPIRY_CURSOR_UPSERT_SQL, [key, JSON.stringify(position(null))])
      // The company files a document, and the next page is written.
      await pglite.query(EXPIRY_CURSOR_UPSERT_SQL, [key, JSON.stringify(position(DOC_SEVEN))])
      const stored = await q<{ value: { lastDocumentId: string | null } }>(
        'SELECT value FROM public.system_settings WHERE key = $1',
        [key],
      )
      expect(stored[0].value.lastDocumentId).toBe(DOC_SEVEN)
      // A writer that is late and names no document never overwrites the
      // progress of the sweep that runs now.
      await pglite.query(EXPIRY_CURSOR_UPSERT_SQL, [key, JSON.stringify(position(null))])
      const again = await q<{ value: { lastDocumentId: string | null } }>(
        'SELECT value FROM public.system_settings WHERE key = $1',
        [key],
      )
      expect(again[0].value.lastDocumentId).toBe(DOC_SEVEN)
    } finally {
      await pglite.query('DELETE FROM public.system_settings WHERE key = $1', [key])
    }
  })

  it('reports the work as incomplete when the coordination is not owned', async () => {
    const result = await runStaffDocumentExpirySweep(
      createPorts({ tryAcquireCoordination: async () => false }),
    )

    expect(result.success).toBe(false)
    expect(result.hasMore).toBe(true)
    expect(visitedTenants).toEqual([])
  })


describe('the route of the scheduler of the expiry (station 4.13, T049)', () => {
  beforeAll(() => {
    process.env.CRON_SECRET = 'salon-4130-secret'
  })

  function request(headers: Record<string, string>, body?: string): NextRequest {
    return new NextRequest('http://localhost/api/cron/staff-document-expiry', {
      method: 'POST',
      headers,
      body,
    })
  }

  it('refuses a request without the authorization of the scheduler', async () => {
    mockPorts = createPorts()

    const response = await POST(request({}))

    expect(response.status).toBe(401)
    const payload = await response.json()
    expect(payload.code).toBe('UNAUTHORIZED')
  })

  it('refuses a request that carries a parameter of the caller', async () => {
    mockPorts = createPorts()

    const response = await POST(
      new NextRequest('http://localhost/api/cron/staff-document-expiry?tenantId=' + TENANT_A, {
        method: 'POST',
        headers: { authorization: 'Bearer salon-4130-secret' },
      }),
    )

    expect(response.status).toBe(400)
    const payload = await response.json()
    expect(payload.code).toBe('VALIDATION_ERROR')
  })

  it('refuses a request that carries a body', async () => {
    mockPorts = createPorts()

    const response = await POST(
      request({ authorization: 'Bearer salon-4130-secret' }, JSON.stringify({ tenantId: TENANT_A })),
    )

    expect(response.status).toBe(400)
    const payload = await response.json()
    expect(payload.code).toBe('VALIDATION_ERROR')
  })

  it('answers the counters of the run and nothing else', async () => {
    mockPorts = createPorts()

    const response = await POST(request({ authorization: 'Bearer salon-4130-secret' }))

    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.success).toBe(true)
    expect(payload.tenantsEvaluated).toBe(2)
    expect(payload.notificationsCreated).toBeGreaterThanOrEqual(0)
    expect(JSON.stringify(payload)).not.toContain(TENANT_A)
    expect(JSON.stringify(payload)).not.toContain('Salon A')
    expect(Object.keys(payload).sort()).toEqual([
      'batchesCommitted',
      'cleanupPending',
      'documentsEvaluated',
      'duplicateClaimsSkipped',
      'hasMore',
      'notificationsCreated',
      'objectsDeleted',
      'success',
      'tenantsEvaluated',
      'tenantsFailed',
      'tenantsSkipped',
    ])
  })

  it('reports the work as incomplete when the run does not finish', async () => {
    mockPorts = createPorts({ tryAcquireCoordination: async () => false })

    const response = await POST(request({ authorization: 'Bearer salon-4130-secret' }))

    expect(response.status).toBe(503)
    const payload = await response.json()
    expect(payload.success).toBe(false)
    expect(payload.code).toBe('EVALUATION_INCOMPLETE')
    expect(payload.hasMore).toBe(true)
  })
})
  it('keeps the reconciliation inside one bounded page and persists its continuation', async () => {
    const calls: Array<string | null> = []
    await exec(`DELETE FROM public.system_settings WHERE key = '${STAFF_CLEANUP_CURSOR_KEY}'`)
    try {
      const result = await runStaffDocumentExpirySweep(
        createPorts({
          reconcileObjects: async (continuationToken: string | null) => {
            calls.push(continuationToken)
            return {
              scanned: 12,
              removed: 2,
              skipped: 9,
              failed: 0,
              nextContinuationToken: 'page-2',
            }
          },
        }),
      )

      expect(calls).toEqual([null])
      expect(result.objectsDeleted).toBe(2)
      expect(result.cleanupPending).toBe(0)

      const stored = await q<{ value: { continuationToken: string | null } }>(
        'SELECT value FROM public.system_settings WHERE key = $1',
        [STAFF_CLEANUP_CURSOR_KEY],
      )
      expect(stored[0].value.continuationToken).toBe('page-2')
    } finally {
      await exec(`DELETE FROM public.system_settings WHERE key = '${STAFF_CLEANUP_CURSOR_KEY}'`)
    }
  })

  it('does not move the continuation past a page that carried a failed check', async () => {
    // Station 4.13, P2-8 (decision of the platform lead, 2026-12-14): the
    // retry of a failed check of the references is DURABLE. The continuation
    // of the scan does not move past a page that carried a failure: the next
    // sweep reads the same page again, and the object whose check failed is
    // tried again with it.
    const calls: Array<string | null> = []
    await exec(`DELETE FROM public.system_settings WHERE key = '${STAFF_CLEANUP_CURSOR_KEY}'`)
    try {
      const result = await runStaffDocumentExpirySweep(
        createPorts({
          reconcileObjects: async (continuationToken: string | null) => {
            calls.push(continuationToken)
            return {
              scanned: 12,
              removed: 2,
              skipped: 9,
              failed: 1,
              nextContinuationToken: 'page-2',
            }
          },
        }),
      )

      expect(calls).toEqual([null])
      expect(result.cleanupPending).toBe(1)
      expect(result.hasMore).toBe(true)

      const stored = await q<{ value: { continuationToken: string | null } }>(
        'SELECT value FROM public.system_settings WHERE key = $1',
        [STAFF_CLEANUP_CURSOR_KEY],
      )
      // The page that failed is served again: the continuation did not move.
      expect(stored[0].value.continuationToken).toBeNull()
    } finally {
      await exec(`DELETE FROM public.system_settings WHERE key = '${STAFF_CLEANUP_CURSOR_KEY}'`)
    }
  })
})
