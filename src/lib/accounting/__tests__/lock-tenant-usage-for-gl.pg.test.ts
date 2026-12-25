/** @jest-environment node */

/**
 * Station 0189: the row of the usage of a company, locked before the accounts
 * of the ledger.
 *
 * The row of `tenant_usage` is the row the storage trigger updates on every
 * insert into a tracked table, so a writer of the ledger and a writer of a
 * tracked table met on the two rows in the opposite order: the writer of the
 * ledger held the accounts of `chart_of_accounts` and asked for the row of the
 * usage, while the writer of the tracked table held the row of the usage and
 * asked for the accounts (40P01). The row of the usage is slot 12 and the
 * accounts are slot 13 of docs/pospay/LOCK_ORDER.md.
 *
 * The suite proves all of it, with two real sessions:
 *
 *   -- the lock of the row of the usage blocks a second writer that asks
 *     for the row with NO KEY UPDATE, and it does not block a reader that asks
 *     for the row with KEY SHARE;
 *   -- a PURE writer of the ledger races a writer of a tracked table, in both
 *     orders of the two writers: the writer of the ledger takes the row of the
 *     usage before the years and before the accounts, and the two
 *     transactions finish: no cycle, no cancelled transaction. This is the
 *     race that catches a writer of the ledger that does NOT take the row of
 *     the usage;
 *   -- a writer of a tracked table that posts a voucher races the REAL route
 *     of the closing of a fiscal year
 *     (`POST /api/accounting/period-closing/[id]/submit`), in both orders of
 *     the two writers, and both finish: no cycle, no cancelled transaction.
 *     The route runs on a connection of its own, with the role and the context
 *     of the company that `withTenantTransaction` give a request of the server.
 *
 * The connection comes from SALON46_PG_URL and is never written to a file.
 * Without that variable the suite is skipped, so the ordinary gate of the
 * repository stays green.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { NextRequest } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createGLEntries, createExactGLEntries } from '@/lib/accounting/gl'
import { authWithCompany } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { POST as submitPeriodClosing } from '@/app/api/accounting/period-closing/[id]/submit/route'

const url = process.env.SALON46_PG_URL
const suite = url ? describe : describe.skip

jest.setTimeout(60_000)

/**
 * The connection the pool of the application hands to the route of the
 * closing: the route asks the pool for a client, and gets the one the test
 * pinned for the request that runs.
 */
const pinned = new AsyncLocalStorage<pg.PoolClient>()
/** The pool of the company whose route runs; undefined when no route runs. */
let activePool: pg.Pool | undefined

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => ({ connect: async () => pinned.getStore() }),
  getSharedPool: () => {
    if (!activePool) throw new Error('The shared pool of the suite is not ready')
    return activePool
  },
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))

interface TenantSession {
  client: pg.PoolClient
  db: TenantDb
  pid: number
}

/**
 * One transaction of the application role, inside the context of the company.
 *
 * A session that could not be opened gives its connection back: a connection
 * that is never released keeps the end of its pool waiting forever.
 */
async function openTenant(pool: pg.Pool, tenantId: string): Promise<TenantSession> {
  const client = await pool.connect()
  try {
    const pid = Number(
      (await client.query('SELECT pg_backend_pid()::int AS pid')).rows[0]?.pid ?? 0,
    )
    await client.query('BEGIN')
    await client.query('SET LOCAL ROLE app_user')
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    await client.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
    // A wait that never ends is a failure with a message (55P03), and not a
    // silent wait.
    await client.query("SET LOCAL lock_timeout = '30s'")
    const db = drizzle(client, { schema }) as unknown as TenantDb
    return { client, db, pid }
  } catch (err) {
    // The rollback closes the transaction when one was opened; on a session
    // without one it is a warning and nothing else.
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
    throw err
  }
}

/**
 * One transaction of the privileged login, outside every tenant context.
 *
 * A session that could not be opened gives its connection back, the way
 * `openTenant` does.
 */
async function openRaw(pool: pg.Pool): Promise<{ client: pg.PoolClient; pid: number }> {
  const client = await pool.connect()
  try {
    const pid = Number(
      (await client.query('SELECT pg_backend_pid()::int AS pid')).rows[0]?.pid ?? 0,
    )
    await client.query('BEGIN')
    // A wait that never ends is a failure with a message (55P03), and not a
    // silent wait.
    await client.query("SET LOCAL lock_timeout = '30s'")
    return { client, pid }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
    throw err
  }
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
    "SELECT count(*)::int AS rows FROM pg_locks WHERE pid = $1 AND granted = false",
    [pid],
  )
  return rows[0]?.rows ?? 0
}

/** The backends that block a backend, right now. */
async function blockersOf(pool: pg.Pool, pid: number): Promise<number[]> {
  const rows = await privileged<{ blockers: number[] }>(
    pool,
    "SELECT pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE pid = $1",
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
  // A promise that fails the wait at once when it rejects first: the request
  // of a route that settled before the interleave reached its wait.
  earlyFailure?: Promise<never>,
): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await check()) return
    await (earlyFailure
      ? Promise.race([new Promise((resolve) => setTimeout(resolve, 40)), earlyFailure])
      : new Promise((resolve) => setTimeout(resolve, 40)))
  }
  throw new Error('The condition of the interleave was not met in time')
}

/**
 * A promise that gives up after a while, so a transaction that never ends is
 * a failure with a message, and not a silent wait.
 */
async function within<T>(work: Promise<T>, label: string, timeoutMs = 20_000): Promise<T> {
  let handle: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        handle = setTimeout(
          () => reject(new Error('The ' + label + ' did not finish in time')),
          timeoutMs,
        )
      }),
    ])
  } finally {
    // The timer of the race is cleared: a timer that is still pending keeps
    // the event loop of the suite alive long after the race is over.
    if (handle) clearTimeout(handle)
  }
}

/** The text of a statement, in the two shapes a client accepts it. */
function textOf(first: unknown): string {
  if (typeof first === 'string') return first
  return (first as { text?: string } | undefined)?.text ?? ''
}

