/** @jest-environment node */

/**
 * Station 4.6, T021: the approval contract of the salon commission statement
 * (specs/003-salon-commission-statement/contracts/api.md section 7,
 * spec.md US2, data-model.md sections 2.2, 3.2-3.3 and 6).
 *
 * The suite runs the real tenant helpers on a migrated PGlite database and
 * calls the route of the station, so every assertion is about the HTTP
 * contract: the approved answer, the refusal of a stale review, the refusal of
 * a changed membership whose total is equal, the authorization, the duplicate
 * requests, the invalid transitions and the fields a client may never send.
 *
 * The approval route does not exist yet (tasks.md T026): it is resolved inside
 * each test, so a missing route fails the test that needs it with the name of
 * the module, and the type check of the repository stays green meanwhile.
 *
 * Every test owns its database: the fixture is created and closed inside the
 * test, so no row of one test can be observed by another one.
 */

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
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

/**
 * The observer of the session of the database: it is called after every
 * statement of the request, with the text of the statement and the client
 * that ran it. A test uses it to read the locks the request holds and to
 * interleave a write between two statements of one request, the way a
 * concurrent request of the company would.
 */
type StatementObserver = (
  text: string,
  client: {
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
  },
) => Promise<void>

let statementObserver: StatementObserver | null = null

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
import { salonStatementReviewDigest } from '@/lib/commissions/statements/review'
import { lastDayOfMonth } from '@/lib/commissions/statements/prepare'
import { sumThousandths } from '@/lib/commissions/statements/money'
import { approveSalonStatement } from '@/lib/commissions/statements/approve'
import type { TenantDb } from '@/lib/db/tenant-context'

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
    throw new Error(`The route ${specifier} exports no ${handler} (tasks.md T026)`)
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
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

function getRequest(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method: 'GET', headers })
}

async function actAs(userId: string, tenantId: string): Promise<Salon46Session> {
  const session = await fixture.session(userId, tenantId)
  mockAuthWithCompany.mockResolvedValue(session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
  return session
}

const LIST_ROUTE = '@/app/api/salon-statements/route'
const DETAIL_ROUTE = '@/app/api/salon-statements/[id]/route'
const APPROVE_ROUTE = '@/app/api/salon-statements/[id]/approve/route'

async function jsonOf<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T
}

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
}): Promise<{ id: string; reviewDigest: string; body: Record<string, unknown> }> {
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
    throw new Error(`The preparation answered ${response.status}`)
  }
  const body = await jsonOf<Record<string, unknown>>(response)
  return { id: String(body.id), reviewDigest: String(body.reviewDigest), body }
}

function approveRequest(
  id: string,
  body: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return postRequest(`/api/salon-statements/${id}/approve`, body, headers)
}

async function approve(
  id: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return callRoute(APPROVE_ROUTE, 'POST', approveRequest(id, body, headers), { id })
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
    'SELECT status, disposition, total_amount::text AS total_amount, commissions_count,' +
      ' approved_by,' +
      ' to_char(approved_at AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') AS approved_at,' +
      ' paid_by, paid_at, payment_method, payment_reference, settled_amount::text AS settled_amount,' +
      ' auto_posted, posting_note, employee_name, currency, edition,' +
      ' period_start::text AS period_start, payout_no' +
      ' FROM public.commission_payouts WHERE id = $1',
    [id],
  )
  if (!row) throw new Error(`The statement ${id} does not exist`)
  return row
}

async function linesOf(
  id: string,
): Promise<Array<{ event_id: string | null; carry_from_id: string | null; claimed: boolean }>> {
  return fixture.query<{ event_id: string | null; carry_from_id: string | null; claimed: boolean }>(
    'SELECT event_id, carry_from_id, claimed FROM public.salon_statement_lines' +
      ' WHERE tenant_id = $1 AND payout_id = $2 ORDER BY event_id NULLS LAST, carry_from_id NULLS LAST',
    [ids.tenantA, id],
  )
}

/**
 * The identity of the membership of a statement: the identifier of every line
 * and whether it is claimed.
 *
 * The suites of the station read the membership of a statement after a refusal
 * and assert that it is exactly what it was: the identifiers and the COUNT of
 * the lines, never a predicate over a list that may be empty (a list of zero
 * lines satisfies "every line is unclaimed" without proving anything).
 */
async function membershipIdentityOf(
  id: string,
): Promise<Array<{ id: string; claimed: boolean }>> {
  const lines = await linesOf(id)
  return lines.map((line) => ({
    id: String(line.event_id ?? line.carry_from_id),
    claimed: line.claimed,
  }))
}

/**
 * The text of a raw statement of the tenant handle, as the driver builds it.
 */
function sqlTextOf(query: unknown): string {
  const chunks = (query as { queryChunks?: unknown[] }).queryChunks
  if (!Array.isArray(chunks)) return ''
  const parts: string[] = []
  for (const chunk of chunks) {
    const value = (chunk as { value?: unknown }).value
    if (typeof value === 'string') parts.push(value)
    else if (Array.isArray(value)) {
      parts.push(value.filter((part) => typeof part === 'string').join(''))
    }
  }
  return parts.join(' ')
}

/**
 * The tenant handle that fails the claim of the membership with the error of
 * the driver.
 *
 * The driver of PostgreSQL reports a unique violation with the code and the
 * name of the index in the CAUSE of the error it throws, and the error of the
 * claim carries neither at its own level. The handle below raises exactly
 * that error at the claim of the membership, so the branch of the savepoint
 * is the one of the production.
 */
