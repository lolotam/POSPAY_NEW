/** @jest-environment node */

/**
 * Station 4.13, T008: the races of the staff file that need a real server.
 *
 * The suite runs against a REAL PostgreSQL server, on a disposable container,
 * with independent connections that hold real row locks. The connection comes
 * from SALON413_PG_URL and is never written to a file: without that variable
 * the suite is skipped, so the ordinary gate of the repository stays green.
 *
 * ## Why PGlite cannot reproduce these races
 *
 * PGlite is ONE in-process PostgreSQL: it runs a single backend, it has no
 * independent sessions and no real concurrency, and every statement of the
 * suite is serialized in the same event loop. It therefore proves the LOGIC of
 * a rule (a constraint, a trigger, a rollback) very well, and it proves
 * NOTHING about the interaction of two transactions that wait for each other.
 *
 * The two races of this suite need a server, and each one needs it for its own
 * reason:
 *
 *   1. the race of the quota: two transactions of the SAME company that both
 *      read the counter of the company and both write a document. The second
 *      one has to wait for the first one, read the counter AGAIN and refuse
 *      the filing. PGlite cannot interleave two transactions: the second
 *      transaction would simply start after the first one committed, and the
 *      test would pass without ever proving the lock;
 *   2. the race of the recalculation: a recalculation of the company that runs
 *      while a document is written. The recalculation of the platform and the
 *      trigger of the station write the SAME row of the counter, and the order
 *      of the two decides whether the counter converges on the first run or
 *      on the next one. PGlite cannot run the recalculation and the write at
 *      the same time, so the lost update of the platform function is
 *      invisible there.
 *
 * The suite establishes the two races and the invariants that the station
 * guarantees: the counter of the company never goes over the cap, the delta of
 * the station is exact under concurrency, and a reconciliation converges on the
 * bytes that the company really retains.
 */

// The domain of the station imports the modules of the application, and the
// session of the request is not part of a race: the suite drives the domain
// directly, with its own transactions.
jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { ExpiryCursor } from '@/lib/staff-documents/scheduler'

const url = process.env.SALON413_PG_URL
const suite = url ? describe : describe.skip

jest.setTimeout(120_000)

const CAP_BYTES = 1000
const FILE_BYTES = 800

/** One transaction of the application role, inside the context of a company. */
interface TenantSession {
  client: pg.PoolClient
  db: TenantDb
}

async function openTenant(
  pool: pg.Pool,
  tenantId: string,
): Promise<TenantSession> {
  const client = await pool.connect()
  await client.query('BEGIN')
  await client.query('SET LOCAL ROLE app_user')
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
  await client.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
  const db = drizzle(client, { schema }) as unknown as TenantDb
  return { client, db }
}

/** A statement of the owner of the database, outside every company context. */
async function privileged<T = Record<string, unknown>>(
  pool: pg.Pool,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query(text, values)
  return result.rows as T[]
}

interface Company {
  tenantId: string
  ownerId: string
  ownerAccountId: string
  staffIds: string[]
}

/**
 * One salon with an owner, two members of the staff and a cap of the company
 * that fits ONE document of the suite.
 */
async function seedCompany(pool: pg.Pool, capBytes: number = CAP_BYTES): Promise<Company> {
  const tenantId = randomUUID()
  const ownerId = randomUUID()
  const ownerAccountId = randomUUID()
  const staffIds = [randomUUID(), randomUUID()]

  await privileged(
    pool,
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone,' +
      ' file_storage_cap_override_bytes) VALUES ($1, $2, $3, $4, \'salon\', \'KWD\',' +
      " 'Asia/Kuwait', $5)",
    [
      tenantId,
      'Salon of the races',
      'salon-race-' + tenantId.slice(0, 8),
      'race-' + tenantId.slice(0, 8) + '@salon.test',
      capBytes,
    ],
  )
  await privileged(
    pool,
    'INSERT INTO public.accounts (id, email, password_hash, full_name)' +
      ' VALUES ($1, $2, $3, $4)',
    [ownerAccountId, 'owner-' + tenantId.slice(0, 8) + '@salon.test', 'h', 'Owner'],
  )
  await privileged(
    pool,
    'INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name,' +
      " role, access_mode, is_active) VALUES ($1, $2, $3, $4, 'h', 'Owner', 'owner'," +
      " 'company', true)",
    [ownerId, tenantId, ownerAccountId, 'owner-user-' + tenantId.slice(0, 8) + '@salon.test'],
  )
  await privileged(
    pool,
    'INSERT INTO public.account_tenants (id, account_id, tenant_id, role, is_owner, is_active)' +
      " VALUES ($1, $2, $3, 'owner', true, true)",
    [randomUUID(), ownerAccountId, tenantId],
  )
  for (const staffId of staffIds) {
    await privileged(
      pool,
      'INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name,' +
        " role, access_mode, is_active) VALUES ($1, $2, NULL, $3, 'h', 'Staff', 'technician'," +
        " 'company', true)",
      [staffId, tenantId, 'staff-' + staffId.slice(0, 8) + '@salon.test'],
    )
  }
  // The counter of the company exists before the first document: the quota of
  // the company is read from that row.
  await privileged(
    pool,
    'INSERT INTO public.tenant_usage (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING',
    [tenantId],
  )

  return { tenantId, ownerId, ownerAccountId, staffIds }
}

