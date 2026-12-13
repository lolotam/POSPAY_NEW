/** @jest-environment node */

/**
 * Station 4.6, T013: the preparation contract of the salon commission statement
 * (specs/003-salon-commission-statement/contracts/api.md sections 3-6).
 *
 * The suite runs the real tenant helpers on a migrated PGlite database and
 * calls the routes of the station, so every assertion is about the HTTP
 * contract: the staff picker, the filtered history, the preparation, the
 * refresh, the detail, the refused inputs and the server-controlled fields.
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
    throw new Error(`The route ${specifier} exports no ${handler}`)
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
}

function getRequest(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method: 'GET', headers })
}

function postRequest(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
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

const LIST_ROUTE = '@/app/api/salon-statements/route'
const STAFF_ROUTE = '@/app/api/salon-statements/staff/route'
const DETAIL_ROUTE = '@/app/api/salon-statements/[id]/route'

function listRequest(query = ''): NextRequest {
  return getRequest(`/api/salon-statements${query ? `?${query}` : ''}`)
}

function staffRequest(query = ''): NextRequest {
  return getRequest(`/api/salon-statements/staff${query ? `?${query}` : ''}`)
}

function prepareRequest(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return postRequest('/api/salon-statements', body, headers)
}

function detailRequest(id: string, query = ''): NextRequest {
  return getRequest(`/api/salon-statements/${id}${query ? `?${query}` : ''}`)
}

async function jsonOf<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T
}

/** A salon statement written with the columns of data-model.md section 2. */
async function insertSalonStatement(input: {
  id?: string
  tenantId?: string
  payoutNo: string
  userId: string
  employeeName?: string
  currency?: string
  periodStart: string
  periodEnd: string
  edition?: number
  status?: 'draft' | 'approved'
  commissionsCount?: number
  totalAmount: string
  createdBy?: string
  disposition?: 'payable' | 'closed_zero' | 'carry_forward'
}): Promise<string> {
  const id = input.id ?? randomUUID()
  const status = input.status ?? 'draft'
  const approved = status === 'approved'
  // The lifecycle of the station: a salon statement is CREATED as a draft and
  // APPROVED afterwards (P2-4 of the third review).
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
      ' created_by, created_at)' +
      " VALUES ($1, $2, 'salon', $3, $4, $5, $6, $7::date, $8::date, $9, 'draft', $10, $11, $12," +
      " '2026-12-01T07:00:00.000Z')",
    [
      id,
      input.tenantId ?? ids.tenantA,
      input.payoutNo,
      input.userId,
      input.employeeName ?? 'Stylist One',
      input.currency ?? 'KWD',
      input.periodStart,
      input.periodEnd,
      input.edition ?? 1,
      input.commissionsCount ?? 1,
      input.totalAmount,
      input.createdBy ?? ids.managerA,
    ],
  )
  if (approved) {
    await fixture.query(
      "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
        " approved_at = $3::timestamptz, disposition = $4 WHERE id = $1",
      [id, ids.managerA, '2026-12-01T07:00:00.000Z', input.disposition ?? 'payable'],
    )
  }
  return id
}

/** The salon statements of one stream, whatever their state. */
async function statementsOfStream(
  userId: string,
  periodStart: string,
  tenantId = ids.tenantA,
): Promise<number> {
  const [row] = await fixture.query<{ rows: number }>(
    "SELECT count(*)::int AS rows FROM public.commission_payouts WHERE tenant_id = $1 AND user_id = $2" +
      " AND origin = 'salon' AND period_start = $3::date",
    [tenantId, userId, periodStart],
  )
  return row.rows
}

async function earn(userId: string, branchId: string, amount: string): Promise<{ saleId: string; lineId: string }> {
  return fixture.postEarn({
    tenantId: ids.tenantA,
    branchId,
    performers: [{ userId, shareBps: 10000 }],
    amount,
  })
}

