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
});