/**
 * The statement of a session, recorded, and paused right after the first
 * statement that matches, so the other transaction can be observed while this
 * one holds what it took.
 *
 * The statement always runs ON THE CLIENT: `pg` keeps the queue of its
 * statements and the statement in flight on `this`, so the function is bound
 * to the client even when the caller installs it on a proxy of the client.
 */
function recordingQuery(
  client: pg.PoolClient,
  recorded: string[],
  pattern: RegExp,
  onPause: () => Promise<void>,
): pg.PoolClient['query'] {
  const original = client.query.bind(client) as unknown as (
    ...values: unknown[]
  ) => Promise<unknown>
  let paused = false
  return (async (...args: unknown[]) => {
    const text = textOf(args[0])
    const result = await original(...args)
    recorded.push(text)
    // The pause comes after the statement: the transaction holds what it took.
    if (!paused && pattern.test(text)) {
      paused = true
      await onPause()
    }
    return result
  }) as pg.PoolClient['query']
}

/**
 * Records every statement of a session, and pauses the transaction right
 * after the first statement that matches.
 */
function instrument(
  client: pg.PoolClient,
  pattern: RegExp,
  onPause: () => Promise<void>,
): string[] {
  const recorded: string[] = []
  client.query = recordingQuery(client, recorded, pattern, onPause)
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
  /** The second fiscal year. It stays open when the first one is closed. */
  fiscalYearId2: string
  /** The first account of the lock order. */
  accountA: string
  /** The second account of the lock order. */
  accountB: string
  /** The account of the equity: the closing of the year posts its net result to it. */
  accountEquity: string
  /** The owner of the company: the person of the session of the route. */
  userId: string
  /** The draft voucher of the closing of the first fiscal year. */
  voucherId: string
}

/**
 * One company with two accounts, an open fiscal year and nothing else, and
 * what the route of the closing needs: the owner, the account of the equity,
 * a second fiscal year that stays open, and a draft voucher of the closing.
 *
 * The pool is ended here when a statement of the seed fails: the caller never
 * receives it, and the handles of its connections would keep the suite alive.
 */
async function seedCompany(): Promise<SeededCompany> {
  const pool = new pg.Pool({ connectionString: url })
  try {
    const tenantId = randomUUID()
    const fiscalYearId = randomUUID()
    const fiscalYearId2 = randomUUID()
    const userId = randomUUID()
    const voucherId = randomUUID()
    const accountA = orderedId(tenantId, '1')
    const accountB = orderedId(tenantId, '2')
    const accountEquity = orderedId(tenantId, '3')

    await privileged(
      pool,
      'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
        " tax_inclusive, timezone) VALUES ($1, 'GL usage lock', $2, $3, 'retail', 'KWD', 0," +
        " false, 'Asia/Kuwait')",
      [tenantId, 'gl-usage-lock-' + tenantId.slice(0, 8), 'owner@gl.test'],
    )
    await privileged(
      pool,
      'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
        ' account_type, is_group, currency, balance, is_active) VALUES' +
        " ($1, $3, 'Expense of the usage lock', '5101', 'expense', 'expense_account', false," +
        " 'KWD', '0.000', true)," +
        " ($2, $3, 'Income of the usage lock', '4101', 'income', 'income_account', false," +
        " 'KWD', '0.000', true)",
      [accountA, accountB, tenantId],
    )
    await privileged(
      pool,
      'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
        " VALUES ($1, $2, '2026', '2026-01-01', '2026-12-31', false)",
      [fiscalYearId, tenantId],
    )
    // The row of the usage of the company: the tracked insert of the test
    // updates it, and it is the row of slot 12.
    await privileged(
      pool,
      'INSERT INTO public.tenant_usage (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING',
      [tenantId],
    )

    // The owner of the company. The route of the closing loads the branch
    // scope of the person inside its transaction: a user whose role is
    // `owner` is the company scope, so the route is not refused.
    await privileged(
      pool,
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role,' +
        " access_mode) VALUES ($1, $2, $3, 'fixture', 'Owner', 'owner', 'company')",
      [userId, tenantId, 'owner-' + userId.slice(0, 8) + '@gl.test'],
    )
    // The account of the equity the closing of the year posts to. It is
    // neither an income nor an expense, so the closing never closes it.
    await privileged(
      pool,
      'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
        ' account_type, is_group, currency, balance, is_active) VALUES' +
        " ($1, $2, 'Equity of the usage lock', '3101', 'equity', 'equity', false, 'KWD'," +
        " '0.000', true)",
      [accountEquity, tenantId],
    )
    // The second year stays open: once the first year is closed, the voucher
    // of the tracked writer is posted to it.
    await privileged(
      pool,
      'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
        " VALUES ($1, $2, '2027', '2027-01-01', '2027-12-31', false)",
      [fiscalYearId2, tenantId],
    )
    // The draft voucher of the closing of the first year: the route refuses a
    // voucher that is not a draft.
    await privileged(
      pool,
      'INSERT INTO public.period_closing_vouchers (id, tenant_id, fiscal_year_id, closing_date,' +
        " closing_account_id, net_profit_loss, status) VALUES ($1, $2, $3, '2026-12-31', $4," +
        " '0.000', 'draft')",
      [voucherId, tenantId, fiscalYearId, accountEquity],
    )

    return {
      pool,
      tenantId,
      fiscalYearId,
      fiscalYearId2,
      accountA,
      accountB,
      accountEquity,
      userId,
      voucherId,
    }
  } catch (err) {
    await pool.end().catch(() => undefined)
    throw err
  }
}

/** The fiscal year and the date a voucher of the ledger is posted to. */
interface GlPeriod {
  fiscalYearId: string
  postingDate: string
}