/** The counter of the bytes that the company retains. */
async function retainedBytes(pool: pg.Pool, tenantId: string): Promise<number> {
  const rows = await privileged<{ file_storage_bytes: number }>(
    pool,
    'SELECT file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1',
    [tenantId],
  )
  return Number(rows[0]?.file_storage_bytes ?? 0)
}

/** The bytes that the documents of the company really retain. */
async function realBytes(pool: pg.Pool, tenantId: string): Promise<number> {
  const rows = await privileged<{ total: number }>(
    pool,
    'SELECT COALESCE(SUM(file_size), 0)::int AS total FROM public.staff_documents' +
      ' WHERE tenant_id = $1',
    [tenantId],
  )
  return Number(rows[0]?.total ?? 0)
}

/**
 * The migration of the repository, replayed on the disposable server.
 *
 * The replay follows the journal of the repository and splits every file on
 * its breakpoints, exactly like the PGlite replay of the other suites of the
 * station: the same schema, on a real server.
 */
async function applyMigrations(pool: pg.Pool): Promise<void> {
  const fs = await import('node:fs')

  // The disposable server may already carry the schema of a previous run: the
  // replay is then skipped, so the suite can run twice on the same database.
  const existing = await privileged<{ present: boolean }>(
    pool,
    "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public'" +
      " AND table_name = 'staff_documents') AS present",
  )
  if (existing[0]?.present) return

  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(
    fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> }

  for (const entry of journal.entries) {
    const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
    for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
      await pool.query(piece)
    }
  }
}

