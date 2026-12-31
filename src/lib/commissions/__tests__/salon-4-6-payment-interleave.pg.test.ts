/** @jest-environment node */

/**
 * Station 4.6, review finding P2-6: the real interleaving of the settlement
 * and of the stream lock, on a real PostgreSQL server.
 *
 * Why a real server: the PGlite suites of the station hand out one client at a
 * time, so they prove the safeguards of the database and the idempotency of the
 * routes, but they cannot reproduce a physical lock wait of two backends. This
 * suite opens two real connections and interleaves them with a barrier that
 * pauses one transaction at a known statement, so the wait of the other one is
 * observed in pg_locks instead of being simulated.
 *
 * The suite needs a disposable PostgreSQL database with the journal migrations
 * applied; the connection comes from SALON46_PG_URL and is never written to a
 * file. Without that variable the suite is skipped, so the ordinary gate of the
 * repository stays green; the gate of the station runs it explicitly.
 *
 * The database is disposable: the ledger of the commission is append only, so
 * the suite never deletes what it wrote.
 */

import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { postSalonCommission } from '@/lib/commissions/posting'
import { prepareSalonStatement } from '@/lib/commissions/statements/prepare'
import { readSalonStatement } from '@/lib/commissions/statements/read'
import { approveSalonStatement } from '@/lib/commissions/statements/approve'
import { paySalonStatement } from '@/lib/commissions/statements/pay'
import { lockStatementStream } from '@/lib/commissions/statements/repository'

const url = process.env.SALON46_PG_URL
const suite = url ? describe : describe.skip

jest.setTimeout(45_000);

let mockPool: pg.Pool | null = null;

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}));

const { Pool } = pg;

interface TenantSession {
  client: pg.PoolClient;
  db: TenantDb;
  /** The backend of the connection, as the server knows it. */
  pid: number;
}

/** One transaction of the application role, inside the context of the company. */
async function openTenant(pool: pg.Pool, tenantId: string): Promise<TenantSession> {
  const client = await pool.connect();
  // The backend of the connection is read before the transaction starts: a
  // client that waits for a lock never answers a query.
  const pid = await backendPidOf(client);
  await client.query('BEGIN');
  await client.query('SET LOCAL ROLE app_user');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
  await client.query("SELECT set_config('app.branch_ids', $1, true)", ['*']);
  const db = drizzle(client, { schema }) as unknown as TenantDb;
  return { client, db, pid };
}

/** A privileged statement, outside every tenant context. */
async function privileged<T = Record<string, unknown>>(
  pool: pg.Pool,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query(text, params);
  return result.rows as T[];
}

/** The backend of a connection, as the server knows it. */
async function backendPidOf(client: pg.PoolClient): Promise<number> {
  const result = await client.query('SELECT pg_backend_pid()::int AS pid')
  return Number(result.rows[0]?.pid ?? 0)
}

/** The locks a backend waits for, right now. */
async function waitingLocks(pool: pg.Pool, pid: number): Promise<number> {
  const rows = await privileged<{ rows: number }>(
    pool,
    'SELECT count(*)::int AS rows FROM pg_locks WHERE pid = $1 AND granted = false',
    [pid],
  );
  return rows[0]?.rows ?? 0;
}

async function waitFor(
  check: () => Promise<boolean> | boolean,
  timeoutMs = 10_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('The condition of the interleave was not met in time');
}

function settle(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pauses a transaction right after the first statement that matches, so the
 * other transaction can be observed while this one holds what it took.
 */
function pauseAfter(
  client: pg.PoolClient,
  pattern: RegExp,
  onPause: () => Promise<void>,
): void {
  const original = client.query.bind(client);
  let paused = false;
  const wrapper = async (...args: unknown[]) => {
    const first = args[0];
    const text =
      typeof first === 'string' ? first : ((first as { text?: string } | undefined)?.text ?? '');
    const result = await (original as (...values: unknown[]) => Promise<unknown>)(...args);
    // The pause comes after the statement: the transaction holds what it took.
    if (!paused && pattern.test(text)) {
      paused = true;
      await onPause();
    }
    return result;
  };
  client.query = wrapper as unknown as pg.PoolClient['query'];
}

interface SeededCompany {
  pool: pg.Pool;
  tenantId: string;
  managerId: string;
  payerId: string;
  stylistId: string;
  branchId: string;
  itemId: string;
}

const PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
});

/** One isolated salon company, with the people and the rules of the station. */
async function seedCompany(): Promise<SeededCompany> {
  const pool = new Pool({ connectionString: url });
  const tenantId = randomUUID();
  const activityId = randomUUID();
  const branchId = randomUUID();
  const warehouseId = randomUUID();
  const itemId = randomUUID();
  const planId = randomUUID();
  const managerId = randomUUID();
  const payerId = randomUUID();
  const stylistId = randomUUID();

  await privileged(
    pool,
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
      " tax_inclusive, timezone) VALUES ($1, 'Salon interleave', $2, $3, 'salon', 'KWD', 0, false, 'Asia/Kuwait')",
    [tenantId, 'salon-interleave-' + tenantId.slice(0, 8), 'owner@interleave.test'],
  );
  await privileged(
    pool,
    'INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active)' +
      ' VALUES ($1, $2, $3, $4, true, true)',
    [activityId, tenantId, 'Salon', 'salon'],
  );
  await privileged(
    pool,
    'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, is_default, is_active,' +
      " timezone) VALUES ($1, $2, $3, 'Kuwait', 'KW', true, true, 'Asia/Kuwait')",
    [branchId, tenantId, activityId],
  );
  await privileged(
    pool,
    'INSERT INTO public.warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)' +
      " VALUES ($1, $2, $3, 'WH', 'WH-KW', true, true)",
    [warehouseId, tenantId, branchId],
  );
  await privileged(
    pool,
    'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind,' +
      " duration_minutes, track_stock, track_batches, track_serial_numbers) VALUES ($1, $2, 'Blowout'," +
      " '100.000', '0', 'service', 30, false, false, false)",
    [itemId, tenantId],
  );
  await privileged(
    pool,
    'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode,' +
      " is_active) VALUES ($1, $4, 'manager@interleave.test', 'x', 'Manager', 'sales_manager', 'company', true)," +
      " ($2, $4, 'payer@interleave.test', 'x', 'Payer', 'accounts_manager', 'company', true)," +
      " ($3, $4, 'stylist@interleave.test', 'x', 'Stylist', 'cashier', 'company', true)",
    [managerId, payerId, stylistId, tenantId],
  );
  await privileged(
    pool,
    'INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, $3, $4)',
    [planId, tenantId, 'Salon plan', PLAN_BODY],
  );
  await privileged(
    pool,
    'INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version,' +
      " effective_from, plan) VALUES ($1, $2, $3, $4, 1, '2020-01-01', $5)",
    [randomUUID(), tenantId, planId, stylistId, PLAN_BODY],
  );
  await privileged(
    pool,
    'INSERT INTO public.accounting_settings (id, tenant_id, auto_post_sales, auto_post_purchases)' +
      ' VALUES ($1, $2, false, false)',
    [randomUUID(), tenantId],
  );
  await privileged(
    pool,
    'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at,' +
      " writer_version, pool_zone) VALUES ($1, 1, '2026-01-01T00:00:00.000Z', 'salon-4-5/1', 'Asia/Kuwait')",
    [tenantId],
  );

  return { pool, tenantId, managerId, payerId, stylistId, branchId, itemId };
}

