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
})