/** The voucher of a journal entry, written by the writer of the ledger. */
function journalVoucher(
  company: SeededCompany,
  voucherId: string,
  period: GlPeriod = { fiscalYearId: company.fiscalYearId, postingDate: '2026-06-30' },
) {
  return {
    tenantId: company.tenantId,
    postingDate: period.postingDate,
    voucherType: 'journal_entry',
    voucherId,
    voucherNumber: 'JE-0001',
    fiscalYearId: period.fiscalYearId,
    currency: 'KWD',
    entries: [
      { accountId: company.accountA, debit: 10, credit: 0 },
      { accountId: company.accountB, debit: 0, credit: 10 },
    ],
  }
}

/** The same voucher, written by the writer of the exact legs. */
function exactVoucher(
  company: SeededCompany,
  voucherId: string,
  period: GlPeriod = { fiscalYearId: company.fiscalYearId, postingDate: '2026-06-30' },
) {
  return {
    tenantId: company.tenantId,
    postingDate: period.postingDate,
    voucherType: 'journal_entry',
    voucherId,
    voucherNumber: 'JE-0002',
    fiscalYearId: period.fiscalYearId,
    entries: [
      { accountId: company.accountA, debit: '10.000', credit: '0.000' },
      { accountId: company.accountB, debit: '0.000', credit: '10.000' },
    ],
  }
}

/**
 * The code of a PostgreSQL error, when it is one.
 *
 * Drizzle wraps the error of the driver in its own error, so the code is
 * looked for in the chain of the causes as well: a cycle that the driver
 * reported as a 40P01 must never pass as an unknown error.
 */
function errorCode(error: unknown, depth = 0): string | null {
  if (error === null || error === undefined || depth > 8) return null
  const candidate = error as { code?: unknown; cause?: unknown }
  if (typeof candidate.code === 'string') return candidate.code
  if (candidate.cause === undefined || candidate.cause === null) return null
  return errorCode(candidate.cause, depth + 1)
}

/**
 * The text of an error and of every error it wraps, with the code of each
 * one: Drizzle wraps the error of the driver, and the message of the wrapper
 * says nothing about the code.
 */
function describeError(error: unknown, depth = 0): string {
  if (error === null || error === undefined || depth > 8) return String(error)
  const candidate = error as { message?: unknown; code?: unknown; cause?: unknown }
  const own =
    String(candidate.message ?? error) +
    (typeof candidate.code === 'string' ? ' [' + candidate.code + ']' : '')
  if (candidate.cause === undefined || candidate.cause === null) return own
  return own + ' <- ' + describeError(candidate.cause, depth + 1)
}

/**
 * A promise that never rejects.
 *
 * The error is kept aside, so a refusal of a session is never an unhandled
 * rejection while the test waits for the other session, and the test still
 * sees the error.
 */
interface Guarded<T> {
  /** The promise of the work: it resolves with null when the work refused. */
  promise: Promise<T | null>
  /** The error of the work, when it refused. */
  error: () => Error | null
}

function guarded<T>(work: Promise<T>): Guarded<T> {
  let caught: Error | null = null
  const promise = work.then(
    (result) => result,
    (error: unknown) => {
      caught = error instanceof Error ? error : new Error(String(error))
      return null
    },
  )
  return { promise, error: () => caught }
}

/**
 * The value of a guarded promise, or the error it kept.
 *
 * The error is NEVER swallowed into `null`. A session whose statement failed
 * is aborted, and the statement that follows it would fail with 25P02 and
 * hide the real code (a 40P01 or a 55P03); and a wait that expects a session
 * to be blocked watches a session that runs nothing anymore. The first test
 * of the suite waits for a second writer to go on once the holder let go of
 * the row: with the error swallowed, that wait would pass.
 */
async function unwrap<T>(work: Guarded<T>, label: string, timeoutMs = 20_000): Promise<T> {
  const value = await within(work.promise, label, timeoutMs)
  const failure = work.error()
  if (failure) throw failure
  return value as T
}

/** A writer of the ledger that takes the row of the usage before the accounts. */
type GlWriter = {
  name: string
  /**
   * Posts a voucher. The period is the first fiscal year of the company unless
   * the caller names another one: a year that is still open.
   */
  post: (
    db: TenantDb,
    company: SeededCompany,
    voucherId: string,
    period?: GlPeriod,
  ) => Promise<string[]>
}

const GL_WRITERS: GlWriter[] = [
  {
    name: 'createGLEntries',
    post: (db, company, voucherId, period) =>
      createGLEntries(db, journalVoucher(company, voucherId, period)),
  },
  {
    name: 'createExactGLEntries',
    post: (db, company, voucherId, period) =>
      createExactGLEntries(db, exactVoucher(company, voucherId, period)),
  },
]

/** A statement of the route of the closing that locks the fiscal year of the voucher. */
const FISCAL_YEAR_LOCK = /from "fiscal_years"[\s\S]*for update/i

/** A statement of the route of the closing that locks the voucher of the closing. */
const VOUCHER_LOCK = /from "period_closing_vouchers"[\s\S]*for update/i

/** The connection of the route of the closing, and what the test keeps of it. */
interface RouteProxy {
  /**
   * What the pool mock hands to the route: the client, behind a proxy that
   * records its statements.
   */
  proxy: pg.PoolClient
  /** The real client. The test releases it ONCE, after the route settled. */
  client: pg.PoolClient
  pid: number
  /** Every statement of the route, in the order it ran them. */
  recorded: string[]
}

/**
 * The connection the pool mock hands to the route of the closing.
 *
 * Every statement of the route is recorded, and the route pauses right after
 * the first statement that matches, so the other transaction can be observed
 * while the route holds what it took. The route opens its own transaction, so
 * the bound of a wait is set on the session before the route runs.
 */
async function openRouteProxy(
  pool: pg.Pool,
  pattern: RegExp,
  onPause: () => Promise<void>,
): Promise<RouteProxy> {
  const client = await pool.connect()
  try {
    const pid = Number(
      (await client.query('SELECT pg_backend_pid()::int AS pid')).rows[0]?.pid ?? 0,
    )
    // A wait that never ends is a failure with a message (55P03), and not a
    // silent wait.
    await client.query("SET lock_timeout = '30s'")
    const recorded: string[] = []
    // The route answers the queries of the proxy, and every statement runs on
    // the client. The route releases the client the pool handed it, and that
    // release reaches nobody: the test releases the real client.
    const proxy = Object.create(client) as pg.PoolClient
    proxy.release = () => {}
    proxy.query = recordingQuery(client, recorded, pattern, onPause)
    return { proxy, client, pid, recorded }
  } catch (err) {
    // A connection whose session was not prepared is destroyed, never reused.
    client.release(true)
    throw err
  }
}

