/** @jest-environment node */

/**
 * Station 4.6, T005: the access and replay boundaries of the salon commission
 * statement (specs/003-salon-commission-statement/contracts/api.md sections 1
 * and 2, research.md R09).
 *
 * The suite runs the real tenant helpers on a migrated PGlite database: the
 * branch scope of the actor is loaded from the database, the application role
 * enforces RLS, and the routes of the station are resolved inside each test, so
 * a missing route fails the test that needs it and nothing else.
 *
 * The route inventory of the station is the one of contracts/api.md:
 *   GET  /api/salon-statements/staff
 *   GET  /api/salon-statements
 *   POST /api/salon-statements
 *   GET  /api/salon-statements/{id}
 *   GET  /api/salon-statements/payable
 */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createSalon46Fixture,
  SALON_46_IDS,
  type Salon46Fixture,
  type Salon46Session,
} from '@/lib/commissions/__tests__/salon-4-6-fixture'

const ids = SALON_46_IDS

let pglite: PGliteType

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

type RouteHandler = (request: NextRequest, context?: { params: Promise<{ id: string }> }) => Promise<Response>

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

let fixture: Salon46Fixture

describe('station 4.6 foundation: the access and replay boundaries of the salon commission statement (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    fixture = await createSalon46Fixture({ migrations: 'all' })
    pglite = fixture.pglite

    const basePool = pgliteAsPool(pglite)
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

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    // The evidence of the station: an earn in Kuwait and its partial return
    // posted in Dubai, so the event branch and the earning branch differ.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    const original = await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [{ userId: ids.stylistA, shareBps: 10000 }],
      amount: '125.000',
    })
    fixture.setOperationInstant('2026-11-12T09:00:00.000Z')
    await fixture.postReturn({
      tenantId: ids.tenantA,
      originalSaleId: original.saleId,
      originalLineId: original.lineId,
      branchId: ids.branchDubai,
      quantity: '0.500',
    })
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
  }, 900_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (fixture) await fixture.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('refuses a branch-limited actor before any statement evidence is read', async () => {
    await actAs(ids.scopedA, ids.tenantA)

    const list = await callRoute('@/app/api/salon-statements/route', 'GET', getRequest('/api/salon-statements'))
    expect(list.status).toBe(403)
    const listBody = (await list.json()) as Record<string, unknown>
    expect(String(listBody.code ?? listBody.reason ?? '')).toBe('COMPANY_SCOPE_REQUIRED')
    expect(listBody).not.toHaveProperty('data')
    expect(listBody).not.toHaveProperty('items')

    const prepare = await callRoute(
      '@/app/api/salon-statements/route',
      'POST',
      postRequest('/api/salon-statements', {
        userId: ids.stylistA,
        month: '2026-11',
        currency: 'KWD',
      }),
    )
    expect(prepare.status).toBe(403)

    const staff = await callRoute(
      '@/app/api/salon-statements/staff/route',
      'GET',
      getRequest('/api/salon-statements/staff'),
    )
    expect(staff.status).toBe(403)
  })

  it('applies the effective permissions of every actor to the management and the settlement surfaces', async () => {
    // The commission manager prepares and reads, and cannot settle.
    await actAs(ids.managerA, ids.tenantA)
    expect((await callRoute('@/app/api/salon-statements/route', 'GET', getRequest('/api/salon-statements'))).status).toBe(200)
    expect(
      (await callRoute('@/app/api/salon-statements/payable/route', 'GET', getRequest('/api/salon-statements/payable')))
        .status,
    ).toBe(403)

    // The accounting payer settles through the minimal queue, and cannot read the statements.
    await actAs(ids.payerA, ids.tenantA)
    expect((await callRoute('@/app/api/salon-statements/route', 'GET', getRequest('/api/salon-statements'))).status).toBe(403)
    expect(
      (await callRoute('@/app/api/salon-statements/payable/route', 'GET', getRequest('/api/salon-statements/payable')))
        .status,
    ).toBe(200)

    // An actor with neither permission is refused everywhere.
    await actAs(ids.nobodyA, ids.tenantA)
    expect((await callRoute('@/app/api/salon-statements/route', 'GET', getRequest('/api/salon-statements'))).status).toBe(403)
    expect(
      (await callRoute('@/app/api/salon-statements/payable/route', 'GET', getRequest('/api/salon-statements/payable')))
        .status,
    ).toBe(403)

    // One person holding both permissions performs both operations.
    await actAs(ids.dualA, ids.tenantA)
    expect((await callRoute('@/app/api/salon-statements/route', 'GET', getRequest('/api/salon-statements'))).status).toBe(200)
    expect(
      (await callRoute('@/app/api/salon-statements/payable/route', 'GET', getRequest('/api/salon-statements/payable')))
        .status,
    ).toBe(200)
  })

  it('refuses a replay after the membership of the actor was revoked', async () => {
    const key = randomUUID()
    const body = { userId: ids.stylistA, month: '2026-11', currency: 'KWD' }

    await actAs(ids.dualA, ids.tenantA)
    const first = await callRoute(
      '@/app/api/salon-statements/route',
      'POST',
      postRequest('/api/salon-statements', body, { 'Idempotency-Key': key }),
    )
    expect([200, 201]).toContain(first.status)

    await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, false)
    try {
      const replay = await callRoute(
        '@/app/api/salon-statements/route',
        'POST',
        postRequest('/api/salon-statements', body, { 'Idempotency-Key': key }),
      )
      expect(replay.status).toBe(403)
      const replayBody = (await replay.json()) as Record<string, unknown>
      // The stored response is never released to an actor who lost the access.
      expect(replayBody).not.toHaveProperty('id')
      expect(replayBody).not.toHaveProperty('reviewDigest')
    } finally {
      await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, true)
    }
  })

  it('never discloses a statement or an employee of another company', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const foreign = await callRoute(
      '@/app/api/salon-statements/[id]/route',
      'GET',
      getRequest('/api/salon-statements/11111111-2222-4333-8444-555555555555'),
      { id: '11111111-2222-4333-8444-555555555555' },
    )
    expect(foreign.status).toBe(404)

    const unknown = await callRoute(
      '@/app/api/salon-statements/[id]/route',
      'GET',
      getRequest(`/api/salon-statements/${randomUUID()}`),
      { id: randomUUID() },
    )
    expect(unknown.status).toBe(404)

    const foreignEmployee = await callRoute(
      '@/app/api/salon-statements/route',
      'POST',
      postRequest('/api/salon-statements', {
        userId: ids.stylistB,
        month: '2026-11',
        currency: 'KWD',
      }),
    )
    expect(foreignEmployee.status).toBe(404)
    const foreignBody = (await foreignEmployee.json()) as Record<string, unknown>
    expect(String(foreignBody.code ?? '')).toBe('EMPLOYEE_NOT_FOUND')
  })

  it('reads the evidence through both the event branch and the earning branch', async () => {
    // The ledger of station 4.5 needs both branches of a row inside the scope
    // of the reader (drizzle/0158_salon_automatic_commission.sql).
    const kuwaitOnly = await fixture.inTenantTransaction(ids.tenantA, ids.branchKuwait, async (_tx, run) =>
      run<{ kind: string; branch_id: string }>(
        'SELECT kind, branch_id FROM public.salon_commission_entries ORDER BY seq',
      ),
    )
    expect(kuwaitOnly.map((row) => row.kind)).toEqual(['earn'])

    const bothBranches = await fixture.inTenantTransaction(
      ids.tenantA,
      `${ids.branchKuwait},${ids.branchDubai}`,
      async (_tx, run) =>
        run<{ kind: string }>('SELECT kind FROM public.salon_commission_entries ORDER BY seq'),
    )
    expect(bothBranches.map((row) => row.kind)).toEqual(['earn', 'return'])

    // The statement surface itself is company-wide: the same actor who reads
    // one branch is refused before the evidence is read.
    await actAs(ids.scopedA, ids.tenantA)
    const detail = await callRoute(
      '@/app/api/salon-statements/[id]/route',
      'GET',
      getRequest(`/api/salon-statements/${randomUUID()}`),
      { id: randomUUID() },
    )
    expect(detail.status).toBe(403)
  })

  it('replays an authorized request without a second effect and refuses a conflicting one', async () => {
    const key = randomUUID()
    const body = { userId: ids.stylistA, month: '2026-11', currency: 'KWD' }

    await actAs(ids.dualA, ids.tenantA)
    const first = await callRoute(
      '@/app/api/salon-statements/route',
      'POST',
      postRequest('/api/salon-statements', body, { 'Idempotency-Key': key }),
    )
    expect([200, 201]).toContain(first.status)
    const firstBody = (await first.json()) as { id: string }

    const replay = await callRoute(
      '@/app/api/salon-statements/route',
      'POST',
      postRequest('/api/salon-statements', body, { 'Idempotency-Key': key }),
    )
    expect(replay.status).toBe(first.status)
    const replayBody = (await replay.json()) as { id: string }
    expect(replayBody.id).toBe(firstBody.id)

    // The same key with other facts is another request.
    const conflicting = await callRoute(
      '@/app/api/salon-statements/route',
      'POST',
      postRequest(
        '/api/salon-statements',
        { userId: ids.stylistA, month: '2026-10', currency: 'KWD' },
        { 'Idempotency-Key': key },
      ),
    )
    expect(conflicting.status).toBe(422)

    // The key of one actor is never replayed for another actor.
    await actAs(ids.managerA, ids.tenantA)
    const otherActor = await callRoute(
      '@/app/api/salon-statements/route',
      'POST',
      postRequest('/api/salon-statements', body, { 'Idempotency-Key': key }),
    )
    expect(otherActor.status).toBe(403)

    // The replay created no second statement for the employee and the month.
    const statements = await fixture.query<{ rows: number }>(
      "SELECT count(*)::int AS rows FROM public.commission_payouts WHERE tenant_id = $1 AND user_id = $2" +
        " AND origin = 'salon' AND period_start = '2026-11-01'",
      [ids.tenantA, ids.stylistA],
    )
    expect(statements).toEqual([{ rows: 1 }])
  })
  // ---------------------------------------------------------------------
  // Station 4.6, T045 (spec.md US5): the complete authorization matrix of
  // contracts/api.md section 1, the foreign references of scenario 3, the
  // accounting-only projection of scenario 7 and the revoked access of
  // scenario 9.
  // ---------------------------------------------------------------------

  const STAFF_ROUTE = '@/app/api/salon-statements/staff/route'
  const LIST_ROUTE = '@/app/api/salon-statements/route'
  const DETAIL_ROUTE = '@/app/api/salon-statements/[id]/route'
  const APPROVE_ROUTE = '@/app/api/salon-statements/[id]/approve/route'
  const EXPORT_ROUTE = '@/app/api/salon-statements/[id]/export/route'
  const PAYABLE_ROUTE = '@/app/api/salon-statements/payable/route'
  const PAY_ROUTE = '@/app/api/salon-statements/[id]/pay/route'

  const TRANSFER = { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-018' }
  const UNKNOWN_STATEMENT = '11111111-2222-4333-8444-555555555555'
  const UNREVIEWED_DIGEST = 'a'.repeat(64)

  /** A salon statement written with the columns of data-model.md section 2. */
  async function seedSalonStatement(input: {
    payoutNo: string
    totalAmount: string
    status?: 'draft' | 'approved'
    tenantId?: string
    userId?: string
    employeeName?: string
    periodStart?: string
    periodEnd?: string
    createdBy?: string
  }): Promise<string> {
    const id = randomUUID()
    const approved = (input.status ?? 'approved') === 'approved'
    // The lifecycle of the station: a salon statement is CREATED as a draft and
    // APPROVED afterwards (P2-4 of the third review).
    await fixture.query(
      'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
        ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
        ' created_by, created_at)' +
        " VALUES ($1, $2, 'salon', $3, $4, $5, 'KWD', $6::date, $7::date, 1, 'draft', 1, $8, $9," +
        ' $10::timestamptz)',
      [
        id,
        input.tenantId ?? ids.tenantA,
        input.payoutNo,
        input.userId ?? ids.stylistA2,
        input.employeeName ?? 'Stylist Two',
        input.periodStart ?? '2026-09-01',
        input.periodEnd ?? '2026-09-30',
        input.totalAmount,
        input.createdBy ?? ids.managerA,
        '2026-11-01T08:00:00.000Z',
      ],
    )
    if (approved) {
      await fixture.query(
        "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
          " approved_at = $3::timestamptz, disposition = 'payable' WHERE id = $1",
        [id, input.createdBy ?? ids.managerA, '2026-12-01T07:00:00.000Z'],
      )
    }
    return id
  }

  interface MatrixCall {
    name: string
    expected: number[]
    run: () => Promise<Response>
  }

  /**
   * The eight routes of contracts/api.md section 1, in the order of the matrix,
   * with the status every actor of the suite must answer: the commission
   * manager, the accounting payer, the actor holding both and the actor holding
   * neither.
   */
  function matrixCalls(statementId: string): MatrixCall[] {
    return [
      {
        name: 'GET /staff',
        expected: [200, 403, 200, 403],
        run: () => callRoute(STAFF_ROUTE, 'GET', getRequest('/api/salon-statements/staff')),
      },
      {
        name: 'GET /',
        expected: [200, 403, 200, 403],
        run: () => callRoute(LIST_ROUTE, 'GET', getRequest('/api/salon-statements')),
      },
      {
        name: 'POST /',
        expected: [200, 403, 200, 403],
        run: () =>
          callRoute(
            LIST_ROUTE,
            'POST',
            postRequest('/api/salon-statements', {
              userId: ids.stylistA2,
              month: '2026-11',
              currency: 'KWD',
            }),
          ),
      },
      {
        name: 'GET /{id}',
        expected: [404, 403, 404, 403],
        run: () =>
          callRoute(DETAIL_ROUTE, 'GET', getRequest('/api/salon-statements/' + statementId), {
            id: statementId,
          }),
      },
      {
        name: 'POST /{id}/approve',
        expected: [404, 403, 404, 403],
        run: () =>
          callRoute(
            APPROVE_ROUTE,
            'POST',
            postRequest('/api/salon-statements/' + statementId + '/approve', {
              reviewDigest: UNREVIEWED_DIGEST,
            }),
            { id: statementId },
          ),
      },
      {
        name: 'GET /{id}/export',
        expected: [404, 403, 404, 403],
        run: () =>
          callRoute(EXPORT_ROUTE, 'GET', getRequest('/api/salon-statements/' + statementId + '/export'), {
            id: statementId,
          }),
      },
      {
        name: 'GET /payable',
        expected: [403, 200, 200, 403],
        run: () => callRoute(PAYABLE_ROUTE, 'GET', getRequest('/api/salon-statements/payable')),
      },
      {
        name: 'POST /{id}/pay',
        expected: [403, 404, 404, 403],
        run: () =>
          callRoute(
            PAY_ROUTE,
            'POST',
            postRequest('/api/salon-statements/' + statementId + '/pay', TRANSFER),
            { id: statementId },
          ),
      },
    ]
  }

  it('applies the complete authorization matrix of contracts/api.md section 1', async () => {
    const actors = [ids.managerA, ids.payerA, ids.dualA, ids.nobodyA]
    const calls = matrixCalls(UNKNOWN_STATEMENT)
    const recorded: Record<string, number[]> = {}

    for (const actor of actors) {
      await actAs(actor, ids.tenantA)
      for (const call of calls) {
        const response = await call.run()
        recorded[call.name] = [...(recorded[call.name] ?? []), response.status]
        if (response.status !== 403) continue
        const body = (await response.json()) as Record<string, unknown>
        // The error table of contracts/api.md section 11: a missing effective
        // permission is a 403 FORBIDDEN.
        expect({ route: call.name, actor, code: String(body.code ?? '') }).toEqual({
          route: call.name,
          actor,
          code: 'FORBIDDEN',
        })
      }
    }

    expect(recorded).toEqual(
      Object.fromEntries(calls.map((call) => [call.name, call.expected])),
    )
  }, 300_000)

  it('refuses a branch-limited actor on every route before anything is disclosed', async () => {
    const id = await seedSalonStatement({ payoutNo: 'PAY-000801', totalAmount: '18.000' })
    await actAs(ids.scopedA, ids.tenantA)

    for (const call of matrixCalls(id)) {
      const response = await call.run()
      expect({ route: call.name, status: response.status }).toEqual({
        route: call.name,
        status: 403,
      })
      const text = await response.text()
      const body = JSON.parse(text) as Record<string, unknown>
      expect({ route: call.name, code: String(body.code ?? body.reason ?? '') }).toEqual({
        route: call.name,
        code: 'COMPANY_SCOPE_REQUIRED',
      })
      // The seeded statement is never named, never priced, never identified.
      for (const forbidden of ['PAY-000801', '18.000', 'Stylist Two', id]) {
        expect(text).not.toContain(forbidden)
      }
    }
  }, 300_000)

  it('answers a foreign statement, employee, branch and account like one that does not exist', async () => {
    const foreignId = await seedSalonStatement({
      payoutNo: 'PAY-000802',
      totalAmount: '4.000',
      tenantId: ids.tenantB,
      userId: ids.stylistB,
      employeeName: 'Stylist B',
      createdBy: ids.ownerB,
    })

    await actAs(ids.managerA, ids.tenantA)
    const unknownDetail = await callRoute(
      DETAIL_ROUTE,
      'GET',
      getRequest('/api/salon-statements/' + UNKNOWN_STATEMENT),
      { id: UNKNOWN_STATEMENT },
    )
    const foreignDetail = await callRoute(
      DETAIL_ROUTE,
      'GET',
      getRequest('/api/salon-statements/' + foreignId),
      { id: foreignId },
    )
    expect(foreignDetail.status).toBe(unknownDetail.status)
    expect(foreignDetail.status).toBe(404)
    expect(await foreignDetail.json()).toEqual(await unknownDetail.json())

    const unknownApprove = await callRoute(
      APPROVE_ROUTE,
      'POST',
      postRequest('/api/salon-statements/' + UNKNOWN_STATEMENT + '/approve', {
        reviewDigest: UNREVIEWED_DIGEST,
      }),
      { id: UNKNOWN_STATEMENT },
    )
    const foreignApprove = await callRoute(
      APPROVE_ROUTE,
      'POST',
      postRequest('/api/salon-statements/' + foreignId + '/approve', {
        reviewDigest: UNREVIEWED_DIGEST,
      }),
      { id: foreignId },
    )
    expect(foreignApprove.status).toBe(404)
    expect(await foreignApprove.json()).toEqual(await unknownApprove.json())

    const unknownExport = await callRoute(
      EXPORT_ROUTE,
      'GET',
      getRequest('/api/salon-statements/' + UNKNOWN_STATEMENT + '/export'),
      { id: UNKNOWN_STATEMENT },
    )
    const foreignExport = await callRoute(
      EXPORT_ROUTE,
      'GET',
      getRequest('/api/salon-statements/' + foreignId + '/export'),
      { id: foreignId },
    )
    expect(foreignExport.status).toBe(404)
    expect(await foreignExport.json()).toEqual(await unknownExport.json())

    // The employee of another company is unknown to this one.
    const foreignEmployee = await callRoute(
      LIST_ROUTE,
      'POST',
      postRequest('/api/salon-statements', {
        userId: ids.stylistB,
        month: '2026-11',
        currency: 'KWD',
      }),
    )
    expect(foreignEmployee.status).toBe(404)
    expect(String(((await foreignEmployee.json()) as Record<string, unknown>).code ?? '')).toBe(
      'EMPLOYEE_NOT_FOUND',
    )

    // A branch, an event and an account are never supplied by the client.
    for (const extra of [
      { branchId: ids.branchB },
      { branchId: ids.branchKuwait },
      { eventId: randomUUID() },
      { accountId: randomUUID() },
    ]) {
      const refused = await callRoute(
        LIST_ROUTE,
        'POST',
        postRequest('/api/salon-statements', {
          userId: ids.stylistA,
          month: '2026-11',
          currency: 'KWD',
          ...extra,
        }),
      )
      expect(refused.status).toBe(400)
      expect(String(((await refused.json()) as Record<string, unknown>).code ?? '')).toBe(
        'INVALID_REQUEST',
      )
    }

    // The picker of the company never shows the employee of another company.
    const staff = await callRoute(STAFF_ROUTE, 'GET', getRequest('/api/salon-statements/staff'))
    expect(staff.status).toBe(200)
    const staffBody = (await staff.json()) as { items: Array<{ id: string }> }
    const staffIds = staffBody.items.map((item) => item.id)
    expect(staffIds).toContain(ids.stylistA)
    expect(staffIds).not.toContain(ids.stylistB)

    // The settlement refuses a supplied branch and account the same way.
    await actAs(ids.payerA, ids.tenantA)
    for (const extra of [{ branchId: ids.branchB }, { accountId: randomUUID() }]) {
      const refused = await callRoute(
        PAY_ROUTE,
        'POST',
        postRequest('/api/salon-statements/' + UNKNOWN_STATEMENT + '/pay', {
          ...TRANSFER,
          ...extra,
        }),
        { id: UNKNOWN_STATEMENT },
      )
      expect(refused.status).toBe(400)
      expect(String(((await refused.json()) as Record<string, unknown>).code ?? '')).toBe(
        'INVALID_REQUEST',
      )
    }
    const unknownPay = await callRoute(
      PAY_ROUTE,
      'POST',
      postRequest('/api/salon-statements/' + UNKNOWN_STATEMENT + '/pay', TRANSFER),
      { id: UNKNOWN_STATEMENT },
    )
    const foreignPay = await callRoute(
      PAY_ROUTE,
      'POST',
      postRequest('/api/salon-statements/' + foreignId + '/pay', TRANSFER),
      { id: foreignId },
    )
    expect(foreignPay.status).toBe(404)
    expect(await foreignPay.json()).toEqual(await unknownPay.json())
  }, 300_000)

  it('gives an accounting-only payer the minimum settlement evidence and no management surface', async () => {
    const payableId = await seedSalonStatement({
      payoutNo: 'PAY-000811',
      totalAmount: '18.000',
      userId: ids.stylistA2,
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
    })
    const draftId = await seedSalonStatement({
      payoutNo: 'PAY-000812',
      totalAmount: '5.000',
      status: 'draft',
      userId: ids.stylistA,
      employeeName: 'Stylist One',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })

    await actAs(ids.payerA, ids.tenantA)
    const queue = await callRoute(PAYABLE_ROUTE, 'GET', getRequest('/api/salon-statements/payable'))
    expect(queue.status).toBe(200)
    expect(queue.headers.get('cache-control')).toBe('private, no-store')
    const queueText = await queue.text()
    expect(queueText).toContain('PAY-000811')
    expect(queueText).not.toContain('PAY-000812')
    // Section 8 excludes the evidence of the statement itself.
    for (const forbidden of ['events', 'carrySources', 'reviewDigest', 'gross', 'deductions']) {
      expect(queueText).not.toContain(forbidden)
    }

    // Every management surface is refused, and none of them discloses a row.
    const refusals: Array<{ name: string; response: Response }> = [
      {
        name: 'GET /',
        response: await callRoute(LIST_ROUTE, 'GET', getRequest('/api/salon-statements')),
      },
      {
        name: 'GET /staff',
        response: await callRoute(STAFF_ROUTE, 'GET', getRequest('/api/salon-statements/staff')),
      },
      {
        name: 'GET /{id}',
        response: await callRoute(DETAIL_ROUTE, 'GET', getRequest('/api/salon-statements/' + payableId), {
          id: payableId,
        }),
      },
      {
        name: 'GET /{id} draft',
        response: await callRoute(DETAIL_ROUTE, 'GET', getRequest('/api/salon-statements/' + draftId), {
          id: draftId,
        }),
      },
      {
        name: 'GET /{id}/export',
        response: await callRoute(
          EXPORT_ROUTE,
          'GET',
          getRequest('/api/salon-statements/' + payableId + '/export'),
          { id: payableId },
        ),
      },
      {
        name: 'POST /',
        response: await callRoute(
          LIST_ROUTE,
          'POST',
          postRequest('/api/salon-statements', {
            userId: ids.stylistA,
            month: '2026-11',
            currency: 'KWD',
          }),
        ),
      },
      {
        name: 'POST /{id}/approve',
        response: await callRoute(
          APPROVE_ROUTE,
          'POST',
          postRequest('/api/salon-statements/' + payableId + '/approve', {
            reviewDigest: UNREVIEWED_DIGEST,
          }),
          { id: payableId },
        ),
      },
    ]

    for (const refusal of refusals) {
      expect({ route: refusal.name, status: refusal.response.status }).toEqual({
        route: refusal.name,
        status: 403,
      })
      const text = await refusal.response.text()
      expect(String(((JSON.parse(text) as Record<string, unknown>).code) ?? '')).toBe('FORBIDDEN')
      for (const forbidden of ['PAY-000811', 'PAY-000812', '18.000', '5.000', payableId, draftId]) {
        expect(text).not.toContain(forbidden)
      }
    }
  }, 300_000)

  it('refuses every operation of an actor whose membership was revoked and restores the replay with the access', async () => {
    const prepareKey = randomUUID()
    const approveKey = randomUUID()
    const body = { userId: ids.stylistA, month: '2026-11', currency: 'KWD' }

    await actAs(ids.dualA, ids.tenantA)
    // November has closed in every applicable earning timezone.
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const prepared = await callRoute(
      LIST_ROUTE,
      'POST',
      postRequest('/api/salon-statements', body, { 'Idempotency-Key': prepareKey }),
    )
    expect(prepared.status).toBe(200)
    const draft = (await prepared.json()) as { id: string; number: string; reviewDigest: string }

    const approveBody = { reviewDigest: draft.reviewDigest }
    const approved = await callRoute(
      APPROVE_ROUTE,
      'POST',
      postRequest('/api/salon-statements/' + draft.id + '/approve', approveBody, {
        'Idempotency-Key': approveKey,
      }),
      { id: draft.id },
    )
    expect(approved.status).toBe(200)
    const approvedBody = await approved.json()
    const recorded = await fixture.query(
      'SELECT status, approved_by, approved_at::text AS approved_at FROM public.commission_payouts' +
        ' WHERE id = $1',
      [draft.id],
    )
    expect(recorded).toHaveLength(1)

    await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, false)
    try {
      const refusals: Array<{ name: string; response: Response }> = [
        {
          name: 'prepare replay',
          response: await callRoute(
            LIST_ROUTE,
            'POST',
            postRequest('/api/salon-statements', body, { 'Idempotency-Key': prepareKey }),
          ),
        },
        {
          name: 'approve replay',
          response: await callRoute(
            APPROVE_ROUTE,
            'POST',
            postRequest('/api/salon-statements/' + draft.id + '/approve', approveBody, {
              'Idempotency-Key': approveKey,
            }),
            { id: draft.id },
          ),
        },
        {
          name: 'detail',
          response: await callRoute(
            DETAIL_ROUTE,
            'GET',
            getRequest('/api/salon-statements/' + draft.id),
            { id: draft.id },
          ),
        },
        {
          name: 'export',
          response: await callRoute(
            EXPORT_ROUTE,
            'GET',
            getRequest('/api/salon-statements/' + draft.id + '/export'),
            { id: draft.id },
          ),
        },
        {
          name: 'queue',
          response: await callRoute(PAYABLE_ROUTE, 'GET', getRequest('/api/salon-statements/payable')),
        },
        {
          name: 'pay',
          response: await callRoute(
            PAY_ROUTE,
            'POST',
            postRequest('/api/salon-statements/' + draft.id + '/pay', TRANSFER),
            { id: draft.id },
          ),
        },
      ]

      for (const refusal of refusals) {
        expect({ route: refusal.name, status: refusal.response.status }).toEqual({
          route: refusal.name,
          status: 403,
        })
        const text = await refusal.response.text()
        const refusalBody = JSON.parse(text) as Record<string, unknown>
        expect({ route: refusal.name, code: String(refusalBody.code ?? '') }).toEqual({
          route: refusal.name,
          code: 'FORBIDDEN',
        })
        // The stored answer is never released to a person who lost the access.
        for (const forbidden of [draft.id, draft.number, draft.reviewDigest, 'events', 'totals']) {
          expect(text).not.toContain(forbidden)
        }
      }
    } finally {
      await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, true)
    }

    // The access comes back: the replay answers the original approval again,
    // and nothing was approved twice.
    const restored = await callRoute(
      APPROVE_ROUTE,
      'POST',
      postRequest('/api/salon-statements/' + draft.id + '/approve', approveBody, {
        'Idempotency-Key': approveKey,
      }),
      { id: draft.id },
    )
    expect(restored.status).toBe(200)
    expect(await restored.json()).toEqual(approvedBody)
    expect(
      await fixture.query(
        'SELECT status, approved_by, approved_at::text AS approved_at FROM public.commission_payouts' +
          ' WHERE id = $1',
        [draft.id],
      ),
    ).toEqual(recorded)
  }, 300_000)

  it('refuses a malformed query and a malformed identifier with the code of the error table', async () => {
    await actAs(ids.payerA, ids.tenantA)
    const queue = await callRoute(
      PAYABLE_ROUTE,
      'GET',
      getRequest('/api/salon-statements/payable?month=2026-13'),
    )
    expect(queue.status).toBe(400)
    expect(String(((await queue.json()) as Record<string, unknown>).code ?? '')).toBe('INVALID_REQUEST')

    await actAs(ids.managerA, ids.tenantA)
    const list = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/salon-statements?month=2026-13'),
    )
    expect(list.status).toBe(400)
    expect(String(((await list.json()) as Record<string, unknown>).code ?? '')).toBe('INVALID_REQUEST')

    const staff = await callRoute(
      STAFF_ROUTE,
      'GET',
      getRequest('/api/salon-statements/staff?page=0'),
    )
    expect(staff.status).toBe(400)
    expect(String(((await staff.json()) as Record<string, unknown>).code ?? '')).toBe('INVALID_REQUEST')

    const detail = await callRoute(
      DETAIL_ROUTE,
      'GET',
      getRequest('/api/salon-statements/not-a-uuid'),
      { id: 'not-a-uuid' },
    )
    expect(detail.status).toBe(400)
    expect(String(((await detail.json()) as Record<string, unknown>).code ?? '')).toBe('INVALID_REQUEST')

    await actAs(ids.payerA, ids.tenantA)
    const pay = await callRoute(
      PAY_ROUTE,
      'POST',
      postRequest('/api/salon-statements/not-a-uuid/pay', TRANSFER),
      { id: 'not-a-uuid' },
    )
    expect(pay.status).toBe(400)
    expect(String(((await pay.json()) as Record<string, unknown>).code ?? '')).toBe('INVALID_REQUEST')
  }, 300_000)

  it('refuses every route of the station without a company session', async () => {
    mockAuthWithCompany.mockResolvedValue(null)
    mockResolveUserIdRequired.mockResolvedValue(null)

    for (const call of matrixCalls(UNKNOWN_STATEMENT)) {
      const response = await call.run()
      expect({ route: call.name, status: response.status }).toEqual({
        route: call.name,
        status: 401,
      })
      const text = await response.text()
      expect(text).not.toContain('PAY-')
      expect(text).not.toContain(ids.stylistA)
    }
  }, 300_000)

  // ---------------------------------------------------------------------
  // Station 4.6, review finding P1-1: the effective permission of the
  // operation is read from the row of the person in the database, not from
  // the role the session was signed with (the payments B8 approach of
  // src/lib/auth/actor.ts). A person who lost manageAccounting while his
  // membership and his company scope stay valid must not record a payment,
  // and the answer of an earlier request must not be released to him.
  // ---------------------------------------------------------------------

  /** Moves a person of the company to another role. */
  async function setRole(userId: string, role: string): Promise<void> {
    await fixture.query('UPDATE public.users SET role = $1 WHERE id = $2', [role, userId])
  }

  it('refuses a new settlement when the role of the payer lost manageAccounting', async () => {
    // Its own month and edition: one edition of a month per employee and
    // currency is unique (salon_payout_edition_uq).
    const statementId = await seedSalonStatement({
      payoutNo: 'PAY-000821',
      totalAmount: '18.000',
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
    })

    // The session of the payer is signed with the role he still held.
    await actAs(ids.payerA, ids.tenantA)
    // The company moved him to a role without manageAccounting; his
    // membership and his company scope stay valid.
    await setRole(ids.payerA, 'cashier')
    try {
      const response = await callRoute(
        PAY_ROUTE,
        'POST',
        postRequest('/api/salon-statements/' + statementId + '/pay', TRANSFER),
        { id: statementId },
      )

      expect(response.status).toBe(403)
      const body = (await response.json()) as Record<string, unknown>
      expect(String(body.code ?? '')).toBe('FORBIDDEN')
      // The refusal discloses nothing of the statement.
      const text = JSON.stringify(body)
      for (const forbidden of ['18.000', 'PAY-000821', 'BANK-20261201-018']) {
        expect(text).not.toContain(forbidden)
      }

      // Nothing was settled.
      const [header] = await fixture.query<{
        status: string
        paid_by: string | null
        settled_amount: string | null
      }>(
        'SELECT status, paid_by, settled_amount::text AS settled_amount' +
          ' FROM public.commission_payouts WHERE id = $1',
        [statementId],
      )
      expect(header).toMatchObject({ status: 'approved', paid_by: null, settled_amount: null })
    } finally {
      await setRole(ids.payerA, 'accounts_manager')
    }
  }, 300_000)

  it('refuses the replay of a settlement when the role of the payer lost manageAccounting', async () => {
    // Its own month and edition: one edition of a month per employee and
    // currency is unique (salon_payout_edition_uq).
    const statementId = await seedSalonStatement({
      payoutNo: 'PAY-000822',
      totalAmount: '18.000',
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
    })
    const key = randomUUID()

    await actAs(ids.payerA, ids.tenantA)
    const first = await callRoute(
      PAY_ROUTE,
      'POST',
      postRequest('/api/salon-statements/' + statementId + '/pay', TRANSFER, {
        'Idempotency-Key': key,
      }),
      { id: statementId },
    )
    expect(first.status).toBe(200)

    await setRole(ids.payerA, 'cashier')
    try {
      const replay = await callRoute(
        PAY_ROUTE,
        'POST',
        postRequest('/api/salon-statements/' + statementId + '/pay', TRANSFER, {
          'Idempotency-Key': key,
        }),
        { id: statementId },
      )

      expect(replay.status).toBe(403)
      const text = await replay.text()
      const body = JSON.parse(text) as Record<string, unknown>
      expect(String(body.code ?? '')).toBe('FORBIDDEN')
      // The stored answer is never released to a person who lost the
      // permission, so the body of the settlement stays hidden.
      for (const forbidden of ['18.000', 'PAY-000822', 'BANK-20261201-018', 'PAID']) {
        expect(text).not.toContain(forbidden)
      }
    } finally {
      await setRole(ids.payerA, 'accounts_manager')
    }
  }, 300_000)

  // ---------------------------------------------------------------------
  // Station 4.6, P3 of the review of PR 168: the actor of an operation is
  // resolved from the row of the person in the company. A session of the
  // account portal carries the id of the ACCOUNT, and the resolver of the
  // application takes the FIRST row of that account it finds: an account
  // that names several rows of the company has no decided role, and the
  // operation must be refused as AMBIGUOUS_ACTOR.
  // ---------------------------------------------------------------------

  it('refuses the approval and the settlement when the account of the session names several rows of the company', async () => {
    // A second row of the same account, with another role.
    const second = randomUUID()
    await fixture.query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role,' +
        ' access_mode, is_active, account_id)' +
        " VALUES ($1, $2, 'dual-second@salon46a.test', 'h', 'Dual actor second', 'cashier'," +
        " 'company', true, $3)",
      [second, ids.tenantA, ids.accountDualA],
    )
    try {
      // The session of the account portal carries the id of the ACCOUNT, and
      // the row of the person is found through the account.
      const account = await fixture.session(ids.dualA, ids.tenantA)
      const session = { ...account, user: { ...account.user, id: ids.accountDualA } }
      mockAuthWithCompany.mockResolvedValue(session)
      // The resolver of the application finds ONE row of the account (the
      // first one), and the route passes it as the actor of the operation.
      mockResolveUserIdRequired.mockResolvedValue(ids.dualA)

      const approve = await callRoute(
        APPROVE_ROUTE,
        'POST',
        postRequest('/api/salon-statements/' + UNKNOWN_STATEMENT + '/approve', {
          reviewDigest: UNREVIEWED_DIGEST,
        }),
        { id: UNKNOWN_STATEMENT },
      )
      expect(approve.status).toBe(403)
      expect(String(((await approve.json()) as Record<string, unknown>).code ?? '')).toBe(
        'AMBIGUOUS_ACTOR',
      )

      const pay = await callRoute(
        PAY_ROUTE,
        'POST',
        postRequest('/api/salon-statements/' + UNKNOWN_STATEMENT + '/pay', TRANSFER),
        { id: UNKNOWN_STATEMENT },
      )
      expect(pay.status).toBe(403)
      expect(String(((await pay.json()) as Record<string, unknown>).code ?? '')).toBe(
        'AMBIGUOUS_ACTOR',
      )
    } finally {
      await fixture.query('DELETE FROM public.users WHERE id = $1', [second])
    }
  }, 300_000)
})