function withClaimConflict(db: TenantDb, error: Error): TenantDb {
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property === 'execute') {
        return async (query: unknown) => {
          const text = sqlTextOf(query).toUpperCase()
          if (text.includes('UPDATE SALON_STATEMENT_LINES') && text.includes('SET CLAIMED = TRUE')) {
            throw error
          }
          const execute = Reflect.get(target, property, receiver) as (
            statement: unknown,
          ) => Promise<unknown>
          return execute.call(target, query)
        }
      }
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

async function countOf(text: string, params: unknown[]): Promise<number> {
  const [row] = await fixture.query<{ rows: number }>(text, params)
  return row.rows
}

/** The accounting evidence of the company: an approval never creates one. */
async function vouchersOf(): Promise<number> {
  return countOf('SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1', [
    ids.tenantA,
  ])
}

/** A salon statement written with the columns of data-model.md section 2. */
async function insertSalonStatement(input: {
  id?: string
  tenantId?: string
  payoutNo: string
  userId: string
  employeeName?: string
  periodStart: string
  periodEnd: string
  edition?: number
  status: 'draft' | 'approved' | 'paid'
  totalAmount: string
  disposition?: 'payable' | 'closed_zero' | 'carry_forward'
  createdBy?: string
}): Promise<string> {
  const id = input.id ?? randomUUID()
  const approved = input.status !== 'draft'
  const paid = input.status === 'paid'
  // A salon statement is CREATED as a draft: the lifecycle of the station is
  // DRAFT, then APPROVED, then PAID (P2-4 of the third review).
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      " currency, period_start, period_end, edition, status, commissions_count, total_amount," +
      " created_by, created_at)" +
      " VALUES ($1, $2, 'salon', $3, $4, $5, 'KWD', $6::date, $7::date, $8, 'draft', 1, $9, $10," +
      " '2026-12-01T07:00:00.000Z')",
    [
      id,
      input.tenantId ?? ids.tenantA,
      input.payoutNo,
      input.userId,
      input.employeeName ?? 'Stylist One',
      input.periodStart,
      input.periodEnd,
      input.edition ?? 1,
      input.totalAmount,
      input.createdBy ?? ids.managerA,
    ],
  )

  if (approved) {
    await fixture.query(
      'UPDATE public.commission_payouts SET status = $1, approved_by = $2, approved_at = $3,' +
        ' disposition = $4 WHERE id = $5',
      [
        'approved',
        ids.managerA,
        '2026-12-01T07:00:00.000Z',
        input.disposition ?? 'payable',
        id,
      ],
    )
  }

  if (paid) {
    await fixture.query(
      'UPDATE public.commission_payouts SET status = $1, paid_by = $2, paid_at = $3,' +
        ' payment_method = $4, payment_reference = $5, settled_amount = $6, auto_posted = $7,' +
        ' posting_note = $8 WHERE id = $9',
      [
        'paid',
        ids.payerA,
        '2026-12-01T08:00:00.000Z',
        'bank_transfer',
        'BANK-20261201-018',
        input.totalAmount,
        false,
        'posting skipped: auto-post off',
        id,
      ],
    )
  }

  return id
}

