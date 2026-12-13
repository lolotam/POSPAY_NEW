/** @jest-environment node */

/**
 * Station 4.6, P1-4: the locks of the settlement against the closing of the
 * fiscal year (specs/003-salon-commission-statement/plan.md section 5,
 * research.md R07 and R10).
 *
 * A settlement may not post into a fiscal year that an accountant closes
 * while the settlement runs. The settings row of the company is locked, but
 * the fiscal year and the accounts of the voucher are read with plain reads,
 * so a closing that commits between the check and the insert leaves a PAID
 * statement with a voucher outside the closing.
 *
 * The suite proves the locks themselves:
 *
 *   - the payment path locks the fiscal year row and the accounts of the
 *     voucher before it writes the first leg, and holds them until the commit;
 *   - the closing path takes the same lock on the same fiscal year row before
 *     it computes the closing entries, so the two paths serialize on one lock
 *     instead of racing on two;
 *   - a payment that starts after the closing of the year is refused.
 *
 * PGlite is one embedded session (research.md R10): a second connection on the
 * same instance is impossible, so the interleaving of two transactions cannot
 * be reproduced here. The suite therefore observes the locks from inside the
 * transaction that takes them. A trigger on gl_entries records, in pg_locks,
 * the row locks the transaction holds at the moment it writes a leg, and the
 * statements the pool records show the order of the locks. The physical wait
 * of two backends needs a real PostgreSQL server.
 *
 * Every test owns its database.
 */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createSalon46Fixture,
  SALON_46_IDS,
  type Salon46Fixture,
  type Salon46Session,
} from '@/lib/commissions/__tests__/salon-4-6-fixture'

const ids = SALON_46_IDS

jest.setTimeout(900_000)

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

/** Every statement the code under test sent to the database, in order. */
let recorded: string[] = []

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

type RouteHandler = (
  request: NextRequest,
  context?: { params: Promise<{ id: string }> },
) => Promise<Response>

let fixture: Salon46Fixture