describe('station 4.6 US1: the preparation contract of the salon commission statement (PGlite)', () => {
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

  it('offers the eligible employees of the company, a deactivated one included, and never a foreign one', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    await earn(ids.formerA, ids.branchDubai, '80.000')
    await fixture.postEarn({
      tenantId: ids.tenantB,
      branchId: ids.branchB,
      performers: [{ userId: ids.stylistB, shareBps: 10000 }],
      amount: '50.000',
    })

    const response = await callRoute(STAFF_ROUTE, 'GET', staffRequest())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await jsonOf<{
      items: Array<Record<string, unknown>>
      page: number
      pageSize: number
      total: number
    }>(response)
    expect(body.page).toBe(1)
    expect(body.pageSize).toBe(25)
    // The count and the rows describe the same authorized dataset.
    expect(body.total).toBe(body.items.length)

    const stylist = body.items.find((item) => item.id === ids.stylistA)
    expect(stylist).toMatchObject({ name: 'Stylist One', active: true, currencies: ['KWD'] })

    // A deactivated employee with historic commission evidence stays selectable.
    const former = body.items.find((item) => item.id === ids.formerA)
    expect(former).toMatchObject({ name: 'Former stylist', active: false, currencies: ['KWD'] })

    // No employee of the other company is ever named.
    expect(body.items.some((item) => item.id === ids.stylistB || item.id === ids.ownerB)).toBe(false)

    // The picker carries identity and currencies, never a commission total.
    for (const item of body.items) {
      expect(Object.keys(item)).toEqual(expect.arrayContaining(['id', 'name', 'active', 'currencies']))
      for (const forbidden of [
        'total',
        'totalAmount',
        'amount',
        'net',
        'gross',
        'deductions',
        'carryIn',
        'due',
        'commission',
        'commissionAmount',
        'eventCount',
        'commissionsCount',
      ]) {
        expect(item).not.toHaveProperty(forbidden)
      }
    }
  })

  it('trims the staff search and refuses a pagination outside its bounds', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    await earn(ids.stylistA2, ids.branchDubai, '80.000')

    const searched = await callRoute(STAFF_ROUTE, 'GET', staffRequest('search=%20%20Stylist%20One%20%20'))
    expect(searched.status).toBe(200)
    const searchedBody = await jsonOf<{ items: Array<{ id: string }>; total: number }>(searched)
    expect(searchedBody.items.map((item) => item.id)).toEqual([ids.stylistA])
    expect(searchedBody.total).toBe(1)

    for (const query of ['pageSize=0', 'pageSize=101', 'page=0', 'pageSize=abc', 'page=1.5']) {
      const refused = await callRoute(STAFF_ROUTE, 'GET', staffRequest(query))
      expect(refused.status).toBe(400)
      expect(String((await jsonOf(refused)).code ?? '')).toBe('INVALID_REQUEST')
    }
  })

  it('lists the salon statements of the company, newest month and edition first, and never a legacy payout', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const older = await insertSalonStatement({
      payoutNo: 'PAY-000701',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      edition: 1,
      status: 'approved',
      totalAmount: '5.000',
    })
    const firstEdition = await insertSalonStatement({
      payoutNo: 'PAY-000702',
      userId: ids.stylistA,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      edition: 1,
      status: 'approved',
      totalAmount: '12.500',
    })
    const secondEdition = await insertSalonStatement({
      payoutNo: 'PAY-000703',
      userId: ids.stylistA,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      edition: 2,
      status: 'draft',
      totalAmount: '8.250',
    })
    // A legacy payout of the same company and the same employee.
    await fixture.seedLegacyPayout({
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000799',
      userId: ids.stylistA,
      totalAmount: '3.000',
      commissionsCount: 1,
      status: 'paid',
    })

    const response = await callRoute(LIST_ROUTE, 'GET', listRequest())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await jsonOf<{
      items: Array<Record<string, unknown>>
      page: number
      pageSize: number
      total: number
    }>(response)
    expect(body.page).toBe(1)
    expect(body.pageSize).toBe(25)
    expect(body.total).toBe(3)

    // period descending, then edition descending, then identifier.
    expect(body.items.map((item) => item.id)).toEqual([secondEdition, firstEdition, older])

    const [newest] = body.items
    expect(newest).toMatchObject({
      number: 'PAY-000703',
      month: '2026-11',
      edition: 2,
      currency: 'KWD',
      state: 'DRAFT',
      disposition: null,
      eventCount: 1,
    })
    // The employee identity of the item, in either documented shape.
    const employeeId = newest.employeeId ?? (newest.employee as { id?: string } | undefined)?.id
    const employeeName = newest.employeeName ?? (newest.employee as { name?: string } | undefined)?.name
    expect(employeeId).toBe(ids.stylistA)
    expect(employeeName).toBe('Stylist One')

    // Every monetary field of the history is an exact decimal string.
    for (const item of body.items) {
      for (const key of ['net', 'carryIn', 'due']) {
        expect(String(item[key])).toMatch(/^-?\d+\.\d{3}$/)
      }
    }

    // The legacy payout is not a salon statement.
    expect(body.items.some((item) => item.number === 'PAY-000799')).toBe(false)
  })

  it('filters the history by employee, month, currency and state, and counts the same dataset', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const draftKwd = await insertSalonStatement({
      payoutNo: 'PAY-000711',
      userId: ids.stylistA,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      status: 'draft',
      totalAmount: '12.500',
    })
    const approved = await insertSalonStatement({
      payoutNo: 'PAY-000712',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'approved',
      totalAmount: '5.000',
    })
    const otherEmployee = await insertSalonStatement({
      payoutNo: 'PAY-000713',
      userId: ids.stylistA2,
      employeeName: 'Stylist Two',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      status: 'approved',
      totalAmount: '4.000',
    })
    const draftBhd = await insertSalonStatement({
      payoutNo: 'PAY-000714',
      userId: ids.stylistA,
      currency: 'BHD',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      status: 'draft',
      totalAmount: '1.000',
    })

    const cases: Array<{ query: string; ids: string[] }> = [
      { query: `userId=${ids.stylistA2}`, ids: [otherEmployee] },
      { query: 'month=2026-10', ids: [approved] },
      { query: 'currency=BHD', ids: [draftBhd] },
      { query: 'currency=KWD', ids: [draftKwd, approved, otherEmployee] },
      { query: 'status=DRAFT', ids: [draftKwd, draftBhd] },
      { query: 'status=APPROVED', ids: [otherEmployee, approved] },
      { query: `userId=${ids.stylistA}&month=2026-11&status=DRAFT`, ids: [draftKwd, draftBhd] },
    ]

    for (const { query, ids: expected } of cases) {
      const response = await callRoute(LIST_ROUTE, 'GET', listRequest(query))
      expect(response.status).toBe(200)
      const body = await jsonOf<{ items: Array<{ id: string }>; total: number }>(response)
      const returned = body.items.map((item) => item.id).sort()
      expect(returned).toEqual(expected.slice().sort())
      // The count describes the filtered dataset, not the whole history.
      expect(body.total).toBe(expected.length)
    }

    for (const query of [
      'status=paid',
      'status=CANCELLED',
      'month=2026-13',
      'month=2026-1',
      'month=2026/11',
      'currency=USD',
      'currency=kwd',
      'userId=not-a-uuid',
      'pageSize=0',
      'pageSize=101',
      'page=0',
    ]) {
      const refused = await callRoute(LIST_ROUTE, 'GET', listRequest(query))
      expect(refused.status).toBe(400)
      expect(String((await jsonOf(refused)).code ?? '')).toBe('INVALID_REQUEST')
    }
  })

  it('prepares a new draft with the representation of the contract', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')

    const response = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistA, month: '2026-11', currency: 'KWD' }),
    )
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      status: 'DRAFT',
      edition: 1,
      month: '2026-11',
      currency: 'KWD',
      eventCount: 1,
      gross: '12.500',
      deductions: '0.000',
      net: '12.500',
      carryIn: '0.000',
      due: '12.500',
    })
    expect(typeof body.id).toBe('string')
    expect(String(body.number)).toMatch(/^PAY-/)
    // Review.digest: 64 lowercase hexadecimal characters (data-model.md section 6).
    expect(String(body.reviewDigest)).toMatch(/^[0-9a-f]{64}$/)
    for (const key of ['gross', 'deductions', 'net', 'carryIn', 'due']) {
      expect(String(body[key])).toMatch(/^-?\d+\.\d{3}$/)
    }

    // The server wrote the header, the actor and the numbering.
    const [header] = await fixture.query<Record<string, unknown>>(
      'SELECT origin, status, total_amount::text AS total, commissions_count, created_by, edition,' +
        ' currency, employee_name, period_start::text AS period_start, period_end::text AS period_end' +
        ' FROM public.commission_payouts WHERE id = $1',
      [body.id],
    )
    expect(header).toMatchObject({
      origin: 'salon',
      status: 'draft',
      total: '12.500',
      commissions_count: 1,
      created_by: ids.managerA,
      edition: 1,
      currency: 'KWD',
      employee_name: 'Stylist One',
      period_start: '2026-11-01',
      period_end: '2026-11-30',
    })

    // The membership of a draft is a preview: nothing is claimed.
    const [lines] = await fixture.query<{ rows: number }>(
      'SELECT count(*)::int AS rows FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2' +
        ' AND claimed = false AND event_id IS NOT NULL',
      [ids.tenantA, body.id],
    )
    expect(lines).toEqual({ rows: 1 })
  })

  it('refreshes the existing draft without duplicating the entitlement', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')

    const first = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistA, month: '2026-11', currency: 'KWD' }),
    )
    expect(first.status).toBe(201)
    const firstBody = await jsonOf<{ id: string; number: string; eventCount: number; due: string }>(first)

    // Nothing changed: the same draft comes back.
    const unchanged = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistA, month: '2026-11', currency: 'KWD' }),
    )
    expect(unchanged.status).toBe(200)
    const unchangedBody = await jsonOf<{ id: string; number: string; edition: number; eventCount: number; due: string }>(
      unchanged,
    )
    expect(unchangedBody).toMatchObject({
      id: firstBody.id,
      number: firstBody.number,
      edition: 1,
      eventCount: 1,
      due: '12.500',
    })

    // A second event of the month is picked up by the refresh.
    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '82.500')
    const refreshed = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistA, month: '2026-11', currency: 'KWD' }),
    )
    expect(refreshed.status).toBe(200)
    const refreshedBody = await jsonOf<{ id: string; number: string; edition: number; eventCount: number; due: string }>(
      refreshed,
    )
    expect(refreshedBody).toMatchObject({
      id: firstBody.id,
      number: firstBody.number,
      edition: 1,
      eventCount: 2,
      due: '20.750',
    })

    // One header and one line per event: no entitlement is counted twice.
    expect(await statementsOfStream(ids.stylistA, '2026-11-01')).toBe(1)
    const [lines] = await fixture.query<{ rows: number; events: number }>(
      'SELECT count(*)::int AS rows, count(DISTINCT event_id)::int AS events' +
        ' FROM public.salon_statement_lines WHERE tenant_id = $1 AND payout_id = $2',
      [ids.tenantA, firstBody.id],
    )
    expect(lines).toEqual({ rows: 2, events: 2 })
  })

  it('refuses the server-controlled fields and every invalid input without writing anything', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')

    const valid = { userId: ids.stylistA, month: '2026-11', currency: 'KWD' }
    const forbidden: Array<Record<string, unknown>> = [
      { createdBy: ids.managerA },
      { approvedBy: ids.managerA },
      { approvedAt: '2026-12-01T07:00:00.000Z' },
      { paidBy: ids.payerA },
      { paidAt: '2026-12-01T08:00:00.000Z' },
      { createdAt: '2026-12-01T07:00:00.000Z' },
      { id: randomUUID() },
      { payoutNo: 'PAY-000777' },
      { number: 'PAY-000777' },
      { edition: 2 },
      { status: 'APPROVED' },
      { disposition: 'payable' },
      { events: [] },
      { eventIds: [] },
      { lines: [] },
      { totalAmount: '99.000' },
      { total: '99.000' },
      { gross: '99.000' },
      { deductions: '0.000' },
      { net: '99.000' },
      { due: '99.000' },
      { carryIn: '-3.000' },
      { openingBalance: '-3.000' },
      { unknownField: true },
    ]

    for (const extra of forbidden) {
      const response = await callRoute(LIST_ROUTE, 'POST', prepareRequest({ ...valid, ...extra }))
      expect(response.status).toBe(400)
      expect(String((await jsonOf(response)).code ?? '')).toBe('INVALID_REQUEST')
    }

    const invalid: unknown[] = [
      { userId: 'not-a-uuid', month: '2026-11', currency: 'KWD' },
      { userId: ids.stylistA, month: '2026-13', currency: 'KWD' },
      { userId: ids.stylistA, month: '2026-1', currency: 'KWD' },
      { userId: ids.stylistA, month: '2026/11', currency: 'KWD' },
      { userId: ids.stylistA, month: '11-2026', currency: 'KWD' },
      { userId: ids.stylistA, month: '2026-11', currency: 'USD' },
      { userId: ids.stylistA, month: '2026-11', currency: 'kwd' },
      { userId: ids.stylistA, month: '2026-11' },
      { month: '2026-11', currency: 'KWD' },
    ]

    for (const body of invalid) {
      const response = await callRoute(LIST_ROUTE, 'POST', prepareRequest(body))
      expect(response.status).toBe(400)
      expect(String((await jsonOf(response)).code ?? '')).toBe('INVALID_REQUEST')
    }

    // No refused request created a statement.
    expect(await statementsOfStream(ids.stylistA, '2026-11-01')).toBe(0)
  })

  it('never discloses an employee of another company and still prepares for a deactivated one', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.formerA, ids.branchKuwait, '125.000')
    await fixture.postEarn({
      tenantId: ids.tenantB,
      branchId: ids.branchB,
      performers: [{ userId: ids.stylistB, shareBps: 10000 }],
      amount: '50.000',
    })

    const foreign = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistB, month: '2026-11', currency: 'KWD' }),
    )
    expect(foreign.status).toBe(404)
    const foreignBody = await jsonOf(foreign)
    expect(String(foreignBody.code ?? '')).toBe('EMPLOYEE_NOT_FOUND')
    expect(foreignBody).not.toHaveProperty('id')
    expect(foreignBody).not.toHaveProperty('number')

    // A deactivated employee keeps the recorded earnings (FR-040).
    const former = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.formerA, month: '2026-11', currency: 'KWD' }),
    )
    expect([200, 201]).toContain(former.status)
    const formerBody = await jsonOf<{ eventCount: number; net: string; employeeName?: string }>(former)
    expect(formerBody).toMatchObject({ eventCount: 1, net: '12.500' })
  })

  it('answers an empty month with NO_ACTIVITY, creates no payout and claims no carry', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const carried = await insertSalonStatement({
      payoutNo: 'PAY-000721',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'approved',
      disposition: 'carry_forward',
      totalAmount: '-3.000',
    })

    const response = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistA, month: '2026-12', currency: 'KWD' }),
    )
    expect(response.status).toBe(200)
    expect(await jsonOf(response)).toEqual({
      result: 'NO_ACTIVITY',
      month: '2026-12',
      currency: 'KWD',
      outstandingCarry: '-3.000',
    })

    // No payout is created for the empty month.
    expect(await statementsOfStream(ids.stylistA, '2026-12-01')).toBe(0)

    // The outstanding carry stays unconsumed.
    const [lines] = await fixture.query<{ rows: number }>(
      'SELECT count(*)::int AS rows FROM public.salon_statement_lines WHERE tenant_id = $1 AND carry_from_id = $2',
      [ids.tenantA, carried],
    )
    expect(lines).toEqual({ rows: 0 })
  })

  it('returns the summary, the exact totals and the paginated evidence of a draft', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    const sale = await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-11-12T09:00:00.000Z')
    await fixture.postReturn({
      tenantId: ids.tenantA,
      originalSaleId: sale.saleId,
      originalLineId: sale.lineId,
      branchId: ids.branchDubai,
      quantity: '0.220',
    })

    const prepared = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistA, month: '2026-11', currency: 'KWD' }),
    )
    expect([200, 201]).toContain(prepared.status)
    const statementId = String((await jsonOf<{ id: string }>(prepared)).id)

    const response = await callRoute(DETAIL_ROUTE, 'GET', detailRequest(statementId), { id: statementId })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      id: statementId,
      employee: { id: ids.stylistA, name: 'Stylist One' },
      month: '2026-11',
      edition: 1,
      currency: 'KWD',
      status: 'DRAFT',
      disposition: null,
      eventCount: 2,
      totals: {
        gross: '12.500',
        deductions: '2.750',
        net: '9.750',
        carryIn: '0.000',
        due: '9.750',
        // A draft is not eligible for settlement (data-model.md section 2.2).
        payable: null,
        settled: null,
        difference: null,
      },
      carrySources: [],
      approval: null,
      payment: null,
    })
    expect(String(body.number)).toMatch(/^PAY-/)
    expect(String(body.reviewDigest)).toMatch(/^[0-9a-f]{64}$/)

    const events = body.events as {
      page: number
      pageSize: number
      total: number
      items: Array<Record<string, unknown>>
    }
    expect(events).toMatchObject({ page: 1, pageSize: 25, total: 2 })
    expect(events.items).toHaveLength(2)

    const earnEvent = events.items.find((item) => item.kind === 'earn')
    const returnEvent = events.items.find((item) => item.kind === 'return')
    if (!earnEvent || !returnEvent) throw new Error('The detail carries no earn or no return')

    expect(earnEvent).toMatchObject({
      kind: 'earn',
      businessDate: '2026-11-10',
      postingZone: 'Asia/Kuwait',
      earningBranchId: ids.branchKuwait,
      eventBranchId: ids.branchKuwait,
      sourceSaleId: sale.saleId,
      sourceLineId: sale.lineId,
      itemId: ids.itemA,
      shareBps: 10000,
      commissionAmount: '12.500',
      parentId: null,
      originalEarningDate: null,
    })
    // Instants are ISO 8601 UTC.
    expect(String(earnEvent.postedAt)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/)

    // A reversal names its parent earning and the business date of that earning.
    expect(returnEvent).toMatchObject({
      kind: 'return',
      eventBranchId: ids.branchDubai,
      earningBranchId: ids.branchKuwait,
      parentId: earnEvent.id,
      originalEarningDate: '2026-11-10',
      commissionAmount: '-2.750',
    })

    // The evidence is paginated.
    const firstPage = await callRoute(DETAIL_ROUTE, 'GET', detailRequest(statementId, 'pageSize=1'), {
      id: statementId,
    })
    const firstPageBody = await jsonOf<{
      events: { items: Array<{ id: string }>; total: number; pageSize: number }
    }>(firstPage)
    expect(firstPageBody.events.items).toHaveLength(1)
    expect(firstPageBody.events).toMatchObject({ total: 2, pageSize: 1 })

    const secondPage = await callRoute(DETAIL_ROUTE, 'GET', detailRequest(statementId, 'pageSize=1&page=2'), {
      id: statementId,
    })
    const secondPageBody = await jsonOf<{ events: { items: Array<{ id: string }> } }>(secondPage)
    expect(secondPageBody.events.items).toHaveLength(1)
    expect(secondPageBody.events.items[0].id).not.toBe(firstPageBody.events.items[0].id)
  })

  it('refuses an unknown statement and a statement of another company without disclosing it', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const unknownId = randomUUID()
    const unknown = await callRoute(DETAIL_ROUTE, 'GET', detailRequest(unknownId), { id: unknownId })
    expect(unknown.status).toBe(404)
    expect(String((await jsonOf(unknown)).code ?? '')).toBe('STATEMENT_NOT_FOUND')

    const foreignId = await insertSalonStatement({
      tenantId: ids.tenantB,
      payoutNo: 'PAY-000731',
      userId: ids.stylistB,
      employeeName: 'Stylist B',
      createdBy: ids.ownerB,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      status: 'draft',
      totalAmount: '1.000',
    })
    const foreign = await callRoute(DETAIL_ROUTE, 'GET', detailRequest(foreignId), { id: foreignId })
    expect(foreign.status).toBe(404)
    const foreignBody = await jsonOf(foreign)
    expect(String(foreignBody.code ?? '')).toBe('STATEMENT_NOT_FOUND')
    expect(foreignBody).not.toHaveProperty('totals')
    expect(foreignBody).not.toHaveProperty('events')
  })

  it('exposes the carried source of a draft and never a destination that has not consumed it', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const carried = await insertSalonStatement({
      payoutNo: 'PAY-000741',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'approved',
      disposition: 'carry_forward',
      totalAmount: '-3.000',
    })
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '100.000')

    const prepared = await callRoute(
      LIST_ROUTE,
      'POST',
      prepareRequest({ userId: ids.stylistA, month: '2026-11', currency: 'KWD' }),
    )
    expect([200, 201]).toContain(prepared.status)
    const preparedBody = await jsonOf<{ id: string; net: string; carryIn: string; due: string }>(prepared)
    expect(preparedBody).toMatchObject({ net: '10.000', carryIn: '-3.000', due: '7.000' })

    const detail = await callRoute(DETAIL_ROUTE, 'GET', detailRequest(preparedBody.id), { id: preparedBody.id })
    const detailBody = await jsonOf<{ carrySources: Array<Record<string, unknown>> }>(detail)
    expect(detailBody.carrySources).toHaveLength(1)
    const source = detailBody.carrySources[0]
    expect(source.id ?? source.sourceId ?? source.statementId).toBe(carried)
    expect(source.number).toBe('PAY-000741')
    expect(source.month).toBe('2026-10')
    expect(source.edition).toBe(1)
    expect(source.amount ?? source.signedAmount ?? source.totalAmount).toBe('-3.000')

    // The carried statement exposes no destination: a draft preview consumes nothing.
    const sourceDetail = await callRoute(DETAIL_ROUTE, 'GET', detailRequest(carried), { id: carried })
    expect(sourceDetail.status).toBe(200)
    const sourceBody = await jsonOf(sourceDetail)
    expect(JSON.stringify(sourceBody)).not.toContain(preparedBody.id)
  })
})