/**
 * The request of the closing of the fiscal year of the company, through the
 * REAL handler of the route, the way the server calls it.
 *
 * The session is a new object on every call: the scope of a request is kept
 * on the object of its session, so two requests never share one scope.
 */
function closingRequest(company: SeededCompany): Promise<Response> {
  jest.mocked(authWithCompany).mockImplementation(async () => ({
    user: {
      id: company.userId,
      tenantId: company.tenantId,
      tenantSlug: 'gl-usage-lock-' + company.tenantId.slice(0, 8),
      role: 'owner',
      name: 'Owner',
      email: 'owner-' + company.userId.slice(0, 8) + '@gl.test',
      businessType: 'retail',
    },
  }) as never)
  return submitPeriodClosing(
    new NextRequest(
      'http://localhost/api/accounting/period-closing/' + company.voucherId + '/submit',
      { method: 'POST' },
    ),
    { params: Promise.resolve({ id: company.voucherId }) },
  )
}

/**
 * The errors the route of the closing logged, with the code of each one.
 *
 * The route answers 500 to every error it catches and logs the error, so a
 * cycle (40P01) or an ended wait (55P03) inside the route would be a status
 * and nothing else.
 */
function loggedErrors(): Array<{ error: unknown; code: string | null }> {
  return jest.mocked(logError).mock.calls.map((call) => ({
    error: call[1],
    code: errorCode(call[1]),
  }))
}

/**
 * The answer of the closing of the fiscal year: a 200, and no cycle.
 *
 * The codes are read from the log of the route, and a refusal carries the
 * errors it logged: a 500 says nothing about the statement that failed.
 */
async function closingAnswer(work: Guarded<Response>): Promise<void> {
  const res = await unwrap(work, 'the closing of the fiscal year')
  const logged = loggedErrors()
  // A cycle would cancel one of the two transactions with the code 40P01,
  // and a wait that never ends with the code 55P03.
  expect(logged.map((entry) => entry.code)).not.toContain('40P01')
  expect(logged.map((entry) => entry.code)).not.toContain('55P03')
  if (res.status !== 200) {
    throw new Error(
      'The closing of the fiscal year answered ' + res.status + '. The route logged: ' +
        (logged.map((entry) => describeError(entry.error)).join(' | ') || 'nothing'),
    )
  }
}

/**
 * A promise that fails when the request of the route settles, for a wait that
 * expects the route to be still running.
 *
 * A route that answered before the interleave reached its wait is the
 * failure, and it is reported at once with what the route logged: fifteen
 * seconds of waiting for a route that already answered say nothing about the
 * reason.
 */
function settledEarly(work: Guarded<Response>, label: string): Promise<never> {
  const early = work.promise.then((res) => {
    const failure = work.error()
    if (failure) throw failure
    throw new Error(
      'The ' + label + ' settled before the interleave reached its wait (status ' +
        res?.status + '). The route logged: ' +
        (loggedErrors().map((entry) => describeError(entry.error)).join(' | ') || 'nothing'),
    )
  })
  // The wait reads the rejection while it runs. A route that settles after
  // the wait is over is the ordinary end of the interleave, and nobody reads
  // that rejection: it must not stay unhandled.
  early.catch(() => undefined)
  return early
}

/**
 * The tracked writer wins the row of the usage: it inserts a row of a tracked
 * table, the trigger of the storage takes the row of the usage, and it posts a
 * voucher afterwards. The REAL route of the closing asks for the row of the
 * usage while the tracked writer holds it, and it has not reached the year of
 * the voucher.
 */
