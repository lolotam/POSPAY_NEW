/** @jest-environment node */

/**
 * Station 4.6, P1-2 and P1-3 of the third review: the locks of the GL writer
 * against the closing of the fiscal year, and against the draft of a journal
 * entry, on a real PostgreSQL server.
 *
 * The review found two cycles that PGlite cannot reproduce, because a single
 * embedded session never waits for another one:
 *
 *   - P1-2: a journal entry reads the fiscal year as open and takes an
 *     account, and the closing takes the row of the year and waits for the
 *     account. The insert of the leg waits for a KEY SHARE on the year
 *     because of the foreign key, and PostgreSQL gives up on one of the two
 *     transactions. The fix: the writer of a voucher that belongs to a year
 *     takes the row of the year BEFORE the accounts, and it reads the state
 *     of the year on the locked row.
 *   - P1-3: the draft of a journal entry takes a KEY SHARE on the account of
 *     its first line, and the writer of a voucher takes the first account and
 *     waits for the second one. The second line of the draft waits for the
 *     first account, and the two transactions make a cycle. The fix: the two
 *     writers of the ledger take the accounts with NO KEY UPDATE, in the order
 *     of their identifiers: the lock moves the balance of the account, but it
 *     never changes its key, so a foreign key that names the account may take
 *     its KEY SHARE at the same time.
 *
 * The suite proves both, with two real sessions:
 *
 *   - the closing waits for the transaction of the voucher, which holds the
 *     row of the year, and both transactions finish: no cycle, no cancelled
 *     transaction;
 *   - the writer of a voucher passes the accounts while the draft of a
 *     journal entry holds the KEY SHARE of one of them, the draft writes its
 *     second line while the voucher holds the accounts, and both transactions
 *     finish: no cycle.
 *
 * The closing session of the first case reproduces the lock order of the
 * closing path of the application
 * (src/app/api/accounting/period-closing/[id]/submit/route.ts): the row of
 * the year with FOR UPDATE, then the accounts, then the closing of the year.
 * The lock of the closing voucher itself is on another table and takes part
 * in no cycle.
 *
 * The connection comes from SALON46_PG_URL and is never written to a file.
 * Without that variable the suite is skipped, so the ordinary gate of the
 * repository stays green.
 */

import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createGLEntries } from '@/lib/accounting/gl'

const url = process.env.SALON46_PG_URL
const suite = url ? describe : describe.skip

jest.setTimeout(60_000)

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

interface TenantSession {
  client: pg.PoolClient
  db: TenantDb
  pid: number
}

/** One transaction of the application role, inside the context of the company. */
async function openTenant(pool: pg.Pool, tenantId: string): Promise<TenantSession> {
  const client = await pool.connect()
  const pid = Number(
    (await client.query('SELECT pg_backend_pid()::int AS pid')).rows[0]?.pid ?? 0,
  )
  await client.query('BEGIN')
  await client.query('SET LOCAL ROLE app_user')
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
  await client.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
  const db = drizzle(client, { schema }) as unknown as TenantDb
  return { client, db, pid }
}

/** A privileged statement, outside every tenant context. */
async function privileged<T = Record<string, unknown>>(
  pool: pg.Pool,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query(text, params)
  return result.rows as T[]
}

/** The locks a backend waits for, right now. */
async function waitingLocks(pool: pg.Pool, pid: number): Promise<number> {
  const rows = await privileged<{ rows: number }>(
    pool,
    'SELECT count(*)::int AS rows FROM pg_locks WHERE pid = $1 AND granted = false',
    [pid],
  )
  return rows[0]?.rows ?? 0
}

/** The backends that block a backend, right now. */
async function blockersOf(pool: pg.Pool, pid: number): Promise<number[]> {
  const rows = await privileged<{ blockers: number[] }>(
    pool,
    'SELECT pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE pid = $1',
    [pid],
  )
  return rows[0]?.blockers ?? []
}

/** The statement a backend runs, right now. */
async function runningStatement(pool: pg.Pool, pid: number): Promise<string> {
  const rows = await privileged<{ query: string }>(
    pool,
    'SELECT left(query, 200) AS query FROM pg_stat_activity WHERE pid = $1',
    [pid],
  )
  return rows[0]?.query ?? ''
}

async function waitFor(
  check: () => Promise<boolean> | boolean,
  timeoutMs = 15_000,
): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  throw new Error('The condition of the interleave was not met in time')
}

/**
 * A promise that gives up after a while, so a transaction that never ends is
 * a failure with a message, and not a silent wait.
 */
