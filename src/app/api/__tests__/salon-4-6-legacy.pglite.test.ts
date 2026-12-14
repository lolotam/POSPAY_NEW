/** @jest-environment node */

/**
 * Station 4.6, T046 (spec.md US5 scenarios 4, 5 and 6, FR-032): the auto-service
 * commission payout workflow keeps every outcome it had, and a salon commission
 * statement never appears in it, never changes it and never touches a salary
 * slip.
 *
 * The suite runs the REAL legacy routes and the REAL station routes on a
 * migrated PGlite database, inside the tenant transactions of the routes, so
 * the separation of the two origins is observed where it is enforced and not
 * in a mock.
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

/** Resolves one route; a route that does not exist fails the test that needs it. */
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

function getRequest(path: string): NextRequest {
  return new NextRequest('http://localhost' + path, { method: 'GET' })
}

function bodyRequest(method: 'POST' | 'PUT', path: string, body: unknown): NextRequest {
  return new NextRequest('http://localhost' + path, {
    method,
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

/**
 * The business type of the company of the test.
 *
 * The legacy engine of the commissions (the rates, the matrix, the payouts)
 * belongs to the companies that do NOT run the engine of the salon (the plans
 * and the statements). The legacy success tests of this file therefore run on
 * a retail company, and a test that needs the engine of the salon switches
 * the company back to a salon.
 *
 * The session of the request carries the business type of the company, so the
 * switch is followed by another actAs.
 */
async function setBusinessType(businessType: 'salon' | 'retail'): Promise<void> {
  await fixture.query(
    'UPDATE public.tenants SET business_type = $2 WHERE id = $1',
    [ids.tenantA, businessType],
  )
}

const PAYOUTS_ROUTE = '@/app/api/commission-payouts/route'
const PAYOUT_ROUTE = '@/app/api/commission-payouts/[id]/route'
const OPTIONS_ROUTE = '@/app/api/commission-payouts/options/route'
const RATES_ROUTE = '@/app/api/commission-rates/route'
const COMMISSION_ROUTE = '@/app/api/commissions/[id]/route'
const MY_ROUTE = '@/app/api/my/commissions/route'
const SALON_LIST_ROUTE = '@/app/api/salon-statements/route'
const SALON_STAFF_ROUTE = '@/app/api/salon-statements/staff/route'
const SALON_APPROVE_ROUTE = '@/app/api/salon-statements/[id]/approve/route'
const SALON_PAY_ROUTE = '@/app/api/salon-statements/[id]/pay/route'

const LEGACY_PERIOD = { periodStart: '2026-10-01', periodEnd: '2026-10-31' }
const TRANSFER = { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-018' }

/** An approved auto-service commission of the legacy workflow. */
async function seedCommission(input: {
  userId: string
  amount: string
  commissionAmount: string
  createdAt?: string
}): Promise<string> {
  const id = randomUUID()
  await fixture.query(
    'INSERT INTO public.commissions (id, tenant_id, user_id, item_name, amount, rate, rate_type,' +
      ' commission_amount, status, created_at)' +
      " VALUES ($1, $2, $3, 'Legacy service', $4, '10.000', 'percentage', $5, 'approved', $6::timestamptz)",
    [
      id,
      ids.tenantA,
      input.userId,
      input.amount,
      input.commissionAmount,
      input.createdAt ?? '2026-10-15T10:00:00.000Z',
    ],
  )
  return id
}

/** A salon statement written with the columns of data-model.md section 2. */
async function seedSalonStatement(input: {
  payoutNo: string
  totalAmount: string
  userId?: string
  status?: 'draft' | 'approved'
}): Promise<string> {
  const id = randomUUID()
  const approved = (input.status ?? 'draft') === 'approved'
  // The lifecycle of the station: a salon statement is CREATED as a draft and
  // APPROVED afterwards (P2-4 of the third review).
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
      ' created_by, created_at)' +
      " VALUES ($1, $2, 'salon', $3, $4, $5, 'KWD', '2026-11-01', '2026-11-30', 1, 'draft', 1," +
      ' $6, $7, $8::timestamptz)',
    [
      id,
      ids.tenantA,
      input.payoutNo,
      input.userId ?? ids.stylistA2,
      'Stylist Two',
      input.totalAmount,
      ids.managerA,
      '2026-11-01T08:00:00.000Z',
    ],
  )
  if (approved) {
    await fixture.query(
      "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
        " approved_at = $3::timestamptz, disposition = 'payable' WHERE id = $1",
      [id, ids.managerA, '2026-12-01T07:00:00.000Z'],
    )
  }
  return id
}

async function createPayout(userId: string): Promise<Response> {
  return callRoute(
    PAYOUTS_ROUTE,
    'POST',
    bodyRequest('POST', '/api/commission-payouts', { userId, ...LEGACY_PERIOD }),
  )
}

async function listPayouts(search = ''): Promise<Response> {
  return callRoute(PAYOUTS_ROUTE, 'GET', getRequest('/api/commission-payouts' + search))
}

async function getPayout(id: string): Promise<Response> {
  return callRoute(PAYOUT_ROUTE, 'GET', getRequest('/api/commission-payouts/' + id), { id })
}

async function updatePayout(id: string, body: unknown): Promise<Response> {
  return callRoute(
    PAYOUT_ROUTE,
    'PUT',
    bodyRequest('PUT', '/api/commission-payouts/' + id, body),
    { id },
  )
}

async function listOptions(): Promise<Response> {
  return callRoute(OPTIONS_ROUTE, 'GET', getRequest('/api/commission-payouts/options'))
}

async function listRates(search = ''): Promise<Response> {
  return callRoute(RATES_ROUTE, 'GET', getRequest('/api/commission-rates' + search))
}

async function getCommission(id: string): Promise<Response> {
  return callRoute(COMMISSION_ROUTE, 'GET', getRequest('/api/commissions/' + id), { id })
}

async function listMyCommissions(search: string): Promise<Response> {
  return callRoute(MY_ROUTE, 'GET', getRequest('/api/my/commissions' + search))
}

/** The legacy payout of one employee, created from the approved commissions of the period. */
async function createLegacyPayout(userId: string): Promise<{ id: string; payoutNo: string }> {
  const response = await createPayout(userId)
  if (response.status !== 200) {
    throw new Error('The legacy payout answered ' + response.status)
  }
  const body = (await response.json()) as { id: string; payoutNo: string }
  return body
}

/** The full salon cycle of one employee: prepare, approve and pay. */
async function salonCycle(userId: string, month: string): Promise<{ id: string; number: string }> {
  fixture.setOperationInstant('2026-12-01T07:00:00.000Z')
  const prepared = await callRoute(
    SALON_LIST_ROUTE,
    'POST',
    bodyRequest('POST', '/api/salon-statements', { userId, month, currency: 'KWD' }),
  )
  if (prepared.status !== 200 && prepared.status !== 201) {
    throw new Error('The preparation answered ' + prepared.status)
  }
  const draft = (await prepared.json()) as { id: string; number: string; reviewDigest: string }

  const approved = await callRoute(
    SALON_APPROVE_ROUTE,
    'POST',
    bodyRequest('POST', '/api/salon-statements/' + draft.id + '/approve', {
      reviewDigest: draft.reviewDigest,
    }),
    { id: draft.id },
  )
  if (approved.status !== 200) {
    throw new Error('The approval answered ' + approved.status)
  }

  fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
  const paid = await callRoute(
    SALON_PAY_ROUTE,
    'POST',
    bodyRequest('POST', '/api/salon-statements/' + draft.id + '/pay', TRANSFER),
    { id: draft.id },
  )
  if (paid.status !== 200) {
    throw new Error('The settlement answered ' + paid.status)
  }
  return { id: draft.id, number: draft.number }
}

describe('station 4.6 US5: the auto-service payouts keep their outcomes and never see a salon statement (PGlite)', () => {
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
    // The legacy engine of the commissions does not belong to a salon: the
    // company of this suite is a retail one, and the tests that need the
    // engine of the salon switch it back.
    await setBusinessType('retail')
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

  it('creates a legacy payout from the approved commissions of the period and counts the legacy rows alone', async () => {
    await seedCommission({ userId: ids.stylistA, amount: '100.000', commissionAmount: '10.000' })
    await seedCommission({
      userId: ids.stylistA,
      amount: '200.000',
      commissionAmount: '20.000',
      createdAt: '2026-10-16T10:00:00.000Z',
    })
    await seedCommission({
      userId: ids.stylistA2,
      amount: '50.000',
      commissionAmount: '5.000',
      createdAt: '2026-10-17T10:00:00.000Z',
    })
    const salonId = await seedSalonStatement({ payoutNo: 'PAY-000900', totalAmount: '18.000' })

    await actAs(ids.managerA, ids.tenantA)
    const created = await createPayout(ids.stylistA)
    expect(created.status).toBe(200)
    const createdBody = (await created.json()) as {
      id: string
      payoutNo: string
      status: string
      commissionsIncluded: number
      totalAmount: number
    }
    expect(createdBody.status).toBe('draft')
    expect(createdBody.commissionsIncluded).toBe(2)
    expect(Number(createdBody.totalAmount)).toBe(30)
    expect(createdBody.payoutNo).toMatch(/^PAY-\d{6}$/)

    const list = await listPayouts()
    expect(list.status).toBe(200)
    const listBody = (await list.json()) as {
      data: Array<{ id: string }>
      pagination: { total: number }
      summary: { totalAmount: string | number; totalCommissionsCount: number }
    }
    expect(listBody.data.map((row) => row.id)).toEqual([createdBody.id])
    expect(listBody.data.map((row) => row.id)).not.toContain(salonId)
    expect(listBody.pagination.total).toBe(1)
    expect(Number(listBody.summary.totalCommissionsCount)).toBe(2)
    expect(Number(listBody.summary.totalAmount)).toBe(30)
  })

  it('approves and cancels a legacy payout and gives its commissions back', async () => {
    await seedCommission({ userId: ids.stylistA, amount: '100.000', commissionAmount: '10.000' })
    await actAs(ids.managerA, ids.tenantA)
    const payout = await createLegacyPayout(ids.stylistA)

    const approved = await updatePayout(payout.id, { status: 'approved' })
    expect(approved.status).toBe(200)
    expect(((await approved.json()) as { status: string }).status).toBe('approved')

    const cancelled = await updatePayout(payout.id, { status: 'cancelled' })
    expect(cancelled.status).toBe(200)
    expect(((await cancelled.json()) as { status: string }).status).toBe('cancelled')

    const stored = await fixture.query<{ status: string }>(
      'SELECT status FROM public.commission_payouts WHERE id = $1',
      [payout.id],
    )
    expect(stored).toEqual([{ status: 'cancelled' }])

    // The commission is free again, so a later payout may take it.
    const commissions = await fixture.query<{ payout_id: string | null; status: string }>(
      'SELECT payout_id, status FROM public.commissions WHERE user_id = $1',
      [ids.stylistA],
    )
    expect(commissions).toEqual([{ payout_id: null, status: 'approved' }])
  })

  it('pays a legacy payout, marks its commissions paid and writes no voucher while auto-post is off', async () => {
    await seedCommission({ userId: ids.stylistA, amount: '100.000', commissionAmount: '10.000' })
    await actAs(ids.managerA, ids.tenantA)
    const payout = await createLegacyPayout(ids.stylistA)

    expect((await updatePayout(payout.id, { status: 'approved' })).status).toBe(200)
    const paid = await updatePayout(payout.id, {
      status: 'paid',
      paymentMethod: 'cash',
      paymentReference: 'CASH-1',
    })
    expect(paid.status).toBe(200)
    const paidBody = (await paid.json()) as { status: string; paymentMethod: string }
    expect(paidBody.status).toBe('paid')
    expect(paidBody.paymentMethod).toBe('cash')

    const linked = await fixture.query<{ status: string }>(
      'SELECT status FROM public.commissions WHERE payout_id = $1',
      [payout.id],
    )
    expect(linked).toEqual([{ status: 'paid' }])

    // The legacy writer keeps its silent skip of the voucher; the salon path
    // of the station never copies it.
    const vouchers = await fixture.query<{ rows: number }>(
      'SELECT count(*)::int AS rows FROM public.gl_entries WHERE voucher_id = $1',
      [payout.id],
    )
    expect(vouchers).toEqual([{ rows: 0 }])
  })

  it('never exposes and never changes a salon statement through the legacy surfaces', async () => {
    const salonId = await seedSalonStatement({ payoutNo: 'PAY-000910', totalAmount: '18.000' })
    await actAs(ids.managerA, ids.tenantA)

    const detail = await getPayout(salonId)
    expect(detail.status).toBe(404)
    const cancelled = await updatePayout(salonId, { status: 'cancelled' })
    expect(cancelled.status).toBe(404)
    const approved = await updatePayout(salonId, { status: 'approved' })
    expect(approved.status).toBe(404)

    const stored = await fixture.query<{ status: string }>(
      'SELECT status FROM public.commission_payouts WHERE id = $1',
      [salonId],
    )
    expect(stored).toEqual([{ status: 'draft' }])

    const list = await listPayouts()
    expect(list.status).toBe(200)
    const listBody = (await list.json()) as { data: Array<{ id: string }>; pagination: { total: number } }
    expect(listBody.pagination.total).toBe(0)
    expect(listBody.data).toEqual([])

    // The self-service of the employee never shows it either.
    await actAs(ids.stylistA2, ids.tenantA)
    const mine = await listMyCommissions('?view=payouts&page=1&pageSize=25')
    expect(mine.status).toBe(200)
    const mineBody = (await mine.json()) as {
      data: Array<{ id: string }>
      pagination: { total: number }
    }
    expect(mineBody.pagination.total).toBe(0)
    expect(mineBody.data.map((row) => row.id)).not.toContain(salonId)
  })

  it('answers the self-service payout list with the legacy columns alone', async () => {
    const payoutId = await fixture.seedLegacyPayout({
      id: '0000d003-1111-4111-8111-111111114603',
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000920',
      userId: ids.stylistA,
      totalAmount: '25.000',
      commissionsCount: 3,
      status: 'approved',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      createdBy: ids.managerA,
      approvedBy: ids.managerA,
      approvedAt: '2026-11-01T08:00:00.000Z',
      paidBy: ids.payerA,
      paidAt: '2026-11-02T08:00:00.000Z',
      paymentMethod: 'bank_transfer',
      paymentReference: 'LEGACY-7',
      notes: 'legacy payout',
      createdAt: '2026-11-01T07:00:00.000Z',
    })

    await actAs(ids.stylistA, ids.tenantA)
    const mine = await listMyCommissions('?view=payouts&page=1&pageSize=25')
    expect(mine.status).toBe(200)
    const mineBody = (await mine.json()) as {
      data: Array<Record<string, unknown>>
      pagination: { total: number }
    }
    expect(mineBody.pagination.total).toBe(1)
    expect(mineBody.data).toHaveLength(1)

    const row = mineBody.data[0]
    // The legacy columns carry the payout of the employee.
    expect(row.id).toBe(payoutId)
    expect(row.payoutNo).toBe('PAY-000920')
    expect(row.userId).toBe(ids.stylistA)
    expect(row.totalAmount).toBe('25.000')
    expect(row.commissionsCount).toBe(3)
    expect(row.status).toBe('approved')
    expect(row.paymentMethod).toBe('bank_transfer')
    expect(row.paymentReference).toBe('LEGACY-7')
    for (const column of [
      'periodStart',
      'periodEnd',
      'paidAt',
      'paidBy',
      'approvedBy',
      'approvedAt',
      'createdBy',
      'createdAt',
    ]) {
      expect(Object.keys(row)).toContain(column)
    }

    // No column of the salon statement leaks into the answer: a strict client
    // of the legacy API refuses a field it does not know.
    for (const column of [
      'origin',
      'employeeName',
      'currency',
      'edition',
      'disposition',
      'settledAmount',
      'autoPosted',
      'postingNote',
    ]) {
      expect(Object.keys(row)).not.toContain(column)
    }
  })

  it('keeps one numbering series for the legacy payouts and the salon statements', async () => {
    await seedCommission({ userId: ids.stylistA, amount: '100.000', commissionAmount: '10.000' })
    await actAs(ids.managerA, ids.tenantA)
    const legacy = await createLegacyPayout(ids.stylistA)

    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [{ userId: ids.stylistA2, shareBps: 10000 }],
      amount: '100.000',
    })

    // The engine of the salon belongs to a salon company: the company of the
    // test switches back before the statement is prepared.
    await setBusinessType('salon')
    await actAs(ids.managerA, ids.tenantA)

    const prepared = await callRoute(
      SALON_LIST_ROUTE,
      'POST',
      bodyRequest('POST', '/api/salon-statements', {
        userId: ids.stylistA2,
        month: '2026-11',
        currency: 'KWD',
      }),
    )
    expect([200, 201]).toContain(prepared.status)
    const salon = (await prepared.json()) as { id: string; number: string }

    expect(legacy.payoutNo).toMatch(/^PAY-\d{6}$/)
    expect(salon.number).toMatch(/^PAY-\d{6}$/)
    // The statement takes the next number of the series the legacy payouts use.
    expect(Number(salon.number.slice(4))).toBe(Number(legacy.payoutNo.slice(4)) + 1)

    const numbers = await fixture.query<{ payout_no: string }>(
      'SELECT payout_no FROM public.commission_payouts WHERE tenant_id = $1',
      [ids.tenantA],
    )
    expect(numbers.map((row) => row.payout_no).sort()).toEqual(
      [legacy.payoutNo, salon.number].sort(),
    )
  })

  it('leaves the auto-service commissions unchanged when a salon statement is prepared, approved and paid', async () => {
    await seedCommission({ userId: ids.stylistA, amount: '100.000', commissionAmount: '10.000' })
    await seedCommission({
      userId: ids.stylistA,
      amount: '200.000',
      commissionAmount: '20.000',
      createdAt: '2026-10-16T10:00:00.000Z',
    })
    const before = await fixture.query(
      'SELECT id, status, payout_id, commission_amount::text AS commission_amount' +
        ' FROM public.commissions ORDER BY created_at, id',
    )
    expect(before).toHaveLength(2)

    // The engine of the salon belongs to a salon company.
    await setBusinessType('salon')

    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [{ userId: ids.stylistA, shareBps: 10000 }],
      amount: '125.000',
    })

    await actAs(ids.dualA, ids.tenantA)
    const statement = await salonCycle(ids.stylistA, '2026-11')

    const after = await fixture.query(
      'SELECT id, status, payout_id, commission_amount::text AS commission_amount' +
        ' FROM public.commissions ORDER BY created_at, id',
    )
    expect(after).toEqual(before)

    // The salon cycle wrote a statement and no legacy payout at all.
    const payouts = await fixture.query<{ origin: string }>(
      'SELECT origin FROM public.commission_payouts WHERE tenant_id = $1',
      [ids.tenantA],
    )
    expect(payouts).toEqual([{ origin: 'salon' }])
    const claimed = await fixture.query<{ rows: number }>(
      'SELECT count(*)::int AS rows FROM public.commissions WHERE payout_id = $1',
      [statement.id],
    )
    expect(claimed).toEqual([{ rows: 0 }])

    // The legacy history still sees nothing to pay. It belongs to the
    // companies that do not run the engine of the salon, so the company of
    // the test switches back to a retail one.
    await setBusinessType('retail')
    await actAs(ids.dualA, ids.tenantA)

    const list = await listPayouts()
    const listBody = (await list.json()) as { pagination: { total: number } }
    expect(listBody.pagination.total).toBe(0)
  })

  it('adds no salary slip and changes none when a salon statement is settled', async () => {
    await seedCommission({ userId: ids.stylistA, amount: '100.000', commissionAmount: '10.000' })
    await actAs(ids.managerA, ids.tenantA)
    const legacy = await createLegacyPayout(ids.stylistA)

    const profileId = randomUUID()
    await fixture.query(
      'INSERT INTO public.employee_profiles (id, tenant_id, user_id, employee_code)' +
        ' VALUES ($1, $2, $3, $4)',
      [profileId, ids.tenantA, ids.stylistA, 'EMP-1'],
    )
    await fixture.query(
      'INSERT INTO public.salary_slips (id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,' +
        ' payroll_month, payroll_year, start_date, end_date, base_salary, commission_payout_id,' +
        ' commission_amount)' +
        ' VALUES ($1, $2, $3, $4, $5, $6, 11, 2026, $7::date, $8::date, $9, $10, $11)',
      [
        randomUUID(),
        ids.tenantA,
        'SAL-2026-11-001',
        profileId,
        ids.stylistA,
        'Stylist One',
        '2026-11-01',
        '2026-11-30',
        '300.000',
        legacy.id,
        '10.000',
      ],
    )

    const slipsBefore = await fixture.query(
      'SELECT id, slip_no, commission_payout_id, commission_amount::text AS commission_amount,' +
        ' gross_pay::text AS gross_pay, net_pay::text AS net_pay, status' +
        ' FROM public.salary_slips ORDER BY id',
    )
    expect(slipsBefore).toHaveLength(1)

    // The engine of the salon belongs to a salon company.
    await setBusinessType('salon')

    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [{ userId: ids.stylistA, shareBps: 10000 }],
      amount: '125.000',
    })

    await actAs(ids.dualA, ids.tenantA)
    const statement = await salonCycle(ids.stylistA, '2026-11')

    // FR-032: the station never adds a commission to a salary slip.
    const slipsAfter = await fixture.query(
      'SELECT id, slip_no, commission_payout_id, commission_amount::text AS commission_amount,' +
        ' gross_pay::text AS gross_pay, net_pay::text AS net_pay, status' +
        ' FROM public.salary_slips ORDER BY id',
    )
    expect(slipsAfter).toEqual(slipsBefore)

    const header = await fixture.query<{ salary_slip_id: string | null }>(
      'SELECT salary_slip_id FROM public.commission_payouts WHERE id = $1',
      [statement.id],
    )
    expect(header).toEqual([{ salary_slip_id: null }])

    const linked = await fixture.query<{ rows: number }>(
      'SELECT count(*)::int AS rows FROM public.salary_slips WHERE commission_payout_id = $1',
      [statement.id],
    )
    expect(linked).toEqual([{ rows: 0 }])
  })

  it('keeps the earnings of a deactivated employee available to both workflows', async () => {
    await seedCommission({ userId: ids.formerA, amount: '100.000', commissionAmount: '10.000' })
    await actAs(ids.managerA, ids.tenantA)

    // The legacy picker answers every employee who still holds a commission
    // that no payout took, active or not.
    const options = await listOptions()
    expect(options.status).toBe(200)
    const optionsBody = (await options.json()) as Array<{ id: string; name: string }>
    expect(optionsBody).toEqual([{ id: ids.formerA, name: 'Former stylist' }])

    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [{ userId: ids.formerA, shareBps: 10000 }],
      amount: '100.000',
    })

    // The engine of the salon belongs to a salon company.
    await setBusinessType('salon')
    await actAs(ids.managerA, ids.tenantA)

    const staff = await callRoute(SALON_STAFF_ROUTE, 'GET', getRequest('/api/salon-statements/staff'))
    expect(staff.status).toBe(200)
    const staffBody = (await staff.json()) as {
      items: Array<{ id: string; active: boolean }>
    }
    const former = staffBody.items.find((item) => item.id === ids.formerA)
    expect(former).toBeDefined()
    expect(former?.active).toBe(false)

    // The recorded earnings remain available: the statement can be prepared.
    const prepared = await callRoute(
      SALON_LIST_ROUTE,
      'POST',
      bodyRequest('POST', '/api/salon-statements', {
        userId: ids.formerA,
        month: '2026-11',
        currency: 'KWD',
      }),
    )
    expect([200, 201]).toContain(prepared.status)
    const preparedBody = (await prepared.json()) as { due: string; employeeName?: string }
    expect(Number(preparedBody.due)).toBeGreaterThan(0)

    // The auto-service commission of the same person is still unpaid and free.
    const commissions = await fixture.query<{ payout_id: string | null; status: string }>(
      'SELECT payout_id, status FROM public.commissions WHERE user_id = $1',
      [ids.formerA],
    )
    expect(commissions).toEqual([{ payout_id: null, status: 'approved' }])
  })

  it('answers 404 to a salon on every route of the legacy engine', async () => {
    const payoutId = await fixture.seedLegacyPayout({
      id: '0000d003-1111-4111-8111-111111114604',
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000930',
      userId: ids.stylistA,
      totalAmount: '25.000',
      commissionsCount: 3,
      status: 'approved',
      createdBy: ids.managerA,
      createdAt: '2026-11-01T07:00:00.000Z',
    })

    // The legacy engine of the commissions belongs to the companies that do
    // NOT run the engine of the salon: a salon gets 404 on every route of the
    // legacy family, and it never learns that the route exists.
    await setBusinessType('salon')
    await actAs(ids.managerA, ids.tenantA)

    expect((await listPayouts()).status).toBe(404)
    expect((await listOptions()).status).toBe(404)
    expect((await createPayout(ids.stylistA)).status).toBe(404)
    expect((await getPayout(payoutId)).status).toBe(404)
    expect((await updatePayout(payoutId, { status: 'approved' })).status).toBe(404)
  })

  it('answers 403 to a cashier of a salon on the routes of the legacy engine, and never 404', async () => {
    // The refusal of the PERSON comes before the refusal of the BUSINESS
    // TYPE: a cashier of a salon does not hold manageCommissions, so the
    // route refuses him with 403 and never answers 404. A 404 would tell him
    // that the route of the legacy engine does not exist, and the order of
    // the two refusals says the opposite: the route exists, he may not read
    // it.
    const commissionId = await seedCommission({
      userId: ids.stylistA,
      amount: '100.000',
      commissionAmount: '10.000',
    })

    await setBusinessType('salon')
    await actAs(ids.nobodyA, ids.tenantA)

    for (const response of [
      await listPayouts(),
      await listRates(),
      await getCommission(commissionId),
    ]) {
      expect(response.status).toBe(403)
      const body = (await response.json()) as { error: string }
      expect(body.error).toBe('Insufficient permissions')
      expect(body.error).not.toBe('Not found')
    }
  })

  it('answers the legacy engine of a retail company and never of a salon', async () => {
    await seedCommission({ userId: ids.stylistA, amount: '100.000', commissionAmount: '10.000' })

    // A retail company runs the legacy engine: the routes of the family
    // answer as they always did.
    await setBusinessType('retail')
    await actAs(ids.managerA, ids.tenantA)

    const list = await listPayouts()
    expect(list.status).toBe(200)
    const options = await listOptions()
    expect(options.status).toBe(200)
  })
})