/** One earning of the performer, posted through the writer of station 4.5. */
async function postEarning(company: SeededCompany, amount: string): Promise<void> {
  const session = await openTenant(company.pool, company.tenantId);
  const saleId = randomUUID();
  const lineId = randomUUID();
  try {
    await session.client.query(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
        ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
        " salon_posting_writer, salon_commission_owner) VALUES ($1, $2, $3, $4, $5, '0.000'," +
        " '0.000', $5, $5, 'completed', false, 1, 'pos', 'salon_v1')",
      [saleId, company.tenantId, 'INV-' + saleId.slice(0, 12), company.branchId, amount],
    );
    await session.client.query(
      'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
        " unit_price, total) VALUES ($1, $2, $3, $4, 'Blowout', '1.000', $5, $5)",
      [lineId, company.tenantId, saleId, company.itemId, amount],
    );
    await session.client.query(
      'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)' +
      ' VALUES ($1, $2, $3, 10000)',
      [company.tenantId, lineId, company.stylistId],
    );
    await postSalonCommission(session.db, {
      tenantId: company.tenantId,
      saleId,
      currency: 'KWD',
      invoiceDiscount: '0.000',
      loyaltyRedeemed: '0.000',
      operationInstant: '2026-11-10T09:00:00.000Z',
      lines: [
        {
          lineId,
          ordinal: 0,
          gross: amount,
          quantity: '1.000',
          taxFacts: { kind: 'none' as const },
          clientTax: null,
        },
      ],
    });
    await session.client.query(
      'UPDATE public.sale_items SET salon_commission_expected_count = 1,' +
        ' salon_commission_expected_staff = $3::jsonb WHERE id = $1 AND tenant_id = $2',
      [
        lineId,
        company.tenantId,
        JSON.stringify([{ userId: company.stylistId, shareBps: 10000 }]),
      ],
    );
    await session.client.query('COMMIT');
  } catch (error) {
    await session.client.query('ROLLBACK');
    throw error;
  } finally {
    session.client.release();
  }
}

/** An approved payable statement of the company, ready to be settled. */
async function approvedStatement(company: SeededCompany): Promise<string> {
  await postEarning(company, '100.000');

  const prepared = await openTenant(company.pool, company.tenantId);
  let statementId = '';
  try {
    const result = await prepareSalonStatement(prepared.db, {
      tenantId: company.tenantId,
      actorId: company.managerId,
      userId: company.stylistId,
      month: '2026-11',
      currency: 'KWD',
    });
    if (result.kind !== 'statement') {
      throw new Error('The fixture could not prepare a statement: ' + result.kind);
    }
    statementId = result.body.id;
    await prepared.client.query('COMMIT');
  } catch (error) {
    await prepared.client.query('ROLLBACK');
    throw error;
  } finally {
    prepared.client.release();
  }

  const reviewed = await openTenant(company.pool, company.tenantId);
  try {
    const detail = await readSalonStatement(reviewed.db, company.tenantId, statementId, {
      page: 1,
      pageSize: 25,
    });
    if (!detail) throw new Error('The prepared statement could not be read');
    const approval = await approveSalonStatement(reviewed.db, {
      tenantId: company.tenantId,
      actorId: company.managerId,
      statementId,
      reviewDigest: detail.reviewDigest,
    });
    if (approval.kind !== 'approved') {
      throw new Error('The fixture could not approve the statement: ' + approval.kind);
    }
    await reviewed.client.query('COMMIT');
  } catch (error) {
    await reviewed.client.query('ROLLBACK');
    throw error;
  } finally {
    reviewed.client.release();
  }

  return statementId;
}

/**
 * The company of the interleaving posts its vouchers: the accounts of the
 * settlement, the fiscal year and the switch of the company are configured, so
 * the settlement writes a real voucher (P2-6 of the review of the station).
 */
async function enablePosting(company: SeededCompany): Promise<void> {
  const costId = randomUUID()
  const bankId = randomUUID()
  const fiscalYearId = randomUUID()
  await privileged(
    company.pool,
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
      " account_type, is_group, currency, balance, is_active) VALUES ($1, $2, 'Commission cost'," +
      " '5101', 'expense', 'expense_account', false, 'KWD', '0.000', true)," +
      " ($3, $2, 'Bank account', '1102', 'asset', 'bank', false, 'KWD', '0.000', true)",
    [costId, company.tenantId, bankId],
  )
  await privileged(
    company.pool,
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      " VALUES ($1, $2, 'Station 4.6', '2020-01-01', '2035-12-31', false)",
    [fiscalYearId, company.tenantId],
  )
  await privileged(
    company.pool,
    'UPDATE public.accounting_settings SET auto_post_sales = true, current_fiscal_year_id = $2,' +
      ' default_cogs_account_id = $3, default_bank_account_id = $4 WHERE tenant_id = $1',
    [company.tenantId, fiscalYearId, costId, bankId],
  )
  await privileged(
    company.pool,
    'INSERT INTO public.modes_of_payment (id, tenant_id, name, type, method_key,' +
      ' default_account_id, is_enabled) VALUES ($1, $2, $3, $4, $5, $6, true)',
    [randomUUID(), company.tenantId, 'Bank transfer', 'bank', 'bank_transfer', bankId],
  )
}