describe('station 4.6 US2: the approval contract of the salon commission statement (PGlite)', () => {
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
      connect: async () => {
        const client = await basePool.connect()
        return {
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const text =
              typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            const result = await client.query(queryOrText, values)
            // The suite observes the session of the database, so a test can
            // read the locks a request holds and can interleave a write
            // between two statements of one request.
            if (statementObserver) await statementObserver(text, client)
            return result
          },
          release: () => client.release(),
        }
      },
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

  it('approves an eligible draft and records the authenticated approver and the server instant', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    // November has closed in every applicable earning timezone.
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const before = await headerOf(draft.id)

    const response = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await jsonOf<Record<string, unknown>>(response)
    expect(body).toMatchObject({
      id: draft.id,
      status: 'APPROVED',
      disposition: 'payable',
      due: '12.500',
      currency: 'KWD',
      approvedBy: ids.managerA,
    })
    // The approval time is the one the server sampled, never one of the client.
    expect(String(body.approvedAt)).toBe('2026-12-01T07:00:00.000Z')

    const after = await headerOf(draft.id)
    expect(after).toMatchObject({
      status: 'approved',
      disposition: 'payable',
      total_amount: '12.500',
      approved_by: ids.managerA,
      approved_at: '2026-12-01T07:00:00.000Z',
    })
    // The identity of the statement is frozen: nothing but the approval moved.
    expect(after.payout_no).toBe(before.payout_no)
    expect(after.employee_name).toBe(before.employee_name)
    expect(after.currency).toBe(before.currency)
    expect(after.edition).toBe(before.edition)
    expect(after.period_start).toBe(before.period_start)
    expect(after.total_amount).toBe(before.total_amount)

    // An approval creates no payment evidence and no accounting entry.
    expect(after).toMatchObject({
      paid_by: null,
      paid_at: null,
      payment_method: null,
      payment_reference: null,
      settled_amount: null,
      auto_posted: null,
      posting_note: null,
    })
    expect(await vouchersOf()).toBe(0)

    // The membership of the draft became the claimed evidence of the approval.
    const lines = await linesOf(draft.id)
    expect(lines).toHaveLength(1)
    expect(lines.every((line) => line.claimed)).toBe(true)
  })

  it('refuses a stale digest, writes nothing, and approves once the refreshed evidence is reviewed', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const membershipBefore = await membershipIdentityOf(draft.id)
    expect(membershipBefore.length).toBeGreaterThan(0)

    // An additional qualifying event arrived after the review.
    fixture.setOperationInstant('2026-11-11T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '10.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const refused = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(refused.status).toBe(409)
    expect(String((await jsonOf(refused)).code ?? '')).toBe('STALE_REVIEW')

    // Nothing was written: the statement is still the draft it was.
    const untouched = await headerOf(draft.id)
    expect(untouched).toMatchObject({ status: 'draft', disposition: null, approved_by: null, approved_at: null })
    // The membership is exactly the one of the draft: the same identifiers and
    // the same count, and not one of its lines is claimed.
    const membershipAfter = await membershipIdentityOf(draft.id)
    expect(membershipAfter.length).toBe(membershipBefore.length)
    expect(membershipAfter.map((line) => line.id)).toEqual(membershipBefore.map((line) => line.id))
    expect(membershipAfter.every((line) => line.claimed === false)).toBe(true)

    // The refreshed evidence answers with another digest, and that one approves.
    const refreshed = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    expect(refreshed.id).toBe(draft.id)
    expect(refreshed.reviewDigest).not.toBe(draft.reviewDigest)
    expect(refreshed.body).toMatchObject({ eventCount: 2, due: '13.500' })

    const approved = await approve(refreshed.id, { reviewDigest: refreshed.reviewDigest })
    expect(approved.status).toBe(200)
    expect(await jsonOf(approved)).toMatchObject({ status: 'APPROVED', due: '13.500' })
    expect((await linesOf(draft.id)).filter((line) => line.claimed)).toHaveLength(2)
  })

  it('refuses a changed membership whose total is equal', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    expect(draft.body).toMatchObject({ eventCount: 1, due: '12.500' })

    // A zero-value earning joins the month: the membership changed and the
    // exact total did not (FR-013).
    fixture.setOperationInstant('2026-11-11T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '0.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const refused = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(refused.status).toBe(409)
    expect(String((await jsonOf(refused)).code ?? '')).toBe('STALE_REVIEW')

    const refreshed = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    expect(refreshed.body).toMatchObject({ eventCount: 2, due: '12.500' })
    expect(refreshed.reviewDigest).not.toBe(draft.reviewDigest)

    const approved = await approve(refreshed.id, { reviewDigest: refreshed.reviewDigest })
    expect(approved.status).toBe(200)
    expect(await jsonOf(approved)).toMatchObject({ due: '12.500', disposition: 'payable' })
    expect((await linesOf(draft.id)).filter((line) => line.claimed)).toHaveLength(2)
  })

  it('requires company-wide manageCommissions and discloses nothing to a refused actor', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const membershipBefore = await membershipIdentityOf(draft.id)
    expect(membershipBefore.length).toBeGreaterThan(0)

    // The payer holds manageAccounting and not manageCommissions (Q4 A).
    await actAs(ids.payerA, ids.tenantA)
    const payer = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(payer.status).toBe(403)
    const payerBody = await jsonOf(payer)

    // An actor with neither permission.
    await actAs(ids.nobodyA, ids.tenantA)
    const nobody = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(nobody.status).toBe(403)
    const nobodyBody = await jsonOf(nobody)

    // A branch-limited manager is refused before any evidence is read.
    await actAs(ids.scopedA, ids.tenantA)
    const scoped = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(scoped.status).toBe(403)
    const scopedBody = await jsonOf(scoped)
    expect(String(scopedBody.code ?? scopedBody.reason ?? '')).toBe('COMPANY_SCOPE_REQUIRED')

    // An actor whose account membership was revoked.
    await fixture.setMembershipActive(ids.accountDualA, ids.tenantA, false)
    await actAs(ids.dualA, ids.tenantA)
    const revoked = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(revoked.status).toBe(403)
    const revokedBody = await jsonOf(revoked)

    for (const body of [payerBody, nobodyBody, scopedBody, revokedBody]) {
      const text = JSON.stringify(body)
      for (const forbidden of ['12.500', draft.reviewDigest, 'PAY-', 'totals', 'events']) {
        expect(text).not.toContain(forbidden)
      }
    }

    // No refused actor changed anything: the header and the membership of
    // the draft are exactly what they were.
    expect(await headerOf(draft.id)).toMatchObject({ status: 'draft', approved_by: null })
    const membershipAfter = await membershipIdentityOf(draft.id)
    expect(membershipAfter.length).toBe(membershipBefore.length)
    expect(membershipAfter.map((line) => line.id)).toEqual(membershipBefore.map((line) => line.id))
    expect(membershipAfter.every((line) => line.claimed === false)).toBe(true)
  })

  it('answers an unknown, a foreign and a legacy statement like a statement that does not exist', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const unknownId = randomUUID()
    const unknown = await approve(unknownId, { reviewDigest: 'a'.repeat(64) })
    expect(unknown.status).toBe(404)
    const unknownBody = await jsonOf(unknown)
    expect(String(unknownBody.code ?? '')).toBe('STATEMENT_NOT_FOUND')

    const foreignId = await insertSalonStatement({
      tenantId: ids.tenantB,
      payoutNo: 'PAY-000811',
      userId: ids.stylistB,
      employeeName: 'Stylist B',
      createdBy: ids.ownerB,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      status: 'draft',
      totalAmount: '1.000',
    })
    const foreign = await approve(foreignId, { reviewDigest: 'a'.repeat(64) })
    expect(foreign.status).toBe(404)
    const foreignBody = await jsonOf(foreign)
    expect(String(foreignBody.code ?? '')).toBe('STATEMENT_NOT_FOUND')

    // A legacy payout is not a salon statement, whatever its state.
    const legacyId = await fixture.seedLegacyPayout({
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000812',
      userId: ids.stylistA,
      totalAmount: '5.000',
      commissionsCount: 1,
      status: 'draft',
      createdBy: ids.managerA,
    })
    const legacy = await approve(legacyId, { reviewDigest: 'a'.repeat(64) })
    expect(legacy.status).toBe(404)
    const legacyBody = await jsonOf(legacy)
    expect(String(legacyBody.code ?? '')).toBe('STATEMENT_NOT_FOUND')

    // The three answers are the same body: a foreign identifier never discloses
    // that the record exists.
    expect(foreignBody).toEqual(unknownBody)
    expect(legacyBody).toEqual(unknownBody)

    expect(await headerOf(foreignId)).toMatchObject({ status: 'draft', approved_by: null })
  })

  it('refuses an invalid transition and keeps the recorded approval unchanged', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })

    const first = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(first.status).toBe(200)
    const firstBody = await jsonOf(first)
    const recorded = await headerOf(draft.id)

    const second = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(second.status).toBe(409)
    expect(String((await jsonOf(second)).code ?? '')).toBe('INVALID_TRANSITION')

    // A second approval never overwrites the first one.
    expect(await headerOf(draft.id)).toEqual(recorded)
    expect((await linesOf(draft.id)).filter((line) => line.claimed)).toHaveLength(1)
    expect(firstBody).toMatchObject({ approvedBy: ids.managerA })

    // A paid statement is terminal too.
    const paidId = await insertSalonStatement({
      payoutNo: 'PAY-000821',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'paid',
      disposition: 'payable',
      totalAmount: '9.000',
    })
    const paid = await approve(paidId, { reviewDigest: 'b'.repeat(64) })
    expect(paid.status).toBe(409)
    expect(String((await jsonOf(paid)).code ?? '')).toBe('INVALID_TRANSITION')
    expect(await headerOf(paidId)).toMatchObject({ status: 'paid', total_amount: '9.000' })
  })

  it('refuses a malformed request and every server-controlled field', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const membershipBefore = await membershipIdentityOf(draft.id)
    expect(membershipBefore.length).toBeGreaterThan(0)

    const invalid: unknown[] = [
      {},
      { reviewDigest: '' },
      { reviewDigest: 'not-a-digest' },
      { reviewDigest: draft.reviewDigest.slice(0, 63) },
      { reviewDigest: `${draft.reviewDigest}x` },
      { reviewDigest: 12345 },
    ]

    for (const body of invalid) {
      const response = await approve(draft.id, body)
      expect(response.status).toBe(400)
      expect(String((await jsonOf(response)).code ?? '')).toBe('INVALID_REQUEST')
    }

    // The client never supplies an actor, a time, a state or an amount.
    const forbidden = [
      { approvedBy: ids.payerA },
      { approvedAt: '2026-12-01T07:00:00.000Z' },
      { actorId: ids.payerA },
      { tenantId: ids.tenantB },
      { status: 'APPROVED' },
      { disposition: 'payable' },
      { due: '999.000' },
      { totalAmount: '999.000' },
      { number: 'PAY-999999' },
      { edition: 2 },
      { events: [] },
      { carrySources: [] },
      { unknownField: true },
    ]

    for (const extra of forbidden) {
      const response = await approve(draft.id, { reviewDigest: draft.reviewDigest, ...extra })
      expect(response.status).toBe(400)
      expect(String((await jsonOf(response)).code ?? '')).toBe('INVALID_REQUEST')
    }

    // An identifier that is not a uuid is refused as a malformed request.
    const malformed = await approve('not-a-uuid', { reviewDigest: draft.reviewDigest })
    expect(malformed.status).toBe(400)
    expect(String((await jsonOf(malformed)).code ?? '')).toBe('INVALID_REQUEST')

    // No refused request approved anything: the header and the membership of
    // the draft are exactly what they were.
    expect(await headerOf(draft.id)).toMatchObject({ status: 'draft', approved_by: null })
    const membershipAfter = await membershipIdentityOf(draft.id)
    expect(membershipAfter.length).toBe(membershipBefore.length)
    expect(membershipAfter.map((line) => line.id)).toEqual(membershipBefore.map((line) => line.id))
    expect(membershipAfter.every((line) => line.claimed === false)).toBe(true)
  })

  it('records one approval for a replayed key and refuses a conflicting retry', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })

    const key = randomUUID()
    const first = await approve(draft.id, { reviewDigest: draft.reviewDigest }, { 'Idempotency-Key': key })
    expect(first.status).toBe(200)
    const firstBody = await jsonOf(first)
    const recorded = await headerOf(draft.id)

    // The same confirmed action, retried with its key: the original answer.
    const replay = await approve(draft.id, { reviewDigest: draft.reviewDigest }, { 'Idempotency-Key': key })
    expect(replay.status).toBe(200)
    expect(await jsonOf(replay)).toEqual(firstBody)

    // The same key with other request facts is a conflicting retry.
    const conflicting = await approve(
      draft.id,
      { reviewDigest: 'c'.repeat(64) },
      { 'Idempotency-Key': key },
    )
    expect(conflicting.status).toBe(422)

    // Another key and an unkeyed retry are refused as an invalid transition.
    const other = await approve(
      draft.id,
      { reviewDigest: draft.reviewDigest },
      { 'Idempotency-Key': randomUUID() },
    )
    expect(other.status).toBe(409)
    expect(String((await jsonOf(other)).code ?? '')).toBe('INVALID_TRANSITION')

    const unkeyed = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(unkeyed.status).toBe(409)
    expect(String((await jsonOf(unkeyed)).code ?? '')).toBe('INVALID_TRANSITION')

    // Exactly one approval, one claimed membership and no accounting entry.
    expect(await headerOf(draft.id)).toEqual(recorded)
    expect((await linesOf(draft.id)).filter((line) => line.claimed)).toHaveLength(1)
    expect(await vouchersOf()).toBe(0)
    expect(
      await countOf(
        "SELECT count(*)::int AS rows FROM public.commission_payouts WHERE tenant_id = $1 AND origin = 'salon'",
        [ids.tenantA],
      ),
    ).toBe(1)
  })

  // ---------------------------------------------------------------------
  // Station 4.6, the findings of the review of the station.
  // ---------------------------------------------------------------------

  /** The answer of the screen of one statement, as the suite reads it. */
  interface StatementDetailBody {
    id: string
    employee: { id: string; name: string }
    month: string
    edition: number
    currency: string
    totals: { gross: string; deductions: string; net: string; carryIn: string; due: string }
    carrySources: Array<{ id: string; amount: string }>
    events: { items: Array<{ id: string; commissionAmount: string; postingZone: string }> }
    reviewDigest: string
  }

  /**
   * Runs a request and reads the advisory locks it holds, from the session of
   * the database that holds them: the lock of the stream of a statement is
   * an advisory lock of the transaction, so it is visible while the request
   * runs.
   */
  async function withAdvisoryLocks(
    run: () => Promise<Response>,
  ): Promise<{ response: Response; locks: string[] }> {
    const locks = new Set<string>()
    statementObserver = async (text, client) => {
      if (!text.includes('pg_advisory')) return
      const result = (await client.query(
        'SELECT classid::text AS classid, objid::text AS objid, objsubid::int AS objsubid' +
          ' FROM pg_locks WHERE locktype = $$advisory$$ AND pid = pg_backend_pid()',
      )) as { rows: Array<{ classid: string; objid: string; objsubid: number }> }
      for (const row of result.rows) locks.add(`${row.classid}:${row.objid}:${row.objsubid}`)
    }
    try {
      const response = await run()
      return { response, locks: [...locks] }
    } finally {
      statementObserver = null
    }
  }

  /**
   * Runs the read of one statement while the draft is refreshed between the
   * page of the events and the data of the digest: the suite writes the
   * refresh inside the transaction of the request, the way a concurrent
   * request of the company would.
   */
  async function withDraftRefresh(
    update: { statementId: string; eventId: string; eventCount: number; totalAmount: string },
    run: () => Promise<Response>,
  ): Promise<Response> {
    let pending: typeof update | null = update
    statementObserver = async (text, client) => {
      if (pending === null) return
      // The page of the events: the statement that names the earning of the
      // parent of an event is the one of the screen.
      if (!text.includes('original_earning_date')) return
      pending = null
      await client.query(
        'UPDATE public.commission_payouts SET commissions_count = $1, total_amount = $2' +
          " WHERE tenant_id = $3 AND id = $4 AND status = 'draft'",
        [update.eventCount, update.totalAmount, ids.tenantA, update.statementId],
      )
      await client.query(
        'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, claimed)' +
          ' VALUES ($1, $2, $3, false)',
        [ids.tenantA, update.statementId, update.eventId],
      )
    }
    try {
      return await run()
    } finally {
      statementObserver = null
    }
  }

  it('reads the page and the review digest of one statement from ONE snapshot', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')

    // The draft of November carries the earning of the month.
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    expect(draft.body).toMatchObject({ eventCount: 1, due: '12.500' })

    // A late earning of the same month, with an amount of zero: the total
    // does not move, the membership does.
    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '0.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')

    const events = await fixture.query<{ id: string; amount: string }>(
      'SELECT id, commission_amount::text AS amount FROM public.salon_commission_entries' +
        " WHERE tenant_id = $1 AND statement_month = '2026-11-01'::date ORDER BY posted_at, id",
      [ids.tenantA],
    )
    expect(events).toHaveLength(2)
    const late = events[events.length - 1]
    expect(late.amount).toBe('0.000')
    const total = sumThousandths(events.map((event) => event.amount))

    // The screen of the statement is read while the draft is refreshed: the
    // page of the events and the data of the digest must not describe two
    // different memberships.
    const response = await withDraftRefresh(
      {
        statementId: draft.id,
        eventId: late.id,
        eventCount: events.length,
        totalAmount: total,
      },
      () =>
        callRoute(
          DETAIL_ROUTE,
          'GET',
          getRequest('/api/salon-statements/' + draft.id),
          { id: draft.id },
        ),
    )
    expect(response.status).toBe(200)
    const body = await jsonOf<StatementDetailBody>(response)

    // The digest describes the membership the page shows.
    expect(body.reviewDigest).toBe(
      salonStatementReviewDigest({
        tenantId: ids.tenantA,
        statementId: body.id,
        employeeId: body.employee.id,
        employeeName: body.employee.name,
        currency: body.currency,
        periodStart: `${body.month}-01`,
        periodEnd: lastDayOfMonth(body.month),
        edition: body.edition,
        events: body.events.items.map((event) => ({
          id: event.id,
          amount: event.commissionAmount,
          postingZone: event.postingZone,
        })),
        carrySources: body.carrySources.map((source) => ({
          id: source.id,
          amount: source.amount,
        })),
        totals: {
          gross: body.totals.gross,
          deductions: body.totals.deductions,
          net: body.totals.net,
          carryIn: body.totals.carryIn,
          due: body.totals.due,
        },
      }),
    )

    // The approval accepts nothing the reviewer did not see.
    const approval = await approve(draft.id, { reviewDigest: body.reviewDigest })
    expect(approval.status).toBe(409)
    expect(String((await jsonOf(approval)).code ?? '')).toBe('STALE_REVIEW')
  })

  it('answers the loser of a contested carried balance with STALE_REVIEW and locks every month of one employee on one lock', async () => {
    await actAs(ids.managerA, ids.tenantA)

    // September earns and gives the whole back in October: October ends
    // negative and is carried forward.
    fixture.setOperationInstant('2026-09-10T09:00:00.000Z')
    const sale = await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await fixture.postReturn({
      tenantId: ids.tenantA,
      originalSaleId: sale.saleId,
      originalLineId: sale.lineId,
      branchId: ids.branchKuwait,
      quantity: '1.000',
    })

    const october = await prepareDraft({ userId: ids.stylistA, month: '2026-10' })
    expect(october.body).toMatchObject({ net: '-12.500', carryIn: '0.000', due: '-12.500' })
    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    expect((await approve(october.id, { reviewDigest: october.reviewDigest })).status).toBe(200)
    expect(await headerOf(october.id)).toMatchObject({
      status: 'approved',
      disposition: 'carry_forward',
      total_amount: '-12.500',
    })

    // November and December both preview the balance October carried
    // forward.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    const november = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    expect(november.body).toMatchObject({ carryIn: '-12.500', due: '-2.500' })

    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '50.000')
    fixture.setOperationInstant('2027-01-05T09:00:00.000Z')
    const december = await prepareDraft({ userId: ids.stylistA, month: '2026-12' })
    expect(december.body).toMatchObject({ carryIn: '-12.500', due: '-7.500' })

    // The first approval consumes the balance.
    const first = await withAdvisoryLocks(() =>
      approve(november.id, { reviewDigest: november.reviewDigest }),
    )
    expect(first.response.status).toBe(200)

    // The second one lost the balance: it is a stale review, never a
    // failure of the server.
    const second = await withAdvisoryLocks(() =>
      approve(december.id, { reviewDigest: december.reviewDigest }),
    )
    expect(second.response.status).toBe(409)
    expect(String((await jsonOf(second.response)).code ?? '')).toBe('STALE_REVIEW')

    // Both months of the employee compete for the same balance, so they take
    // the same lock: the key of the lock carries the company, the employee
    // and the currency, never the month.
    expect(first.locks.length).toBeGreaterThan(0)
    expect(second.locks.length).toBeGreaterThan(0)
    expect(first.locks.filter((lock) => second.locks.includes(lock))).not.toEqual([])
  })

  it('records the approval instant in UTC whatever the timezone of the database session is', async () => {
    // The session of the database is not in UTC.
    await fixture.exec("SET TIME ZONE 'Asia/Kuwait'")
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    // November closed in Kuwait at 2026-11-30T21:00:00.000Z.
    fixture.setOperationInstant('2026-12-01T00:30:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const response = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(response.status).toBe(200)
    const body = await jsonOf<Record<string, unknown>>(response)
    // The instant is the one the server sampled, in UTC.
    expect(String(body.approvedAt)).toBe('2026-12-01T00:30:00.000Z')

    // The column keeps the UTC instant itself, whatever the timezone of the
    // session that wrote it.
    const [stored] = await fixture.query<{ approved_at: string }>(
      'SELECT approved_at::text AS approved_at FROM public.commission_payouts WHERE id = $1',
      [draft.id],
    )
    expect(stored.approved_at.startsWith('2026-12-01 00:30:00')).toBe(true)
  })

  it('refuses an approval when the role of the manager lost manageCommissions', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-01T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const membershipBefore = await membershipIdentityOf(draft.id)
    expect(membershipBefore.length).toBeGreaterThan(0)

    // The company moved the manager to a role without manageCommissions; his
    // session still carries the role he had, and his membership and his
    // company scope stay valid.
    await fixture.query("UPDATE public.users SET role = 'cashier' WHERE id = $1", [ids.managerA])

    const response = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(response.status).toBe(403)
    const body = await jsonOf<Record<string, unknown>>(response)
    expect(String(body.code ?? '')).toBe('FORBIDDEN')

    // Nothing was approved and no evidence was claimed: the header and the
    // membership of the draft are exactly what they were.
    expect(await headerOf(draft.id)).toMatchObject({ status: 'draft', approved_by: null })
    const membershipAfter = await membershipIdentityOf(draft.id)
    expect(membershipAfter.length).toBe(membershipBefore.length)
    expect(membershipAfter.map((line) => line.id)).toEqual(membershipBefore.map((line) => line.id))
    expect(membershipAfter.every((line) => line.claimed === false)).toBe(true)
  })

  // ---------------------------------------------------------------------
  // Station 4.6, the findings of the second review of the station.
  // ---------------------------------------------------------------------

  /**
   * The actor of the station holds a custom role whose base role carries no
   * permission of the station, and the company granted manageCommissions to
   * that role with an override.
   */
  async function giveCustomRoleWithManageCommissions(): Promise<string> {
    const customRoleId = randomUUID()
    await fixture.query(
      'INSERT INTO public.custom_roles (id, tenant_id, name, slug, base_role)' +
        ' VALUES ($1, $2, $3, $4, $5)',
      [
        customRoleId,
        ids.tenantA,
        'Salon accountant',
        'salon-accountant-' + customRoleId.slice(0, 8),
        'cashier',
      ],
    )
    await fixture.query(
      'INSERT INTO public.role_permission_overrides (id, tenant_id, custom_role_id, permission_key,' +
        ' is_granted) VALUES ($1, $2, $3, $4, true)',
      [randomUUID(), ids.tenantA, customRoleId, 'manageCommissions'],
    )
    await fixture.query(
      "UPDATE public.users SET role = 'cashier', custom_role_id = $1 WHERE id = $2",
      [customRoleId, ids.managerA],
    )
    return customRoleId
  }

  /** The company revokes the permission of the custom role of the actor. */
  async function revokeManageCommissions(customRoleId: string): Promise<void> {
    await fixture.query(
      'UPDATE public.role_permission_overrides SET is_granted = false' +
        ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
      [ids.tenantA, customRoleId, 'manageCommissions'],
    )
  }

  it('refuses an approval when the permission of the custom role of the actor was revoked', async () => {
    const customRoleId = await giveCustomRoleWithManageCommissions()
    await actAs(ids.managerA, ids.tenantA)

    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchDubai, '25.000')
    fixture.setOperationInstant('2026-12-15T07:00:00.000Z')

    const november = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const december = await prepareDraft({ userId: ids.stylistA, month: '2026-12' })

    // The override of the custom role is the only thing that opens the
    // operation: the base role of the actor carries none of it.
    const approved = await approve(november.id, { reviewDigest: november.reviewDigest })
    expect(approved.status).toBe(200)

    // The company revokes the permission of the role. The custom role of the
    // actor is the same one, his session stays open and his membership stays
    // active: only the permission changed.
    await revokeManageCommissions(customRoleId)

    const refused = await approve(december.id, { reviewDigest: december.reviewDigest })
    expect(refused.status).toBe(403)
    const body = await jsonOf<Record<string, unknown>>(refused)
    expect(String(body.code ?? '')).toBe('FORBIDDEN')

    // Nothing was approved and no evidence was claimed.
    expect(await headerOf(december.id)).toMatchObject({ status: 'draft', approved_by: null })
    const membership = await membershipIdentityOf(december.id)
    expect(membership.length).toBeGreaterThan(0)
    expect(membership.every((line) => line.claimed === false)).toBe(true)
  })

  it('refuses the replay of an approval when the permission of the custom role was revoked', async () => {
    const customRoleId = await giveCustomRoleWithManageCommissions()
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-15T07:00:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const key = randomUUID()
    const first = await approve(draft.id, { reviewDigest: draft.reviewDigest }, { 'Idempotency-Key': key })
    expect(first.status).toBe(200)

    // The permission of the role is revoked after the approval.
    await revokeManageCommissions(customRoleId)

    // The stored answer is not released to a person who lost the permission.
    const replay = await approve(draft.id, { reviewDigest: draft.reviewDigest }, { 'Idempotency-Key': key })
    expect(replay.status).toBe(403)
    const body = await jsonOf<Record<string, unknown>>(replay)
    expect(String(body.code ?? '')).toBe('FORBIDDEN')
    // The refusal discloses nothing of the stored answer.
    expect(JSON.stringify(body)).not.toContain(draft.reviewDigest)
  })

  it('refuses the operation when the permissions of the company cannot be read', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-15T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })

    // The permissions of the company cannot be read any more: the operation is
    // refused, it is never admitted on a guess (fail closed).
    await fixture.exec('REVOKE SELECT ON public.role_permission_overrides FROM app_user')

    const refused = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(refused.status).toBe(403)
    const body = await jsonOf<Record<string, unknown>>(refused)
    expect(String(body.code ?? '')).toBe('FORBIDDEN')
    expect(await headerOf(draft.id)).toMatchObject({ status: 'draft', approved_by: null })
  })

  it('answers a claim conflict of the membership with STALE_REVIEW and changes nothing', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-15T07:00:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const headerBefore = await headerOf(draft.id)
    const membershipBefore = await membershipIdentityOf(draft.id)
    expect(membershipBefore.length).toBeGreaterThan(0)

    // The driver of PostgreSQL reports a unique violation with the code and
    // the name of the index in the CAUSE of the error it throws.
    const cause = Object.assign(
      new Error('duplicate key value violates unique constraint "salon_line_event_claim_uq"'),
      { code: '23505', constraint: 'salon_line_event_claim_uq' },
    )
    const conflict = new Error('The claim of the membership failed', { cause })

    const result = await fixture.inTenantTransaction(ids.tenantA, '*', async (tx) =>
      approveSalonStatement(withClaimConflict(tx, conflict), {
        tenantId: ids.tenantA,
        actorId: ids.managerA,
        statementId: draft.id,
        reviewDigest: draft.reviewDigest,
      }),
    )

    // The conflict is a stale review, never a failure of the server.
    expect(result.kind).toBe('stale_review')

    // The header and the membership of the statement are exactly what they
    // were: the conflict happened at the claim, and nothing survived it.
    expect(await headerOf(draft.id)).toEqual(headerBefore)
    const membershipAfter = await membershipIdentityOf(draft.id)
    expect(membershipAfter.length).toBe(membershipBefore.length)
    expect(membershipAfter.map((line) => line.id)).toEqual(membershipBefore.map((line) => line.id))
    expect(membershipAfter.every((line) => line.claimed === false)).toBe(true)
  })

  it('recovers the transaction of a real conflict of the claim', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-15T07:00:00.000Z')

    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const headerBefore = await headerOf(draft.id)
    const membershipBefore = await membershipIdentityOf(draft.id)
    expect(membershipBefore.length).toBeGreaterThan(0)

    // Another statement of the company already claimed the event of the
    // draft: the claim of the approval is a REAL violation of the unique
    // index of the database, and PostgreSQL aborts the transaction itself.
    const lines = await linesOf(draft.id)
    const eventId = lines.find((line) => line.event_id !== null)?.event_id
    expect(eventId).toBeTruthy()

    const other = await insertSalonStatement({
      payoutNo: 'PAY-000841',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'draft',
      totalAmount: '12.500',
    })
    await fixture.query(
      'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, claimed)' +
        ' VALUES ($1, $2, $3, true)',
      [ids.tenantA, other, eventId],
    )

    const result = await fixture.inTenantTransaction(ids.tenantA, '*', async (tx) => {
      const decision = await approveSalonStatement(tx, {
        tenantId: ids.tenantA,
        actorId: ids.managerA,
        statementId: draft.id,
        reviewDigest: draft.reviewDigest,
      })

      // The transaction of the caller is usable again: the statement is read
      // inside the same transaction, after the conflict.
      const read = await tx.execute(sql`
        SELECT status FROM public.commission_payouts WHERE id = ${draft.id}
      `)
      return { decision, read }
    })

    // The conflict is a stale review, never a failure of the server.
    expect(result.decision.kind).toBe('stale_review')

    // The transaction was restored: the read after the conflict answered, and
    // the statement is the draft it was.
    const rows = (result.read as unknown as { rows?: Array<{ status: string }> }).rows ?? []
    expect(rows[0]?.status).toBe('draft')

    // The header and the membership of the statement are exactly what they
    // were: the conflict happened at the claim, and nothing survived it.
    expect(await headerOf(draft.id)).toEqual(headerBefore)
    const membershipAfter = await membershipIdentityOf(draft.id)
    expect(membershipAfter.length).toBe(membershipBefore.length)
    expect(membershipAfter.map((line) => line.id)).toEqual(membershipBefore.map((line) => line.id))
    expect(membershipAfter.every((line) => line.claimed === false)).toBe(true)
  })

  it('answers a REAL conflict of the claim with STALE_REVIEW when another statement claims the event between the review and the write', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-15T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })
    const headerBefore = await headerOf(draft.id)
    const membershipBefore = await membershipIdentityOf(draft.id)
    expect(membershipBefore.length).toBeGreaterThan(0)

    const lines = await linesOf(draft.id)
    const eventId = lines.find((line) => line.event_id !== null)?.event_id
    expect(eventId).toBeTruthy()

    // The other statement of the company that competes for the same event.
    const other = await insertSalonStatement({
      payoutNo: 'PAY-000851',
      userId: ids.stylistA,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      status: 'draft',
      totalAmount: '12.500',
    })

    // The competing claim is written BETWEEN the read of the candidate and
    // the write of the claim: the claim of the approval then collides with a
    // REAL violation of the partial unique index of the database, and not
    // with an error the suite made up (the fourth review of the station).
    let injected = false
    statementObserver = async (text, client) => {
      if (injected) return
      if (!text.includes('UPDATE commission_payouts')) return
      if (!text.includes('approved')) return
      injected = true
      // The competing claim is written the way the APPROVAL writes it: the
      // line joins the draft of the other statement, the statement is
      // approved afterwards, and the claim follows the approval. An ordinary
      // session never inserts a claimed line, and a line is inserted only
      // into a draft.
      await client.query(
        'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, claimed)' +
          ' VALUES ($1, $2, $3, false)',
        [ids.tenantA, other, eventId],
      )
      await client.query(
        "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
          " approved_at = $3::timestamptz, disposition = 'payable' WHERE id = $1",
        [other, ids.managerA, '2026-12-15T07:00:00.000Z'],
      )
      await client.query(
        'UPDATE public.salon_statement_lines SET claimed = true WHERE tenant_id = $1 AND payout_id = $2',
        [ids.tenantA, other],
      )
    }

    let response: Response
    try {
      response = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    } finally {
      statementObserver = null
    }

    // The competing claim was really written.
    expect(injected).toBe(true)

    // The conflict is a stale review, never a failure of the server.
    expect(response.status).toBe(409)
    expect(String((await jsonOf(response)).code ?? '')).toBe('STALE_REVIEW')

    // The header and the membership of the statement are exactly what they
    // were: the conflict happened at the claim, and nothing survived it.
    expect(await headerOf(draft.id)).toEqual(headerBefore)
    const membershipAfter = await membershipIdentityOf(draft.id)
    expect(membershipAfter.length).toBe(membershipBefore.length)
    expect(membershipAfter.map((line) => line.id)).toEqual(membershipBefore.map((line) => line.id))
    expect(membershipAfter.every((line) => line.claimed === false)).toBe(true)
  })


  it('writes the name of the employee at the approval and freezes it', async () => {
    await actAs(ids.managerA, ids.tenantA)
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '125.000')
    fixture.setOperationInstant('2026-12-15T07:00:00.000Z')
    const draft = await prepareDraft({ userId: ids.stylistA, month: '2026-11' })

    // The name of the draft is wrong: the approval writes the name it
    // decided on, so the approved statement carries the name of the employee
    // and not the name of the draft (P1-3 of the fourth review).
    await fixture.query(
      "UPDATE public.commission_payouts SET employee_name = 'Wrong Name' WHERE id = $1",
      [draft.id],
    )

    const response = await approve(draft.id, { reviewDigest: draft.reviewDigest })
    expect(response.status).toBe(200)
    expect((await headerOf(draft.id)).employee_name).toBe('Stylist One')

    // The name is frozen: a later write is refused by the guard of the
    // payouts.
    await expect(
      fixture.query(
        "UPDATE public.commission_payouts SET employee_name = 'Someone Else' WHERE id = $1",
        [draft.id],
      ),
    ).rejects.toThrow()
  })

})