/** Resolves one route of the repository; a route that does not exist fails the test that needs it. */
async function callRoute(
  specifier: string,
  handler: string,
  request: NextRequest,
  params?: { id: string },
): Promise<Response> {
  const routeModule = (await import(specifier)) as unknown as Record<string, unknown>
  const exported = routeModule[handler]
  if (typeof exported !== 'function') {
    throw new Error('The route ' + specifier + ' exports no ' + handler)
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
}

function postRequest(path: string, body: unknown): NextRequest {
  return new NextRequest('http://localhost' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function actAs(userId: string, tenantId: string): Promise<Salon46Session> {
  const session = await fixture.session(userId, tenantId)
  mockAuthWithCompany.mockResolvedValue(session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
  return session
}

const PAY_ROUTE = '@/app/api/salon-statements/[id]/pay/route'
const CLOSING_ROUTE = '@/app/api/accounting/period-closing/[id]/submit/route'

async function jsonOf<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T
}

const TRANSFER = { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-018' }

async function pay(id: string): Promise<Response> {
  return callRoute(
    PAY_ROUTE,
    'POST',
    postRequest('/api/salon-statements/' + id + '/pay', TRANSFER),
    { id },
  )
}

/** Submits the closing voucher of a fiscal year: the accountant closes the year. */
async function closeYear(id: string): Promise<Response> {
  return callRoute(
    CLOSING_ROUTE,
    'POST',
    postRequest('/api/accounting/period-closing/' + id + '/submit', {}),
    { id },
  )
}

const ACCOUNTING = {
  fiscalYear: '77777777-1111-4111-8111-111111114701',
  expense: '77777777-1111-4111-8111-111111114702',
  bank: '77777777-1111-4111-8111-111111114703',
  cash: '77777777-1111-4111-8111-111111114704',
  closing: '77777777-1111-4111-8111-111111114705',
}

/** A complete configuration a settlement may post into, in an open period. */
async function seedValidAccounting(): Promise<void> {
  await fixture.query(
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,' +
      ' is_group, currency, balance, is_active) VALUES' +
      " ($1, $4, 'Commission expense', '5101', 'expense', 'expense_account', false, 'KWD', '0.000', true)," +
      " ($2, $4, 'Bank account', '1102', 'asset', 'bank', false, 'KWD', '0.000', true)," +
      " ($3, $4, 'Cash account', '1101', 'asset', 'cash', false, 'KWD', '0.000', true)," +
      " ($5, $4, 'Retained earnings', '3201', 'equity', 'equity', false, 'KWD', '0.000', true)",
    [ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, ids.tenantA, ACCOUNTING.closing],
  )
  await fixture.query(
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      ' VALUES ($1, $2, $3, $4, $5, false)',
    [ACCOUNTING.fiscalYear, ids.tenantA, '2026', '2026-01-01', '2026-12-31'],
  )
  await fixture.query(
    'UPDATE public.accounting_settings SET auto_post_sales = true, current_fiscal_year_id = $1,' +
      ' default_expense_account_id = $2, default_cogs_account_id = $2,' +
      ' default_salary_expense_account_id = $2, default_bank_account_id = $3,' +
      ' default_cash_account_id = $4 WHERE tenant_id = $5',
    [ACCOUNTING.fiscalYear, ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, ids.tenantA],
  )
  await fixture.query(
    'INSERT INTO public.modes_of_payment (id, tenant_id, name, type, method_key, default_account_id,' +
      ' is_enabled) VALUES ($1, $2, $3, $4, $5, $6, true)',
    [randomUUID(), ids.tenantA, 'Bank transfer', 'bank', 'bank_transfer', ACCOUNTING.bank],
  )
  await fixture.query(
    'INSERT INTO public.bank_accounts (id, tenant_id, account_name, bank_name, account_id, is_default,' +
      ' is_active) VALUES ($1, $2, $3, $4, $5, true, true)',
    [randomUUID(), ids.tenantA, 'Main bank', 'Test bank', ACCOUNTING.bank],
  )
}

/** An approved payable statement, written with the columns of data-model.md section 2. */
async function seedApproved(input: {
  payoutNo: string
  totalAmount: string
  /** The edition of the statement in its month; the second statement of the month needs its own. */
  edition?: number
}): Promise<string> {
  const id = randomUUID()
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
      ' created_by, created_at)' +
      " VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, 'draft', 1, $11, $12," +
      ' $13::timestamptz)',
    [
      id,
      ids.tenantA,
      'salon',
      input.payoutNo,
      ids.stylistA,
      'Stylist One',
      'KWD',
      '2026-11-01',
      '2026-11-30',
      input.edition ?? 1,
      input.totalAmount,
      ids.managerA,
      '2026-11-01T08:00:00.000Z',
    ],
  )
  // The lifecycle of the station: a salon statement is CREATED as a draft and
  // APPROVED afterwards (P2-4 of the third review).
  await fixture.query(
    "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
      " approved_at = $3::timestamptz, disposition = 'payable' WHERE id = $1",
    [id, ids.managerA, '2026-12-01T07:00:00.000Z'],
  )
  return id
}

/** The draft closing voucher of the fiscal year of the company. */
async function seedClosingVoucher(): Promise<string> {
  const id = randomUUID()
  await fixture.query(
    'INSERT INTO public.period_closing_vouchers (id, tenant_id, fiscal_year_id, closing_date,' +
      ' closing_account_id, net_profit_loss, status)' +
      " VALUES ($1, $2, $3, $4::date, $5, '0.000', 'draft')",
    [id, ids.tenantA, ACCOUNTING.fiscalYear, '2026-12-31', ACCOUNTING.closing],
  )
  return id
}

interface HeaderRow {
  status: string
  settled_amount: string | null
  auto_posted: boolean | null
}

async function headerOf(id: string): Promise<HeaderRow> {
  const [row] = await fixture.query<HeaderRow>(
    'SELECT status, settled_amount::text AS settled_amount, auto_posted' +
      ' FROM public.commission_payouts WHERE id = $1',
    [id],
  )
  if (!row) throw new Error('The statement ' + id + ' does not exist')
  return row
}

async function countOf(text: string, params: unknown[]): Promise<number> {
  const [row] = await fixture.query<{ rows: number }>(text, params)
  return row.rows
}

async function vouchersOf(): Promise<number> {
  return countOf('SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1', [
    ids.tenantA,
  ])
}

/**
 * The probe of the locks. A trigger on gl_entries and on commission_payouts
 * records, in pg_locks, the row locks the transaction holds at the moment it
 * writes: a plain read takes an AccessShareLock on the table, a row lock takes
 * a RowShareLock on it.
 */
const LOCK_PROBE = [
  'CREATE TABLE public.salon46_lock_probe (',
  '  seq integer NOT NULL,',
  '  moment text NOT NULL,',
  '  voucher_type text,',
  '  locked_relations text[] NOT NULL',
  ');',
  'CREATE SEQUENCE public.salon46_lock_probe_seq;',
  'GRANT INSERT ON public.salon46_lock_probe TO app_user;',
  'GRANT USAGE, SELECT ON SEQUENCE public.salon46_lock_probe_seq TO app_user;',
  'CREATE FUNCTION public.salon46_locked_relations() RETURNS text[] LANGUAGE plpgsql AS $fn$',
  'DECLARE',
  '  locked text[] := ARRAY[]::text[];',
  'BEGIN',
  "  IF EXISTS (SELECT 1 FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'relation'" +
    " AND mode = 'RowShareLock' AND relation = 'public.fiscal_years'::regclass) THEN",
  "    locked := array_append(locked, 'fiscal_years');",
  '  END IF;',
  "  IF EXISTS (SELECT 1 FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'relation'" +
    " AND mode = 'RowShareLock' AND relation = 'public.chart_of_accounts'::regclass) THEN",
  "    locked := array_append(locked, 'chart_of_accounts');",
  '  END IF;',
  '  RETURN locked;',
  'END',
  '$fn$;',
  'CREATE FUNCTION public.salon46_probe_gl_locks() RETURNS trigger LANGUAGE plpgsql AS $fn$',
  'BEGIN',
  '  INSERT INTO public.salon46_lock_probe (seq, moment, voucher_type, locked_relations)',
  "  VALUES (nextval('public.salon46_lock_probe_seq'), 'gl_entry', NEW.voucher_type," +
    '    public.salon46_locked_relations());',
  '  RETURN NEW;',
  'END',
  '$fn$;',
  'CREATE TRIGGER salon46_probe_gl_locks BEFORE INSERT ON public.gl_entries',
  '  FOR EACH ROW EXECUTE FUNCTION public.salon46_probe_gl_locks();',
  'CREATE FUNCTION public.salon46_probe_payout_locks() RETURNS trigger LANGUAGE plpgsql AS $fn$',
  'BEGIN',
  '  INSERT INTO public.salon46_lock_probe (seq, moment, voucher_type, locked_relations)',
  "  VALUES (nextval('public.salon46_lock_probe_seq')," +
    "    CASE WHEN NEW.status = 'paid' THEN 'statement_paid' ELSE 'statement_updated' END, NULL," +
    '    public.salon46_locked_relations());',
  '  RETURN NEW;',
  'END',
  '$fn$;',
  'CREATE TRIGGER salon46_probe_payout_locks BEFORE UPDATE ON public.commission_payouts',
  '  FOR EACH ROW EXECUTE FUNCTION public.salon46_probe_payout_locks();',
].join('\n')

interface ProbeRow {
  seq: number
  moment: string
  voucher_type: string | null
  locked_relations: string[]
}

/** The observations of the probe, in the order the triggers recorded them. */
async function probeRows(): Promise<ProbeRow[]> {
  return fixture.query<ProbeRow>(
    'SELECT seq, moment, voucher_type, locked_relations FROM public.salon46_lock_probe ORDER BY seq',
  )
}

/** True when the statement takes a row lock, whatever the flavour of the clause. */
function takesRowLock(text: string): boolean {
  return /\bfor\s+(no\s+key\s+update|update|share|key\s+share)\b/.test(text)
}

/** The index of the first statement that locks the rows of a table. */
function lockIndexOf(table: string): number {
  return recorded.findIndex(
    (text) => text.toLowerCase().includes(table) && takesRowLock(text.toLowerCase()),
  )
}

/** The index of the first statement that writes a leg of a voucher. */
function firstLegIndex(): number {
  return recorded.findIndex(
    (text) => text.toLowerCase().includes('gl_entries') && text.trimStart().toLowerCase().startsWith('insert'),
  )
}

describe('station 4.6 P1-4: the locks of the settlement against the closing of the year (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  })

  afterAll(() => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    recorded = []
    fixture = await createSalon46Fixture({ migrations: 'all' })
    const basePool = pgliteAsPool(fixture.pglite)
    // The statements of the transaction of the route are recorded as well:
    // the client the pool hands out is the one that records them.
    async function connect() {
      const base = await basePool.connect()
      return {
        async query(queryOrText: QueryConfig, values?: unknown[]) {
          const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
          recorded.push(text)
          return base.query(queryOrText, values)
        },
        release() {
          base.release()
        },
      }
    }
    testPool = {
      connect,
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    await fixture.exec(LOCK_PROBE)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
  })

  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('locks the fiscal year row and the accounts of the voucher before it writes the first leg', async () => {
    await seedValidAccounting()
    const id = await seedApproved({ payoutNo: 'PAY-001200', totalAmount: '18.000' })

    const response = await pay(id)
    expect(response.status).toBe(200)

    // The locks are taken before the first leg of the voucher is written.
    const yearLock = lockIndexOf('fiscal_years')
    const accountsLock = lockIndexOf('chart_of_accounts')
    const firstLeg = firstLegIndex()
    expect(yearLock).toBeGreaterThanOrEqual(0)
    expect(accountsLock).toBeGreaterThanOrEqual(0)
    expect(firstLeg).toBeGreaterThan(yearLock)
    expect(firstLeg).toBeGreaterThan(accountsLock)

    // And the transaction really holds them when it writes the leg.
    const probes = await probeRows()
    const leg = probes.find(
      (row) => row.moment === 'gl_entry' && row.voucher_type === 'commission_payout',
    )
    expect(leg).toBeDefined()
    expect(leg?.locked_relations).toContain('fiscal_years')
    expect(leg?.locked_relations).toContain('chart_of_accounts')
  })

  it('holds the locks of the fiscal year and of the accounts until the settlement commits', async () => {
    await seedValidAccounting()
    const id = await seedApproved({ payoutNo: 'PAY-001201', totalAmount: '18.000' })

    const response = await pay(id)
    expect(response.status).toBe(200)

    // The statement is marked PAID after the voucher: the locks of the year and
    // of the accounts are still held at that last write of the transaction.
    const probes = await probeRows()
    const paid = probes.find((row) => row.moment === 'statement_paid')
    expect(paid).toBeDefined()
    expect(paid?.locked_relations).toContain('fiscal_years')
    expect(paid?.locked_relations).toContain('chart_of_accounts')
  })

  it('takes the same fiscal year lock in the closing path before it writes the closing entries', async () => {
    await seedValidAccounting()
    const statementId = await seedApproved({ payoutNo: 'PAY-001202', totalAmount: '18.000' })
    // The settlement leaves an expense balance for the closing to close.
    const payment = await pay(statementId)
    expect(payment.status).toBe(200)
    recorded = []

    const closingId = await seedClosingVoucher()
    const response = await closeYear(closingId)
    expect(response.status).toBe(200)

    // The closing path locks the fiscal year before it writes its entries.
    const yearLock = lockIndexOf('fiscal_years')
    const firstLeg = firstLegIndex()
    expect(yearLock).toBeGreaterThanOrEqual(0)
    expect(firstLeg).toBeGreaterThan(yearLock)

    // And it holds the same lock the payment path takes.
    const probes = await probeRows()
    const closing = probes.find(
      (row) => row.moment === 'gl_entry' && row.voucher_type === 'period_closing',
    )
    expect(closing).toBeDefined()
    expect(closing?.locked_relations).toContain('fiscal_years')
  })

  it('refuses a payment that starts after the closing of the year', async () => {
    await seedValidAccounting()
    const settledId = await seedApproved({ payoutNo: 'PAY-001203', totalAmount: '18.000' })
    const payment = await pay(settledId)
    expect(payment.status).toBe(200)

    const closingId = await seedClosingVoucher()
    const closing = await closeYear(closingId)
    expect(closing.status).toBe(200)
    const [year] = await fixture.query<{ is_closed: boolean }>(
      'SELECT is_closed FROM public.fiscal_years WHERE id = $1',
      [ACCOUNTING.fiscalYear],
    )
    expect(year?.is_closed).toBe(true)

    // The payment that starts now finds a closed year and is refused.
    // The statement is the second edition of the month: the unique index of
    // the edition refuses two statements of the same edition of the same
    // month of the same employee.
    const laterId = await seedApproved({
      payoutNo: 'PAY-001204',
      totalAmount: '12.000',
      edition: 2,
    })
    const response = await pay(laterId)
    expect(response.status).toBe(409)
    expect(String((await jsonOf(response)).code ?? '')).toBe('ACCOUNTING_PERIOD_CLOSED')
    expect(await headerOf(laterId)).toMatchObject({ status: 'approved', auto_posted: null })
    expect(await vouchersOf()).toBe(4)

    // The payment path and the closing path take the same lock on the same
    // fiscal year row, so they serialize on one lock.
    const probes = await probeRows()
    const settlement = probes.find(
      (row) => row.moment === 'gl_entry' && row.voucher_type === 'commission_payout',
    )
    const closed = probes.find(
      (row) => row.moment === 'gl_entry' && row.voucher_type === 'period_closing',
    )
    expect(settlement?.locked_relations).toContain('fiscal_years')
    expect(closed?.locked_relations).toContain('fiscal_years')
  })
})
