/** @jest-environment node */

/**
 * Station 4.6, T028: the settlement queue and the bank-transfer payment contract
 * of the salon commission statement (contracts/api.md sections 8, 9 and 11,
 * spec.md US3 and FR-022 to FR-025, data-model.md sections 2.2, 2.3 and 5).
 *
 * The suite runs the real tenant helpers on a migrated PGlite database and
 * calls the routes of the station, so every assertion is about the HTTP
 * contract: what the queue may disclose, what a payer may send, what the server
 * records, and what a refused request leaves untouched.
 *
 * `GET /api/salon-statements/payable` exists and answers the projection of
 * `listPayableSalonStatements`; `POST /api/salon-statements/{id}/pay` does not
 * exist yet (tasks.md T037). Both are resolved inside each test, so a missing
 * route fails the test that needs it with the name of the module, and the type
 * check of the repository stays green meanwhile.
 *
 * What the suite binds to:
 *
 *   - The payment answers are the bodies of contracts/api.md section 9, and the
 *     refusals are the codes of section 11.
 *   - `paidAt` is the instant the server sampled: the suites of the station
 *     drive it with the operation clock of the fixture.
 *   - A queue item exposes the evidence section 8 lists: statement identity,
 *     number, employee identity and name, month, edition, currency, the exact
 *     approved amount due, the rounded payable amount, the approval identity
 *     and instant, the current settlement eligibility and the actionable
 *     unavailability reason. The projection of T037 names its own fields, so
 *     the suite asserts the VALUES of that evidence (one level deep, whatever
 *     the field is called) and the absence of everything section 8 excludes.
 *     An eligible item exposes no other text at all, so a reason cannot hide in
 *     an unexpected field.
 *   - A malformed query of the queue is refused with 400; the shared validation
 *     answer of the repository carries no station code, so the suite does not
 *     pin one.
 *   - A request without `paymentMethod`, and a reference longer than the 255
 *     characters of data-model.md section 2, are refused with 400; the error
 *     table does not name a code for either, so the suite does not pin one.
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
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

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

function getRequest(path: string): NextRequest {
  return new NextRequest('http://localhost' + path, { method: 'GET' })
}

async function actAs(userId: string, tenantId: string): Promise<Salon46Session> {
  const session = await fixture.session(userId, tenantId)
  mockAuthWithCompany.mockResolvedValue(session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
  return session
}

const LIST_ROUTE = '@/app/api/salon-statements/route'
const DETAIL_ROUTE = '@/app/api/salon-statements/[id]/route'
const PAYABLE_ROUTE = '@/app/api/salon-statements/payable/route'
const APPROVE_ROUTE = '@/app/api/salon-statements/[id]/approve/route'
const PAY_ROUTE = '@/app/api/salon-statements/[id]/pay/route'

async function jsonOf<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T
}

async function queue(search = ''): Promise<Response> {
  return callRoute(PAYABLE_ROUTE, 'GET', getRequest('/api/salon-statements/payable' + search))
}

async function pay(
  id: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return callRoute(
    PAY_ROUTE,
    'POST',
    postRequest('/api/salon-statements/' + id + '/pay', body, headers),
    { id },
  )
}

const TRANSFER = { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-018' }

async function earn(
  userId: string,
  branchId: string,
  amount: string,
): Promise<{ saleId: string; lineId: string }> {
  return fixture.postEarn({
    tenantId: ids.tenantA,
    branchId,
    performers: [{ userId, shareBps: 10000 }],
    amount,
  })
}

/** Prepares (or refreshes) the draft of a stream through the route of the station. */
async function prepareDraft(input: {
  userId: string
  month: string
  currency?: string
}): Promise<{ id: string; reviewDigest: string }> {
  const response = await callRoute(
    LIST_ROUTE,
    'POST',
    postRequest('/api/salon-statements', {
      userId: input.userId,
      month: input.month,
      currency: input.currency ?? 'KWD',
    }),
  )
  if (response.status !== 200 && response.status !== 201) {
    throw new Error('The preparation answered ' + response.status)
  }
  const body = await jsonOf<Record<string, unknown>>(response)
  return { id: String(body.id), reviewDigest: String(body.reviewDigest) }
}

async function approve(id: string, body: unknown): Promise<Response> {
  return callRoute(
    APPROVE_ROUTE,
    'POST',
    postRequest('/api/salon-statements/' + id + '/approve', body),
    { id },
  )
}

interface HeaderRow {
  status: string
  disposition: string | null
  total_amount: string
  commissions_count: number
  approved_by: string | null
  approved_at: string | null
  paid_by: string | null
  paid_at: string | null
  payment_method: string | null
  payment_reference: string | null
  settled_amount: string | null
  auto_posted: boolean | null
  posting_note: string | null
  employee_name: string
  currency: string
  edition: number
  period_start: string
  payout_no: string
}