suite('station 4.6 review P2-6: the real interleaving of the settlement (PostgreSQL)', () => {
  afterEach(async () => {
    // The pool of a test never outlives it, whatever the test left open.
    if (mockPool) {
      await mockPool.end().catch(() => undefined);
      mockPool = null;
    }
  });

  it('the second settlement waits on the header lock and is refused after the first commits', async () => {
    console.log('[interleave] seeding');
    const company = await seedCompany();
    mockPool = company.pool;
    console.log('[interleave] seeded, preparing and approving');
    const statementId = await approvedStatement(company);
    console.log('[interleave] approved ' + statementId);

    // The evidence of the statement before the interleaving.
    const linesBefore = await privileged<{
      payout_id: string
      event_id: string | null
      carry_from_id: string | null
    }>(
      company.pool,
      'SELECT payout_id, event_id, carry_from_id FROM public.salon_statement_lines' +
        ' WHERE tenant_id = $1 ORDER BY payout_id, event_id NULLS LAST, carry_from_id NULLS LAST',
      [company.tenantId],
    );
    const entriesBefore = await privileged<{ id: string }>(
      company.pool,
      'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 ORDER BY id',
      [company.tenantId],
    );
    expect(linesBefore.length).toBeGreaterThan(0);

    const first = await openTenant(company.pool, company.tenantId);
    const second = await openTenant(company.pool, company.tenantId);
    console.log('[interleave] sessions open');

    let reachedLock = false;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    pauseAfter(first.client, /commission_payouts[\s\S]*FOR UPDATE/i, async () => {
      reachedLock = true;
      await gate;
    });

    let firstResult: Awaited<ReturnType<typeof paySalonStatement>> | null = null;
    let secondResult: Awaited<ReturnType<typeof paySalonStatement>> | null = null;
    let firstRun: Promise<Awaited<ReturnType<typeof paySalonStatement>>> | null = null;
    let secondRun: Promise<Awaited<ReturnType<typeof paySalonStatement>>> | null = null;
    try {
      firstRun = paySalonStatement(first.db, {
        tenantId: company.tenantId,
        actorId: company.payerId,
        statementId,
        paymentReference: 'E2E-FIRST',
      });
      await waitFor(() => reachedLock);
      console.log('[interleave] the first settlement holds the header lock');

      let secondDone = false;
      secondRun = paySalonStatement(second.db, {
        tenantId: company.tenantId,
        actorId: company.payerId,
        statementId,
        paymentReference: 'E2E-SECOND',
      }).then((result) => {
        secondDone = true;
        return result;
      });

      // The lock of the header is real: the second backend waits for it.
      await waitFor(async () => (await waitingLocks(company.pool, second.pid)) > 0);
      console.log('[interleave] the second settlement waits on the lock');
      expect(secondDone).toBe(false);

      release();
      firstResult = await firstRun;
      await first.client.query('COMMIT');
      secondResult = await secondRun;
      await second.client.query('ROLLBACK');
    } finally {
      // Whatever happened, the gate is open, the two runs end, and the sessions
      release();
      // The first session rolls back first: it holds the lock the second one
      // waits for, so nothing can wait forever.
      await first.client.query('ROLLBACK').catch(() => undefined);
      await Promise.allSettled([firstRun, secondRun].filter(Boolean));
      await second.client.query('ROLLBACK').catch(() => undefined);
      first.client.release();
      second.client.release();
    }

    if (!firstResult || !secondResult) {
      throw new Error('The interleaving of the settlement did not finish');
    }
    expect(firstResult.kind).toBe('paid');
    expect(secondResult.kind).toBe('invalid_transition');

    // One settlement, one transition, and the evidence of the statement untouched.
    const [header] = await privileged<{ status: string; payment_reference: string | null }>(
      company.pool,
      'SELECT status, payment_reference FROM public.commission_payouts WHERE id = $1',
      [statementId],
    );
    expect(header?.status).toBe('paid');
    expect(header?.payment_reference).toBe('E2E-FIRST');

    const linesAfter = await privileged<{
      payout_id: string
      event_id: string | null
      carry_from_id: string | null
    }>(
      company.pool,
      'SELECT payout_id, event_id, carry_from_id FROM public.salon_statement_lines' +
        ' WHERE tenant_id = $1 ORDER BY payout_id, event_id NULLS LAST, carry_from_id NULLS LAST',
      [company.tenantId],
    );
    const entriesAfter = await privileged<{ id: string }>(
      company.pool,
      'SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1 ORDER BY id',
      [company.tenantId],
    );
    expect(linesAfter.map((line) => line.payout_id + ':' + (line.event_id ?? line.carry_from_id))).toEqual(
      linesBefore.map((line) => line.payout_id + ':' + (line.event_id ?? line.carry_from_id)),
    );
    expect(entriesAfter.map((entry) => entry.id)).toEqual(
      entriesBefore.map((entry) => entry.id),
    );

    await company.pool.end();
  });

  it('the settlement that posts its voucher waits on the header lock and is refused after the first commits', async () => {
    console.log('[interleave] seeding a company that posts');
    const company = await seedCompany();
    mockPool = company.pool;
    await enablePosting(company);
    console.log('[interleave] posting enabled, preparing and approving');
    const statementId = await approvedStatement(company);

    const first = await openTenant(company.pool, company.tenantId);
    const second = await openTenant(company.pool, company.tenantId);

    let reachedLock = false;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    pauseAfter(first.client, /commission_payouts[\s\S]*FOR UPDATE/i, async () => {
      reachedLock = true;
      await gate;
    });

    let firstResult: Awaited<ReturnType<typeof paySalonStatement>> | null = null;
    let secondResult: Awaited<ReturnType<typeof paySalonStatement>> | null = null;
    let firstRun: Promise<Awaited<ReturnType<typeof paySalonStatement>>> | null = null;
    let secondRun: Promise<Awaited<ReturnType<typeof paySalonStatement>>> | null = null;
    try {
      firstRun = paySalonStatement(first.db, {
        tenantId: company.tenantId,
        actorId: company.payerId,
        statementId,
        paymentReference: 'E2E-FIRST-ON',
      });
      await waitFor(() => reachedLock);

      let secondDone = false;
      secondRun = paySalonStatement(second.db, {
        tenantId: company.tenantId,
        actorId: company.payerId,
        statementId,
        paymentReference: 'E2E-SECOND-ON',
      }).then((result) => {
        secondDone = true;
        return result;
      });

      // The lock of the header is real: the second backend waits for it.
      await waitFor(async () => (await waitingLocks(company.pool, second.pid)) > 0);
      expect(secondDone).toBe(false);

      release();
      firstResult = await firstRun;
      await first.client.query('COMMIT');
      secondResult = await secondRun;
      await second.client.query('ROLLBACK');
    } finally {
      release();
      await first.client.query('ROLLBACK').catch(() => undefined);
      await Promise.allSettled([firstRun, secondRun].filter(Boolean));
      await second.client.query('ROLLBACK').catch(() => undefined);
      first.client.release();
      second.client.release();
    }

    if (!firstResult || !secondResult) {
      throw new Error('The interleaving of the settlement did not finish');
    }

    // The first settlement posted its voucher, the second one was refused.
    expect(firstResult.kind).toBe('paid');
    expect(secondResult.kind).toBe('invalid_transition');

    const [header] = await privileged<{ status: string; payment_reference: string | null }>(
      company.pool,
      'SELECT status, payment_reference FROM public.commission_payouts WHERE id = $1',
      [statementId],
    );
    expect(header?.status).toBe('paid');
    expect(header?.payment_reference).toBe('E2E-FIRST-ON');

    // Exactly one voucher, with the two legs of the settlement, and the
    // accounts of the company moved once.
    const legs = await privileged<{ account_id: string; debit: string; credit: string }>(
      company.pool,
      'SELECT account_id::text AS account_id, debit::text AS debit, credit::text AS credit' +
        ' FROM public.gl_entries WHERE tenant_id = $1 AND voucher_id = $2::uuid' +
        ' ORDER BY debit DESC',
      [company.tenantId, statementId],
    );
    expect(legs).toHaveLength(2);
    expect(legs.find((leg) => leg.debit !== '0.000')?.debit).toBe('10.000');
    expect(legs.find((leg) => leg.credit !== '0.000')?.credit).toBe('10.000');

    await company.pool.end();
  });

  it('a second month of the same stream waits on the lock of the stream', async () => {
    const company = await seedCompany();
    mockPool = company.pool;

    const first = await openTenant(company.pool, company.tenantId);
    const second = await openTenant(company.pool, company.tenantId);

    let secondRun: Promise<void> | null = null;
    try {
      await lockStatementStream(first.db, {
        tenantId: company.tenantId,
        userId: company.stylistId,
        currency: 'KWD',
        periodStart: '2026-11-01',
      });

      let secondDone = false;
      secondRun = lockStatementStream(second.db, {
        tenantId: company.tenantId,
        userId: company.stylistId,
        currency: 'KWD',
        periodStart: '2026-12-01',
      }).then(() => {
        secondDone = true;
      });

      // The lock of a stream belongs to the company, the employee and the
      // currency: another month of the same stream waits for it.
      await settle(400);
      expect(secondDone).toBe(false);
      expect(await waitingLocks(company.pool, second.pid)).toBeGreaterThan(0);

      await first.client.query('COMMIT');
      await secondRun;
      await second.client.query('ROLLBACK');
    } finally {
      // The first session rolls back first: it holds the lock the second one
      // waits for, so nothing can wait forever.
      await first.client.query('ROLLBACK').catch(() => undefined);
      if (secondRun) await Promise.allSettled([secondRun]);
      await second.client.query('ROLLBACK').catch(() => undefined);
      first.client.release();
      second.client.release();
    }
  });

  describe('public bank payment POST versus fiscal close PUT', () => {
    type Operation = 'close' | 'pay';
    type Identity = { pid: number; xid: string };
    type Writer = {
      op: Operation;
      begin?: Identity;
      end?: Identity;
      outcome?: string;
      lock?: Identity & { id: string; closed: boolean; role: string; tenant: string; sql: string };
      mutation?: Identity;
      legs: string[];
    };
    const originalRole = process.env.DATABASE_APP_ROLE;
    const originalProcessor = globalThis.__broadcastProcessor;
    const authWithCompany = jest.fn();
    const resolveUserIdRequired = jest.fn();
    const logError = jest.fn();
    const audits: Promise<void>[] = [];
    const sent: string[] = [];
    const sqlErrors: string[] = [];
    const locks = {
      close: /from "fiscal_years"[\s\S]*for update\b/i,
      pay: /from fiscal_years[\s\S]*for share\b/i,
    };

    beforeAll(() => {
      process.env.DATABASE_APP_ROLE = 'app_user';
      jest.doMock('@/lib/auth', () => ({ auth: jest.fn(), resolveUserId: jest.fn(), authWithCompany, resolveUserIdRequired }));
      jest.doMock('@/lib/ai/error-logger', () => ({ logError }));
      jest.doMock('@/lib/utils/activity-log', () => {
        const actual = jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log');
        return { ...actual, logActivity: (args: Parameters<typeof actual.logActivity>[0]) => {
          const task = actual.logActivity(args);
          audits.push(task);
          return task;
        } };
      });
    });
    beforeEach(() => {
      logError.mockClear();
      sent.length = sqlErrors.length = 0;
      globalThis.__broadcastProcessor = m => { sent.push(`${m.tenantId}:${m.entityType}:${m.action}:${m.id}`); };
    });
    afterAll(() => {
      globalThis.__broadcastProcessor = originalProcessor;
      if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE;
      else process.env.DATABASE_APP_ROLE = originalRole;
      jest.dontMock('@/lib/auth');
      jest.dontMock('@/lib/ai/error-logger');
      jest.dontMock('@/lib/utils/activity-log');
    });

    async function drain() {
      await new Promise<void>(resolve => setImmediate(resolve));
      await Promise.all(audits.splice(0));
    }

    async function approveSeven(company: SeededCompany) {
      await postEarning(company, '70.000');

      const prepared = await openTenant(company.pool, company.tenantId);
      let statementId = '';
      try {
        const result = await prepareSalonStatement(prepared.db, {
          tenantId: company.tenantId,
          actorId: company.managerId,
          userId: company.stylistId,
          month: '2026-11',
          currency: 'KWD',
        });
        if (result.kind !== 'statement') {
          throw new Error('The fixture could not prepare a statement: ' + result.kind);
        }
        statementId = result.body.id;
        await prepared.client.query('COMMIT');
      } catch (error) {
        await prepared.client.query('ROLLBACK');
        throw error;
      } finally {
        prepared.client.release();
      }

      const reviewed = await openTenant(company.pool, company.tenantId);
      try {
        const detail = await readSalonStatement(reviewed.db, company.tenantId, statementId, {
          page: 1,
          pageSize: 25,
        });
        if (!detail) throw new Error('The prepared statement could not be read');
        const approval = await approveSalonStatement(reviewed.db, {
          tenantId: company.tenantId,
          actorId: company.managerId,
          statementId,
          reviewDigest: detail.reviewDigest,
        });
        if (approval.kind !== 'approved') {
          throw new Error('The fixture could not approve the statement: ' + approval.kind);
        }
        await reviewed.client.query('COMMIT');
      } catch (error) {
        await reviewed.client.query('ROLLBACK');
        throw error;
      } finally {
        reviewed.client.release();
      }

      return statementId;
    }

    function observe(writer: Writer, hold?: () => Promise<void>) {
      return (client: pg.PoolClient) => {
        const query = client.query;
        const raw = query.bind(client) as (q: string | pg.QueryConfig, values?: unknown[]) => Promise<pg.QueryResult>;
        const identity = async (): Promise<Identity> => (await raw(
          'SELECT pg_backend_pid() AS pid, pg_current_xact_id()::text AS xid',
        )).rows[0];
        client.query = (async (q: string | pg.QueryConfig, values?: unknown[]) => {
          const text = (typeof q === 'string' ? q : q.text).trim();
          const boundary = /^(commit|rollback)$/i.exec(text)?.[1]?.toLowerCase();
          if (boundary === 'commit') await hold?.();
          if (boundary && !sqlErrors.length) writer.end = await identity();
          const result = await raw(q, values).catch(error => {
            sqlErrors.push(error.code);
            throw error;
          });
          if (/^begin\b/i.test(text)) writer.begin = await identity();
          if (boundary) {
            writer.outcome = boundary;
            client.query = query;
          }
          const row = result.rows[0];
          const field = (key: string) => Array.isArray(row)
            ? row[result.fields.findIndex(col => col.name === key)] : row?.[key];
          if (!writer.lock && locks[writer.op].test(text)) {
            const ctx = (await raw("SELECT current_user AS role, current_setting('app.tenant_id') AS tenant")).rows[0];
            writer.lock = { ...await identity(), id: field('id'), closed: field('is_closed'),
              role: ctx.role, tenant: ctx.tenant, sql: text };
          }
          if (/^insert into gl_entries\b/i.test(text)) writer.legs.push(field('id'));
          const update = writer.op === 'close' ? /^update "fiscal_years"/i : /^update commission_payouts\b/i;
          if (update.test(text) && result.rowCount === 1) writer.mutation = await identity();
          return result;
        }) as unknown as pg.PoolClient['query'];
      };
    }

    it.each([
      { holder: 'pay', end: 'commit', paid: true, closed: true },
      { holder: 'close', end: 'commit', paid: false, closed: true },
      { holder: 'close', end: 'rollback', paid: true, closed: false },
      { holder: 'pay', end: 'rollback', paid: false, closed: true },
    ] as const)('LIVE-CLOSE $holder first ($end): 7.000 KWD, exact locks, ledger and effects', async scenario => {
      const { holder, end, paid, closed } = scenario;
      const { NextRequest } = await import('next/server');
      const { PUT: closeFiscalYear } = await import('@/app/api/accounting/fiscal-years/[id]/route');
      const { POST: settleStatement } = await import('@/app/api/salon-statements/[id]/pay/route');
      const company = await seedCompany();
      const { pool, tenantId, payerId, stylistId, branchId } = company;
      mockPool = pool;
      expect((await pool.query('SHOW server_version_num')).rows[0].server_version_num).toBe('180007');
      await enablePosting(company);
      const [mapping] = await privileged<{ year: string; cost: string; bank: string }>(pool, `
        SELECT s.current_fiscal_year_id AS year, s.default_cogs_account_id AS cost, m.default_account_id AS bank
          FROM accounting_settings s JOIN modes_of_payment m ON m.tenant_id = s.tenant_id
         WHERE s.tenant_id = $1 AND m.method_key = 'bank_transfer' AND m.is_enabled AND s.auto_post_sales
      `, [tenantId]);
      const { year: fiscalYearId, cost: costId, bank: bankId } = mapping;
      const fallbackBankId = randomUUID(), expenseId = randomUUID(), salaryId = randomUUID();
      await privileged(pool, `
        INSERT INTO chart_of_accounts
          (id, tenant_id, name, account_number, root_type, account_type, is_group, currency, balance, is_active)
        VALUES ($2, $1, 'Default bank', '1103', 'asset', 'bank', false, 'KWD', '0.000', true),
               ($3, $1, 'General expense', '5102', 'expense', 'expense_account', false, 'KWD', '0.000', true),
               ($4, $1, 'Salary expense', '5103', 'expense', 'expense_account', false, 'KWD', '0.000', true)
      `, [tenantId, fallbackBankId, expenseId, salaryId]);
      await privileged(pool, `
        UPDATE accounting_settings SET default_bank_account_id = $2, default_expense_account_id = $3,
          default_salary_expense_account_id = $4 WHERE tenant_id = $1
      `, [tenantId, fallbackBankId, expenseId, salaryId]);
      const statementId = await approveSeven(company);
      const paymentReference = 'LIVE-FISCAL-' + statementId;
      const user: import('@/lib/auth').CompanySession['user'] = {
        id: payerId, accountId: null, email: 'payer@interleave.test', name: 'Payer',
        role: 'accounts_manager', tenantId, tenantSlug: 'salon-interleave-' + tenantId.slice(0, 8),
        tenantName: 'Salon interleave', businessType: 'salon', aiEnabled: false,
        isSuperAdmin: false, isOwner: false, mode: 'company',
      };
      authWithCompany.mockImplementation(async () => ({ user: { ...user } }));
      resolveUserIdRequired.mockResolvedValue(payerId);
      async function run(op: Operation) {
        const close = op === 'close';
        const id = close ? fiscalYearId : statementId;
        const path = close ? `accounting/fiscal-years/${id}` : `salon-statements/${id}/pay`;
        const request = new NextRequest(`http://localhost/api/${path}`, {
          method: close ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(close ? { isClosed: true } : { paymentMethod: 'bank_transfer', paymentReference }),
        });
        const response = await (close ? closeFiscalYear : settleStatement)(request, { params: Promise.resolve({ id }) });
        return { status: response.status, body: await response.json() as Record<string, unknown> };
      }

      async function snapshot() {
        const read = (sql: string) => privileged(pool, sql, [tenantId]);
        const year = await read(`SELECT id, tenant_id, is_closed, closed_by, start_date::text, end_date::text,
          to_char(closed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS closed_at FROM fiscal_years WHERE tenant_id=$1`);
        const header = await read(`SELECT id, tenant_id, payout_no, user_id, currency, status, disposition, total_amount::text,
          paid_by, payment_method, payment_reference, settled_amount::text, auto_posted, posting_note,
          to_char(paid_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS paid_at FROM commission_payouts WHERE tenant_id=$1`);
        const members = await read(`SELECT l.tenant_id, l.payout_id, l.event_id, l.carry_from_id, l.claimed, e.branch_id,
          e.event_sale_id, e.event_line_id, e.user_id, e.kind, e.currency, e.commission_amount::text
          FROM salon_statement_lines l LEFT JOIN salon_commission_entries e ON e.tenant_id=l.tenant_id AND e.id=l.event_id
          WHERE l.tenant_id=$1`);
        const allocations = await read('SELECT * FROM salon_payroll_allocations WHERE tenant_id=$1');
        const legs = await read(`SELECT id, tenant_id, voucher_type, voucher_id, voucher_number, fiscal_year_id, account_id,
          posting_date::text, debit::text, credit::text, against_voucher_id, party_id FROM gl_entries
          WHERE tenant_id=$1 ORDER BY debit DESC, id`);
        const balances = Object.fromEntries((await read('SELECT id, balance::text FROM chart_of_accounts WHERE tenant_id=$1'))
          .map(row => [String(row.id), row.balance]));
        const audit = await read('SELECT id, entity_type, action, entity_id FROM activity_logs WHERE tenant_id=$1 ORDER BY id');
        return { year, header, members, allocations, legs, balances, audit, events: [...sent] };
      }
      const zero = Object.fromEntries([costId, bankId, fallbackBankId, expenseId, salaryId].map(id => [id, '0.000']));
      await drain();
      const before = await snapshot();
      expect(before).toMatchObject({
        year: [{ id: fiscalYearId, tenant_id: tenantId, is_closed: false, closed_by: null, closed_at: null,
          start_date: '2020-01-01', end_date: '2035-12-31' }],
        header: [{ id: statementId, tenant_id: tenantId, payout_no: expect.any(String), user_id: stylistId,
          currency: 'KWD', status: 'approved', disposition: 'payable', total_amount: '7.000', paid_by: null,
          payment_method: null, payment_reference: null, settled_amount: null, paid_at: null }],
        members: [{ tenant_id: tenantId, payout_id: statementId, event_id: expect.any(String), carry_from_id: null,
          claimed: true, branch_id: branchId, event_sale_id: expect.any(String), event_line_id: expect.any(String),
          user_id: stylistId, kind: 'earn', currency: 'KWD', commission_amount: '7.000' }],
        allocations: [], legs: [], audit: [], events: [],
      });
      expect(before.balances).toEqual(zero);

      const leader: Writer = { op: holder, legs: [] };
      const follower: Writer = { op: holder === 'pay' ? 'close' : 'pay', legs: [] };
      const payer = holder === 'pay' ? leader : follower;
      const abort = new Error('LIVE-CLOSE forced pre-COMMIT rollback');
      const gate = Promise.withResolvers<void>();
      let held = false;
      const firstHook = observe(leader, async () => {
        held = true;
        await gate.promise;
        if (end === 'rollback') throw abort;
      });
      const secondHook = observe(follower);
      pool.once('acquire', firstHook);
      const first = run(holder);
      let second: ReturnType<typeof run> | undefined;
      let blocked: Record<string, unknown>[] = [];
      let pending: Awaited<ReturnType<typeof snapshot>> | undefined;
      try {
        await Promise.race([waitFor(() => held), first.then(result => {
          throw new Error('Missing leader barrier: ' + JSON.stringify(result));
        })]);
        await expect(pool.query('SELECT id FROM fiscal_years WHERE tenant_id=$1 AND id=$2 FOR UPDATE NOWAIT',
          [tenantId, fiscalYearId])).rejects.toMatchObject({ code: '55P03' });
        pool.once('acquire', secondHook);
        second = run(follower.op);
        await waitFor(async () => {
          if (!follower.begin) return false;
          blocked = await privileged(pool, `
            SELECT h.pid AS holder, h.backend_xid::text AS holder_xid, h.state AS holder_state,
                   w.pid AS waiter, w.backend_xid::text AS waiter_xid, w.state AS waiter_state,
                   w.wait_event_type, w.wait_event, pg_blocking_pids(w.pid) AS blockers, w.query AS statement,
                   l.transactionid::text AS waited_xid, l.mode AS wait_mode, g.mode AS grant_mode
              FROM pg_stat_activity h JOIN pg_stat_activity w ON h.datname=w.datname
              JOIN pg_locks l ON l.pid=w.pid AND l.locktype='transactionid' AND NOT l.granted
              JOIN pg_locks g ON g.pid=h.pid AND g.locktype='transactionid' AND g.granted AND g.transactionid=l.transactionid
             WHERE h.datname=current_database() AND h.pid=$1 AND w.pid=$2
          `, [leader.begin?.pid, follower.begin.pid]);
          return blocked.length > 0;
        });
        await drain();
        pending = await snapshot();
      } finally {
        pool.removeListener('acquire', firstHook);
        pool.removeListener('acquire', secondHook);
        gate.resolve();
        await Promise.allSettled([first, second]);
        await drain();
      }
      if (!second) throw new Error('Missing fiscal waiter');
      const payment = await (holder === 'pay' ? first : second);
      const closure = await (holder === 'close' ? first : second);
      const after = await snapshot();
      const transactions = await privileged(pool, `SELECT pid FROM pg_stat_activity
        WHERE datname=current_database() AND pid<>pg_backend_pid() AND xact_start IS NOT NULL`);
      const borrowed = pool.totalCount - pool.idleCount;
      console.log('LIVE-CLOSE', JSON.stringify({ holder, end, leader, follower, blocked, before, pending,
        payment, closure, after, transactions, borrowed, sqlErrors }));
      expect(sqlErrors).not.toContain('40P01');
      expect(sqlErrors).toEqual([]);
      expect(transactions).toEqual([]);
      expect(borrowed).toBe(0);
      expect(pending).toEqual(before);
      const refused = holder === 'close' && end === 'commit';
      for (const writer of [leader, follower]) {
        expect(writer.begin).toEqual({ pid: expect.any(Number), xid: expect.stringMatching(/^\d+$/) });
        expect(writer.end).toEqual(writer.begin);
        expect(writer.lock).toEqual({ ...writer.begin, id: fiscalYearId, closed: writer === payer && refused,
          role: 'app_user', tenant: tenantId, sql: expect.stringMatching(locks[writer.op]) });
        expect(writer.mutation).toEqual(writer === payer && refused ? undefined : writer.begin);
        expect(writer.legs).toHaveLength(writer === payer && !refused ? 2 : 0);
      }
      expect(leader.begin!.pid).not.toBe(follower.begin!.pid);
      expect(leader.begin!.xid).not.toBe(follower.begin!.xid);
      expect(leader.outcome).toBe(end);
      expect(follower.outcome).toBe(refused ? 'rollback' : 'commit');
      expect(blocked).toEqual([{
        holder: leader.begin!.pid, holder_xid: leader.begin!.xid, holder_state: 'idle in transaction',
        waiter: follower.begin!.pid, waiter_xid: follower.begin!.xid, waiter_state: 'active',
        wait_event_type: 'Lock', wait_event: 'transactionid', blockers: [leader.begin!.pid],
        statement: expect.stringMatching(locks[follower.op]), waited_xid: expect.stringMatching(/^\d+$/),
        wait_mode: 'ShareLock', grant_mode: 'ExclusiveLock',
      }]);
      expect(String(blocked[0].statement).trim()).toBe(follower.lock!.sql);
      const source = holder === 'close' ? 'api/accounting/fiscal-years/[id]' : 'api/salon-statements/[id]/pay';
      expect(logError.mock.calls).toEqual(end === 'rollback' ? [[source, expect.objectContaining({
        message: expect.stringMatching(/^Failed query: commit\b/i), cause: abort,
      })]] : []);
      if (end === 'rollback') expect(logError.mock.calls[0][1].cause).toBe(abort);
      if (closed) {
        expect(closure).toMatchObject({ status: 200, body: {
          id: fiscalYearId, tenantId, isClosed: true, closedBy: payerId, closedAt: expect.any(String),
        } });
      } else {
        expect(closure).toEqual({ status: 500, body: { error: 'Failed to update fiscal year' } });
      }
      if (paid) {
        expect(payment).toEqual({ status: 200, body: {
          id: statementId, status: 'PAID', currency: 'KWD', due: '7.000', settled: '7.000', difference: '0.000',
          paymentMethod: 'bank_transfer', paymentReference, paidBy: payerId, paidAt: expect.any(String),
          autoPosted: true, postingNote: null, voucher: { type: 'commission_payout', id: statementId },
        } });
      } else if (refused) {
        expect(payment).toEqual({ status: 409, body: {
          code: 'ACCOUNTING_PERIOD_CLOSED', error: 'The payment date is outside the open financial period of the company.',
        } });
      } else {
        expect(payment).toEqual({ status: 500, body: {
          code: 'SETTLEMENT_FAILED', error: 'The settlement could not be completed.',
        } });
      }
      expect(after.year).toEqual(closed ? [{ ...before.year[0], is_closed: true,
        closed_by: payerId, closed_at: closure.body.closedAt }] : before.year);
      expect(after.header).toEqual(paid ? [{ ...before.header[0], status: 'paid', paid_by: payerId,
        payment_method: 'bank_transfer', payment_reference: paymentReference, paid_at: payment.body.paidAt,
        settled_amount: '7.000', auto_posted: true, posting_note: null }] : before.header);
      const voucher = { tenant_id: tenantId, voucher_id: statementId, voucher_type: 'commission_payout',
        voucher_number: before.header[0].payout_no, fiscal_year_id: fiscalYearId, against_voucher_id: null,
        party_id: null, posting_date: String(payment.body.paidAt).slice(0, 10) };
      expect(after.legs).toEqual(paid ? [
        { ...voucher, id: payer.legs[0], account_id: costId, debit: '7.000', credit: '0.000' },
        { ...voucher, id: payer.legs[1], account_id: bankId, debit: '0.000', credit: '7.000' },
      ] : []);
      expect(after.balances).toEqual(paid ? { ...zero, [costId]: '7.000', [bankId]: '-7.000' } : zero);
      expect(after.members).toEqual(before.members);
      expect(after.allocations).toEqual([]);
      const expected = closed ? [`${tenantId}:fiscal-year:updated:${fiscalYearId}`] : [];
      if (paid) expected.push(`${tenantId}:commission-payout:updated:${statementId}`, `${tenantId}:gl-entry:created:${statementId}`);
      expect([...after.events].sort()).toEqual(expected.sort());
      expect(after.audit.map(a => `${a.entity_type}:${a.action}:${a.entity_id}`).sort()).toEqual(expected.map(event => {
        const [, entity, action, id] = event.split(':');
        return `${entity.replaceAll('-', '_')}:${action.slice(0, -1)}:${id}`;
      }).sort());
    });
  });

  describe('two public bank payments for one approved payout', () => {
    type Identity = { pid: number; xid: string };
    type Writer = {
      actor: string;
      email: string;
      key: string;
      reference: string;
      begin?: Identity;
      end?: Identity;
      outcome?: string;
      lock?: Identity & { id: string; status: string; amount: string; role: string; tenant: string; sql: string };
      mutation?: Identity & { id: string; paid_by: string; payment_reference: string; settled_amount: string };
      legs: string[];
    };
    const originalRole = process.env.DATABASE_APP_ROLE;
    const originalProcessor = globalThis.__broadcastProcessor;
    const authWithCompany = jest.fn();
    const resolveUserIdRequired = jest.fn();
    const logError = jest.fn();
    const audits: Promise<void>[] = [];
    const sent: string[] = [];
    const sqlErrors: string[] = [];
    const payoutLock = /from commission_payouts\s+where[\s\S]*for update\b/i;
    const eventPhases: string[] = [];
    let committed: Writer | undefined;

    beforeAll(() => {
      process.env.DATABASE_APP_ROLE = 'app_user';
      jest.doMock('@/lib/auth', () => ({ auth: jest.fn(), resolveUserId: jest.fn(), authWithCompany, resolveUserIdRequired }));
      jest.doMock('@/lib/ai/error-logger', () => ({ logError }));
      jest.doMock('@/lib/utils/activity-log', () => {
        const actual = jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log');
        return { ...actual, logActivity: (args: Parameters<typeof actual.logActivity>[0]) => {
          const task = actual.logActivity(args);
          audits.push(task);
          return task;
        } };
      });
    });
    beforeEach(() => {
      logError.mockClear();
      sent.length = sqlErrors.length = 0;
      eventPhases.length = 0;
      committed = undefined;
      globalThis.__broadcastProcessor = m => {
        eventPhases.push(committed?.outcome ?? 'before commit');
        sent.push(`${m.tenantId}:${m.entityType}:${m.action}:${m.id}`);
      };
    });
    afterAll(() => {
      globalThis.__broadcastProcessor = originalProcessor;
      if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE;
      else process.env.DATABASE_APP_ROLE = originalRole;
      jest.dontMock('@/lib/auth');
      jest.dontMock('@/lib/ai/error-logger');
      jest.dontMock('@/lib/utils/activity-log');
    });

    async function drain() {
      await new Promise<void>(resolve => setImmediate(resolve));
      await Promise.all(audits.splice(0));
    }

    async function approveSeven(company: SeededCompany) {
      await postEarning(company, '70.000');

      const prepared = await openTenant(company.pool, company.tenantId);
      let statementId = '';
      try {
        const result = await prepareSalonStatement(prepared.db, {
          tenantId: company.tenantId,
          actorId: company.managerId,
          userId: company.stylistId,
          month: '2026-11',
          currency: 'KWD',
        });
        if (result.kind !== 'statement') {
          throw new Error('The fixture could not prepare a statement: ' + result.kind);
        }
        statementId = result.body.id;
        await prepared.client.query('COMMIT');
      } catch (error) {
        await prepared.client.query('ROLLBACK');
        throw error;
      } finally {
        prepared.client.release();
      }

      const reviewed = await openTenant(company.pool, company.tenantId);
      try {
        const detail = await readSalonStatement(reviewed.db, company.tenantId, statementId, {
          page: 1,
          pageSize: 25,
        });
        if (!detail) throw new Error('The prepared statement could not be read');
        const approval = await approveSalonStatement(reviewed.db, {
          tenantId: company.tenantId,
          actorId: company.managerId,
          statementId,
          reviewDigest: detail.reviewDigest,
        });
        if (approval.kind !== 'approved') {
          throw new Error('The fixture could not approve the statement: ' + approval.kind);
        }
        await reviewed.client.query('COMMIT');
      } catch (error) {
        await reviewed.client.query('ROLLBACK');
        throw error;
      } finally {
        reviewed.client.release();
      }

      return statementId;
    }

    function observe(writer: Writer, hold?: () => Promise<void>) {
      return (client: pg.PoolClient) => {
        const query = client.query;
        const raw = query.bind(client) as (q: string | pg.QueryConfig, values?: unknown[]) => Promise<pg.QueryResult>;
        const identity = async (): Promise<Identity> => (await raw(
          'SELECT pg_backend_pid() AS pid, pg_current_xact_id()::text AS xid',
        )).rows[0];
        client.query = (async (q: string | pg.QueryConfig, values?: unknown[]) => {
          const text = (typeof q === 'string' ? q : q.text).trim();
          const boundary = /^(commit|rollback)$/i.exec(text)?.[1]?.toLowerCase();
          if (boundary === 'commit') await hold?.();
          if (boundary && !sqlErrors.length) writer.end = await identity();
          const result = await raw(q, values).catch(error => {
            sqlErrors.push(error.code);
            throw error;
          });
          if (/^begin\b/i.test(text)) writer.begin = await identity();
          if (boundary) {
            writer.outcome = boundary;
            client.query = query;
          }
          const row = result.rows[0];
          const field = (key: string) => Array.isArray(row)
            ? row[result.fields.findIndex(col => col.name === key)] : row?.[key];
          if (!writer.lock && payoutLock.test(text)) {
            const ctx = (await raw("SELECT current_user AS role, current_setting('app.tenant_id') AS tenant")).rows[0];
            writer.lock = { ...await identity(), id: field('id'), status: field('status'), amount: field('total_amount'),
              role: ctx.role, tenant: ctx.tenant, sql: text };
          }
          if (/^insert into gl_entries\b/i.test(text)) writer.legs.push(field('id'));
          if (/^update commission_payouts\b/i.test(text) && result.rowCount === 1) {
            const staged = await raw(`SELECT id, paid_by, payment_reference, settled_amount::text
              FROM commission_payouts WHERE id = $1 AND tenant_id = $2 AND status = 'paid'`,
            [writer.lock?.id, writer.lock?.tenant]);
            writer.mutation = { ...await identity(), ...staged.rows[0] };
          }
          return result;
        }) as unknown as pg.PoolClient['query'];
      };
    }

    it.each([
      { firstPayer: 'A', waitingPayer: 'B' },
      { firstPayer: 'B', waitingPayer: 'A' },
    ] as const)('LIVE-DUALBANK $firstPayer rolls back, $waitingPayer alone settles 7.000 KWD and replays once', async scenario => {
      const { NextRequest } = await import('next/server');
      const { POST: settleStatement } = await import('@/app/api/salon-statements/[id]/pay/route');
      const company = await seedCompany();
      const { pool, tenantId, payerId, stylistId, branchId } = company;
      mockPool = pool;
      expect((await pool.query('SHOW server_version_num')).rows[0].server_version_num).toBe('180007');
      await enablePosting(company);
      const [mapping] = await privileged<{ year: string; cost: string; bank: string }>(pool, `
        SELECT s.current_fiscal_year_id AS year, s.default_cogs_account_id AS cost, m.default_account_id AS bank
          FROM accounting_settings s JOIN modes_of_payment m ON m.tenant_id = s.tenant_id
         WHERE s.tenant_id = $1 AND m.method_key = 'bank_transfer' AND m.is_enabled AND s.auto_post_sales
      `, [tenantId]);
      const { year: fiscalYearId, cost: costId, bank: bankId } = mapping;
      const fallbackBankId = randomUUID(), expenseId = randomUUID(), salaryId = randomUUID();
      await privileged(pool, `
        INSERT INTO chart_of_accounts
          (id, tenant_id, name, account_number, root_type, account_type, is_group, currency, balance, is_active)
        VALUES ($2, $1, 'Default bank', '1103', 'asset', 'bank', false, 'KWD', '0.000', true),
               ($3, $1, 'General expense', '5102', 'expense', 'expense_account', false, 'KWD', '0.000', true),
               ($4, $1, 'Salary expense', '5103', 'expense', 'expense_account', false, 'KWD', '0.000', true)
      `, [tenantId, fallbackBankId, expenseId, salaryId]);
      await privileged(pool, `
        UPDATE accounting_settings SET default_bank_account_id = $2, default_expense_account_id = $3,
          default_salary_expense_account_id = $4 WHERE tenant_id = $1
      `, [tenantId, fallbackBankId, expenseId, salaryId]);
      const statementId = await approveSeven(company);
      const otherPayerId = randomUUID();
      await privileged(pool, `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
        VALUES ($1, $2, 'other-payer@interleave.test', 'x', 'Second payer', 'accounts_manager', 'company', true)`,
      [otherPayerId, tenantId]);
      const writers: Record<'A' | 'B', Writer> = {
        A: { actor: payerId, email: 'payer@interleave.test', key: randomUUID(), reference: 'BANK-A-' + statementId, legs: [] },
        B: { actor: otherPayerId, email: 'other-payer@interleave.test', key: randomUUID(), reference: 'BANK-B-' + statementId, legs: [] },
      };
      const leader = writers[scenario.firstPayer];
      const follower = writers[scenario.waitingPayer];
      committed = follower;
      expect(leader.actor).not.toBe(follower.actor);
      expect(leader.key).not.toBe(follower.key);
      expect(leader.reference).not.toBe(follower.reference);

      async function run(writer: Writer) {
        const user: import('@/lib/auth').CompanySession['user'] = {
          id: writer.actor, accountId: null, email: writer.email, name: 'Payer',
          role: 'accounts_manager', tenantId, tenantSlug: 'salon-interleave-' + tenantId.slice(0, 8),
          tenantName: 'Salon interleave', businessType: 'salon', aiEnabled: false,
          isSuperAdmin: false, isOwner: false, mode: 'company',
        };
        authWithCompany.mockResolvedValueOnce({ user });
        resolveUserIdRequired.mockResolvedValueOnce(writer.actor);
        const request = new NextRequest(`http://localhost/api/salon-statements/${statementId}/pay`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': writer.key },
          body: JSON.stringify({ paymentMethod: 'bank_transfer', paymentReference: writer.reference }),
        });
        const response = await settleStatement(request, { params: Promise.resolve({ id: statementId }) });
        return { status: response.status, replay: response.headers.get('Idempotent-Replay'),
          body: await response.json() as Record<string, unknown> };
      }

      async function snapshot() {
        const read = (sql: string) => privileged(pool, sql, [tenantId]);
        const year = await read(`SELECT id, tenant_id, is_closed, closed_by, start_date::text, end_date::text,
          to_char(closed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS closed_at FROM fiscal_years WHERE tenant_id=$1`);
        const header = await read(`SELECT id, tenant_id, payout_no, user_id, currency, status, disposition, total_amount::text,
          paid_by, payment_method, payment_reference, settled_amount::text, auto_posted, posting_note,
          to_char(paid_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS paid_at FROM commission_payouts WHERE tenant_id=$1`);
        const members = await read(`SELECT l.tenant_id, l.payout_id, l.event_id, l.carry_from_id, l.claimed, e.branch_id,
          e.event_sale_id, e.event_line_id, e.user_id, e.kind, e.currency, e.commission_amount::text
          FROM salon_statement_lines l LEFT JOIN salon_commission_entries e ON e.tenant_id=l.tenant_id AND e.id=l.event_id
          WHERE l.tenant_id=$1`);
        const allocations = await read('SELECT * FROM salon_payroll_allocations WHERE tenant_id=$1');
        const legs = await read(`SELECT id, tenant_id, voucher_type, voucher_id, voucher_number, fiscal_year_id, account_id,
          posting_date::text, debit::text, credit::text, against_voucher_id, party_id FROM gl_entries
          WHERE tenant_id=$1 ORDER BY debit DESC, id`);
        const balances = Object.fromEntries((await read('SELECT id, balance::text FROM chart_of_accounts WHERE tenant_id=$1'))
          .map(row => [String(row.id), row.balance]));
        const audit = await read('SELECT id, entity_type, action, entity_id FROM activity_logs WHERE tenant_id=$1 ORDER BY id');
        const keys = await read(`SELECT tenant_id, scope, key, user_id, route_resources, resource_id, status,
          response_status, response_body FROM idempotency_keys WHERE tenant_id=$1 ORDER BY key`);
        return { year, header, members, allocations, legs, balances, keys, audit, events: [...sent], phases: [...eventPhases] };
      }
      const zero = Object.fromEntries([costId, bankId, fallbackBankId, expenseId, salaryId].map(id => [id, '0.000']));
      await drain();
      const before = await snapshot();
      expect(before).toMatchObject({
        year: [{ id: fiscalYearId, tenant_id: tenantId, is_closed: false, closed_by: null, closed_at: null,
          start_date: '2020-01-01', end_date: '2035-12-31' }],
        header: [{ id: statementId, tenant_id: tenantId, payout_no: expect.any(String), user_id: stylistId,
          currency: 'KWD', status: 'approved', disposition: 'payable', total_amount: '7.000', paid_by: null,
          payment_method: null, payment_reference: null, settled_amount: null, paid_at: null }],
        members: [{ tenant_id: tenantId, payout_id: statementId, event_id: expect.any(String), carry_from_id: null,
          claimed: true, branch_id: branchId, event_sale_id: expect.any(String), event_line_id: expect.any(String),
          user_id: stylistId, kind: 'earn', currency: 'KWD', commission_amount: '7.000' }],
        allocations: [], legs: [], audit: [], events: [],
        keys: [], phases: [],
      });
      expect(before.balances).toEqual(zero);

      const abort = new Error('LIVE-DUALBANK first payment aborted at COMMIT');
      const gate = Promise.withResolvers<void>();
      let held = false;
      const firstHook = observe(leader, async () => {
        held = true;
        await gate.promise;
        throw abort;
      });
      const secondHook = observe(follower);
      pool.once('acquire', firstHook);
      const first = run(leader);
      let second: ReturnType<typeof run> | undefined;
      let blocked: Record<string, unknown>[] = [];
      let pending: Awaited<ReturnType<typeof snapshot>> | undefined;
      try {
        await Promise.race([waitFor(() => held), first.then(result => {
          throw new Error('Missing leader barrier: ' + JSON.stringify(result));
        })]);
        await expect(pool.query(`SELECT id FROM commission_payouts WHERE tenant_id=$1 AND id=$2
          AND origin='salon' FOR UPDATE NOWAIT`, [tenantId, statementId])).rejects.toMatchObject({ code: '55P03' });
        pool.once('acquire', secondHook);
        second = run(follower);
        await waitFor(async () => {
          if (!follower.begin) return false;
          blocked = await privileged(pool, `
            SELECT h.pid AS holder, h.backend_xid::text AS holder_xid, h.state AS holder_state,
                   w.pid AS waiter, w.backend_xid::text AS waiter_xid, w.state AS waiter_state,
                   w.wait_event_type, w.wait_event, pg_blocking_pids(w.pid) AS blockers, w.query AS statement,
                   l.transactionid::text AS waited_xid, l.mode AS wait_mode, g.mode AS grant_mode
              FROM pg_stat_activity h JOIN pg_stat_activity w ON h.datname=w.datname
              JOIN pg_locks l ON l.pid=w.pid AND l.locktype='transactionid' AND NOT l.granted
              JOIN pg_locks g ON g.pid=h.pid AND g.locktype='transactionid' AND g.granted AND g.transactionid=l.transactionid
             WHERE h.datname=current_database() AND h.pid=$1 AND w.pid=$2
          `, [leader.begin?.pid, follower.begin.pid]);
          return blocked.length > 0;
        });
        await drain();
        pending = await snapshot();
      } finally {
        pool.removeListener('acquire', firstHook);
        pool.removeListener('acquire', secondHook);
        gate.resolve();
        await Promise.allSettled([first, second]);
        await drain();
      }
      if (!second) throw new Error('Missing payment waiter');
      const failure = await first;
      const payment = await second;
      const after = await snapshot();
      console.log('LIVE-DUALBANK wait', JSON.stringify({ scenario, statementId, leader, follower, blocked,
        before, pending, failure, payment, after, sqlErrors }));
      expect(pending).toEqual(before);
      for (const writer of [leader, follower]) {
        expect(writer.begin).toEqual({ pid: expect.any(Number), xid: expect.stringMatching(/^\d+$/) });
        expect(writer.end).toEqual(writer.begin);
        expect(writer.lock).toEqual({ ...writer.begin, id: statementId, status: 'approved', amount: '7.000',
          role: 'app_user', tenant: tenantId, sql: expect.stringMatching(payoutLock) });
        expect(writer.mutation).toEqual({ ...writer.begin, id: statementId, paid_by: writer.actor,
          payment_reference: writer.reference, settled_amount: '7.000' });
        expect(writer.legs).toEqual([expect.any(String), expect.any(String)]);
      }
      expect(new Set([...leader.legs, ...follower.legs]).size).toBe(4);
      expect(leader.begin!.pid).not.toBe(follower.begin!.pid);
      expect(leader.begin!.xid).not.toBe(follower.begin!.xid);
      expect(leader.outcome).toBe('rollback');
      expect(follower.outcome).toBe('commit');
      expect(blocked).toEqual([{
        holder: leader.begin!.pid, holder_xid: leader.begin!.xid, holder_state: 'idle in transaction',
        waiter: follower.begin!.pid, waiter_xid: follower.begin!.xid, waiter_state: 'active',
        wait_event_type: 'Lock', wait_event: 'transactionid', blockers: [leader.begin!.pid],
        statement: expect.stringMatching(payoutLock), waited_xid: leader.begin!.xid,
        wait_mode: 'ShareLock', grant_mode: 'ExclusiveLock',
      }]);
      expect(String(blocked[0].statement).trim()).toBe(follower.lock!.sql);
      expect(logError.mock.calls).toEqual([['api/salon-statements/[id]/pay', expect.objectContaining({
        message: expect.stringMatching(/^Failed query: commit\b/i), cause: abort,
      })]]);
      expect(logError.mock.calls[0][1].cause).toBe(abort);
      expect(failure).toEqual({ status: 500, replay: null, body: {
        code: 'SETTLEMENT_FAILED', error: 'The settlement could not be completed.',
      } });
      expect(payment).toEqual({ status: 200, replay: null, body: {
        id: statementId, status: 'PAID', currency: 'KWD', due: '7.000', settled: '7.000', difference: '0.000',
        paymentMethod: 'bank_transfer', paymentReference: follower.reference, paidBy: follower.actor,
        paidAt: expect.any(String), autoPosted: true, postingNote: null, voucher: { type: 'commission_payout', id: statementId },
      } });
      expect(after.year).toEqual(before.year);
      expect(after.header).toEqual([{ ...before.header[0], status: 'paid', paid_by: follower.actor,
        payment_method: 'bank_transfer', payment_reference: follower.reference, paid_at: payment.body.paidAt,
        settled_amount: '7.000', auto_posted: true, posting_note: null }]);
      expect(after.keys).toEqual([{ tenant_id: tenantId, scope: 'salon-statement.pay', key: follower.key,
        user_id: follower.actor, route_resources: { id: statementId }, resource_id: statementId,
        status: 'done', response_status: 200, response_body: payment.body }]);
      const voucher = { tenant_id: tenantId, voucher_id: statementId, voucher_type: 'commission_payout',
        voucher_number: before.header[0].payout_no, fiscal_year_id: fiscalYearId, against_voucher_id: null,
        party_id: null, posting_date: String(payment.body.paidAt).slice(0, 10) };
      expect(after.legs).toEqual([
        { ...voucher, id: follower.legs[0], account_id: costId, debit: '7.000', credit: '0.000' },
        { ...voucher, id: follower.legs[1], account_id: bankId, debit: '0.000', credit: '7.000' },
      ]);
      expect(after.balances).toEqual({ ...zero, [costId]: '7.000', [bankId]: '-7.000' });
      expect(after.members).toEqual(before.members);
      expect(after.allocations).toEqual([]);
      expect(after.phases).toEqual(['commit', 'commit']);
      const expected = [`${tenantId}:commission-payout:updated:${statementId}`, `${tenantId}:gl-entry:created:${statementId}`];
      expect([...after.events].sort()).toEqual(expected.sort());
      expect(after.audit.map(a => `${a.entity_type}:${a.action}:${a.entity_id}`).sort()).toEqual(expected.map(event => {
        const [, entity, action, id] = event.split(':');
        return `${entity.replaceAll('-', '_')}:${action.slice(0, -1)}:${id}`;
      }).sort());

      const replay = await run(follower);
      await drain();
      const replayed = await snapshot();
      const transactions = await privileged(pool, `SELECT pid FROM pg_stat_activity
        WHERE datname=current_database() AND pid<>pg_backend_pid() AND xact_start IS NOT NULL`);
      const borrowed = pool.totalCount - pool.idleCount;
      console.log('LIVE-DUALBANK replay', JSON.stringify({ scenario, statementId, replay, replayed,
        transactions, borrowed, sqlErrors }));
      expect(replay).toEqual({ ...payment, replay: 'true' });
      expect(replayed).toEqual(after);
      expect(logError).toHaveBeenCalledTimes(1);
      expect(sqlErrors).not.toContain('40P01');
      expect(sqlErrors).toEqual([]);
      expect(transactions).toEqual([]);
      expect(borrowed).toBe(0);
    });
  });
});