async function raceWithTrackedWriterFirst(
  company: SeededCompany,
  writer: GlWriter,
): Promise<void> {
  // The sessions are allocated before the try and opened inside it, so the
  // cleanup of the finally knows every session it has to close.
  let tracked: TenantSession | null = null
  let closing: RouteProxy | null = null

  let inserted = false
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  let insert: Guarded<unknown> | null = null
  let submitReq: Guarded<Response> | null = null
  try {
    const trackedSession = await openTenant(company.pool, company.tenantId)
    tracked = trackedSession
    const closingProxy = await openRouteProxy(company.pool, /ZZZ_NEVER_MATCH_ZZZ/, async () => {})
    closing = closingProxy

    instrument(trackedSession.client, /insert into public\.customers/i, async () => {
      inserted = true
      await gate
    })

    // The tracked writer takes the row of the usage: the trigger of the
    // storage of the customers updates it, and it holds it until its commit.
    const trackedInsert = guarded(
      trackedSession.client.query(
        'INSERT INTO public.customers (id, tenant_id, name) VALUES ($1, $2, $3)',
        [randomUUID(), company.tenantId, 'Tracked Customer'],
      ),
    )
    insert = trackedInsert
    await waitFor(() => inserted)

    // The closing asks for the row of the usage FIRST: it waits for the
    // tracked writer, which holds the row, before locking the voucher or the
    // fiscal year.
    activePool = company.pool
    const attempt = guarded(
      pinned.run(closingProxy.proxy, () => closingRequest(company)),
    )
    submitReq = attempt
    await waitFor(
      async () =>
        (await blockersOf(company.pool, closingProxy.pid)).includes(trackedSession.pid) &&
        (await runningStatement(company.pool, closingProxy.pid))
          .toLowerCase()
          .includes('lock_tenant_usage_for_gl'),
      15_000,
      settledEarly(attempt, 'closing of the fiscal year'),
    )
    expect(await blockersOf(company.pool, closingProxy.pid)).toContain(trackedSession.pid)
    expect(
      (await runningStatement(company.pool, closingProxy.pid)).toLowerCase(),
    ).toContain('lock_tenant_usage_for_gl')

    // The closing has NOT reached the year: it waits for the row of the usage
    // first. It has not reached the voucher of the closing either: the row of
    // the usage (slot 12) comes before the voucher, and the voucher before the
    // year.
    expect(closingProxy.recorded.some((text) => FISCAL_YEAR_LOCK.test(text))).toBe(false)
    expect(closingProxy.recorded.some((text) => VOUCHER_LOCK.test(text))).toBe(false)

    // The tracked writer goes on: the insert and the voucher, in the year
    // that is still open.
    release()
    await unwrap(trackedInsert, 'the insert of the tracked writer')
    const legs = await within(
      writer.post(trackedSession.db, company, randomUUID()),
      'the voucher of the tracked writer',
    )
    expect(legs).toHaveLength(2)
    await trackedSession.client.query('COMMIT')

    // The closing goes on: the row of the usage, the year, the legs that close
    // the income and the expense of the voucher, and its commit.
    await closingAnswer(attempt)

    // The order of the locks of the closing: the row of the usage (slot 12)
    // comes BEFORE the voucher of the closing, and the voucher BEFORE the year
    // (slot 13).
    const usageLock = closingProxy.recorded.findIndex((text) =>
      text.toLowerCase().includes('lock_tenant_usage_for_gl'),
    )
    const voucherLock = closingProxy.recorded.findIndex((text) => VOUCHER_LOCK.test(text))
    const fiscalYearLock = closingProxy.recorded.findIndex((text) =>
      FISCAL_YEAR_LOCK.test(text),
    )
    expect(usageLock).toBeGreaterThanOrEqual(0)
    expect(voucherLock).toBeGreaterThanOrEqual(0)
    expect(fiscalYearLock).toBeGreaterThanOrEqual(0)
    expect(usageLock).toBeLessThan(voucherLock)
    expect(voucherLock).toBeLessThan(fiscalYearLock)
    expect(usageLock).toBeLessThan(fiscalYearLock)

    // The year is closed and the voucher is submitted: the closing finished.
    const [year] = await privileged<{ is_closed: boolean }>(
      company.pool,
      'SELECT is_closed FROM public.fiscal_years WHERE id = $1',
      [company.fiscalYearId],
    )
    expect(year?.is_closed).toBe(true)
    const [voucher] = await privileged<{ status: string }>(
      company.pool,
      'SELECT status FROM public.period_closing_vouchers WHERE id = $1',
      [company.voucherId],
    )
    expect(voucher?.status).toBe('submitted')

    // The voucher of the tracked writer, and the legs the closing wrote
    // against it: no transaction was cancelled.
    const [written] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(written?.rows).toBeGreaterThanOrEqual(2)
    const [closingWritten] = await privileged<{ rows: number }>(
      company.pool,
      `SELECT count(*)::int AS rows
         FROM public.gl_entries
        WHERE tenant_id = $1
          AND voucher_type = 'period_closing'
          AND voucher_id = $2`,
      [company.tenantId, company.voucherId],
    )
    expect(closingWritten?.rows).toBeGreaterThanOrEqual(2)
    const [customer] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.customers WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(customer?.rows).toBe(1)
  } catch (error) {
    // A cycle would cancel one of the two transactions with the code 40P01,
    // and a wait that never ends with the code 55P03.
    expect(errorCode(error)).not.toBe('40P01')
    expect(errorCode(error)).not.toBe('55P03')
    throw error
  } finally {
    // The gate is opened and the BLOCKER goes FIRST: the rollback of the
    // tracked writer releases the row of the usage, and the closing may then
    // finish. Every statement in flight settles BEFORE its connection is
    // rolled back or released, and the client of the route is released only
    // after the route settled: a connection with a statement in flight must
    // never go back to the pool.
    release()
    if (tracked) await tracked.client.query('ROLLBACK').catch(() => undefined)
    await Promise.allSettled([
      insert?.promise ?? Promise.resolve(null),
      submitReq?.promise ?? Promise.resolve(null),
    ])
    if (closing) {
      await closing.client.query('ROLLBACK').catch(() => undefined)
      closing.client.release()
    }
    if (tracked) tracked.client.release()
    activePool = undefined
  }
}

/**
 * The closing wins the row of the usage: the REAL route takes the row of the
 * usage, the voucher and the year with FOR UPDATE after it, and the tracked
 * writer waits for the row.
 */