async function headerOf(id: string): Promise<HeaderRow> {
  const [row] = await fixture.query<HeaderRow>(
    'SELECT status, disposition, total_amount::text AS total_amount, commissions_count, approved_by,' +
      ' to_char(approved_at AT TIME ZONE $$UTC$$, $$YYYY-MM-DD"T"HH24:MI:SS.MS"Z"$$) AS approved_at,' +
      ' paid_by, to_char(paid_at AT TIME ZONE $$UTC$$, $$YYYY-MM-DD"T"HH24:MI:SS.MS"Z"$$) AS paid_at,' +
      ' payment_method, payment_reference, settled_amount::text AS settled_amount, auto_posted,' +
      ' posting_note, employee_name, currency, edition, period_start::text AS period_start, payout_no' +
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

/** The accounting evidence of the company. */
async function vouchersOf(): Promise<number> {
  return countOf('SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1', [
    ids.tenantA,
  ])
}

interface SeedInput {
  payoutNo: string
  totalAmount: string
  status: 'draft' | 'approved' | 'paid'
  disposition?: 'payable' | 'closed_zero' | 'carry_forward'
  currency?: string
  periodStart?: string
  periodEnd?: string
  userId?: string
  tenantId?: string
  employeeName?: string
  createdBy?: string
  approvedBy?: string
  approvedAt?: string
  paidBy?: string
  paidAt?: string
  paymentReference?: string
}

/** A salon statement written with the columns of data-model.md section 2. */
async function seedStatement(input: SeedInput): Promise<string> {
  const id = randomUUID()
  const approved = input.status !== 'draft'
  const paid = input.status === 'paid'
  // The lifecycle of the station: a salon statement is CREATED as a draft,
  // APPROVED afterwards and PAID last (P2-4 of the third review).
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
      ' created_by, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, \'draft\', 1, $11, $12,' +
      ' $13::timestamptz)',
    [
      id,
      input.tenantId ?? ids.tenantA,
      'salon',
      input.payoutNo,
      input.userId ?? ids.stylistA,
      input.employeeName ?? 'Stylist One',
      input.currency ?? 'KWD',
      input.periodStart ?? '2026-11-01',
      input.periodEnd ?? '2026-11-30',
      1,
      input.totalAmount,
      input.createdBy ?? ids.managerA,
      '2026-11-01T08:00:00.000Z',
    ],
  )
  if (approved) {
    await fixture.query(
      "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
        " approved_at = $3::timestamptz, disposition = $4 WHERE id = $1",
      [
        id,
        input.approvedBy ?? ids.managerA,
        input.approvedAt ?? '2026-12-01T07:00:00.000Z',
        input.disposition ?? 'payable',
      ],
    )
  }
  if (paid) {
    await fixture.query(
      "UPDATE public.commission_payouts SET status = 'paid', paid_by = $2," +
        " paid_at = $3::timestamptz, payment_method = 'bank_transfer', payment_reference = $4," +
        ' settled_amount = $5, auto_posted = false,' +
        " posting_note = 'posting skipped: auto-post off' WHERE id = $1",
      [
        id,
        input.paidBy ?? ids.payerA,
        input.paidAt ?? '2026-12-01T08:00:00.000Z',
        input.paymentReference ?? 'BANK-20261101-001',
        input.totalAmount,
      ],
    )
  }
  return id
}

/** Every value of a queue item, one level deep, whatever the projection calls its fields. */
function valuesOf(item: Record<string, unknown>): unknown[] {
  const values: unknown[] = []
  for (const value of Object.values(item)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      values.push(...Object.values(value as Record<string, unknown>))
    } else {
      values.push(value)
    }
  }
  return values
}

/** The texts of a queue item that are not part of the evidence the suite expects. */
function extraTextsOf(item: Record<string, unknown>, known: readonly string[]): string[] {
  const allowed = new Set(known)
  return valuesOf(item).filter(
    (value): value is string => typeof value === 'string' && !allowed.has(value),
  )
}

/** True when one value of the item is the instant, in ISO 8601 UTC. */
function carriesInstant(item: Record<string, unknown>, prefix: string): boolean {
  return valuesOf(item).some(
    (value) => typeof value === 'string' && value.startsWith(prefix) && value.endsWith('Z'),
  )
}

const ACCOUNTING = {
  fiscalYear: '77777777-1111-4111-8111-111111114601',
  expense: '77777777-1111-4111-8111-111111114602',
  bank: '77777777-1111-4111-8111-111111114603',
  cash: '77777777-1111-4111-8111-111111114604',
}

/**
 * An accounting configuration a settlement may post into. Every column that may
 * name the commission cost account points at the same expense account, and
 * every mapping that may name the bank account points at the same bank
 * account, so the suite does not decide which one the implementation reads.
 */
