/** @jest-environment node */

/**
 * Station 4.6, T030: the accounting persistence of the salon commission
 * settlement (spec.md US3 scenarios 6 to 9, FR-026, FR-027 and FR-030,
 * research.md R07 and R08, data-model.md sections 2.3 and 5).
 *
 * The suite drives `POST /api/salon-statements/{id}/pay` on a migrated PGlite
 * database and asserts what the transaction leaves behind: the balanced voucher,
 * its exact legs, the exact account balances, the durable OFF evidence, and the
 * absence of every financial effect when a required posting cannot be written.
 *
 * The route does not exist yet (tasks.md T037), and neither do
 * `src/lib/commissions/statements/pay.ts` (T036) nor
 * `src/lib/accounting/commission-statement.ts` (T035): the route is resolved
 * inside each test, so a missing module fails the test that needs it with its
 * name, and the type check of the repository stays green meanwhile.
 *
 * What the suite binds to:
 *
 *   - The seeding names the commission cost account in every column that may
 *     hold it and the bank account in every mapping that may hold it, so the
 *     suite does not decide which one the implementation reads. What it decides
 *     is the case of contracts/api.md section 8: one expense account, one bank
 *     account, and nothing else.
 *   - A required ON posting that cannot be written answers 409
 *     ACCOUNTING_CONFIGURATION_REQUIRED when the configuration is missing,
 *     inactive, foreign or invalid, and 409 ACCOUNTING_PERIOD_CLOSED when the
 *     payment date is outside the open fiscal period (contracts/api.md
 *     section 11).
 *   - A bank transfer that resolves to a Cash account is refused (FR-027). The
 *     error table names no code for that case, so the suite accepts the two
 *     codes that describe a refused posting and asserts the effects instead: no
 *     entry credits Cash, and the statement stays APPROVED.
 *   - A failed settings read answers 500 SETTLEMENT_FAILED and writes nothing
 *     (research.md R07, point 5).
 *   - An unsuccessful posting answers 500 POSTING_FAILED and rolls the whole
 *     settlement back, notifications included (research.md R08: notifications
 *     after commit).
 *   - The bank account of a transfer is the account the payment method
 *     mapping names, and a disabled mapping is refused instead of being
 *     re-routed to the default bank (plan.md section 5).
 *   - The commission cost account is the configured commission cost account,
 *     its type is validated, and it may not be the bank account (plan.md
 *     section 5).
 *   - The accounts of the voucher carry the currency of the settlement.
 *   - The exact GL writer refuses a negative debit or credit, whatever the
 *     caller (research.md R07, point 9).
 *
 * Every test owns its database: the fixture is created and closed inside the
 * test, so no row of one test can be observed by another one.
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
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createExactGLEntries } from '@/lib/accounting/gl'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockBroadcastChange = broadcastChange as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock

type RouteHandler = (
  request: NextRequest,
  context?: { params: Promise<{ id: string }> },
) => Promise<Response>

let fixture: Salon46Fixture

/** Resolves one route of the station; a route that does not exist fails the test that needs it. */
async function callRoute(
  specifier: string,
  handler: string,
  request: NextRequest,
  params?: { id: string },
): Promise<Response> {
  const routeModule = (await import(specifier)) as unknown as Record<string, unknown>
  const exported = routeModule[handler]
  if (typeof exported !== 'function') {
    throw new Error('The route ' + specifier + ' exports no ' + handler + ' (tasks.md T037)')
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
}

function postRequest(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest('http://localhost' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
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

async function jsonOf<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T
}

const TRANSFER = { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-018' }

async function pay(
  id: string,
  body: unknown = TRANSFER,
  headers: Record<string, string> = {},
): Promise<Response> {
  return callRoute(
    PAY_ROUTE,
    'POST',
    postRequest('/api/salon-statements/' + id + '/pay', body, headers),
    { id },
  )
}

/**
 * The answer of a refused posting whose configuration is unusable.
 *
 * The error table of contracts/api.md section 11 names ONE code for it:
 * ACCOUNTING_CONFIGURATION_REQUIRED, with the status 409. A failure of the
 * WRITE of the voucher is another answer (500 POSTING_FAILED), and the suite
 * asserts it apart: a refused configuration is never accepted as a failure
 * of the server, and a failure of the server is never accepted as a refused
 * configuration.
 */
async function expectRefusedPosting(response: Response): Promise<void> {
  expect(response.status).toBe(409)
  expect(String((await jsonOf(response)).code ?? '')).toBe('ACCOUNTING_CONFIGURATION_REQUIRED')
}

interface HeaderRow {
  status: string
  disposition: string | null
  total_amount: string
  approved_by: string | null
  approved_at: string | null
  paid_by: string | null
  paid_at: string | null
  payment_method: string | null
  payment_reference: string | null
  settled_amount: string | null
  auto_posted: boolean | null
  posting_note: string | null
  currency: string
  payout_no: string
}

async function headerOf(id: string): Promise<HeaderRow> {
  const [row] = await fixture.query<HeaderRow>(
    'SELECT status, disposition, total_amount::text AS total_amount, approved_by,' +
      ' to_char(approved_at AT TIME ZONE $$UTC$$, $$YYYY-MM-DD"T"HH24:MI:SS.MS"Z"$$) AS approved_at,' +
      ' paid_by, to_char(paid_at AT TIME ZONE $$UTC$$, $$YYYY-MM-DD"T"HH24:MI:SS.MS"Z"$$) AS paid_at,' +
      ' payment_method, payment_reference, settled_amount::text AS settled_amount, auto_posted,' +
      ' posting_note, currency, payout_no' +
      ' FROM public.commission_payouts WHERE id = $1',
    [id],
  )
  if (!row) throw new Error('The statement ' + id + ' does not exist')
  return row
}

interface LegRow {
  tenant_id: string
  account_id: string
  debit: string
  credit: string
  voucher_type: string
  voucher_id: string
  voucher_number: string | null
  posting_date: string
  fiscal_year_id: string | null
}

/** The accounting entries of one voucher, the debit leg first. */
async function legsOf(voucherId: string): Promise<LegRow[]> {
  return fixture.query<LegRow>(
    'SELECT tenant_id::text AS tenant_id, account_id::text AS account_id, debit::text AS debit,' +
      ' credit::text AS credit, voucher_type, voucher_id::text AS voucher_id, voucher_number,' +
      ' posting_date::text AS posting_date, fiscal_year_id::text AS fiscal_year_id' +
      ' FROM public.gl_entries WHERE tenant_id = $1 AND voucher_id = $2::uuid' +
      ' ORDER BY debit DESC, account_id',
    [ids.tenantA, voucherId],
  )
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

/** No settlement creates a customer receipt (FR-029). */
async function receiptsOf(): Promise<number> {
  const payments = await countOf(
    'SELECT count(*)::int AS rows FROM public.payments WHERE tenant_id = $1',
    [ids.tenantA],
  )
  const entries = await countOf(
    'SELECT count(*)::int AS rows FROM public.payment_entries WHERE tenant_id = $1',
    [ids.tenantA],
  )
  return payments + entries
}

async function balanceOf(accountId: string): Promise<string> {
  const [row] = await fixture.query<{ balance: string }>(
    'SELECT balance::text AS balance FROM public.chart_of_accounts WHERE id = $1',
    [accountId],
  )
  if (!row) throw new Error('The account ' + accountId + ' does not exist')
  return row.balance
}

interface SeedInput {
  payoutNo: string
  totalAmount: string
  currency?: string
  periodStart?: string
  periodEnd?: string
}

/** An approved payable statement, written with the columns of data-model.md section 2. */
async function seedApproved(input: SeedInput): Promise<string> {
  const id = randomUUID()
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
      ' created_by, created_at)' +
      " VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, 1, 'draft', 1, $10, $11," +
      ' $12::timestamptz)',
    [
      id,
      ids.tenantA,
      'salon',
      input.payoutNo,
      ids.stylistA,
      'Stylist One',
      input.currency ?? 'KWD',
      input.periodStart ?? '2026-11-01',
      input.periodEnd ?? '2026-11-30',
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

const ACCOUNTING = {
  fiscalYear: '77777777-1111-4111-8111-111111114601',
  expense: '77777777-1111-4111-8111-111111114602',
  bank: '77777777-1111-4111-8111-111111114603',
  cash: '77777777-1111-4111-8111-111111114604',
  foreignExpense: '77777777-1111-4111-8111-111111114605',
  /** The second bank of the company: the default one of the settings. */
  otherBank: '77777777-1111-4111-8111-111111114606',
  /** The commission cost account of the company. */
  commissionCost: '77777777-1111-4111-8111-111111114607',
  /** The general expense account of the company. */
  generalExpense: '77777777-1111-4111-8111-111111114608',
  /** An account whose type cannot carry a commission cost. */
  invalidCost: '77777777-1111-4111-8111-111111114609',
}

/** The three accounts a settlement may post into, all of them active. */
async function seedAccounts(currency = 'KWD'): Promise<void> {
  await fixture.query(
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,' +
      ' is_group, currency, balance, is_active) VALUES' +
      ` ($1, $4, 'Commission expense', '5101', 'expense', 'expense_account', false, $5, '0.000', true),` +
      ` ($2, $4, 'Bank account', '1102', 'asset', 'bank', false, $5, '0.000', true),` +
      ` ($3, $4, 'Cash account', '1101', 'asset', 'cash', false, $5, '0.000', true)`,
    [ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, ids.tenantA, currency],
  )
}

/** One more account of the company, active and postable. */
async function seedAccount(input: {
  id: string
  name: string
  accountNumber: string
  rootType: string
  accountType: string
  currency?: string
  tenantId?: string
}): Promise<void> {
  await fixture.query(
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,' +
      ' is_group, currency, balance, is_active)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, false, $7, \'0.000\', true)',
    [
      input.id,
      input.tenantId ?? ids.tenantA,
      input.name,
      input.accountNumber,
      input.rootType,
      input.accountType,
      input.currency ?? 'KWD',
    ],
  )
}

async function seedFiscalYear(input: {
  name: string
  startDate: string
  endDate: string
  isClosed: boolean
}): Promise<string> {
  await fixture.query(
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      ' VALUES ($1, $2, $3, $4, $5, $6)',
    [ACCOUNTING.fiscalYear, ids.tenantA, input.name, input.startDate, input.endDate, input.isClosed],
  )
  return ACCOUNTING.fiscalYear
}

async function seedSettings(input: {
  autoPost: boolean
  fiscalYearId?: string | null
  /** The general expense account of the company. */
  expenseAccountId?: string | null
  /** The commission cost account; the general expense account when it is omitted. */
  cogsAccountId?: string | null
  /** The salary expense account; the general expense account when it is omitted. */
  salaryExpenseAccountId?: string | null
  bankAccountId?: string | null
  cashAccountId?: string | null
}): Promise<void> {
  await fixture.query(
    'UPDATE public.accounting_settings SET auto_post_sales = $1, current_fiscal_year_id = $2,' +
      ' default_expense_account_id = $3, default_cogs_account_id = $4,' +
      ' default_salary_expense_account_id = $5, default_bank_account_id = $6,' +
      ' default_cash_account_id = $7 WHERE tenant_id = $8',
    [
      input.autoPost,
      input.fiscalYearId ?? null,
      input.expenseAccountId ?? null,
      input.cogsAccountId === undefined ? (input.expenseAccountId ?? null) : input.cogsAccountId,
      input.salaryExpenseAccountId === undefined
        ? (input.expenseAccountId ?? null)
        : input.salaryExpenseAccountId,
      input.bankAccountId ?? null,
      input.cashAccountId ?? null,
      ids.tenantA,
    ],
  )
}

async function seedTransferMode(accountId: string | null, enabled = true): Promise<void> {
  await fixture.query(
    'INSERT INTO public.modes_of_payment (id, tenant_id, name, type, method_key, default_account_id,' +
      ' is_enabled) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [randomUUID(), ids.tenantA, 'Bank transfer', 'bank', 'bank_transfer', accountId, enabled],
  )
}

async function seedBankAccountRow(accountId: string): Promise<void> {
  await fixture.query(
    'INSERT INTO public.bank_accounts (id, tenant_id, account_name, bank_name, account_id, is_default,' +
      ' is_active) VALUES ($1, $2, $3, $4, $5, true, true)',
    [randomUUID(), ids.tenantA, 'Main bank', 'Test bank', accountId],
  )
}

/** A complete configuration a settlement may post into, in an open period. */
async function seedValidAccounting(autoPost: boolean, currency = 'KWD'): Promise<void> {
  await seedAccounts(currency)
  const fiscalYearId = await seedFiscalYear({
    name: '2026',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    isClosed: false,
  })
  await seedSettings({
    autoPost,
    fiscalYearId,
    expenseAccountId: ACCOUNTING.expense,
    bankAccountId: ACCOUNTING.bank,
    cashAccountId: ACCOUNTING.cash,
  })
  await seedTransferMode(ACCOUNTING.bank)
  await seedBankAccountRow(ACCOUNTING.bank)
}

/** The bank leg of a voucher cannot be written: everything before it must roll back. */
const FAIL_BANK_LEG = [
  'CREATE OR REPLACE FUNCTION public.salon46_fail_bank_leg() RETURNS trigger LANGUAGE plpgsql AS $fn$',
  'BEGIN',
  `  IF NEW.account_id = (SELECT id FROM public.chart_of_accounts WHERE tenant_id = NEW.tenant_id AND account_type = 'bank' LIMIT 1) THEN`,
  `    RAISE EXCEPTION 'the bank leg of the settlement cannot be written';`,
  '  END IF;',
  '  RETURN NEW;',
  'END',
  '$fn$;',
  'CREATE TRIGGER salon46_fail_bank_leg BEFORE INSERT ON public.gl_entries',
  '  FOR EACH ROW EXECUTE FUNCTION public.salon46_fail_bank_leg();',
].join(' ')

describe('station 4.6 US3: the accounting persistence of the settlement (PGlite)', () => {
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
    fixture = await createSalon46Fixture({ migrations: 'all' })
    const basePool = pgliteAsPool(fixture.pglite)
    testPool = {
      connect: () => basePool.connect(),
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
  })

  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('posts one balanced commission payout voucher when auto-post is on', async () => {
    await seedValidAccounting(true)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001001', totalAmount: '18.000' })

    const response = await pay(id)
    expect(response.status).toBe(200)
    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      id,
      status: 'PAID',
      due: '18.000',
      settled: '18.000',
      difference: '0.000',
      autoPosted: true,
      postingNote: null,
      voucher: { type: 'commission_payout', id },
    })

    // Exactly two legs, balanced, identified by the statement (FR-026).
    const legs = await legsOf(id)
    expect(legs).toHaveLength(2)
    expect(await vouchersOf()).toBe(2)
    const debitLeg = legs.find((leg) => leg.debit !== '0.000')
    const creditLeg = legs.find((leg) => leg.credit !== '0.000')
    expect(debitLeg).toBeDefined()
    expect(creditLeg).toBeDefined()
    expect(debitLeg?.account_id).toBe(ACCOUNTING.expense)
    expect(debitLeg?.debit).toBe('18.000')
    expect(debitLeg?.credit).toBe('0.000')
    expect(creditLeg?.account_id).toBe(ACCOUNTING.bank)
    expect(creditLeg?.credit).toBe('18.000')
    expect(creditLeg?.debit).toBe('0.000')
    for (const leg of legs) {
      expect(leg.tenant_id).toBe(ids.tenantA)
      expect(leg.voucher_type).toBe('commission_payout')
      expect(leg.voucher_id).toBe(id)
      expect(leg.posting_date).toBe('2026-12-01')
      expect(leg.fiscal_year_id).toBe(ACCOUNTING.fiscalYear)
    }

    // The balances moved by exactly the settled amount, debits minus credits.
    expect(await balanceOf(ACCOUNTING.expense)).toBe('18.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('-18.000')
    expect(await balanceOf(ACCOUNTING.cash)).toBe('0.000')

    // A commission payment is not a customer receipt (FR-029).
    expect(await receiptsOf()).toBe(0)

    // The header carries the durable posting outcome.
    expect(await headerOf(id)).toMatchObject({
      status: 'paid',
      total_amount: '18.000',
      settled_amount: '18.000',
      auto_posted: true,
      posting_note: null,
      payment_method: 'bank_transfer',
      payment_reference: 'BANK-20261201-018',
    })

    // The accounting entries were announced after the commit.
    expect(
      mockLogAndBroadcast.mock.calls.length + mockBroadcastChange.mock.calls.length,
    ).toBeGreaterThan(0)
  })

  it('posts the rounded settlement of a two-decimal currency and keeps the exact evidence', async () => {
    await fixture.query(`UPDATE public.tenants SET currency = 'SAR' WHERE id = $1`, [ids.tenantA])
    await seedValidAccounting(true, 'SAR')
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    // Spec.md US3 scenario 3: an exact total of SAR 10.005.
    const id = await seedApproved({ payoutNo: 'PAY-001002', totalAmount: '10.005', currency: 'SAR' })

    const response = await pay(id)
    expect(response.status).toBe(200)
    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      currency: 'SAR',
      due: '10.005',
      settled: '10.01',
      difference: '0.005',
      autoPosted: true,
    })

    // The voucher carries the settled amount, never the exact amount due.
    const legs = await legsOf(id)
    expect(legs).toHaveLength(2)
    expect(legs.find((leg) => leg.debit !== '0.000')?.debit).toBe('10.010')
    expect(legs.find((leg) => leg.credit !== '0.000')?.credit).toBe('10.010')
    expect(await balanceOf(ACCOUNTING.expense)).toBe('10.010')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('-10.010')

    // The three-decimal evidence and the rounding difference stay visible.
    expect(await headerOf(id)).toMatchObject({
      status: 'paid',
      total_amount: '10.005',
      settled_amount: '10.010',
      auto_posted: true,
    })
  })

  it('blocks the payment when auto-post is on and no account is configured', async () => {
    // An open period and the switch on: the accounts are the only missing piece.
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({ autoPost: true, fiscalYearId })
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001003', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    expect(response.status).toBe(409)
    expect(String((await jsonOf(response)).code ?? '')).toBe('ACCOUNTING_CONFIGURATION_REQUIRED')

    // Spec.md US3 scenario 7: the statement stays APPROVED and nothing survives.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await receiptsOf()).toBe(0)
  })

  it('blocks the payment when a required account is inactive or belongs to another company', async () => {
    await seedValidAccounting(true)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001004', totalAmount: '18.000' })
    const before = await headerOf(id)

    // The cost account is inactive.
    await fixture.query('UPDATE public.chart_of_accounts SET is_active = false WHERE id = $1', [
      ACCOUNTING.expense,
    ])
    const inactive = await pay(id)
    expect(inactive.status).toBe(409)
    expect(String((await jsonOf(inactive)).code ?? '')).toBe('ACCOUNTING_CONFIGURATION_REQUIRED')
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)

    // The cost account is active again, and the configuration points at the
    // account of another company.
    await fixture.query('UPDATE public.chart_of_accounts SET is_active = true WHERE id = $1', [
      ACCOUNTING.expense,
    ])
    await fixture.query(
      'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,' +
        ' account_type, is_group, currency, balance, is_active) VALUES' +
        ` ($1, $2, 'Foreign expense', '5102', 'expense', 'expense_account', false, 'KWD', '0.000', true)`,
      [ACCOUNTING.foreignExpense, ids.tenantB],
    )
    await seedSettings({
      autoPost: true,
      fiscalYearId: ACCOUNTING.fiscalYear,
      expenseAccountId: ACCOUNTING.foreignExpense,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    const foreign = await pay(id)
    expect(foreign.status).toBe(409)
    expect(String((await jsonOf(foreign)).code ?? '')).toBe('ACCOUNTING_CONFIGURATION_REQUIRED')
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.foreignExpense)).toBe('0.000')
  })

  it('records the settlement without a voucher when auto-post is off', async () => {
    await seedValidAccounting(false)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001005', totalAmount: '18.000' })

    const response = await pay(id)
    expect(response.status).toBe(200)
    expect(await jsonOf(response)).toMatchObject({
      status: 'PAID',
      settled: '18.000',
      autoPosted: false,
      postingNote: 'posting skipped: auto-post off',
      voucher: null,
    })

    // Spec.md US3 scenario 9: PAID, no voucher, the exact skip note.
    expect(await headerOf(id)).toMatchObject({
      status: 'paid',
      settled_amount: '18.000',
      auto_posted: false,
      posting_note: 'posting skipped: auto-post off',
    })
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('treats an absent settings row as auto-post off', async () => {
    await seedValidAccounting(false)
    await fixture.query('DELETE FROM public.accounting_settings WHERE tenant_id = $1', [ids.tenantA])
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001006', totalAmount: '18.000' })

    // research.md R07, point 4: a successful empty read fixes OFF.
    const response = await pay(id)
    expect(response.status).toBe(200)
    expect(await jsonOf(response)).toMatchObject({
      status: 'PAID',
      autoPosted: false,
      postingNote: 'posting skipped: auto-post off',
      voucher: null,
    })
    expect(await vouchersOf()).toBe(0)
  })

  it('aborts the settlement when the settings cannot be read', async () => {
    await seedValidAccounting(true)
    await fixture.exec('REVOKE SELECT ON public.accounting_settings FROM app_user')
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001007', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    expect(response.status).toBe(500)
    const body = await jsonOf(response)
    expect(String(body.code ?? '')).toBe('SETTLEMENT_FAILED')
    // A failed settlement never reports PAID (contracts/api.md section 11).
    expect(JSON.stringify(body)).not.toContain('PAID')

    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
  })

  it('blocks the payment when the financial period is closed or does not cover the payment date', async () => {
    await seedAccounts()
    await seedTransferMode(ACCOUNTING.bank)
    await seedBankAccountRow(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001008', totalAmount: '18.000' })
    const before = await headerOf(id)

    // The period of the payment date is closed.
    await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: true,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId: ACCOUNTING.fiscalYear,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    const closed = await pay(id)
    expect(closed.status).toBe(409)
    expect(String((await jsonOf(closed)).code ?? '')).toBe('ACCOUNTING_PERIOD_CLOSED')
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)

    // The period is open, and the payment date is outside it.
    await fixture.query('UPDATE public.fiscal_years SET is_closed = false, start_date = $2::date,' +
      ' end_date = $3::date, name = $4 WHERE id = $1', [
      ACCOUNTING.fiscalYear,
      '2025-01-01',
      '2025-12-31',
      '2025',
    ])
    const outside = await pay(id)
    expect(outside.status).toBe(409)
    expect(String((await jsonOf(outside)).code ?? '')).toBe('ACCOUNTING_PERIOD_CLOSED')
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
  })

  it('never falls back to Cash when the bank mapping of the transfer is invalid', async () => {
    await seedAccounts()
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    // The transfer mode points at the Cash account and no bank account is
    // configured: a bank transfer may never settle into Cash (FR-027).
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: null,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.cash)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001009', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    // The statement stays APPROVED and no entry credits Cash.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(
      await countOf(
        'SELECT count(*)::int AS rows FROM public.gl_entries WHERE account_id = $1::uuid',
        [ACCOUNTING.cash],
      ),
    ).toBe(0)
    expect(await balanceOf(ACCOUNTING.cash)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
  })

  it('rolls the whole settlement back when the voucher cannot be completed', async () => {
    await seedValidAccounting(true)
    await fixture.exec(FAIL_BANK_LEG)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001010', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    expect(response.status).toBe(500)
    const body = await jsonOf(response)
    expect(String(body.code ?? '')).toBe('POSTING_FAILED')
    expect(JSON.stringify(body)).not.toContain('PAID')

    // FR-030: the statement stays APPROVED and no partial work survives.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await receiptsOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')

    // Nothing was announced for a transaction that rolled back (R08).
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockBroadcastChange).not.toHaveBeenCalled()
  })

  it('keeps the original posting outcome on a replay and never backfills a voucher', async () => {
    await seedValidAccounting(true)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')

    const onId = await seedApproved({ payoutNo: 'PAY-001011', totalAmount: '18.000' })
    const onKey = randomUUID()
    const first = await pay(onId, TRANSFER, { 'Idempotency-Key': onKey })
    expect(first.status).toBe(200)
    const firstBody = await jsonOf(first)
    expect(firstBody).toMatchObject({ autoPosted: true, postingNote: null })
    expect(await legsOf(onId)).toHaveLength(2)

    // The switch goes off after the settlement: the replay keeps the ON answer
    // and writes no second voucher (research.md R07, point 12).
    await fixture.setAutoPostSales(ids.tenantA, false)
    const replayed = await pay(onId, TRANSFER, { 'Idempotency-Key': onKey })
    expect(replayed.status).toBe(200)
    expect(await jsonOf(replayed)).toEqual(firstBody)
    expect(await legsOf(onId)).toHaveLength(2)
    expect(await vouchersOf()).toBe(2)

    // A settlement recorded while the switch was off is never backfilled when
    // the switch goes on (spec.md US3 scenario 14).
    const offId = await seedApproved({
      payoutNo: 'PAY-001012',
      totalAmount: '9.000',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })
    const offKey = randomUUID()
    const off = await pay(offId, TRANSFER, { 'Idempotency-Key': offKey })
    expect(off.status).toBe(200)
    const offBody = await jsonOf(off)
    expect(offBody).toMatchObject({
      autoPosted: false,
      postingNote: 'posting skipped: auto-post off',
      voucher: null,
    })
    expect(await legsOf(offId)).toHaveLength(0)

    await fixture.setAutoPostSales(ids.tenantA, true)
    const offReplay = await pay(offId, TRANSFER, { 'Idempotency-Key': offKey })
    expect(offReplay.status).toBe(200)
    expect(await jsonOf(offReplay)).toEqual(offBody)
    expect(await legsOf(offId)).toHaveLength(0)
    expect(await vouchersOf()).toBe(2)
  })

  it('posts the transfer into the account of the payment method mapping and not into the default bank', async () => {
    // The company has two banks: the default one of the settings and the one
    // the bank_transfer mapping of the payment method names.
    await seedAccounts()
    await seedAccount({
      id: ACCOUNTING.otherBank,
      name: 'Default bank',
      accountNumber: '1103',
      rootType: 'asset',
      accountType: 'bank',
    })
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.otherBank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedBankAccountRow(ACCOUNTING.otherBank)
    await seedTransferMode(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001020', totalAmount: '18.000' })

    const response = await pay(id)
    expect(response.status).toBe(200)

    // The explicit mapping of the payment method wins over the default bank
    // (plan.md section 5): the transfer leaves the bank it names.
    const legs = await legsOf(id)
    const creditLeg = legs.find((leg) => leg.credit !== '0.000')
    expect(creditLeg?.account_id).toBe(ACCOUNTING.bank)
    expect(await balanceOf(ACCOUNTING.bank)).toBe('-18.000')
    expect(await balanceOf(ACCOUNTING.otherBank)).toBe('0.000')
  })

  it('refuses a bank transfer whose payment method mapping is disabled', async () => {
    await seedAccounts()
    await seedAccount({
      id: ACCOUNTING.otherBank,
      name: 'Default bank',
      accountNumber: '1103',
      rootType: 'asset',
      accountType: 'bank',
    })
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.otherBank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedBankAccountRow(ACCOUNTING.otherBank)
    // The mapping of the transfer exists, but it is disabled.
    await seedTransferMode(ACCOUNTING.bank, false)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001021', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    // The payment is refused, not silently re-routed to the default bank.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.otherBank)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('refuses a bank transfer whose payment method mapping names no account', async () => {
    await seedAccounts()
    await seedAccount({
      id: ACCOUNTING.otherBank,
      name: 'Default bank',
      accountNumber: '1103',
      rootType: 'asset',
      accountType: 'bank',
    })
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.otherBank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedBankAccountRow(ACCOUNTING.otherBank)
    // The mapping of the transfer exists and it is enabled, but it names no
    // account: the settlement may not fall back to the default bank the
    // company configured for another purpose.
    await seedTransferMode(null)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001031', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    // The payment is refused, not silently re-routed to the default bank.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.otherBank)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('refuses a bank transfer whose bank account is not an asset of the company', async () => {
    await seedAccounts()
    // The account the transfer leaves says it is a bank, but it is not an
    // asset of the company: the classification of the locked row decides.
    await fixture.query(
      'UPDATE public.chart_of_accounts SET root_type = $2 WHERE id = $1',
      [ACCOUNTING.bank, 'expense'],
    )
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001032', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('refuses a settlement whose bank account is not in the currency of the settlement', async () => {
    await seedAccounts()
    // The bank account of the transfer is in another currency than the company.
    await fixture.query('UPDATE public.chart_of_accounts SET currency = $2 WHERE id = $1', [
      ACCOUNTING.bank,
      'USD',
    ])
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001022', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    // Nothing was posted into a currency the settlement does not carry.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
  })

  it('refuses a settlement whose commission cost account is not in the currency of the settlement', async () => {
    await seedAccounts()
    // The commission cost account of the company is in another currency.
    await fixture.query('UPDATE public.chart_of_accounts SET currency = $2 WHERE id = $1', [
      ACCOUNTING.expense,
      'USD',
    ])
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001023', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('posts the commission cost into the configured commission cost account and not into the general expense account', async () => {
    await seedAccounts()
    await seedAccount({
      id: ACCOUNTING.commissionCost,
      name: 'Commission cost',
      accountNumber: '5102',
      rootType: 'expense',
      accountType: 'cost_of_goods_sold',
    })
    await seedAccount({
      id: ACCOUNTING.generalExpense,
      name: 'General expense',
      accountNumber: '5103',
      rootType: 'expense',
      accountType: 'expense_account',
    })
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.generalExpense,
      cogsAccountId: ACCOUNTING.commissionCost,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.bank)
    await seedBankAccountRow(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001024', totalAmount: '18.000' })

    const response = await pay(id)
    expect(response.status).toBe(200)

    // The cost of the commission is the configured commission cost account
    // (plan.md section 5), never the general expense account.
    const legs = await legsOf(id)
    const debitLeg = legs.find((leg) => leg.debit !== '0.000')
    expect(debitLeg?.account_id).toBe(ACCOUNTING.commissionCost)
    expect(debitLeg?.debit).toBe('18.000')
    expect(await balanceOf(ACCOUNTING.commissionCost)).toBe('18.000')
    expect(await balanceOf(ACCOUNTING.generalExpense)).toBe('0.000')
  })

  it('refuses a commission cost account whose type cannot carry a commission cost', async () => {
    await seedAccounts()
    // The commission cost account of the company is an account of the wrong
    // type: a bank account can never carry a commission cost.
    await seedAccount({
      id: ACCOUNTING.invalidCost,
      name: 'Account of an invalid type',
      accountNumber: '5104',
      rootType: 'asset',
      accountType: 'bank',
    })
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: null,
      cogsAccountId: ACCOUNTING.invalidCost,
      salaryExpenseAccountId: null,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001025', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.invalidCost)).toBe('0.000')
  })

  it('refuses a settlement whose commission cost account is the bank account', async () => {
    await seedAccounts()
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    // The commission cost account of the company is the bank account itself.
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: null,
      cogsAccountId: ACCOUNTING.bank,
      salaryExpenseAccountId: null,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001026', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('refuses an exact voucher whose debit and credit are both negative', async () => {
    await seedAccounts()
    await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })

    // The salon payment path cannot reach this state, so the writer is called
    // directly: a debit of -1.000 and a credit of -1.000 are balanced, and the
    // account movement they describe is the reverse of the one that is meant.
    await expect(
      fixture.inTenantTransaction(ids.tenantA, '*', async (tx) =>
        createExactGLEntries(tx, {
          tenantId: ids.tenantA,
          postingDate: '2026-12-01',
          voucherType: 'commission_payout',
          voucherId: randomUUID(),
          voucherNumber: 'PAY-001027',
          fiscalYearId: ACCOUNTING.fiscalYear,
          entries: [
            { accountId: ACCOUNTING.expense, debit: '-1.000', credit: '0.000' },
            { accountId: ACCOUNTING.bank, debit: '0.000', credit: '-1.000' },
          ],
        }),
      ),
    ).rejects.toThrow()

    // Nothing was written and no account moved the wrong way.
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('refuses an exact voucher that carries a negative leg inside a balanced voucher', async () => {
    await seedAccounts()
    await seedAccount({
      id: ACCOUNTING.generalExpense,
      name: 'General expense',
      accountNumber: '5103',
      rootType: 'expense',
      accountType: 'expense_account',
    })
    await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })

    // The debits and the credits of the voucher balance, and one of the legs
    // is negative: the balance check alone lets it through.
    await expect(
      fixture.inTenantTransaction(ids.tenantA, '*', async (tx) =>
        createExactGLEntries(tx, {
          tenantId: ids.tenantA,
          postingDate: '2026-12-01',
          voucherType: 'commission_payout',
          voucherId: randomUUID(),
          voucherNumber: 'PAY-001028',
          fiscalYearId: ACCOUNTING.fiscalYear,
          entries: [
            { accountId: ACCOUNTING.expense, debit: '-1.000', credit: '0.000' },
            { accountId: ACCOUNTING.generalExpense, debit: '2.000', credit: '0.000' },
            { accountId: ACCOUNTING.bank, debit: '0.000', credit: '1.000' },
          ],
        }),
      ),
    ).rejects.toThrow()

    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.generalExpense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('refuses a settlement when no commission cost account is configured, and never falls back to the general expense account', async () => {
    await seedAccounts()
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    // The company configured no commission cost account. Its general expense
    // account and its salary expense account are other accounts: a
    // settlement may never post the cost of a commission into one of them
    // (plan.md section 5, P1-2 of the review of the station).
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      cogsAccountId: null,
      salaryExpenseAccountId: ACCOUNTING.expense,
      bankAccountId: ACCOUNTING.bank,
      cashAccountId: ACCOUNTING.cash,
    })
    await seedTransferMode(ACCOUNTING.bank)
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001029', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    // Nothing was posted, and the general expense account carries nothing.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
  })

  it('refuses a settlement when no bank account is configured, and never falls back to a bank of the company', async () => {
    await seedAccounts()
    // The company has a bank account row, but it configured no bank account
    // for its settlements and no mapping of the transfer: the first active
    // bank of the company is not a configuration of the settlement (P1-2 of
    // the review of the station).
    await seedBankAccountRow(ACCOUNTING.bank)
    const fiscalYearId = await seedFiscalYear({
      name: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })
    await seedSettings({
      autoPost: true,
      fiscalYearId,
      expenseAccountId: ACCOUNTING.expense,
      bankAccountId: null,
      cashAccountId: ACCOUNTING.cash,
    })
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedApproved({ payoutNo: 'PAY-001030', totalAmount: '18.000' })
    const before = await headerOf(id)

    const response = await pay(id)
    await expectRefusedPosting(response)

    // Nothing was posted, and no bank of the company was credited.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
    expect(await balanceOf(ACCOUNTING.bank)).toBe('0.000')
    expect(await balanceOf(ACCOUNTING.expense)).toBe('0.000')
  })
})