async function raceWithClosingFirst(
  company: SeededCompany,
  writer: GlWriter,
): Promise<void> {
  // The sessions are allocated before the try and opened inside it, so the
  // cleanup of the finally knows every session it has to close.
  let closing: RouteProxy | null = null
  let tracked: TenantSession | null = null

  let locked = false
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  let submitReq: Guarded<Response> | null = null
  let insert: Guarded<unknown> | null = null
  try {
    // The route is stopped right AFTER the statement that locks the year: its
    // transaction holds the row of the usage, the voucher and the year, and
    // it has asked for nothing after them.
    const closingProxy = await openRouteProxy(company.pool, FISCAL_YEAR_LOCK, async () => {
      locked = true
      await gate
    })
    closing = closingProxy
    const trackedSession = await openTenant(company.pool, company.tenantId)
    tracked = trackedSession

    // The closing takes the row of the usage, the voucher and the year, and
    // it waits there.
    activePool = company.pool
    const attempt = guarded(
      pinned.run(closingProxy.proxy, () => closingRequest(company)),
    )
    submitReq = attempt
    await waitFor(() => locked, 15_000, settledEarly(attempt, 'closing of the fiscal year'))

    // The tracked writer inserts a row of a tracked table: the trigger of the
    // storage waits for the row of the usage, which the closing already holds.
    // The blocked insert proves that the closing took the row of the usage
    // BEFORE it locked the year.
    const trackedInsert = guarded(
      trackedSession.client.query(
        'INSERT INTO public.customers (id, tenant_id, name) VALUES ($1, $2, $3)',
        [randomUUID(), company.tenantId, 'Tracked Customer'],
      ),
    )
    insert = trackedInsert
    await waitFor(async () => (await waitingLocks(company.pool, trackedSession.pid)) > 0)
    expect(await blockersOf(company.pool, trackedSession.pid)).toContain(closingProxy.pid)

    // The closing goes on: the accounts, the net result of the year, the
    // closed year, the submitted voucher and its commit.
    release()
    await closingAnswer(attempt)

    // The order of the locks of the closing: the row of the usage (slot 12)
    // comes BEFORE the voucher of the closing, and the voucher BEFORE the year
    // (slot 13).
    const usageLock = closingProxy.recorded.findIndex((text) =>
      text.toLowerCase().includes('lock_tenant_usage_for_gl'),
    )
    const voucherLock = closingProxy.recorded.findIndex((text) => VOUCHER_LOCK.test(text))
    const fiscalYearLock = closingProxy.recorded.findIndex((text) =>
      FISCAL_YEAR_LOCK.test(text),
    )
    expect(usageLock).toBeGreaterThanOrEqual(0)
    expect(voucherLock).toBeGreaterThanOrEqual(0)
    expect(fiscalYearLock).toBeGreaterThanOrEqual(0)
    expect(usageLock).toBeLessThan(voucherLock)
    expect(voucherLock).toBeLessThan(fiscalYearLock)
    expect(usageLock).toBeLessThan(fiscalYearLock)

    // The year is closed and the voucher is submitted: the closing finished.
    const [voucher] = await privileged<{ status: string }>(
      company.pool,
      'SELECT status FROM public.period_closing_vouchers WHERE id = $1',
      [company.voucherId],
    )
    expect(voucher?.status).toBe('submitted')

    // The tracked writer goes on: the insert, and a voucher in the year that
    // is still open. The first year is closed now, and no voucher is posted
    // to a closed year. The two accounts are the same, and so is the row of
    // the usage.
    await unwrap(trackedInsert, 'the insert of the tracked writer')
    const legs = await within(
      writer.post(trackedSession.db, company, randomUUID(), {
        fiscalYearId: company.fiscalYearId2,
        postingDate: '2027-06-30',
      }),
      'the voucher of the tracked writer',
    )
    expect(legs).toHaveLength(2)
    await trackedSession.client.query('COMMIT')

    // Both transactions finished: the customer is written and the voucher has
    // its two legs. The closing found no balance to close, so it wrote none.
    const [customer] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.customers WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(customer?.rows).toBe(1)
    const [written] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(written?.rows).toBe(2)
    const [year] = await privileged<{ is_closed: boolean }>(
      company.pool,
      'SELECT is_closed FROM public.fiscal_years WHERE id = $1',
      [company.fiscalYearId],
    )
    expect(year?.is_closed).toBe(true)
  } catch (error) {
    // A cycle would cancel one of the two transactions with the code 40P01,
    // and a wait that never ends with the code 55P03.
    expect(errorCode(error)).not.toBe('40P01')
    expect(errorCode(error)).not.toBe('55P03')
    throw error
  } finally {
    // The gate is opened and the BLOCKER goes FIRST: the closing settles, and
    // the rollback of its client releases the row of the usage, so the blocked
    // insert of the tracked writer may then finish. Every statement in flight
    // settles BEFORE its connection is rolled back or released, and the client
    // of the route is released only after the route settled: a connection with
    // a statement in flight must never go back to the pool.
    release()
    await Promise.allSettled([submitReq?.promise ?? Promise.resolve(null)])
    if (closing) await closing.client.query('ROLLBACK').catch(() => undefined)
    await Promise.allSettled([insert?.promise ?? Promise.resolve(null)])
    if (tracked) {
      await tracked.client.query('ROLLBACK').catch(() => undefined)
      tracked.client.release()
    }
    if (closing) closing.client.release()
    activePool = undefined
  }
}

/**
 * The tracked writer holds the row of the usage FIRST, and the pure writer of
 * the ledger waits for it at `lock_tenant_usage_for_gl`.
 *
 * This is the race that catches a writer of the ledger that does NOT take the
 * row of the usage: without the lock, the writer of the ledger takes the
 * accounts while the tracked writer holds the row of the usage, and the two
 * transactions meet in the opposite order (40P01).
 */
