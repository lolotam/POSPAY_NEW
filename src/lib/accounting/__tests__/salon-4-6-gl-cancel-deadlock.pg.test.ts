/** @jest-environment node */

/**
 * Station 4.6, P1 of the review of PR 168: the cancellation of a work order
 * whose ledger sits in TWO fiscal years, against the closing of the second
 * year, on a real PostgreSQL server.
 *
 * The cycle: the closing takes the row of the year with FOR UPDATE and then
 * the accounts, and a cancellation that took an account of the first year and
 * then the row of the second year waits for the closing while the closing
 * waits for the account. PostgreSQL gives up on one of them with 40P01.
 *
 * The fix: the cancellation declares EVERY fiscal year of its vouchers before
 * its first write (planGLReversals), so the years are locked before the
 * accounts and the transaction never holds an account while it waits for the
 * closing of a year.
 *
 * The suite proves both:
 *   - with the plan, the cancellation and the closing both finish: no cycle,
 *     and both reversals are written;
 *   - without the plan, the same two transactions make the cycle, and
 *     PostgreSQL aborts one of them with 40P01.
 *
 * The connection comes from SALON46_PG_URL and is never written to a file.
 * Without that variable the suite is skipped, so the ordinary gate of the
 * repository stays green.
 */

import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { sql } from 'drizzle-orm'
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

/**
 * The session of the cancellation: a REAL transaction of the application role.
 *
 * The plan of the locks of the ledger is kept for a transaction, and only for
 * a transaction: a handle that is not a transaction takes a fresh plan on
 * every call, and the plan of the cancellation would be dropped before its
 * first write.
 */
interface CancellerSession {
  client: pg.PoolClient
  pid: number
  /** The promise of the transaction: it settles when the transaction ends. */
  done: Promise<void>
  /** The work of the transaction, once the test releases it. */
  run: (work: (tx: TenantDb) => Promise<void>) => void
  /** Releases the transaction. */
  release: () => void
}