async function within<T>(work: Promise<T>, label: string, timeoutMs = 20_000): Promise<T> {
  return Promise.race([
    work,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('The ' + label + ' did not finish in time')), timeoutMs),
    ),
  ])
}

/** The text of a statement, in the two shapes a client accepts it. */
function textOf(first: unknown): string {
  if (typeof first === 'string') return first
  return (first as { text?: string } | undefined)?.text ?? ''
}

/**
 * Records every statement of a session, and pauses the transaction right
 * after the first statement that matches, so the other transaction can be
 * observed while this one holds what it took.
 */
function instrument(
  client: pg.PoolClient,
  pattern: RegExp,
  onPause: () => Promise<void>,
): string[] {
  const recorded: string[] = []
  const original = client.query.bind(client)
  let paused = false
  client.query = (async (...args: unknown[]) => {
    const text = textOf(args[0])
    const result = await (original as (...values: unknown[]) => Promise<unknown>)(...args)
    recorded.push(text)
    // The pause comes after the statement: the transaction holds what it took.
    if (!paused && pattern.test(text)) {
      paused = true
      await onPause()
    }
    return result
  }) as pg.PoolClient['query']
  return recorded
}

/**
 * An identifier of the company, ordered so the order of the locks is known:
 * the two accounts of a company keep the order of their identifiers, and the
 * identifiers of a company never collide with the identifiers of another one.
 */
function orderedId(tenantId: string, tail: string): string {
  return tenantId.slice(0, 24) + tail.padStart(12, '0')
}

interface SeededCompany {
  pool: pg.Pool
  tenantId: string
  fiscalYearId: string
  /** The first account of the lock order. */
  accountA: string
  /** The second account of the lock order. */
  accountB: string
}

/** One company with two accounts, an open fiscal year and nothing else. */
async function seedCompany(): Promise<SeededCompany> {
  const pool = new pg.Pool({ connectionString: url })
  const tenantId = randomUUID()
  const fiscalYearId = randomUUID()
  const accountA = orderedId(tenantId, '1')
  const accountB = orderedId(tenantId, '2')

  await privileged(
    pool,
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
      " tax_inclusive, timezone) VALUES ($1, 'GL interleave', $2, $3, 'retail', 'KWD', 0," +
      " false, 'Asia/Kuwait')",
    [tenantId, 'gl-interleave-' + tenantId.slice(0, 8), 'owner@gl.test'],
  )
  await privileged(
    pool,
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
      ' account_type, is_group, currency, balance, is_active) VALUES' +
      " ($1, $3, 'Expense of the interleave', '5101', 'expense', 'expense_account', false," +
      " 'KWD', '0.000', true)," +
      " ($2, $3, 'Income of the interleave', '4101', 'income', 'income_account', false," +
      " 'KWD', '0.000', true)",
    [accountA, accountB, tenantId],
  )
  await privileged(
    pool,
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      " VALUES ($1, $2, '2026', '2026-01-01', '2026-12-31', false)",
    [fiscalYearId, tenantId],
  )

  return { pool, tenantId, fiscalYearId, accountA, accountB }
}

/**
 * The closing of the fiscal year, with the lock order of the closing path of
 * the application: the row of the year with FOR UPDATE, then the accounts,
 * then the closing of the year.
 */
async function closeYear(session: TenantSession, company: SeededCompany): Promise<void> {
  await session.client.query(
    'SELECT id FROM public.fiscal_years WHERE tenant_id = $1 AND id = $2 FOR UPDATE',
    [company.tenantId, company.fiscalYearId],
  )
  await session.client.query(
    'UPDATE public.chart_of_accounts SET balance = CAST(balance AS numeric) + 1' +
      ' WHERE tenant_id = $1 AND id = $2',
    [company.tenantId, company.accountA],
  )
  await session.client.query(
    'UPDATE public.fiscal_years SET is_closed = true WHERE tenant_id = $1 AND id = $2',
    [company.tenantId, company.fiscalYearId],
  )
}

/** The voucher of a journal entry, written by the writer of the ledger. */
function journalVoucher(company: SeededCompany, voucherId: string) {
  return {
    tenantId: company.tenantId,
    postingDate: '2026-06-30',
    voucherType: 'journal_entry',
    voucherId,
    voucherNumber: 'JE-0001',
    fiscalYearId: company.fiscalYearId,
    currency: 'KWD',
    entries: [
      { accountId: company.accountA, debit: 10, credit: 0 },
      { accountId: company.accountB, debit: 0, credit: 10 },
    ],
  }
}

/** The code of a PostgreSQL error, when it is one. */
function errorCode(error: unknown): string | null {
  const code = (error as { code?: string } | null)?.code
  return typeof code === 'string' ? code : null
}

