/** @jest-environment node */

/**
 * Station 4.6, P1-2 of the fourth review: the lock order of the GL writer
 * when ONE transaction writes vouchers of TWO fiscal years, against the
 * closing of one of those years, on a real PostgreSQL server.
 *
 * A single embedded session never waits for another one, so the cycle this
 * suite reproduces cannot be seen in PGlite:
 *
 *   - the cancelling transaction reverses a sale of 2025 and a payment of
 *     2026 in ONE transaction. Without a plan, it locks the year of 2025,
 *     then the accounts, and only then asks for the year of 2026;
 *   - the closing transaction locks the year of 2026 with FOR UPDATE, and
 *     then the accounts.
 *
 * The two transactions wait for each other: the cancelling one waits for
 * the year of 2026, the closing one waits for the accounts. PostgreSQL
 * detects the cycle and cancels one of them with 40P01.
 *
 * The fix: the plan of the transaction collects EVERY fiscal year and
 * EVERY account of its writes BEFORE the first write, and the locks are
 * taken once, the years by identifier and then the accounts by identifier
 * (src/lib/accounting/gl.ts). The cancelling transaction then holds the
 * year of 2026 from its first write, and the closing waits for the YEAR,
 * never for an account: no cycle.
 *
 * The suite proves it with two real sessions:
 *
 *   - the closing waits for the cancelling transaction, and it waits for it
 *     on the row of the year (the statement it runs is the year, not the
 *     accounts);
 *   - the cancelling transaction writes BOTH reversals and commits;
 *   - the closing then closes the year of 2026 and commits;
 *   - neither transaction is cancelled, and the ledger carries the two
 *     reversals.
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
import { planGLReversals, reverseGLEntries } from '@/lib/accounting/gl'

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

/**
 * One transaction of the application role, inside the context of the company.
 *
 * The session runs inside an open transaction, and the handle SAYS so: it
 * carries the rollback of the client. The plan of the locks of the general
 * ledger is kept for a transaction only (src/lib/accounting/gl.ts), and the
 * transaction of the application is a handle of that shape. A handle that
 * does not carry a rollback is not a transaction, and it keeps no plan
 * between its calls.
 */