async function openCanceller(pool: pg.Pool, tenantId: string): Promise<CancellerSession> {
  const client = await pool.connect()
  const pid = Number(
    (await client.query('SELECT pg_backend_pid()::int AS pid')).rows[0]?.pid ?? 0,
  )
  // The role of the application is taken for the whole session: the
  // transaction opens after it.
  await client.query('SET ROLE app_user')
  const db = drizzle(client, { schema })

  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let work: (tx: TenantDb) => Promise<void> = async () => {}

  const done = db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`)
    await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)
    await gate
    await work(tx as unknown as TenantDb)
  })
  // The rejection of the transaction is read by the test; this handler keeps
  // the runtime from reporting it as an unhandled rejection in the meantime.
  done.catch(() => undefined)

  return {
    client,
    pid,
    done,
    run: (next) => {
      work = next
    },
    release,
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
    'SELECT count(*)::int AS rows FROM pg_locks WHERE pid = $1 AND granted = false',
    [pid],
  )
  return rows[0]?.rows ?? 0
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
async function within<T>(work: Promise<T>, label: string, timeoutMs = 30_000): Promise<T> {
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
  /** The first open year: the voucher of the first reversal. */
  fiscalYearOne: string
  /** The second open year: the voucher of the second reversal, and the year the closing takes. */
  fiscalYearTwo: string
  /** The first account of the lock order; both years use it. */
  accountA: string
  /** The second account of the lock order; both years use it. */
  accountB: string
  /** The voucher of the first year: the sale of the work order. */
  saleVoucher: string
  /** The voucher of the second year: the payment of the work order. */
  paymentVoucher: string
}

/**
 * One company with two accounts, TWO open fiscal years, and a voucher in each
 * of them. The two vouchers share their accounts: a closing of the second
 * year waits for the account that the cancellation holds, which is what makes
 * the cycle.
 */
async function seedCompany(): Promise<SeededCompany> {
  const pool = new pg.Pool({ connectionString: url })
  const tenantId = randomUUID()
  const fiscalYearOne = randomUUID()
  const fiscalYearTwo = randomUUID()
  const accountA = orderedId(tenantId, '1')
  const accountB = orderedId(tenantId, '2')
  const saleVoucher = randomUUID()
  const paymentVoucher = randomUUID()

  await privileged(
    pool,
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
      " tax_inclusive, timezone) VALUES ($1, 'GL cancel', $2, $3, 'auto_service', 'KWD', 0," +
      " false, 'Asia/Kuwait')",
    [tenantId, 'gl-cancel-' + tenantId.slice(0, 8), 'owner@gl.test'],
  )
  await privileged(
    pool,
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
      ' account_type, is_group, currency, balance, is_active) VALUES' +
      " ($1, $3, 'Expense of the cancellation', '5101', 'expense', 'expense_account', false," +
      " 'KWD', '0.000', true)," +
      " ($2, $3, 'Income of the cancellation', '4101', 'income', 'income_account', false," +
      " 'KWD', '0.000', true)",
    [accountA, accountB, tenantId],
  )
  await privileged(
    pool,
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      " VALUES ($1, $2, '2025', '2025-01-01', '2025-12-31', false)," +
      " ($3, $2, '2026', '2026-01-01', '2026-12-31', false)",
    [fiscalYearOne, tenantId, fiscalYearTwo],
  )
  // The sale of 2025 and the payment of 2026, on the same accounts.
  await privileged(
    pool,
    'INSERT INTO public.gl_entries (tenant_id, posting_date, account_id, debit, credit,' +
      ' voucher_type, voucher_id, voucher_number, fiscal_year_id) VALUES' +
      " ($1, '2025-06-30'::date, $2, '10.000', '0.000', 'sale', $4, 'V-1', $5)," +
      " ($1, '2025-06-30'::date, $3, '0.000', '10.000', 'sale', $4, 'V-1', $5)," +
      " ($1, '2026-02-28'::date, $2, '10.000', '0.000', 'payment', $6, 'V-2', $7)," +
      " ($1, '2026-02-28'::date, $3, '0.000', '10.000', 'payment', $6, 'V-2', $7)",
    [tenantId, accountA, accountB, saleVoucher, fiscalYearOne, paymentVoucher, fiscalYearTwo],
  )

  return {
    pool,
    tenantId,
    fiscalYearOne,
    fiscalYearTwo,
    accountA,
    accountB,
    saleVoucher,
    paymentVoucher,
  }
}

/**
 * The closing of the fiscal year, with the lock order of the closing path of
 * the application (src/app/api/accounting/period-closing/[id]/submit/route.ts):
 * the row of the year with FOR UPDATE, then the accounts, then the closing of
 * the year.
 */
async function closeSecondYear(session: TenantSession, company: SeededCompany): Promise<void> {
  await session.client.query(
    'SELECT id FROM public.fiscal_years WHERE tenant_id = $1 AND id = $2 FOR UPDATE',
    [company.tenantId, company.fiscalYearTwo],
  )
  await session.client.query(
    'UPDATE public.chart_of_accounts SET balance = CAST(balance AS numeric) + 1' +
      ' WHERE tenant_id = $1 AND id = $2',
    [company.tenantId, company.accountA],
  )
  // The year is NOT closed here: a reversal into a closed year is refused by
  // the product itself (the writer refuses a closed year), and this suite is
  // about the cycle of the locks, not about that refusal.
}

/**
 * The cancellation of the work order, with the order of the writes of the
 * route (src/app/api/work-orders/[id]/route.ts): the reversals of the
 * vouchers of the two years.
 *
 * With the plan, the years of both vouchers are declared BEFORE the first
 * write. Without it, the second year is discovered after the accounts of the
 * first one are locked.
 */
async function cancelWorkOrder(
  tx: TenantDb,
  company: SeededCompany,
  planned: boolean,
): Promise<void> {
  if (planned) {
    await planGLReversals(tx, company.tenantId, [
      { voucherType: 'sale', voucherId: company.saleVoucher },
      { voucherType: 'payment', voucherId: company.paymentVoucher },
    ])
  }
  await reverseGLEntries(tx, company.tenantId, 'sale', company.saleVoucher)
  await reverseGLEntries(tx, company.tenantId, 'payment', company.paymentVoucher)
}

/**
 * The code of a PostgreSQL error, when it is one.
 *
 * The driver reports the code of the error at its own level, and the wrapper
 * of the ORM keeps it in the CAUSE of the error it throws: the whole chain of
 * the causes is read, so the code is found wherever it sits.
 */
function errorCode(error: unknown): string | null {
  let candidate: unknown = error
  for (let depth = 0; depth < 8; depth += 1) {
    if (!candidate || typeof candidate !== 'object') break
    const code = (candidate as { code?: unknown }).code
    if (typeof code === 'string' && code.length > 0) return code
    candidate = (candidate as { cause?: unknown }).cause
  }
  return null
}

suite('station 4.6 P1: the cancellation of two years against the closing of the second year (a real PostgreSQL)', () => {
  it('locks both years before the first account, and neither transaction is cancelled', async () => {
    const company = await seedCompany()
    let closed = false
    const closePool = async () => {
      if (closed) return
      closed = true
      await company.pool.end().catch(() => undefined)
    }
    const closer = await openTenant(company.pool, company.tenantId)
    const canceller = await openCanceller(company.pool, company.tenantId)

    let reachedYearLock = false
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    // The closing holds the row of the second year and waits at the gate.
    instrument(closer.client, /fiscal_years.*for update/i, async () => {
      reachedYearLock = true
      await gate
    })
    const recorded = instrument(canceller.client, /ZZZ_NEVER_MATCH_ZZZ/, async () => {})

    let close: Promise<void> | null = null
    try {
      // The closing takes the row of the second year, and waits.
      const closePromise = closeSecondYear(closer, company)
      close = closePromise
      await waitFor(() => reachedYearLock)

      // The cancellation declares its two years and writes its reversals.
      canceller.run(async (tx) => cancelWorkOrder(tx, company, true))
      canceller.release()

      // It waits for the closing of the second year, and the closing is NOT
      // blocked by it: that is the whole point of the plan. The cancellation
      // holds no account while it waits, so the closing may take the accounts
      // and finish.
      await waitFor(async () => (await waitingLocks(company.pool, canceller.pid)) > 0)
      expect(await waitingLocks(company.pool, closer.pid)).toBe(0)

      release()
      await within(closePromise, 'closing')
      await closer.client.query('COMMIT')

      await within(canceller.done, 'cancellation')

      // The order of the locks: the years (both of them, in ONE statement)
      // and then the accounts.
      const yearLock = recorded.findIndex(
        (text) => text.toLowerCase().includes('fiscal_years') && /for key share/i.test(text),
      )
      const accountsLock = recorded.findIndex(
        (text) =>
          text.toLowerCase().includes('chart_of_accounts') && /for no key update/i.test(text),
      )
      expect(yearLock).toBeGreaterThanOrEqual(0)
      expect(accountsLock).toBeGreaterThan(yearLock)
      // Both years are locked in ONE statement: the plan collected them
      // before the first write.
      expect(recorded[yearLock]).toMatch(/in \(\$1, \$2\)/)

      // Both reversals are written: four legs of reversal, with the four legs
      // of the two original vouchers.
      const written = await privileged<{ rows: number }>(
        company.pool,
        'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1',
        [company.tenantId],
      )
      expect(written[0]?.rows).toBe(8)

    } catch (error) {
      // A cycle would cancel one of the two transactions with the code 40P01.
      expect(errorCode(error)).not.toBe('40P01')
      throw error
    } finally {
      release()
      canceller.release()
      await Promise.allSettled([canceller.done])
      await canceller.client.query('ROLLBACK').catch(() => undefined)
      if (close) await Promise.allSettled([close])
      await closer.client.query('ROLLBACK').catch(() => undefined)
      canceller.client.release()
      closer.client.release()
      await closePool()
    }
  })

  it('makes the cycle without the plan, and PostgreSQL aborts one of the two transactions', async () => {
    const company = await seedCompany()
    let closed = false
    const closePool = async () => {
      if (closed) return
      closed = true
      await company.pool.end().catch(() => undefined)
    }
    const closer = await openTenant(company.pool, company.tenantId)
    const canceller = await openCanceller(company.pool, company.tenantId)

    let reachedYearLock = false
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    instrument(closer.client, /fiscal_years.*for update/i, async () => {
      reachedYearLock = true
      await gate
    })
    instrument(canceller.client, /ZZZ_NEVER_MATCH_ZZZ/, async () => {})

    let close: Promise<void> | null = null
    try {
      const closePromise = closeSecondYear(closer, company)
      close = closePromise
      await waitFor(() => reachedYearLock)

      // The cancellation WITHOUT the plan: it locks the accounts of the first
      // year and only then waits for the row of the second year.
      canceller.run(async (tx) => cancelWorkOrder(tx, company, false))
      canceller.release()

      await waitFor(async () => (await waitingLocks(company.pool, canceller.pid)) > 0)

      release()
      const [cancelResult, closeResult] = await Promise.allSettled([
        canceller.done,
        closePromise,
      ])

      const codes = [cancelResult, closeResult]
        .filter((result) => result.status === 'rejected')
        .map((result) => errorCode((result as PromiseRejectedResult).reason))
      expect(codes).toContain('40P01')
    } finally {
      release()
      canceller.release()
      await Promise.allSettled([canceller.done])
      await canceller.client.query('ROLLBACK').catch(() => undefined)
      if (close) await Promise.allSettled([close])
      await closer.client.query('ROLLBACK').catch(() => undefined)
      canceller.client.release()
      closer.client.release()
      await closePool()
    }
  })
})