async function raceTrackedWriterHoldsUsageFirst(
  company: SeededCompany,
  writer: GlWriter,
): Promise<void> {
  // The sessions are allocated before the try and opened inside it, so the
  // cleanup of the finally knows every session it has to close.
  let tracked: TenantSession | null = null
  let glOnly: TenantSession | null = null

  let inserted = false
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  let insert: Guarded<unknown> | null = null
  let post: Guarded<string[]> | null = null
  try {
    const trackedSession = await openTenant(company.pool, company.tenantId)
    tracked = trackedSession
    const glSession = await openTenant(company.pool, company.tenantId)
    glOnly = glSession

    // The statements of the pure writer of the ledger, in the order they ran.
    const glRecorded = instrument(glSession.client, /ZZZ_NEVER_MATCH_ZZZ/, async () => {})

    instrument(trackedSession.client, /insert into public\.customers/i, async () => {
      inserted = true
      await gate
    })

    // The tracked writer takes the row of the usage: the trigger of the
    // storage of the customers updates it, and it holds it until its commit.
    insert = guarded(
      trackedSession.client.query(
        'INSERT INTO public.customers (id, tenant_id, name) VALUES ($1, $2, $3)',
        [randomUUID(), company.tenantId, 'Tracked Customer'],
      ),
    )
    await waitFor(() => inserted)

    // The pure writer of the ledger asks for the row of the usage: it waits
    // for the tracked writer, at the lock of the usage.
    const posted = guarded(writer.post(glSession.db, company, randomUUID()))
    post = posted
    await waitFor(async () =>
      (await blockersOf(company.pool, glSession.pid)).includes(trackedSession.pid) &&
      (await runningStatement(company.pool, glSession.pid))
        .toLowerCase()
        .includes('lock_tenant_usage_for_gl'),
    )
    expect(await blockersOf(company.pool, glSession.pid)).toContain(trackedSession.pid)
    expect(
      (await runningStatement(company.pool, glSession.pid)).toLowerCase(),
    ).toContain('lock_tenant_usage_for_gl')

    // The writer of the ledger has NOT reached the years or the accounts: it
    // waits for the row of the usage first.
    expect(
      glRecorded.some(
        (text) =>
          text.toLowerCase().includes('fiscal_years') && /for (key )?share/i.test(text),
      ),
    ).toBe(false)
    expect(
      glRecorded.some(
        (text) =>
          text.toLowerCase().includes('chart_of_accounts') && /for no key update/i.test(text),
      ),
    ).toBe(false)

    // The tracked writer goes on: it takes the accounts and commits.
    release()
    await unwrap(insert, 'the insert of the tracked writer')
    await trackedSession.client.query(
      'SELECT id FROM public.chart_of_accounts WHERE tenant_id = $1 AND id = $2 FOR NO KEY UPDATE',
      [company.tenantId, company.accountA],
    )
    await trackedSession.client.query('COMMIT')

    // The writer of the ledger goes on: the row of the usage, the year, the
    // accounts and the voucher.
    const legs = await unwrap(posted, 'the voucher of the pure writer')
    expect(legs).toHaveLength(2)
    await glSession.client.query('COMMIT')

    // The order of the locks of the writer of the ledger: the row of the usage
    // (slot 12) comes BEFORE the years and BEFORE the accounts (slot 13).
    const usageLock = glRecorded.findIndex((text) =>
      text.toLowerCase().includes('lock_tenant_usage_for_gl'),
    )
    const yearsLock = glRecorded.findIndex(
      (text) => text.toLowerCase().includes('fiscal_years') && /for (key )?share/i.test(text),
    )
    const accountsLock = glRecorded.findIndex(
      (text) =>
        text.toLowerCase().includes('chart_of_accounts') && /for no key update/i.test(text),
    )
    expect(usageLock).toBeGreaterThanOrEqual(0)
    expect(yearsLock).toBeGreaterThanOrEqual(0)
    expect(accountsLock).toBeGreaterThanOrEqual(0)
    expect(usageLock).toBeLessThan(yearsLock)
    expect(usageLock).toBeLessThan(accountsLock)

    const [written] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(written?.rows).toBe(2)
    const [customer] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.customers WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(customer?.rows).toBe(1)
  } catch (error) {
    // A cycle would cancel one of the two transactions with the code 40P01,
    // and a wait that never ends with the code 55P03.
    expect(errorCode(error)).not.toBe('40P01')
    expect(errorCode(error)).not.toBe('55P03')
    throw error
  } finally {
    // The gate is opened and the BLOCKER goes FIRST: the rollback of the
    // tracked writer releases the row of the usage, and the blocked writer of
    // the ledger may then finish. Every statement in flight settles BEFORE its
    // connection is rolled back or released: a connection with a statement in
    // flight must never go back to the pool.
    release()
    if (tracked) await tracked.client.query('ROLLBACK').catch(() => undefined)
    await Promise.allSettled([
      insert?.promise ?? Promise.resolve(null),
      post?.promise ?? Promise.resolve(null),
    ])
    if (glOnly) {
      await glOnly.client.query('ROLLBACK').catch(() => undefined)
      glOnly.client.release()
    }
    if (tracked) tracked.client.release()
  }
}

/**
 * The pure writer of the ledger wins the row of the usage: it takes the row,
 * the year and the accounts, and the tracked writer waits for the row of the
 * usage while it waits.
 */
async function racePureGlWriterHoldsUsageFirst(
  company: SeededCompany,
  writer: GlWriter,
): Promise<void> {
  // The sessions are allocated before the try and opened inside it, so the
  // cleanup of the finally knows every session it has to close.
  let glOnly: TenantSession | null = null
  let tracked: TenantSession | null = null

  let locked = false
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  let insert: Guarded<unknown> | null = null
  let post: Guarded<string[]> | null = null
  try {
    const glSession = await openTenant(company.pool, company.tenantId)
    glOnly = glSession
    const trackedSession = await openTenant(company.pool, company.tenantId)
    tracked = trackedSession

    // The writer of the ledger takes the row of the usage, the year and the
    // accounts, and it waits right after the accounts.
    instrument(glSession.client, /chart_of_accounts[\s\S]*for no key update/i, async () => {
      locked = true
      await gate
    })

    const posted = guarded(writer.post(glSession.db, company, randomUUID()))
    post = posted
    await waitFor(() => locked)

    // The tracked writer inserts a row of a tracked table: the trigger of the
    // storage waits for the row of the usage, which the writer of the ledger
    // already holds. The blocked insert PROVES that the writer of the ledger
    // holds the row of the usage before it takes the accounts.
    insert = guarded(
      trackedSession.client.query(
        'INSERT INTO public.customers (id, tenant_id, name) VALUES ($1, $2, $3)',
        [randomUUID(), company.tenantId, 'Tracked Customer'],
      ),
    )
    await waitFor(async () =>
      (await blockersOf(company.pool, trackedSession.pid)).includes(glSession.pid),
    )
    expect(await blockersOf(company.pool, trackedSession.pid)).toContain(glSession.pid)

    // The writer of the ledger goes on: it writes its voucher and commits.
    release()
    const legs = await unwrap(posted, 'the voucher of the pure writer')
    expect(legs).toHaveLength(2)
    await glSession.client.query('COMMIT')

    // The tracked writer goes on: the insert, the accounts and the commit.
    await unwrap(insert, 'the insert of the tracked writer')
    await trackedSession.client.query(
      'SELECT id FROM public.chart_of_accounts WHERE tenant_id = $1 AND id = $2 FOR NO KEY UPDATE',
      [company.tenantId, company.accountA],
    )
    await trackedSession.client.query('COMMIT')

    const [written] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(written?.rows).toBe(2)
    const [customer] = await privileged<{ rows: number }>(
      company.pool,
      'SELECT count(*)::int AS rows FROM public.customers WHERE tenant_id = $1',
      [company.tenantId],
    )
    expect(customer?.rows).toBe(1)
  } catch (error) {
    // A cycle would cancel one of the two transactions with the code 40P01,
    // and a wait that never ends with the code 55P03.
    expect(errorCode(error)).not.toBe('40P01')
    expect(errorCode(error)).not.toBe('55P03')
    throw error
  } finally {
    // The gate is opened and the BLOCKER goes FIRST: the statements of the
    // writer of the ledger finish, then its rollback releases the row of the
    // usage, and the blocked insert of the tracked writer may then finish.
    // Every statement in flight settles BEFORE its connection is rolled back
    // or released: a connection with a statement in flight must never go back
    // to the pool.
    release()
    await Promise.allSettled([post?.promise ?? Promise.resolve(null)])
    if (glOnly) await glOnly.client.query('ROLLBACK').catch(() => undefined)
    await Promise.allSettled([insert?.promise ?? Promise.resolve(null)])
    if (tracked) {
      await tracked.client.query('ROLLBACK').catch(() => undefined)
      tracked.client.release()
    }
    if (glOnly) glOnly.client.release()
  }
}