suite('station 4.13: the races of the staff file (PostgreSQL)', () => {
  it('never creates a duplicate claim when the scheduler and the filing evaluate the same revision', async () => {
    const company = await seedCompany(pool)

    const { evaluateRemindersForDocument } = await import('@/lib/staff-documents/reminders')

    const documentId = randomUUID()
    await privileged(
      pool,
      'INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on,' +
        ' object_key, mime_type, extension, file_size, uploaded_by)' +
        " VALUES ($1, $2, $3, 'residence_permit', '2026-12-20', $4, 'application/pdf', 'pdf'," +
        ' 1024, $5)',
      [
        documentId,
        company.tenantId,
        company.staffIds[0],
        'private/staff-documents/' + company.tenantId + '/' + documentId + '.pdf',
        company.ownerId,
      ],
    )

    const evaluate = async () => {
      const session = await openTenant(pool, company.tenantId)
      try {
        const result = await evaluateRemindersForDocument(
          session.db,
          {
            id: documentId,
            tenantId: company.tenantId,
            userId: company.staffIds[0],
            expiresOn: '2026-12-20',
          },
          { year: 2026, month: 12, day: 13 },
        )
        await session.client.query('COMMIT')
        return result
      } catch (error) {
        await session.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        session.client.release()
      }
    }

    // The evaluation of the filing and the evaluation of the scheduler run at
    // the same time, on two independent connections.
    await Promise.all([evaluate(), evaluate()])

    const claims = await privileged<{ count: number }>(
      pool,
      'SELECT count(*)::int AS count FROM public.staff_document_reminders WHERE document_id = $1',
      [documentId],
    )
    // The two windows of the revision, published once each.
    expect(claims[0].count).toBe(2)

    // The count is the one of the company of this test: the records of
    // the other companies of the disposable server are never counted.
    const inbox = await privileged<{ count: number }>(
      pool,
      "SELECT count(*)::int AS count FROM public.account_notifications" +
        " WHERE type = 'staff_document_expiry' AND account_id = $1",
      [company.ownerAccountId],
    )
    expect(inbox[0].count).toBe(2)
  })

  it('never waits for the row of the member of the staff when the reminder of that member is published', async () => {
    // Station 4.13, P2-3: the lock of the row of the member of the staff is
    // FOR NO KEY UPDATE. The publication of a reminder takes a KEY SHARE
    // lock on that row (the foreign key of the claim points at it), and a
    // KEY SHARE never waits for a NO KEY UPDATE: the publication never
    // waits for the filing of the same member.
    const company = await seedCompany(pool, CAP_BYTES * 4)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')
    const { evaluateRemindersForDocument } = await import('@/lib/staff-documents/reminders')

    // A revision that is already committed: the publication never waits for
    // the row of this document.
    const documentId = randomUUID()
    await privileged(
      pool,
      'INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on,' +
        ' object_key, mime_type, extension, file_size, uploaded_by)' +
        " VALUES ($1, $2, $3, 'residence_permit', '2027-01-02', $4, 'application/pdf', 'pdf'," +
        ' 1024, $5)',
      [
        documentId,
        company.tenantId,
        company.ownerId,
        'private/staff-documents/' + company.tenantId + '/' + documentId + '.pdf',
        company.ownerId,
      ],
    )

    // The filing of the owner holds the row of the owner and waits for the
    // commit. The publication of the reminder of the same member runs on
    // another connection, and it must not wait for that lock.
    const filing = await openTenant(pool, company.tenantId)
    try {
      await fileStaffDocument(filing.db, {
        tenantId: company.tenantId,
        actorUserId: company.ownerId,
        userId: company.ownerId,
        documentType: 'health_certificate',
        expiresOn: '2027-01-02',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: FILE_BYTES,
        now: new Date('2026-12-13T09:00:00.000Z'),
      })

      const publication = await openTenant(pool, company.tenantId)
      try {
        await publication.client.query("SET LOCAL lock_timeout = '3s'")
        const result = await evaluateRemindersForDocument(
          publication.db,
          {
            id: documentId,
            tenantId: company.tenantId,
            userId: company.ownerId,
            expiresOn: '2027-01-02',
          },
          { year: 2026, month: 12, day: 13 },
        )
        expect(result.claimsCreated).toBe(1)
        await publication.client.query('COMMIT')
        await privileged(
          pool,
          'DELETE FROM public.staff_document_reminders WHERE document_id = $1',
          [documentId],
        )
      } catch (error) {
        await publication.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        publication.client.release()
      }
    } finally {
      await filing.client.query('ROLLBACK').catch(() => undefined)
      filing.client.release()
    }
  })

  it('never loses the progress when two writers of the checkpoint run at the same time', async () => {
    const { newerExpiryCursor } = await import('@/lib/staff-documents/scheduler')

    const stale: ExpiryCursor = {
      version: 1,
      lastTenantId: '11111111-1111-4111-8111-111111111111',
      lastDocumentId: '22222222-2222-4222-8222-222222222222',
      sweepStartedAt: '2026-12-13T08:00:00.000Z',
      retryTenants: [],
    }
    const fresh: ExpiryCursor = {
      version: 1,
      lastTenantId: '11111111-1111-4111-8111-111111111111',
      lastDocumentId: '33333333-3333-4333-8333-333333333333',
      sweepStartedAt: '2026-12-13T09:00:00.000Z',
      retryTenants: [],
    }

    // A writer that is late never moves the progress of the sweep that runs now.
    expect(newerExpiryCursor(fresh, stale).lastDocumentId).toBe(fresh.lastDocumentId)
    expect(newerExpiryCursor(stale, fresh).lastDocumentId).toBe(fresh.lastDocumentId)

    const key = 'staff_documents.expiry.cursor'
    const statement = [
      'INSERT INTO public.system_settings (key, value) VALUES ($1, $2::jsonb)',
      ' ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()',
      " WHERE (system_settings.value->>'sweepStartedAt')::timestamptz <= (EXCLUDED.value->>'sweepStartedAt')::timestamptz",
      " AND (COALESCE(EXCLUDED.value->>'lastTenantId', '') = ''",
      " OR COALESCE(system_settings.value->>'lastTenantId', '') = ''",
      " OR (EXCLUDED.value->>'lastTenantId', EXCLUDED.value->>'lastDocumentId') >= (system_settings.value->>'lastTenantId', system_settings.value->>'lastDocumentId'))",
    ].join(' ')

    const writer = async (value: {
      lastDocumentId: string | null
      sweepStartedAt: string
    }) => {
      const client = await pool.connect()
      try {
        await client.query(statement, [key, JSON.stringify(value)]);
      } finally {
        client.release()
      }
    }

    await Promise.all([
      writer({ lastDocumentId: fresh.lastDocumentId, sweepStartedAt: fresh.sweepStartedAt }),
      writer({ lastDocumentId: stale.lastDocumentId, sweepStartedAt: stale.sweepStartedAt }),
    ])

    const rows = await privileged<{ value: { lastDocumentId: string } }>(
      pool,
      'SELECT value FROM public.system_settings WHERE key = $1',
      [key],
    )
    expect(rows).toHaveLength(1)
    // The progress of the sweep that runs now is never lost.
    expect(rows[0].value.lastDocumentId).toBe(fresh.lastDocumentId)
  })

  let pool: pg.Pool

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 10 })
    await applyMigrations(pool)
  }, 120_000)

  afterAll(async () => {
    if (pool) await pool.end()
  })

  it('refuses the second filing of two concurrent filings of the same company', async () => {
    const company = await seedCompany(pool)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')

    // Each filing owns its transaction and commits it itself: the two
    // transactions really overlap, and neither of them waits for the other to
    // release a lock that only it holds.
    const filing = async (staffId: string) => {
      const session = await openTenant(pool, company.tenantId)
      try {
        const result = await fileStaffDocument(session.db, {
          tenantId: company.tenantId,
          actorUserId: company.ownerId,
          userId: staffId,
          documentType: 'residence_permit',
          expiresOn: '2027-12-13',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: FILE_BYTES,
          now: new Date('2026-12-13T08:00:00.000Z'),
        })
        await session.client.query('COMMIT')
        return result
      } catch (error) {
        await session.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        session.client.release()
      }
    }

    // The two filings start at the same time: each one reads the counter of
    // the company, and each one writes a document that fits alone.
    const results = await Promise.allSettled([
      filing(company.staffIds[0]),
      filing(company.staffIds[1]),
    ])

    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')

    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    const refusal = (rejected[0] as PromiseRejectedResult).reason as { code?: string }
    expect(refusal.code).toBe('STORAGE_LIMIT')

    // The counter of the company carries the bytes of ONE document only: the
    // counter never goes over the cap of the company.
    expect(await retainedBytes(pool, company.tenantId)).toBe(FILE_BYTES)
    expect(await realBytes(pool, company.tenantId)).toBe(FILE_BYTES)
    expect(await retainedBytes(pool, company.tenantId)).toBeLessThanOrEqual(CAP_BYTES)
  })

  it('keeps the counter of the company exact when a reconciliation overlaps a filing', async () => {
    // Station 4.13, P3-5 and P2-4: the reconciliation of the platform and the
    // filing of the station write the SAME row of the counter. The overlap is
    // established on purpose: the filing holds the row of the counter (the
    // trigger of the station writes it inside the transaction of the filing)
    // and the reconciliation starts while that row is still locked.
    const company = await seedCompany(pool, CAP_BYTES * 4)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')

    // A first document gives the counter of the company a baseline.
    const writer = await openTenant(pool, company.tenantId)
    try {
      await fileStaffDocument(writer.db, {
        tenantId: company.tenantId,
        actorUserId: company.ownerId,
        userId: company.staffIds[0],
        documentType: 'residence_permit',
        expiresOn: '2027-12-13',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: FILE_BYTES,
        now: new Date('2026-12-13T08:00:00.000Z'),
      })
      await writer.client.query('COMMIT')
    } finally {
      writer.client.release()
    }

    let markInserted!: () => void
    const inserted = new Promise<void>((resolve) => { markInserted = resolve })
    let markCommit!: () => void
    const mayCommit = new Promise<void>((resolve) => { markCommit = resolve })

    const writing = (async () => {
      const session = await openTenant(pool, company.tenantId)
      try {
        await fileStaffDocument(session.db, {
          tenantId: company.tenantId,
          actorUserId: company.ownerId,
          userId: company.staffIds[1],
          documentType: 'health_certificate',
          expiresOn: '2027-12-13',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: FILE_BYTES,
          now: new Date('2026-12-13T08:00:00.000Z'),
        })
        markInserted()
        await mayCommit
        await session.client.query('COMMIT')
        return 'written'
      } catch (error) {
        await session.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        session.client.release()
      }
    })()

    await inserted

    // The reconciliation runs while the filing holds the row of the counter.
    const recountClient = await pool.connect()
    const recountPid = (
      await recountClient.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    ).rows[0].pid
    const recounting = recountClient.query('SELECT public.update_tenant_storage($1)', [
      company.tenantId,
    ])

    // Station 4.13, P3-4: a THIRD connection proves that the reconciliation
    // is really waiting for the lock of the writer, and that it is not
    // merely slow. The session of the reconciliation is blocked on the
    // ADVISORY lock of the company, the lock that the filing holds: the
    // commit of the filing comes after that point, and the sum that the
    // reconciliation reads is the sum of the state after the filing.
    let waiting = false
    try {
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        const rows = await privileged<{ wait_event_type: string | null; wait_event: string | null }>(
          pool,
          'SELECT wait_event_type, wait_event FROM pg_stat_activity WHERE pid = $1',
          [recountPid],
        )
        waiting =
          rows.length > 0 &&
          rows[0].wait_event_type === 'Lock' &&
          rows[0].wait_event === 'advisory'
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(waiting).toBe(true)
    } finally {
      // Station 4.13, P3-3 (decision of the platform lead, 2026-12-14): the
      // writer is released whatever happens, and the two operations are
      // settled. A failing expectation must never leave a session that
      // holds the lock of the company waiting for a commit that never comes:
      // the pool could not end, and the suite of the station would hang.
      markCommit()
      await Promise.allSettled([writing, recounting])
      recountClient.release()
    }

    const [written, recounted] = await Promise.all([writing, recounting])

    // Both operations really succeed: a swallowed error is not a success.
    expect(written).toBe('written')
    expect(recounted.rows).toHaveLength(1)

    // The comparison is direct and immediate: the counter of the company is
    // the number of bytes that the company really retains, right after the
    // overlap. No second reconciliation is allowed to repair the counter
    // before the comparison.
    expect(await retainedBytes(pool, company.tenantId)).toBe(
      await realBytes(pool, company.tenantId),
    )
  })
  it('waits for the recount of the platform before it reads the counter of the company', async () => {
    // Station 4.13, P2-4 (decision of the platform lead, 2026-12-14): the
    // filing takes the row of the counter of the company inside its own
    // transaction, so the filing and the recount of the platform never read a
    // counter that the other one is changing.
    const company = await seedCompany(pool, CAP_BYTES * 4)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')

    // The recount of the platform holds the row of the counter: the function
    // takes it FOR UPDATE, and the transaction that calls it holds the lock
    // until it ends.
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query('SELECT public.update_tenant_storage($1)', [company.tenantId])

      const session = await openTenant(pool, company.tenantId)
      const pid = (
        await session.client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      ).rows[0].pid

      let filingDone = false
      const filing = (async () => {
        try {
          await fileStaffDocument(session.db, {
            tenantId: company.tenantId,
            actorUserId: company.ownerId,
            userId: company.staffIds[0],
            documentType: 'residence_permit',
            expiresOn: '2027-12-13',
            objectKey: '',
            mimeType: 'application/pdf',
            extension: 'pdf',
            fileSize: FILE_BYTES,
            now: new Date('2026-12-13T08:00:00.000Z'),
          })
          await session.client.query('COMMIT')
          filingDone = true
        } catch (error) {
          await session.client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          session.client.release()
        }
      })()

      // A third connection proves that the filing WAITS for the lock of the
      // company: the session of the filing is blocked on the ADVISORY lock
      // that the recount took, and it is not merely slow. The wait is on the
      // advisory lock and not on the row of the counter, because the filing
      // reads the counter inside its own transaction, after the recount.
      let waiting = false
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        const rows = await privileged<{ wait_event_type: string | null; wait_event: string | null }>(
          pool,
          'SELECT wait_event_type, wait_event FROM pg_stat_activity WHERE pid = $1',
          [pid],
        )
        waiting =
          rows.length > 0 &&
          rows[0].wait_event_type === 'Lock' &&
          rows[0].wait_event === 'advisory'
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(waiting).toBe(true)
      expect(filingDone).toBe(false)

      // The recount ends: the filing goes on, and the counter of the company
      // carries the bytes of the document.
      await holder.query('COMMIT')
      await filing

      expect(filingDone).toBe(true)
      expect(await retainedBytes(pool, company.tenantId)).toBe(
        await realBytes(pool, company.tenantId),
      )
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  })


  it('waits for the lock of the company that the helper of the platform names', async () => {
    // Station 4.13, P2-4: the key of the lock of the counter of a company is
    // ONE helper of the platform (public.tenant_storage_lock_key), and the
    // recount of the platform and the filing of the staff file take the SAME
    // lock. A privileged session that takes the lock through the helper
    // makes the filing wait for it: the two paths share the key.
    const company = await seedCompany(pool, CAP_BYTES * 4)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')

    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      // The helper of the platform, called by the recount and by the filing.
      await holder.query('SELECT pg_advisory_xact_lock(public.tenant_storage_lock_key($1))', [
        company.tenantId,
      ])

      const session = await openTenant(pool, company.tenantId)
      const pid = (
        await session.client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      ).rows[0].pid

      let filingDone = false
      const filing = (async () => {
        try {
          await fileStaffDocument(session.db, {
            tenantId: company.tenantId,
            actorUserId: company.ownerId,
            userId: company.staffIds[0],
            documentType: 'residence_permit',
            expiresOn: '2027-12-13',
            objectKey: '',
            mimeType: 'application/pdf',
            extension: 'pdf',
            fileSize: FILE_BYTES,
            now: new Date('2026-12-13T08:00:00.000Z'),
          })
          await session.client.query('COMMIT')
          filingDone = true
        } catch (error) {
          await session.client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          session.client.release()
        }
      })()

      // A third connection proves that the filing WAITS for the lock of the
      // company: the session of the filing is blocked on the advisory lock
      // that the helper names.
      let waiting = false
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        const rows = await privileged<{ wait_event_type: string | null; wait_event: string | null }>(
          pool,
          'SELECT wait_event_type, wait_event FROM pg_stat_activity WHERE pid = $1',
          [pid],
        )
        waiting =
          rows.length > 0 &&
          rows[0].wait_event_type === 'Lock' &&
          rows[0].wait_event === 'advisory'
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(waiting).toBe(true)
      expect(filingDone).toBe(false)

      // The lock ends: the filing goes on.
      await holder.query('COMMIT')
      await filing

      expect(filingDone).toBe(true)
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  })

  it('counts the bytes of a filing inside the transaction of the filing', async () => {
    // Station 4.13, P2-4: the lock of the company, the check of the quota and
    // the increment of the counter are ONE transaction. A filing that is
    // rolled back leaves the counter of the company exactly as it was.
    const company = await seedCompany(pool, CAP_BYTES * 4)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')

    const session = await openTenant(pool, company.tenantId)
    try {
      await fileStaffDocument(session.db, {
        tenantId: company.tenantId,
        actorUserId: company.ownerId,
        userId: company.staffIds[0],
        documentType: 'residence_permit',
        expiresOn: '2027-12-13',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: FILE_BYTES,
        now: new Date('2026-12-13T08:00:00.000Z'),
      })

      // The filing is rolled back.
      await session.client.query('ROLLBACK')
    } finally {
      session.client.release()
    }

    // The increment of the counter went back with the transaction: the
    // counter, the check of the quota and the lock are ONE step.
    expect(await retainedBytes(pool, company.tenantId)).toBe(0)
    expect(await realBytes(pool, company.tenantId)).toBe(0)
  })

  it('never deadlocks the filing of the station with the erasure of the company', async () => {
    // Station 4.13, P2-5: the order of the locks is the order of the erasure
    // of a company: the row of the company FIRST, the row of the revision
    // after it. The erasure takes the row of the company FOR UPDATE and then
    // removes the rows of the staff file; the filing takes the row of the
    // company FOR KEY SHARE and then the row of the revision.
    //
    // One order on the two sides is the only way they never cancel each
    // other: without it, the filing holds the row of the revision and waits
    // for the row of the company, and the erasure holds the row of the
    // company and waits for the row of the revision.
    const company = await seedCompany(pool, CAP_BYTES * 4)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')

    // A revision that occupies the slot of the member of the staff.
    const documentId = randomUUID()
    await privileged(
      pool,
      'INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on,' +
        ' object_key, mime_type, extension, file_size, uploaded_by)' +
        " VALUES ($1, $2, $3, 'residence_permit', '2026-12-20', $4, 'application/pdf', 'pdf'," +
        ' 1024, $5)',
      [
        documentId,
        company.tenantId,
        company.staffIds[0],
        'private/staff-documents/' + company.tenantId + '/' + documentId + '.pdf',
        company.ownerId,
      ],
    )

    // The filing of the station runs first: it takes the row of the company
    // and then the row of the revision.
    const filing = await openTenant(pool, company.tenantId)
    const filingPid = (
      await filing.client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    ).rows[0].pid

    // The erasure of the company: the row of the company FOR UPDATE, and
    // then the removal of the row of the revision.
    const erasure = await pool.connect()
    const erasing = (async () => {
      await erasure.query('BEGIN')
      await erasure.query('SELECT id FROM public.tenants WHERE id = $1 FOR UPDATE', [
        company.tenantId,
      ])

      // The erasure waits for the filing to hold the row of the revision.
      // With the order of the locks of the station, the filing never gets
      // that far: it waits for the row of the company, and the erasure goes
      // on.
      for (let attempt = 0; attempt < 50; attempt++) {
        const rows = await privileged<{ count: number }>(
          pool,
          "SELECT count(*)::int AS count FROM pg_locks WHERE pid = $1 AND relation = 'public.staff_documents'::regclass",
          [filingPid],
        )
        if (rows[0].count > 0) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }

      await erasure.query('DELETE FROM public.staff_documents WHERE id = $1', [documentId])
      await erasure.query('COMMIT')
      return 'erased'
    })()

    const filingResult = (async () => {
      try {
        const result = await fileStaffDocument(filing.db, {
          tenantId: company.tenantId,
          actorUserId: company.ownerId,
          userId: company.staffIds[0],
          documentType: 'residence_permit',
          expiresOn: '2026-12-20',
          expectedDocumentId: documentId,
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: FILE_BYTES,
          now: new Date('2026-12-13T08:00:00.000Z'),
        })
        await filing.client.query('COMMIT')
        return result
      } catch (error) {
        await filing.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        filing.client.release()
      }
    })()

    const results = await Promise.allSettled([erasing, filingResult])

    // NEITHER of the two transactions is cancelled by a deadlock: the two
    // paths wait for each other at the FIRST lock, and the second one never
    // holds a lock while it waits for the other.
    const deadlocked = results.find(
      (result) =>
        result.status === 'rejected' &&
        (result.reason as { code?: string })?.code === '40P01',
    )
    expect(deadlocked).toBeUndefined()

    // The erasure of the company really happened.
    expect(results[0].status).toBe('fulfilled')
    const left = await privileged<{ count: number }>(
      pool,
      'SELECT count(*)::int AS count FROM public.staff_documents WHERE id = $1',
      [documentId],
    )
    expect(left[0].count).toBe(0)

    erasure.release()
  })

  it('lets only one of two concurrent replacements keep the slot of the document', async () => {
    const company = await seedCompany(pool)

    const { fileStaffDocument } = await import('@/lib/staff-documents/documents')

    const first = await openTenant(pool, company.tenantId)
    let documentId: string
    try {
      const filed = await fileStaffDocument(first.db, {
        tenantId: company.tenantId,
        actorUserId: company.ownerId,
        userId: company.staffIds[0],
        documentType: 'residence_permit',
        expiresOn: '2027-12-13',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: FILE_BYTES,
        now: new Date('2026-12-13T08:00:00.000Z'),
      })
      documentId = filed.document.id
      await first.client.query('COMMIT')
    } finally {
      first.client.release()
    }

    const replacement = async () => {
      const session = await openTenant(pool, company.tenantId)
      try {
        const result = await fileStaffDocument(session.db, {
          tenantId: company.tenantId,
          actorUserId: company.ownerId,
          userId: company.staffIds[0],
          documentType: 'residence_permit',
          expiresOn: '2027-12-13',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: FILE_BYTES,
          expectedDocumentId: documentId,
          now: new Date('2026-12-13T08:30:00.000Z'),
        })
        await session.client.query('COMMIT')
        return result
      } catch (error) {
        await session.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        session.client.release()
      }
    }

    const results = await Promise.allSettled([replacement(), replacement()])

    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')

    // One replacement keeps the slot, the other one finds the slot changed.
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    const refusal = (rejected[0] as PromiseRejectedResult).reason as { code?: string }
    expect(refusal.code).toBe('DOCUMENT_CONFLICT')

    const documents = await privileged<{ count: number }>(
      pool,
      'SELECT count(*)::int AS count FROM public.staff_documents WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(documents[0].count).toBe(1)

    // The counter of the company carries the bytes of the revision that is
    // current, and nothing else.
    expect(await retainedBytes(pool, company.tenantId)).toBe(await realBytes(pool, company.tenantId))
  })

  it('never removes the bytes of a revision twice when a removal and a replacement race', async () => {
    const company = await seedCompany(pool)

    const { fileStaffDocument, removeStaffDocument } = await import(
      '@/lib/staff-documents/documents'
    )

    const first = await openTenant(pool, company.tenantId)
    let documentId: string
    try {
      const filed = await fileStaffDocument(first.db, {
        tenantId: company.tenantId,
        actorUserId: company.ownerId,
        userId: company.staffIds[0],
        documentType: 'residence_permit',
        expiresOn: '2027-12-13',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: FILE_BYTES,
        now: new Date('2026-12-13T08:00:00.000Z'),
      })
      documentId = filed.document.id
      await first.client.query('COMMIT')
    } finally {
      first.client.release()
    }

    const removal = async () => {
      const session = await openTenant(pool, company.tenantId)
      try {
        const result = await removeStaffDocument(session.db, {
          tenantId: company.tenantId,
          actorUserId: company.ownerId,
          userId: company.staffIds[0],
          documentId,
          documentType: 'residence_permit',
        })
        await session.client.query('COMMIT')
        return result
      } catch (error) {
        await session.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        session.client.release()
      }
    }

    const replacement = async () => {
      const session = await openTenant(pool, company.tenantId)
      try {
        const result = await fileStaffDocument(session.db, {
          tenantId: company.tenantId,
          actorUserId: company.ownerId,
          userId: company.staffIds[0],
          documentType: 'residence_permit',
          expiresOn: '2027-12-13',
          objectKey: '',
          mimeType: 'application/pdf',
          extension: 'pdf',
          fileSize: FILE_BYTES,
          expectedDocumentId: documentId,
          now: new Date('2026-12-13T08:30:00.000Z'),
        })
        await session.client.query('COMMIT')
        return result
      } catch (error) {
        await session.client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        session.client.release()
      }
    }

    const results = await Promise.allSettled([removal(), replacement()])

    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')

    // One of the two operations wins the slot, and the other one finds it
    // changed.
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    const refusal = (rejected[0] as PromiseRejectedResult).reason as { code?: string }
    expect(refusal.code).toBe('DOCUMENT_CONFLICT')

    // The counter of the company is never decremented twice.
    expect(await retainedBytes(pool, company.tenantId)).toBe(await realBytes(pool, company.tenantId))
  })
  it('never holds the counter of every company while one company is counted', async () => {
    // Station 4.13, P2-4: the recount of the platform walks the companies
    // one at a time, and every company is recounted in its own transaction.
    // The recount of one company never holds the counter of another one: a
    // filing of one company never waits for the recount of another one.
    const { recountAllTenantStorage } = await import('@/lib/db/recount-storage')

    // The company that is filed while the recount waits comes FIRST in the
    // table of the counters, and the company that holds the counter of the
    // recount comes second. The recount of the platform meets the second one
    // and waits for it; the counter of the first one is never held.
    const filing = await seedCompany(pool)
    const holder = await seedCompany(pool)

    const lockHolder = await pool.connect()
    try {
      await lockHolder.query('BEGIN')
      await lockHolder.query('SELECT 1 FROM public.tenant_usage WHERE tenant_id = $1 FOR UPDATE', [
        holder.tenantId,
      ])

      // The recount of the platform starts while the counter of the holder is
      // locked.
      const recount = recountAllTenantStorage(drizzle(pool as never, { schema })).then(
        () => 'recounted' as const,
        () => 'failed' as const,
      )

      // The recount has reached the locked row.
      await new Promise((resolve) => setTimeout(resolve, 500))

      // The counter of the OTHER company is free: the filing of that company
      // goes through while the recount waits.
      const written = privileged(
        pool,
        'UPDATE public.tenant_usage SET file_storage_bytes = file_storage_bytes + 1 WHERE tenant_id = $1',
        [filing.tenantId],
      ).then(() => 'filed' as const)

      const outcome = await Promise.race([
        written,
        new Promise((resolve) => setTimeout(() => resolve('blocked' as const), 3000)),
      ])

      expect(outcome).toBe('filed')

      // The lock is released and the recount finishes.
      await lockHolder.query('ROLLBACK')
      expect(await recount).toBe('recounted')
      await written
    } finally {
      await lockHolder.query('ROLLBACK').catch(() => undefined)
      lockHolder.release()
    }
  })
})