async function openTenant(pool: pg.Pool, tenantId: string): Promise<TenantSession> {
  const client = await pool.connect()
  const pid = Number(
    (await client.query('SELECT pg_backend_pid()::int AS pid')).rows[0]?.pid ?? 0,
  )
  await client.query('BEGIN')
  await client.query('SET LOCAL ROLE app_user')
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
  await client.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
  const session = drizzle(client, { schema }) as unknown as TenantDb
  const db = Object.assign(session, {
    rollback: async () => {
      await client.query('ROLLBACK')
    },
  })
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
 * the years and the accounts of a company keep the order of their
 * identifiers.
 */
function orderedId(tenantId: string, tail: string): string {
  return tenantId.slice(0, 24) + tail.padStart(12, '0')
}

interface SeededCompany {
  pool: pg.Pool
  tenantId: string
  /** The year of the sale that is cancelled. */
  fiscalYear2025: string
  /** The year the closing transaction closes. */
  fiscalYear2026: string
  accountA: string
  accountB: string
  saleVoucherId: string
  paymentVoucherId: string
}

/**
 * One company with two accounts, TWO open fiscal years, and a sale of 2025
 * and a payment of 2026: the cancelling transaction writes the two years.
 */
async function seedCompany(): Promise<SeededCompany> {
  const pool = new pg.Pool({ connectionString: url })
  const tenantId = randomUUID()
  const fiscalYear2025 = orderedId(tenantId, '1')
  const fiscalYear2026 = orderedId(tenantId, '2')
  const accountA = orderedId(tenantId, '3')
  const accountB = orderedId(tenantId, '4')
  const saleVoucherId = randomUUID()
  const paymentVoucherId = randomUUID()

  await privileged(
    pool,
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
      " tax_inclusive, timezone) VALUES ($1, 'GL multi year', $2, $3, 'retail', 'KWD', 0," +
      " false, 'Asia/Kuwait')",
    [tenantId, 'gl-multi-year-' + tenantId.slice(0, 8), 'owner@gl.test'],
  )
  await privileged(
    pool,
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
      ' account_type, is_group, currency, balance, is_active) VALUES' +
      " ($1, $3, 'Expense of the sale', '5101', 'expense', 'expense_account', false," +
      " 'KWD', '0.000', true)," +
      " ($2, $3, 'Income of the sale', '4101', 'income', 'income_account', false," +
      " 'KWD', '0.000', true)",
    [accountA, accountB, tenantId],
  )
  await privileged(
    pool,
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      " VALUES ($1, $2, '2025', '2025-01-01', '2025-12-31', false)," +
      " ($3, $2, '2026', '2026-01-01', '2026-12-31', false)",
    [fiscalYear2025, tenantId, fiscalYear2026],
  )

  // The sale of 2025 and the payment of 2026: two vouchers, two years, the
  // same two accounts.
  await privileged(
    pool,
    'INSERT INTO public.gl_entries (tenant_id, posting_date, account_id, debit, credit,' +
      ' voucher_type, voucher_id, voucher_number, is_opening, fiscal_year_id) VALUES' +
      " ($1, '2025-06-30', $2, '10.000', '0.000', 'sale', $3, 'INV-1', false, $4)," +
      " ($1, '2025-06-30', $5, '0.000', '10.000', 'sale', $3, 'INV-1', false, $4)," +
      " ($1, '2026-02-28', $5, '10.000', '0.000', 'payment', $6, 'PAY-1', false, $7)," +
      " ($1, '2026-02-28', $2, '0.000', '10.000', 'payment', $6, 'PAY-1', false, $7)",
    [tenantId, accountA, saleVoucherId, fiscalYear2025, accountB, paymentVoucherId, fiscalYear2026],
  )

  return {
    pool,
    tenantId,
    fiscalYear2025,
    fiscalYear2026,
    accountA,
    accountB,
    saleVoucherId,
    paymentVoucherId,
  }
}

/**
 * The closing of the fiscal year of 2026, with the lock order of the closing
 * path of the application
 * (src/app/api/accounting/period-closing/[id]/submit/route.ts): the row of
 * the year with FOR UPDATE, then the accounts, then the closing of the year.
 */
async function closeYear(session: TenantSession, company: SeededCompany): Promise<void> {
  await session.client.query(
    'SELECT id FROM public.fiscal_years WHERE tenant_id = $1 AND id = $2 FOR UPDATE',
    [company.tenantId, company.fiscalYear2026],
  )
  await session.client.query(
    'UPDATE public.chart_of_accounts SET balance = CAST(balance AS numeric) + 1' +
      ' WHERE tenant_id = $1 AND id = $2',
    [company.tenantId, company.accountA],
  )
  await session.client.query(
    'UPDATE public.fiscal_years SET is_closed = true WHERE tenant_id = $1 AND id = $2',
    [company.tenantId, company.fiscalYear2026],
  )
}

/** The code of a PostgreSQL error, when it is one. */
function errorCode(error: unknown): string | null {
  const code = (error as { code?: string } | null)?.code
  return typeof code === 'string' ? code : null
}

suite('station 4.6 P1-2: the locks of a transaction that writes two fiscal years (PostgreSQL)', () => {
  it('cancels a sale of two years while the closing of the second year runs, and neither transaction is cancelled', async () => {
    const company = await seedCompany()
    let closed = false
    const closePool = async () => {
      if (closed) return
      closed = true
      await company.pool.end().catch(() => undefined)
    }
    const canceller = await openTenant(company.pool, company.tenantId)
    const closer = await openTenant(company.pool, company.tenantId)

    let reachedAccountsLock = false
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    // The cancelling transaction pauses after it took the accounts: it holds
    // the year of 2025, the year of 2026 and the accounts.
    const recorded = instrument(canceller.client, /for no key update/i, async () => {
      reachedAccountsLock = true
      await gate
    })

    let cancel: Promise<string[][]> | null = null
    let close: Promise<void> | null = null
    try {
      // The plan of the transaction collects EVERY year and EVERY account of
      // its writes before the first write (P1-2 of the fourth review).
      await planGLReversals(canceller.db, company.tenantId, [
        { voucherType: 'sale', voucherId: company.saleVoucherId },
        { voucherType: 'payment', voucherId: company.paymentVoucherId },
      ])

      const cancelPromise = (async () => {
        const sale = await reverseGLEntries(
          canceller.db,
          company.tenantId,
          'sale',
          company.saleVoucherId,
        )
        const payment = await reverseGLEntries(
          canceller.db,
          company.tenantId,
          'payment',
          company.paymentVoucherId,
        )
        return [sale, payment]
      })()
      cancel = cancelPromise

      await waitFor(() => reachedAccountsLock)

      // The order of the locks of the cancelling transaction: the years
      // first, then the accounts.
      const yearLock = recorded.findIndex(
        (text) => text.toLowerCase().includes('fiscal_years') && /for key share/i.test(text),
      )
      const accountsLock = recorded.findIndex(
        (text) =>
          text.toLowerCase().includes('chart_of_accounts') && /for no key update/i.test(text),
      )
      expect(yearLock).toBeGreaterThanOrEqual(0)
      expect(accountsLock).toBeGreaterThan(yearLock)

      // The closing of the year of 2026 runs at the same time.
      const closePromise = closeYear(closer, company).then(() => undefined)
      close = closePromise

      // It waits for the cancelling transaction, and it waits for it on the
      // ROW OF THE YEAR: the cancelling transaction holds the year of 2026
      // from its first write, so the closing never waits for an account.
      await waitFor(async () => (await waitingLocks(company.pool, closer.pid)) > 0)
      expect(await blockersOf(company.pool, closer.pid)).toContain(canceller.pid)
      expect(await runningStatement(company.pool, closer.pid)).toContain('fiscal_years')

      // The cancelling transaction writes its second reversal (the year of
      // 2026) while the closing waits: it never waits for the closing, and
      // the cycle never takes place.
      release()
      const legs = await within(cancelPromise, 'the cancellation of the sale')
      expect(legs[0]).toHaveLength(2)
      expect(legs[1]).toHaveLength(2)
      await canceller.client.query('COMMIT')

      await within(closePromise, 'the closing of the year')
      await closer.client.query('COMMIT')

      // The ledger carries the four legs of the reversals, and the year of
      // 2026 is closed.
      const written = await privileged<{ rows: number }>(
        company.pool,
        'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
        [company.tenantId],
      )
      expect(written[0]?.rows).toBe(8)
      const [year] = await privileged<{ is_closed: boolean }>(
        company.pool,
        'SELECT is_closed FROM public.fiscal_years WHERE id = $1',
        [company.fiscalYear2026],
      )
      expect(year?.is_closed).toBe(true)
    } catch (error) {
      // A cycle would cancel one of the two transactions with the code 40P01.
      expect(errorCode(error)).not.toBe('40P01')
      throw error
    } finally {
      release()
      if (cancel) await Promise.allSettled([cancel])
      await canceller.client.query('ROLLBACK').catch(() => undefined)
      if (close) await Promise.allSettled([close])
      await closer.client.query('ROLLBACK').catch(() => undefined)
      canceller.client.release()
      closer.client.release()
      await closePool()
    }
  })
})