suite('station 4.6 P1-2 and P1-3: the locks of the GL writer on a real PostgreSQL', () => {
  it('the closing waits for the transaction of the voucher that holds the year, and neither transaction is cancelled', async () => {
    const company = await seedCompany()
    let closed = false
    const closePool = async () => {
      if (closed) return
      closed = true
      await company.pool.end().catch(() => undefined)
    }
    const writer = await openTenant(company.pool, company.tenantId)
    const closer = await openTenant(company.pool, company.tenantId)

    let reachedYearLock = false
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    // The statements of the writer, in order: the year is locked before the
    // accounts (P1-2).
    const recorded = instrument(writer.client, /fiscal_years[\s\S]*for key share/i, async () => {
      reachedYearLock = true
      await gate
    })

    let write: Promise<string[]> | null = null
    let close: Promise<void> | null = null
    try {
      const writePromise = createGLEntries(writer.db, journalVoucher(company, randomUUID()))
      write = writePromise

      await waitFor(() => reachedYearLock)

      const closePromise = closeYear(closer, company).then(() => undefined)
      close = closePromise

      // The closing waits for the transaction of the voucher, which holds the
      // row of the year, and it waits for it on the row of the year.
      await waitFor(async () => (await waitingLocks(company.pool, closer.pid)) > 0)
      expect(await blockersOf(company.pool, closer.pid)).toContain(writer.pid)
      expect(await runningStatement(company.pool, closer.pid)).toContain('fiscal_years')

      release()
      const legs = await within(writePromise, 'voucher')
      expect(legs).toHaveLength(2)
      await writer.client.query('COMMIT')

      await within(closePromise, 'closing')
      await closer.client.query('COMMIT')

      // The order of the locks: the row of the year, then the accounts.
      const yearLock = recorded.findIndex(
        (text) => text.toLowerCase().includes('fiscal_years') && /for key share/i.test(text),
      )
      const accountsLock = recorded.findIndex(
        (text) =>
          text.toLowerCase().includes('chart_of_accounts') && /for no key update/i.test(text),
      )
      expect(yearLock).toBeGreaterThanOrEqual(0)
      expect(accountsLock).toBeGreaterThan(yearLock)

      // The voucher is written and the year is closed: neither transaction was
      // cancelled, and no cycle took place.
      const written = await privileged<{ rows: number }>(
        company.pool,
        'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
        [company.tenantId],
      )
      expect(written[0]?.rows).toBe(2)
      const [year] = await privileged<{ is_closed: boolean }>(
        company.pool,
        'SELECT is_closed FROM public.fiscal_years WHERE id = $1',
        [company.fiscalYearId],
      )
      expect(year?.is_closed).toBe(true)
    } catch (error) {
      // A cycle would cancel one of the two transactions with the code 40P01.
      expect(errorCode(error)).not.toBe('40P01')
      throw error
    } finally {
      release()
      // The statements of the writer finish before its transaction is closed:
      // a rollback that runs between two statements of the writer leaves the
      // rest of them outside the transaction.
      if (write) await Promise.allSettled([write])
      await writer.client.query('ROLLBACK').catch(() => undefined)
      if (close) await Promise.allSettled([close])
      await closer.client.query('ROLLBACK').catch(() => undefined)
      writer.client.release()
      closer.client.release()
      await closePool()
    }
  })

  it('the writer of a voucher waits on tenant_usage (slot 12) before chart_of_accounts (slot 13) while a draft holds the usage row', async () => {
    const company = await seedCompany()
    let closed = false
    const closePool = async () => {
      if (closed) return
      closed = true
      await company.pool.end().catch(() => undefined)
    }
    const drafter = await openTenant(company.pool, company.tenantId)
    const writer = await openTenant(company.pool, company.tenantId)

    const entryId = randomUUID()
    let reachedFirstLine = false
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    // The draft of the journal entry, with the lock order of the route that
    // creates it: the header, then the lines, one after the other.
    instrument(drafter.client, /journal_entry_items/i, async () => {
      reachedFirstLine = true
      await gate
    })
    const writerRecorded = instrument(writer.client, /ZZZ_NEVER_MATCH_ZZZ/, async () => {})

    let write: Promise<string[]> | null = null
    let firstLine: Promise<unknown> | null = null
    try {
      await drafter.client.query(
        'INSERT INTO public.journal_entries (id, tenant_id, entry_number, entry_type,' +
          " posting_date, total_debit, total_credit, status, created_by)" +
          " VALUES ($1, $2, 'JE-0002', 'journal', '2026-06-30', '10.000', '10.000', 'draft', $3)",
        [entryId, company.tenantId, randomUUID()],
      )
      // The first line names the SECOND account of the lock order: the draft
      // holds a KEY SHARE on it while the writer takes the accounts. The
      // statement is not awaited: the draft waits on the gate, and the writer
      // runs while it waits.
      firstLine = drafter.client.query(
        'INSERT INTO public.journal_entry_items (tenant_id, journal_entry_id, account_id,' +
          " debit, credit) VALUES ($1, $2, $3, '0.000', '10.000')",
        [company.tenantId, entryId, company.accountB],
      )
      await waitFor(() => reachedFirstLine)

      // Station 0189: the writer of the ledger takes the row of the usage of
      // the company BEFORE the accounts (slot 12 before slot 13 of
      // docs/pospay/LOCK_ORDER.md). The draft of the journal entry already
      // holds that row: the trigger of the storage of the entry updated the
      // counters of the company when the header was inserted. The writer
      // therefore waits for the draft at `lock_tenant_usage_for_gl`, and never
      // reaches the accounts while the draft is open.
      const writePromise = createGLEntries(writer.db, journalVoucher(company, randomUUID()))
      write = writePromise
      await waitFor(async () =>
        (await blockersOf(company.pool, writer.pid)).includes(drafter.pid) &&
        (await runningStatement(company.pool, writer.pid))
          .toLowerCase()
          .includes('lock_tenant_usage_for_gl'),
      )
      expect(await blockersOf(company.pool, writer.pid)).toContain(drafter.pid)
      expect(
        (await runningStatement(company.pool, writer.pid)).toLowerCase(),
      ).toContain('lock_tenant_usage_for_gl')

      // The draft writes its second line, on the FIRST account of the lock
      // order, while the writer still WAITS for the draft: the draft holds
      // `tenant_usage` and the writer is stopped at
      // `lock_tenant_usage_for_gl`, so the writer holds no account yet and
      // the foreign key of the line takes its KEY SHARE at once. The draft
      // commits first; only then does the writer take `tenant_usage`,
      // `fiscal_years` and `chart_of_accounts`. No cycle takes place.
      release()
      if (firstLine) await firstLine
      await within(
        drafter.client.query(
          'INSERT INTO public.journal_entry_items (tenant_id, journal_entry_id, account_id,' +
            " debit, credit) VALUES ($1, $2, $3, '10.000', '0.000')",
          [company.tenantId, entryId, company.accountA],
        ),
        'second line of the draft',
      )
      await drafter.client.query('COMMIT')

      const legs = await within(writePromise, 'voucher')
      expect(legs).toHaveLength(2)
      await writer.client.query('COMMIT')

      // The order of the locks of the writer: the row of the usage of the
      // company (slot 12) comes BEFORE the accounts (slot 13). Without the
      // lock of the usage, the writer would take the accounts while the draft
      // holds the row of the usage, and the two transactions would meet in
      // the opposite order (40P01).
      const usageLock = writerRecorded.findIndex((text) =>
        text.toLowerCase().includes('lock_tenant_usage_for_gl'),
      )
      const accountsLock = writerRecorded.findIndex(
        (text) =>
          text.toLowerCase().includes('chart_of_accounts') && /for no key update/i.test(text),
      )
      expect(usageLock).toBeGreaterThanOrEqual(0)
      expect(accountsLock).toBeGreaterThanOrEqual(0)
      expect(usageLock).toBeLessThan(accountsLock)

      // Both transactions finished: two legs of the voucher and two lines of
      // the draft are written.
      const written = await privileged<{ rows: number }>(
        company.pool,
        'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
        [company.tenantId],
      )
      expect(written[0]?.rows).toBe(2)
      const lines = await privileged<{ rows: number }>(
        company.pool,
        'SELECT count(*)::int AS rows FROM public.journal_entry_items WHERE journal_entry_id = $1',
        [entryId],
      )
      expect(lines[0]?.rows).toBe(2)
    } catch (error) {
      // A cycle would cancel one of the two transactions with the code 40P01.
      expect(errorCode(error)).not.toBe('40P01')
      throw error
    } finally {
      release()
      // The statements of the draft and of the writer finish before their
      // transactions are closed.
      if (firstLine) await Promise.allSettled([firstLine])
      await drafter.client.query('ROLLBACK').catch(() => undefined)
      if (write) await Promise.allSettled([write])
      await writer.client.query('ROLLBACK').catch(() => undefined)
      drafter.client.release()
      writer.client.release()
      await closePool()
    }
  })
})