suite('station 0189: the row of the usage of a company, before the accounts of the ledger', () => {
  let previousAppRole: string | undefined

  beforeAll(() => {
    // The route of the closing runs the way a request of the server runs it:
    // `withTenantTransaction` switches to the role of the application, so the
    // statements of the route run under RLS, inside the context of the
    // company.
    previousAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  })

  afterAll(() => {
    if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = previousAppRole
    __resetAppRoleCheckForTests()
  })

  beforeEach(() => {
    // The assertions of a test read the errors the route logged while it ran.
    jest.mocked(logError).mockClear()
  })

  it('the lock of the row of the usage blocks a second writer and lets a reader through', async () => {
    const company = await seedCompany()
    const closePool = async () => {
      await company.pool.end().catch(() => undefined)
    }
    // The sessions are allocated before the try and opened inside it, so the
    // cleanup of the finally knows every session it has to close.
    let holder: TenantSession | null = null
    let second: { client: pg.PoolClient; pid: number } | null = null
    let reader: { client: pg.PoolClient; pid: number } | null = null

    let secondWrite: Guarded<unknown> | null = null
    try {
      const holderSession = await openTenant(company.pool, company.tenantId)
      holder = holderSession
      const secondSession = await openRaw(company.pool)
      second = secondSession
      const readerSession = await openRaw(company.pool)
      reader = readerSession

      // The holder takes the row of the usage of its own company.
      await holderSession.client.query('SELECT public.lock_tenant_usage_for_gl($1::uuid)', [company.tenantId])

      // A second writer asks for the same row with NO KEY UPDATE: it waits for
      // the holder.
      secondWrite = guarded(
        secondSession.client.query(
          'SELECT tenant_id FROM public.tenant_usage WHERE tenant_id = $1 FOR NO KEY UPDATE',
          [company.tenantId],
        ),
      )
      await waitFor(async () => (await waitingLocks(company.pool, secondSession.pid)) > 0)
      expect(await blockersOf(company.pool, secondSession.pid)).toContain(holderSession.pid)

      // A reader asks for the same row with KEY SHARE: the lock of the usage is
      // a NO KEY UPDATE, and it never changes the key of the row, so the reader
      // passes.
      await within(
        readerSession.client.query(
          'SELECT tenant_id FROM public.tenant_usage WHERE tenant_id = $1 FOR KEY SHARE',
          [company.tenantId],
        ),
        'the reader of the row of the usage',
      )

      // The holder lets go of the row: the second writer goes on. The error of
      // the second writer, if it has one, fails the test: it is never
      // swallowed into a null that reads like a statement that finished.
      await holderSession.client.query('COMMIT')
      await unwrap(secondWrite, 'the second writer')
      await secondSession.client.query('COMMIT')
      await readerSession.client.query('COMMIT')
    } catch (error) {
      expect(errorCode(error)).not.toBe('40P01')
      throw error
    } finally {
      // The BLOCKER goes FIRST: the rollback of the holder releases the row of
      // the usage, and the blocked second writer may then finish. No blocked
      // promise is awaited before the rollback, so the cleanup can never hang.
      if (holder) {
        await holder.client.query('ROLLBACK').catch(() => undefined)
        holder.client.release()
      }
      if (second) {
        await second.client.query('ROLLBACK').catch(() => undefined)
        second.client.release()
      }
      if (reader) {
        await reader.client.query('ROLLBACK').catch(() => undefined)
        reader.client.release()
      }
      await Promise.allSettled([secondWrite?.promise ?? Promise.resolve(null)])
      await closePool()
    }
  })

  for (const writer of GL_WRITERS) {
    it('a pure writer of the ledger and a writer of a tracked table never wait for each other with ' + writer.name, async () => {
      // Every direction has its OWN company: a company that committed one race
      // carries the rows of that race, and the counts of the next race would
      // not be the counts of a fresh company.
      {
        const company = await seedCompany()
        try {
          // The tracked writer holds the row of the usage first.
          await raceTrackedWriterHoldsUsageFirst(company, writer)
        } finally {
          await company.pool.end().catch(() => undefined)
        }
      }
      {
        const company = await seedCompany()
        try {
          // The pure writer of the ledger holds the row of the usage first.
          await racePureGlWriterHoldsUsageFirst(company, writer)
        } finally {
          await company.pool.end().catch(() => undefined)
        }
      }
    })

    it('a writer of a tracked table and the closing of a year never wait for each other with ' + writer.name, async () => {
      // Every direction has its OWN company, for the same reason.
      {
        const company = await seedCompany()
        try {
          // The tracked writer wins the row of the usage.
          await raceWithTrackedWriterFirst(company, writer)
        } finally {
          await company.pool.end().catch(() => undefined)
        }
      }
      {
        const company = await seedCompany()
        try {
          // The closing wins the row of the usage.
          await raceWithClosingFirst(company, writer)
        } finally {
          await company.pool.end().catch(() => undefined)
        }
      }
    })
  }
})