async function seedAccounting(options: { autoPost: boolean; currency?: string }): Promise<void> {
  const currency = options.currency ?? 'KWD'
  await fixture.query(
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      ' VALUES ($1, $2, $3, $4, $5, false)',
    [ACCOUNTING.fiscalYear, ids.tenantA, '2026', '2026-01-01', '2026-12-31'],
  )
  await fixture.query(
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,' +
      ' is_group, currency, balance, is_active) VALUES' +
      " ($1, $4, 'Commission expense', '5101', 'expense', 'expense_account', false, $5, '0.000', true)," +
      " ($2, $4, 'Bank account', '1102', 'asset', 'bank', false, $5, '0.000', true)," +
      " ($3, $4, 'Cash account', '1101', 'asset', 'cash', false, $5, '0.000', true)",
    [ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, ids.tenantA, currency],
  )
  await fixture.query(
    'UPDATE public.accounting_settings SET auto_post_sales = $1, current_fiscal_year_id = $2,' +
      ' default_expense_account_id = $3, default_cogs_account_id = $3,' +
      ' default_salary_expense_account_id = $3, default_bank_account_id = $4,' +
      ' default_cash_account_id = $5 WHERE tenant_id = $6',
    [
      options.autoPost,
      ACCOUNTING.fiscalYear,
      ACCOUNTING.expense,
      ACCOUNTING.bank,
      ACCOUNTING.cash,
      ids.tenantA,
    ],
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

describe('station 4.6 US3: the settlement queue and the payment contract (PGlite)', () => {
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

  it('lists only the approved payable statements with the minimum a settlement needs', async () => {
    await actAs(ids.payerA, ids.tenantA)

    const payableId = await seedStatement({
      payoutNo: 'PAY-000901',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })
    // A statement of a currency this company cannot settle: listed, not payable.
    const sarId = await seedStatement({
      payoutNo: 'PAY-000902',
      totalAmount: '10.005',
      currency: 'SAR',
      status: 'approved',
      disposition: 'payable',
    })
    await seedStatement({
      payoutNo: 'PAY-000903',
      totalAmount: '0.000',
      status: 'approved',
      disposition: 'closed_zero',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })
    await seedStatement({
      payoutNo: 'PAY-000904',
      totalAmount: '-2.000',
      status: 'approved',
      disposition: 'carry_forward',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
    })
    await seedStatement({
      payoutNo: 'PAY-000905',
      totalAmount: '5.000',
      status: 'draft',
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
    })
    await seedStatement({
      payoutNo: 'PAY-000906',
      totalAmount: '7.000',
      status: 'paid',
      disposition: 'payable',
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
    })
    await fixture.seedLegacyPayout({
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000907',
      userId: ids.stylistA,
      totalAmount: '3.000',
      commissionsCount: 1,
      status: 'approved',
      createdBy: ids.managerA,
    })

    const response = await queue()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await jsonOf<{
      items: Array<Record<string, unknown>>
      page: number
      pageSize: number
      total: number
    }>(response)
    expect(body.total).toBe(2)
    expect(body.items).toHaveLength(2)
    expect(body.page).toBe(1)
    expect(body.pageSize).toBe(25)

    const settleable = body.items.find((item) => String(item.id) === payableId)
    const unsettleable = body.items.find((item) => String(item.id) === sarId)
    expect(settleable).toBeDefined()
    expect(unsettleable).toBeDefined()
    const kwd = settleable as Record<string, unknown>
    const sar = unsettleable as Record<string, unknown>

    // The evidence of contracts/api.md section 8.
    const kwdValues = valuesOf(kwd)
    expect(kwdValues).toContain('PAY-000901')
    expect(kwdValues).toContain('2026-11')
    expect(kwdValues).toContain(1)
    expect(kwdValues).toContain('KWD')
    expect(kwdValues).toContain('18.000')
    expect(kwdValues).toContain(ids.stylistA)
    expect(kwdValues).toContain('Stylist One')
    expect(kwdValues).toContain(ids.managerA)
    expect(kwdValues).toContain(true)
    expect(carriesInstant(kwd, '2026-12-01T07:00:00')).toBe(true)
    // An eligible statement carries no unavailability reason, whatever its name.
    expect(
      extraTextsOf(kwd, [
        payableId,
        'PAY-000901',
        '2026-11',
        'KWD',
        '18.000',
        'Stylist One',
        ids.stylistA,
        ids.managerA,
        '2026-12-01T07:00:00.000Z',
        '2026-12-01T07:00:00Z',
      ]),
    ).toEqual([])

    // The rounded payable amount and the exact approved amount are both there.
    const sarValues = valuesOf(sar)
    expect(sarValues).toContain('PAY-000902')
    expect(sarValues).toContain('SAR')
    expect(sarValues).toContain('10.005')
    expect(sarValues).toContain('10.01')
    expect(sarValues).toContain(false)
    const reasons = extraTextsOf(sar, [
      sarId,
      'PAY-000902',
      '2026-11',
      'SAR',
      '10.005',
      '10.01',
      'Stylist One',
      ids.stylistA,
      ids.managerA,
      '2026-12-01T07:00:00.000Z',
      '2026-12-01T07:00:00Z',
    ])
    expect(reasons.length).toBeGreaterThan(0)

    // Section 8 excludes the evidence of the statement itself.
    const text = JSON.stringify(body)
    for (const forbidden of [
      'events',
      'carrySources',
      'sourceSaleId',
      'reviewDigest',
      'gross',
      'deductions',
      'commissionAmount',
      'PAY-000903',
      'PAY-000904',
      'PAY-000905',
      'PAY-000906',
      'PAY-000907',
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('keeps the drafts and the full commission evidence away from an accounting-only payer', async () => {
    await actAs(ids.payerA, ids.tenantA)
    const draftId = await seedStatement({
      payoutNo: 'PAY-000911',
      totalAmount: '5.000',
      status: 'draft',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })

    // The payer holds manageAccounting and not manageCommissions (Q4 A).
    const history = await callRoute(LIST_ROUTE, 'GET', getRequest('/api/salon-statements'))
    expect(history.status).toBe(403)
    const detail = await callRoute(
      DETAIL_ROUTE,
      'GET',
      getRequest('/api/salon-statements/' + draftId),
      { id: draftId },
    )
    expect(detail.status).toBe(403)
    expect(JSON.stringify(await jsonOf(detail))).not.toContain('5.000')

    // The queue answers, and it carries no draft.
    const response = await queue()
    expect(response.status).toBe(200)
    const body = await jsonOf<{ items: Array<Record<string, unknown>>; total: number }>(response)
    expect(body.total).toBe(0)
    expect(body.items).toHaveLength(0)
    expect(JSON.stringify(body)).not.toContain('PAY-000911')
  })

  it('filters the queue by month and currency, pages it, and refuses a malformed filter', async () => {
    await actAs(ids.payerA, ids.tenantA)
    await seedStatement({ payoutNo: 'PAY-000921', totalAmount: '18.000', status: 'approved' })
    await seedStatement({
      payoutNo: 'PAY-000922',
      totalAmount: '9.000',
      status: 'approved',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })
    const sarId = await seedStatement({
      payoutNo: 'PAY-000923',
      totalAmount: '10.005',
      currency: 'SAR',
      status: 'approved',
    })

    const all = await jsonOf<{ total: number; items: Array<Record<string, unknown>> }>(await queue())
    expect(all.total).toBe(3)

    const november = await jsonOf<{ total: number; items: Array<Record<string, unknown>> }>(
      await queue('?month=2026-11'),
    )
    expect(november.total).toBe(2)

    const byCurrency = await jsonOf<{ total: number; items: Array<Record<string, unknown>> }>(
      await queue('?currency=SAR'),
    )
    expect(byCurrency.total).toBe(1)
    expect(String(byCurrency.items[0].id)).toBe(sarId)

    const paged = await jsonOf<{
      total: number
      page: number
      pageSize: number
      items: Array<Record<string, unknown>>
    }>(await queue('?page=2&pageSize=1'))
    expect(paged.total).toBe(3)
    expect(paged.items).toHaveLength(1)
    expect(paged.page).toBe(2)
    expect(paged.pageSize).toBe(1)

    const malformed = await queue('?month=2026-13')
    expect(malformed.status).toBe(400)
  })

  it('records a completed bank transfer when auto-post is off', async () => {
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedStatement({
      payoutNo: 'PAY-000931',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })
    const before = await headerOf(id)

    const response = await pay(id, TRANSFER)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      id,
      status: 'PAID',
      currency: 'KWD',
      due: '18.000',
      settled: '18.000',
      difference: '0.000',
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-20261201-018',
      paidBy: ids.payerA,
      autoPosted: false,
      postingNote: 'posting skipped: auto-post off',
      voucher: null,
    })
    // The instant the server sampled, never one of the client.
    expect(new Date(String(body.paidAt)).toISOString()).toBe('2026-12-01T08:00:00.000Z')
    expect(String(body.paidAt).endsWith('Z')).toBe(true)

    const after = await headerOf(id)
    expect(after).toMatchObject({
      status: 'paid',
      disposition: 'payable',
      paid_by: ids.payerA,
      paid_at: '2026-12-01T08:00:00.000Z',
      payment_method: 'bank_transfer',
      payment_reference: 'BANK-20261201-018',
      settled_amount: '18.000',
      auto_posted: false,
      posting_note: 'posting skipped: auto-post off',
    })
    // The approved evidence is frozen (data-model.md section 2.3).
    expect(after.total_amount).toBe(before.total_amount)
    expect(after.approved_by).toBe(before.approved_by)
    expect(after.approved_at).toBe(before.approved_at)
    expect(after.employee_name).toBe(before.employee_name)
    expect(after.edition).toBe(before.edition)
    expect(after.payout_no).toBe(before.payout_no)
    expect(after.period_start).toBe(before.period_start)

    // An OFF settlement creates no voucher.
    expect(await vouchersOf()).toBe(0)
  })

  it('records the voucher of a completed bank transfer when auto-post is on', async () => {
    await seedAccounting({ autoPost: true })
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedStatement({
      payoutNo: 'PAY-000932',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })

    const response = await pay(id, TRANSFER)
    expect(response.status).toBe(200)
    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      id,
      status: 'PAID',
      settled: '18.000',
      difference: '0.000',
      autoPosted: true,
      postingNote: null,
      voucher: { type: 'commission_payout', id },
    })

    expect(await headerOf(id)).toMatchObject({
      status: 'paid',
      auto_posted: true,
      posting_note: null,
      settled_amount: '18.000',
    })
    // Exactly one balanced voucher, identified by the statement (FR-026).
    expect(await vouchersOf()).toBe(2)
    expect(
      await countOf(
        'SELECT count(*)::int AS rows FROM public.gl_entries' +
          " WHERE tenant_id = $1 AND voucher_type = 'commission_payout' AND voucher_id = $2::uuid",
        [ids.tenantA, id],
      ),
    ).toBe(2)
  })

  it('requires manageAccounting, company-wide scope and an active membership', async () => {
    const id = await seedStatement({
      payoutNo: 'PAY-000941',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })
    const before = await headerOf(id)

    // A branch-limited payer holds manageAccounting and a branch scope: the
    // company screen refuses before any evidence is read.
    const scopedPayer = '0000a009-1111-4111-8111-111111114601'
    await fixture.query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode,' +
        ' is_active, account_id) VALUES ($1, $2, $3, $4, $5, $6, $7, true, NULL)',
      [
        scopedPayer,
        ids.tenantA,
        'scopedpayer@salon46a.test',
        'h',
        'Scoped payer',
        'accounts_manager',
        'scoped',
      ],
    )
    await fixture.query(
      'INSERT INTO public.user_scopes (id, tenant_id, user_id, branch_id, created_by)' +
        ' VALUES ($1, $2, $3, $4, $5)',
      [randomUUID(), ids.tenantA, scopedPayer, ids.branchKuwait, ids.managerA],
    )
    await actAs(scopedPayer, ids.tenantA)
    const scoped = await pay(id, TRANSFER)
    expect(scoped.status).toBe(403)
    const scopedBody = await jsonOf(scoped)
    expect(String(scopedBody.code ?? scopedBody.reason ?? '')).toBe('COMPANY_SCOPE_REQUIRED')
    const scopedQueue = await queue()
    expect(scopedQueue.status).toBe(403)

    // A commission manager holds manageCommissions and not manageAccounting.
    await actAs(ids.managerA, ids.tenantA)
    const manager = await pay(id, TRANSFER)
    expect(manager.status).toBe(403)
    const managerBody = await jsonOf(manager)
    const managerQueue = await queue()
    expect(managerQueue.status).toBe(403)

    // An actor with neither permission.
    await actAs(ids.nobodyA, ids.tenantA)
    const nobody = await pay(id, TRANSFER)
    expect(nobody.status).toBe(403)
    const nobodyBody = await jsonOf(nobody)

    // An actor whose account membership was revoked.
    await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, false)
    await actAs(ids.dualA, ids.tenantA)
    const revoked = await pay(id, TRANSFER)
    expect(revoked.status).toBe(403)
    const revokedBody = await jsonOf(revoked)

    for (const body of [managerBody, nobodyBody, revokedBody]) {
      const text = JSON.stringify(body)
      for (const forbidden of ['18.000', 'PAY-000941', 'BANK-20261201-018', 'totals', 'events']) {
        expect(text).not.toContain(forbidden)
      }
    }

    // No refused actor settled anything.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
  })

  it('refuses an unsupported method and a missing or blank reference', async () => {
    await actAs(ids.payerA, ids.tenantA)
    const id = await seedStatement({
      payoutNo: 'PAY-000951',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })
    const before = await headerOf(id)

    const refusals: Array<{ body: unknown; code: string }> = [
      {
        body: { paymentMethod: 'cash', paymentReference: 'BANK-1' },
        code: 'INVALID_PAYMENT_METHOD',
      },
      {
        body: { paymentMethod: 'cheque', paymentReference: 'BANK-1' },
        code: 'INVALID_PAYMENT_METHOD',
      },
      {
        body: { paymentMethod: 'card', paymentReference: 'BANK-1' },
        code: 'INVALID_PAYMENT_METHOD',
      },
      { body: { paymentMethod: 'bank_transfer' }, code: 'PAYMENT_REFERENCE_REQUIRED' },
      {
        body: { paymentMethod: 'bank_transfer', paymentReference: '' },
        code: 'PAYMENT_REFERENCE_REQUIRED',
      },
      {
        body: { paymentMethod: 'bank_transfer', paymentReference: '   ' },
        code: 'PAYMENT_REFERENCE_REQUIRED',
      },
    ]

    for (const refusal of refusals) {
      const response = await pay(id, refusal.body)
      expect(response.status).toBe(400)
      expect(String((await jsonOf(response)).code ?? '')).toBe(refusal.code)
    }

    // A method that is missing and a reference longer than 255 characters are
    // malformed requests; the error table names no code for either.
    const noMethod = await pay(id, { paymentReference: 'BANK-1' })
    expect(noMethod.status).toBe(400)
    const tooLong = await pay(id, {
      paymentMethod: 'bank_transfer',
      paymentReference: 'B'.repeat(256),
    })
    expect(tooLong.status).toBe(400)

    // Nothing was settled by a refused request.
    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)

    // A reference with surrounding spaces is stored trimmed.
    const accepted = await pay(id, {
      paymentMethod: 'bank_transfer',
      paymentReference: '  BANK-20261201-018  ',
    })
    expect(accepted.status).toBe(200)
    expect((await jsonOf(accepted)).paymentReference).toBe('BANK-20261201-018')
    expect((await headerOf(id)).payment_reference).toBe('BANK-20261201-018')
  })

  it('refuses every server-controlled field of the request', async () => {
    await actAs(ids.payerA, ids.tenantA)
    const id = await seedStatement({
      payoutNo: 'PAY-000961',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })
    const before = await headerOf(id)

    // The client never supplies the amount, the currency, the payer, the time,
    // the account, the posting outcome or the fiscal year (contracts/api.md
    // section 9).
    const forbidden = [
      { amount: '1.000' },
      { settled: '1.000' },
      { settledAmount: '1.000' },
      { due: '1.000' },
      { currency: 'KWD' },
      { paidBy: ids.managerA },
      { paidAt: '2026-12-01T08:00:00.000Z' },
      { autoPosted: true },
      { postingNote: 'posting skipped: auto-post off' },
      { voucher: { type: 'commission_payout', id } },
      { accountId: ACCOUNTING.bank },
      { bankAccountId: ACCOUNTING.bank },
      { expenseAccountId: ACCOUNTING.expense },
      { fiscalYearId: ACCOUNTING.fiscalYear },
      { status: 'PAID' },
      { tenantId: ids.tenantB },
      { unknownField: true },
    ]

    for (const extra of forbidden) {
      const response = await pay(id, { ...TRANSFER, ...extra })
      expect(response.status).toBe(400)
      expect(String((await jsonOf(response)).code ?? '')).toBe('INVALID_REQUEST')
    }

    expect(await headerOf(id)).toEqual(before)
    expect(await vouchersOf()).toBe(0)
  })

  it('refuses a closed, a carried, a draft, a paid and a mismatched statement, and answers a foreign one like a missing one', async () => {
    await actAs(ids.payerA, ids.tenantA)

    const closedId = await seedStatement({
      payoutNo: 'PAY-000971',
      totalAmount: '0.000',
      status: 'approved',
      disposition: 'closed_zero',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })
    const carriedId = await seedStatement({
      payoutNo: 'PAY-000972',
      totalAmount: '-2.000',
      status: 'approved',
      disposition: 'carry_forward',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
    })
    const draftId = await seedStatement({
      payoutNo: 'PAY-000973',
      totalAmount: '5.000',
      status: 'draft',
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
    })
    const paidId = await seedStatement({
      payoutNo: 'PAY-000974',
      totalAmount: '7.000',
      status: 'paid',
      disposition: 'payable',
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
    })
    const mismatchedId = await seedStatement({
      payoutNo: 'PAY-000975',
      totalAmount: '10.005',
      currency: 'SAR',
      status: 'approved',
      disposition: 'payable',
    })
    const foreignId = await seedStatement({
      payoutNo: 'PAY-000976',
      totalAmount: '4.000',
      status: 'approved',
      disposition: 'payable',
      tenantId: ids.tenantB,
      userId: ids.stylistB,
      employeeName: 'Stylist B',
      createdBy: ids.ownerB,
    })
    const legacyId = await fixture.seedLegacyPayout({
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000977',
      userId: ids.stylistA,
      totalAmount: '3.000',
      commissionsCount: 1,
      status: 'approved',
      createdBy: ids.managerA,
    })

    const recorded = {
      closed: await headerOf(closedId),
      carried: await headerOf(carriedId),
      draft: await headerOf(draftId),
      paid: await headerOf(paidId),
      mismatched: await headerOf(mismatchedId),
    }

    for (const id of [closedId, carriedId]) {
      const response = await pay(id, TRANSFER)
      expect(response.status).toBe(409)
      expect(String((await jsonOf(response)).code ?? '')).toBe('NOT_PAYABLE')
    }

    for (const id of [draftId, paidId]) {
      const response = await pay(id, TRANSFER)
      expect(response.status).toBe(409)
      expect(String((await jsonOf(response)).code ?? '')).toBe('INVALID_TRANSITION')
    }

    // FR-022: the recorded currency is not the settlement currency of the company.
    const mismatched = await pay(mismatchedId, TRANSFER)
    expect(mismatched.status).toBe(409)
    expect(String((await jsonOf(mismatched)).code ?? '')).toBe('CURRENCY_MISMATCH')

    // A malformed identifier is a malformed request.
    const malformed = await pay('not-a-uuid', TRANSFER)
    expect(malformed.status).toBe(400)
    expect(String((await jsonOf(malformed)).code ?? '')).toBe('INVALID_REQUEST')

    // An unknown, a foreign and a legacy statement answer the same body.
    const unknown = await pay(randomUUID(), TRANSFER)
    expect(unknown.status).toBe(404)
    const unknownBody = await jsonOf(unknown)
    expect(String(unknownBody.code ?? '')).toBe('STATEMENT_NOT_FOUND')
    for (const id of [foreignId, legacyId]) {
      const response = await pay(id, TRANSFER)
      expect(response.status).toBe(404)
      expect(await jsonOf(response)).toEqual(unknownBody)
    }

    // No refused request settled anything.
    expect(await headerOf(closedId)).toEqual(recorded.closed)
    expect(await headerOf(carriedId)).toEqual(recorded.carried)
    expect(await headerOf(draftId)).toEqual(recorded.draft)
    expect(await headerOf(paidId)).toEqual(recorded.paid)
    expect(await headerOf(mismatchedId)).toEqual(recorded.mismatched)
    expect(await vouchersOf()).toBe(0)
  })

  it('records one settlement for a replayed key, refuses a conflicting retry and refuses a replay to a payer who lost the access', async () => {
    // The payer of this test holds an account membership, so the replay can be
    // refused after the access is revoked (contracts/api.md section 2).
    await actAs(ids.dualA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const id = await seedStatement({
      payoutNo: 'PAY-000981',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })

    const key = randomUUID()
    const first = await pay(id, TRANSFER, { 'Idempotency-Key': key })
    expect(first.status).toBe(200)
    const firstBody = await jsonOf(first)
    const recorded = await headerOf(id)

    // The same confirmed action, retried with its key: the original answer.
    const replay = await pay(id, TRANSFER, { 'Idempotency-Key': key })
    expect(replay.status).toBe(200)
    expect(await jsonOf(replay)).toEqual(firstBody)

    // The same key with other request facts is a conflicting retry.
    const conflicting = await pay(
      id,
      { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-999' },
      { 'Idempotency-Key': key },
    )
    expect(conflicting.status).toBe(422)

    // Another key and an unkeyed retry are refused as an invalid transition.
    const other = await pay(id, TRANSFER, { 'Idempotency-Key': randomUUID() })
    expect(other.status).toBe(409)
    expect(String((await jsonOf(other)).code ?? '')).toBe('INVALID_TRANSITION')
    const unkeyed = await pay(id, TRANSFER)
    expect(unkeyed.status).toBe(409)
    expect(String((await jsonOf(unkeyed)).code ?? '')).toBe('INVALID_TRANSITION')

    // A malformed key is refused before anything is read.
    const badKey = await pay(id, TRANSFER, { 'Idempotency-Key': 'not-a-uuid' })
    expect(badKey.status).toBe(400)

    // Exactly one settlement.
    expect(await headerOf(id)).toEqual(recorded)
    expect(await vouchersOf()).toBe(0)

    // A payer who lost the access is refused, and the stored answer is not
    // released to them (spec.md US5 scenario 9).
    await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, false)
    const revoked = await pay(id, TRANSFER, { 'Idempotency-Key': key })
    expect(revoked.status).toBe(403)
    expect(JSON.stringify(await jsonOf(revoked))).not.toContain('BANK-20261201-018')

    // The access comes back: the replay answers the original settlement again.
    await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, true)
    const restored = await pay(id, TRANSFER, { 'Idempotency-Key': key })
    expect(restored.status).toBe(200)
    expect(await jsonOf(restored)).toEqual(firstBody)
    expect(await headerOf(id)).toEqual(recorded)
  })

  it('lets one person approve and pay the same statement, and identifies both actions independently', async () => {
    await actAs(ids.dualA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    // November has closed in every applicable earning timezone.
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const approved = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(approved.status).toBe(200)
    expect(await jsonOf(approved)).toMatchObject({
      status: 'APPROVED',
      disposition: 'payable',
      due: '12.500',
      approvedBy: ids.dualA,
    })

    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
    const response = await pay(draft.id, TRANSFER)
    expect(response.status).toBe(200)
    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      id: draft.id,
      status: 'PAID',
      due: '12.500',
      settled: '12.500',
      paidBy: ids.dualA,
    })

    // The two actions are recorded independently (spec.md US3 scenario 12).
    const header = await headerOf(draft.id)
    expect(header).toMatchObject({
      status: 'paid',
      approved_by: ids.dualA,
      approved_at: '2026-12-01T07:00:00.000Z',
      paid_by: ids.dualA,
      paid_at: '2026-12-01T08:00:00.000Z',
      total_amount: '12.500',
      settled_amount: '12.500',
    })
    // The settlement of a real approval claims no event a second time.
    expect(
      await countOf(
        'SELECT count(*)::int AS rows FROM public.salon_statement_lines' +
          ' WHERE tenant_id = $1 AND payout_id = $2 AND claimed',
        [ids.tenantA, draft.id],
      ),
    ).toBe(1)
    expect(await vouchersOf()).toBe(0)
  })

  // ---------------------------------------------------------------------
  // Station 4.6, review finding P2-3: the instant of the settlement is a
  // UTC instant, whatever the timezone of the session of the database that
  // writes it. The column keeps the UTC wall time and the answer formats
  // the stored value directly.
  // ---------------------------------------------------------------------

  it('records the settlement instant in UTC whatever the timezone of the database session is', async () => {
    // The session of the database is not in UTC.
    await fixture.exec("SET TIME ZONE 'Asia/Kuwait'")
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T00:30:00.000Z')
    const id = await seedStatement({
      payoutNo: 'PAY-000961',
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })

    const response = await pay(id, TRANSFER)
    expect(response.status).toBe(200)
    const body = await jsonOf<Record<string, unknown>>(response)
    // The instant is the one the server sampled, in UTC.
    expect(String(body.paidAt)).toBe('2026-12-01T00:30:00.000Z')

    // The column keeps the UTC instant itself, whatever the timezone of the
    // session that wrote it.
    const [stored] = await fixture.query<{ paid_at: string }>(
      'SELECT paid_at::text AS paid_at FROM public.commission_payouts WHERE id = $1',
      [id],
    )
    expect(stored.paid_at.startsWith('2026-12-01 00:30:00')).toBe(true)
  })

  it('LIVE-SETTLE reconciles one approved 7.000 KWD bank payout in trial balance and preserves it on exact replay', async () => {
    const tenantId = ids.tenantA
    const amount = '7.000'
    const zero = '0.000'
    const postingDay = '2026-12-01'
    const paidAt = postingDay + 'T08:00:00.000Z'
    const filters = { fromDate: postingDay, toDate: postingDay }
    await actAs(ids.dualA, tenantId)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '70.000')
    fixture.setOperationInstant(postingDay + 'T07:00:00.000Z')
    const { id, reviewDigest } = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const approval = await approve(id, { reviewDigest })
    expect(approval.status).toBe(200)
    const approved = await headerOf(id)
    expect(approved).toMatchObject({ status: 'approved', disposition: 'payable', total_amount: amount, paid_at: null })

    await seedAccounting({ autoPost: true })
    const generalExpense = randomUUID()
    const fallbackBank = randomUUID()
    await fixture.query(
      'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,' +
        " is_group, currency, balance, is_active) VALUES ($1, $3, 'General expense', '5102', 'expense'," +
        " 'expense_account', false, 'KWD', '0.000', true)," +
        " ($2, $3, 'Fallback bank', '1103', 'asset', 'bank', false, 'KWD', '0.000', true)",
      [generalExpense, fallbackBank, tenantId],
    )
    await fixture.query(
      'UPDATE public.accounting_settings SET default_expense_account_id = $1,' +
        ' default_salary_expense_account_id = $1, default_bank_account_id = $2 WHERE tenant_id = $3',
      [generalExpense, fallbackBank, tenantId],
    )
    await fixture.query('UPDATE public.bank_accounts SET account_id = $1 WHERE tenant_id = $2', [fallbackBank, tenantId])
    const accountIds = [ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, generalExpense, fallbackBank].sort()
    const ledger = () => fixture.query<{
      id: string; account_id: string; debit: string; credit: string; voucher_type: string
      voucher_id: string; voucher_number: string; fiscal_year_id: string; posting_date: string
    }>(
      'SELECT id, account_id, debit::text, credit::text, voucher_type, voucher_id, voucher_number,' +
        ' fiscal_year_id, posting_date::text FROM public.gl_entries WHERE tenant_id = $1 ORDER BY account_id, id',
      [tenantId],
    )
    const balances = () => fixture.query<{ id: string; balance: string }>(
      'SELECT id, balance::text FROM public.chart_of_accounts WHERE tenant_id = $1 ORDER BY id', [tenantId],
    )
    const paymentRows = () => fixture.query<{ payments: number; payment_entries: number }>(
      'SELECT (SELECT count(*)::int FROM public.payments WHERE tenant_id = $1) AS payments,' +
        ' (SELECT count(*)::int FROM public.payment_entries WHERE tenant_id = $1) AS payment_entries',
      [tenantId],
    )
    const claimedLines = () => fixture.query<{ event_id: string; claimed: boolean }>(
      'SELECT event_id, claimed FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2 ORDER BY event_id',
      [tenantId, id],
    )
    const columns = (debit: number, credit: number) => ({
      openingDebit: 0, openingCredit: 0, periodDebit: debit, periodCredit: credit,
      closingDebit: debit, closingCredit: credit,
    })
    const getBooks = async () => {
      const response = await callRoute('@/app/api/accounting/reports/trial-balance/route', 'GET', getRequest(
        '/api/accounting/reports/trial-balance?' + new URLSearchParams(filters).toString(),
      ))
      expect(response.status).toBe(200)
      return jsonOf<{ rows: Array<{ accountId: string } & ReturnType<typeof columns>>;
        totals: ReturnType<typeof columns>; filters: typeof filters }>(response)
    }

    await actAs(ids.payerA, tenantId)
    fixture.setOperationInstant(paidAt)
    const opening = await getBooks()
    expect(opening.filters).toEqual(filters)
    expect(opening.rows.map(row => row.accountId).sort()).toEqual(accountIds)
    for (const row of opening.rows) expect(row).toMatchObject(columns(0, 0))
    expect(opening.totals).toEqual(columns(0, 0))
    const openingBalances = await balances()
    expect(openingBalances).toEqual(accountIds.map(accountId => ({ id: accountId, balance: zero })))
    const linesBefore = await claimedLines()
    expect(linesBefore).toEqual([{ event_id: expect.any(String), claimed: true }])
    expect(await ledger()).toEqual([])
    const noPayments = [{ payments: 0, payment_entries: 0 }]
    expect(await paymentRows()).toEqual(noPayments)

    const transfer = { paymentMethod: 'bank_transfer', paymentReference: 'LIVE-SETTLE-SYNTHETIC' }
    const key = { 'Idempotency-Key': randomUUID() }
    const first = await pay(id, transfer, key)
    expect(first.status).toBe(200)
    const voucher = { type: 'commission_payout', id }
    const paid = await jsonOf(first)
    expect(paid).toMatchObject({
      id, status: 'PAID', currency: 'KWD', due: amount, settled: amount, difference: zero,
      ...transfer, paidBy: ids.payerA, paidAt, autoPosted: true, postingNote: null, voucher,
    })
    const recorded = await headerOf(id)
    expect(recorded).toEqual({
      ...approved, status: 'paid', paid_by: ids.payerA, paid_at: paidAt, settled_amount: amount,
      payment_method: transfer.paymentMethod, payment_reference: transfer.paymentReference,
      auto_posted: true, posting_note: null,
    })
    const voucherFields = {
      voucher_type: voucher.type, voucher_id: voucher.id, voucher_number: approved.payout_no,
      fiscal_year_id: ACCOUNTING.fiscalYear, posting_date: postingDay,
    }
    const posted = await ledger()
    expect(posted).toEqual([
      { ...voucherFields, id: expect.any(String), account_id: ACCOUNTING.expense, debit: amount, credit: zero },
      { ...voucherFields, id: expect.any(String), account_id: ACCOUNTING.bank, debit: zero, credit: amount },
    ])
    const closingBalances = await balances()
    expect(closingBalances).toEqual(accountIds.map(accountId => ({
      id: accountId, balance: accountId === ACCOUNTING.expense ? amount : accountId === ACCOUNTING.bank ? '-' + amount : zero,
    })))
    const closing = await getBooks()
    expect(closing.filters).toEqual(filters)
    expect(closing.rows.map(row => row.accountId).sort()).toEqual(accountIds)
    for (const row of closing.rows) {
      expect(row).toMatchObject(columns(row.accountId === ACCOUNTING.expense ? 7 : 0, row.accountId === ACCOUNTING.bank ? 7 : 0))
    }
    expect(closing.totals).toEqual(columns(7, 7))
    expect(await claimedLines()).toEqual(linesBefore)
    expect(await paymentRows()).toEqual(noPayments)

    fixture.setOperationInstant(postingDay + 'T09:00:00.000Z')
    const replay = await pay(id, transfer, key)
    expect(replay.status).toBe(200)
    expect(await jsonOf(replay)).toEqual(paid)
    expect(await headerOf(id)).toEqual(recorded)
    expect(await ledger()).toEqual(posted)
    expect(await balances()).toEqual(closingBalances)
    expect(await getBooks()).toEqual(closing)
    expect(await claimedLines()).toEqual(linesBefore)
    const paymentsAfterReplay = await paymentRows()
    expect(paymentsAfterReplay).toEqual(noPayments)
    console.info('LIVE-SETTLE bindings', JSON.stringify({
      tenantId, voucher, payoutNo: recorded.payout_no, currency: paid.currency, paidAt,
      lines: linesBefore, opening, openingBalances, posted, closing, closingBalances, paymentsAfterReplay,
    }))
  })
})