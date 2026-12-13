/** @jest-environment node */

/**
 * Station 4.6, T031: the concurrency and the retries of the salon commission
 * settlement (spec.md US3 scenario 5, FR-031, contracts/api.md section 2,
 * research.md R05 and R10).
 *
 * The suite submits many payment requests to one statement and asserts what
 * survives them: exactly one settlement, one set of financial effects, the
 * original answer of a replay, and no change to the records a commission
 * payment may never touch.
 *
 * PGlite is one embedded session, so the pool of the suite hands out ONE client
 * at a time: a checkout waits until the client of the previous request is
 * released. The twenty submissions of a test therefore run one transaction
 * after another, in submission order, instead of interleaving two transactions
 * on one connection. That is the environment limitation research.md R10 asks to
 * report: this suite proves the database safeguards (the conditional header
 * transition, the unique claims, the rollback and the lock order) and the
 * idempotency behaviour; it cannot reproduce a physical lock wait of two
 * backends.
 *
 * The route does not exist yet (tasks.md T037): it is resolved inside each test,
 * so a missing module fails the test that needs it with its name, and the type
 * check of the repository stays green meanwhile.
 *
 * What the suite binds to:
 *
 *   - A repeated payment of a settled statement is refused with 409
 *     INVALID_TRANSITION and never reports PAID.
 *   - The same key with other request facts is refused with 422, and a key of
 *     another actor with 403 (the existing idempotency behaviour).
 *   - The accounting settings row is locked with FOR UPDATE before the first
 *     accounting entry is written, and the header of the statement is read
 *     before it is written (research.md R07, point 3).
 *   - A settlement creates no customer receipt and changes no sale, no sale
 *     line and no commission event (FR-029). This schema has no drawer table,
 *     so the suite asserts the absence of a drawer movement through the payment
 *     tables the settlement could have used.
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

interface RecordedStatement {
  text: string
}

let recorded: RecordedStatement[] = []

interface TestClient {
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
  release: () => void
}

interface TestPool {
  connect: () => Promise<TestClient>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

let testPool: TestPool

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

/**
 * A pool that hands out one client at a time and records every statement, so
 * the submissions of a test run one transaction after another.
 */
function gatedPool(base: ReturnType<typeof pgliteAsPool>): TestPool {
  let gate: Promise<void> = Promise.resolve()

  async function connect(): Promise<TestClient> {
    const previous = gate
    let open: () => void = () => {}
    gate = new Promise<void>((resolve) => {
      open = () => resolve()
    })
    await previous

    let client: TestClient
    try {
      client = await base.connect()
    } catch (error) {
      open()
      throw error
    }

    let released = false
    return {
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        recorded.push({ text })
        return client.query(queryOrText, values)
      },
      release() {
        if (released) return
        released = true
        open()
      },
    }
  }

  return {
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
}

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

interface HeaderRow {
  status: string
  total_amount: string
  settled_amount: string | null
  paid_by: string | null
  paid_at: string | null
  payment_reference: string | null
  auto_posted: boolean | null
  posting_note: string | null
}

async function headerOf(id: string): Promise<HeaderRow> {
  const [row] = await fixture.query<HeaderRow>(
    'SELECT status, total_amount::text AS total_amount, settled_amount::text AS settled_amount,' +
      ' paid_by, to_char(paid_at AT TIME ZONE $$UTC$$, $$YYYY-MM-DD"T"HH24:MI:SS.MS"Z"$$) AS paid_at,' +
      ' payment_reference, auto_posted, posting_note' +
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

async function legsOf(voucherId: string): Promise<number> {
  return countOf(
    'SELECT count(*)::int AS rows FROM public.gl_entries WHERE tenant_id = $1 AND voucher_id = $2::uuid',
    [ids.tenantA, voucherId],
  )
}

async function paidStatementsOf(): Promise<number> {
  return countOf(
    "SELECT count(*)::int AS rows FROM public.commission_payouts WHERE tenant_id = $1 AND origin = 'salon' AND status = 'paid'",
    [ids.tenantA],
  )
}

/** The records a commission payment may never change (FR-029). */
async function untouchedRecordsOf(statementId: string): Promise<Record<string, string>> {
  const rows = await fixture.query<{ key: string; value: string }>(
    "SELECT 'sales' AS key, count(*)::text || ':' || COALESCE(sum(total)::text, '0') AS value" +
      ' FROM public.sales WHERE tenant_id = $1' +
      " UNION ALL SELECT 'sale_items', count(*)::text || ':' || COALESCE(sum(total)::text, '0')" +
      ' FROM public.sale_items WHERE tenant_id = $1' +
      " UNION ALL SELECT 'entries', count(*)::text || ':' || COALESCE(sum(commission_amount)::text, '0')" +
      ' FROM public.salon_commission_entries WHERE tenant_id = $1' +
      " UNION ALL SELECT 'payments', count(*)::text FROM public.payments WHERE tenant_id = $1" +
      " UNION ALL SELECT 'payment_entries', count(*)::text FROM public.payment_entries WHERE tenant_id = $1" +
      " UNION ALL SELECT 'other_statements', count(*)::text FROM public.commission_payouts" +
      ' WHERE tenant_id = $1 AND id <> $2::uuid',
    [ids.tenantA, statementId],
  )
  const snapshot: Record<string, string> = {}
  for (const row of rows) snapshot[row.key] = row.value
  return snapshot
}

/** An approved payable statement, written with the columns of data-model.md section 2. */
async function seedApproved(input: {
  payoutNo: string
  totalAmount: string
  periodStart?: string
  periodEnd?: string
}): Promise<string> {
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
      'KWD',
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
}

/** A complete configuration a settlement may post into, in an open period. */
async function seedValidAccounting(autoPost: boolean): Promise<void> {
  await fixture.query(
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      ' VALUES ($1, $2, $3, $4, $5, false)',
    [ACCOUNTING.fiscalYear, ids.tenantA, '2026', '2026-01-01', '2026-12-31'],
  )
  await fixture.query(
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,' +
      ' is_group, currency, balance, is_active) VALUES' +
      ` ($1, $4, 'Commission expense', '5101', 'expense', 'expense_account', false, 'KWD', '0.000', true),` +
      ` ($2, $4, 'Bank account', '1102', 'asset', 'bank', false, 'KWD', '0.000', true),` +
      ` ($3, $4, 'Cash account', '1101', 'asset', 'cash', false, 'KWD', '0.000', true)`,
    [ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, ids.tenantA],
  )
  await fixture.query(
    'UPDATE public.accounting_settings SET auto_post_sales = $1, current_fiscal_year_id = $2,' +
      ' default_expense_account_id = $3, default_cogs_account_id = $3,' +
      ' default_salary_expense_account_id = $3, default_bank_account_id = $4,' +
      ' default_cash_account_id = $5 WHERE tenant_id = $6',
    [true === autoPost, ACCOUNTING.fiscalYear, ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, ids.tenantA],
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

describe('station 4.6 US3: the concurrency and the retries of the settlement (PGlite)', () => {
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
    testPool = gatedPool(pgliteAsPool(fixture.pglite))
    await actAs(ids.payerA, ids.tenantA)
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')
  })

  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('settles once when twenty payment requests are submitted at the same time', async () => {
    await seedValidAccounting(true)
    const id = await seedApproved({ payoutNo: 'PAY-001101', totalAmount: '18.000' })

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => pay(id, TRANSFER)),
    )

    // Exactly one settlement, and nineteen refusals that never report PAID.
    const settled = responses.filter((response) => response.status === 200)
    expect(settled).toHaveLength(1)
    for (const response of responses) {
      if (response.status === 200) continue
      expect(response.status).toBe(409)
      const body = await jsonOf(response)
      expect(String(body.code ?? '')).toBe('INVALID_TRANSITION')
      expect(JSON.stringify(body)).not.toContain('PAID')
    }

    // Spec.md US3 scenario 5: one settlement and one set of financial effects.
    expect(await paidStatementsOf()).toBe(1)
    expect(await headerOf(id)).toMatchObject({
      status: 'paid',
      settled_amount: '18.000',
      payment_reference: 'BANK-20261201-018',
      auto_posted: true,
    })
    expect(await vouchersOf()).toBe(2)
  })

  it('answers the original settlement to twenty retries that carry the same key', async () => {
    await seedValidAccounting(true)
    const id = await seedApproved({ payoutNo: 'PAY-001102', totalAmount: '18.000' })
    const key = randomUUID()

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => pay(id, TRANSFER, { 'Idempotency-Key': key })),
    )
    expect(responses.map((response) => response.status)).toEqual(
      Array.from({ length: 20 }, () => 200),
    )

    const bodies = await Promise.all(responses.map((response) => jsonOf(response)))
    for (const body of bodies) expect(body).toEqual(bodies[0])
    expect(bodies[0]).toMatchObject({ status: 'PAID', autoPosted: true })

    // A replay consumes nothing and writes no second voucher.
    expect(await paidStatementsOf()).toBe(1)
    expect(await vouchersOf()).toBe(2)
    expect(await headerOf(id)).toMatchObject({ status: 'paid', settled_amount: '18.000' })
  })

  it('refuses a conflicting retry of the same key and a retry without a key', async () => {
    await seedValidAccounting(true)
    const id = await seedApproved({ payoutNo: 'PAY-001103', totalAmount: '18.000' })
    const key = randomUUID()

    const first = await pay(id, TRANSFER, { 'Idempotency-Key': key })
    expect(first.status).toBe(200)
    const recorded1 = await headerOf(id)

    // The same key with other request facts.
    const conflicting = await pay(
      id,
      { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-999' },
      { 'Idempotency-Key': key },
    )
    expect(conflicting.status).toBe(422)
    expect(JSON.stringify(await jsonOf(conflicting))).not.toContain('BANK-20261201-018')

    // Another key, and no key at all.
    const other = await pay(id, TRANSFER, { 'Idempotency-Key': randomUUID() })
    expect(other.status).toBe(409)
    const unkeyed = await pay(id, TRANSFER)
    expect(unkeyed.status).toBe(409)
    expect(String((await jsonOf(unkeyed)).code ?? '')).toBe('INVALID_TRANSITION')

    // The original settlement is the only one, and nothing was replaced.
    expect(await headerOf(id)).toEqual(recorded1)
    expect(await vouchersOf()).toBe(2)
  })

  it('returns the original settlement when the answer of the first request was lost', async () => {
    await seedValidAccounting(true)
    const id = await seedApproved({ payoutNo: 'PAY-001104', totalAmount: '18.000' })
    const key = randomUUID()

    // The client never saw the answer of this request.
    const lost = await pay(id, TRANSFER, { 'Idempotency-Key': key })
    expect(lost.status).toBe(200)
    const lostBody = await jsonOf(lost)

    // The payer repeats the confirmed action with the key it kept.
    const retry = await pay(id, TRANSFER, { 'Idempotency-Key': key })
    expect(retry.status).toBe(200)
    expect(await jsonOf(retry)).toEqual(lostBody)

    expect(await paidStatementsOf()).toBe(1)
    expect(await vouchersOf()).toBe(2)
    expect(await headerOf(id)).toMatchObject({
      status: 'paid',
      payment_reference: 'BANK-20261201-018',
      settled_amount: '18.000',
    })
  })

  it('never backfills a voucher when the settings change after the settlement', async () => {
    await seedValidAccounting(true)
    const onId = await seedApproved({ payoutNo: 'PAY-001105', totalAmount: '18.000' })
    const onKey = randomUUID()
    const first = await pay(onId, TRANSFER, { 'Idempotency-Key': onKey })
    expect(first.status).toBe(200)
    const firstBody = await jsonOf(first)
    expect(await legsOf(onId)).toBe(2)

    // The switch goes off: every replay keeps the ON answer and the one voucher.
    await fixture.setAutoPostSales(ids.tenantA, false)
    const replays = await Promise.all(
      Array.from({ length: 5 }, () => pay(onId, TRANSFER, { 'Idempotency-Key': onKey })),
    )
    for (const replay of replays) {
      expect(replay.status).toBe(200)
      expect(await jsonOf(replay)).toEqual(firstBody)
    }
    expect(await legsOf(onId)).toBe(2)

    // A settlement recorded while the switch was off is never backfilled when
    // the switch goes on (spec.md US3 scenario 14).
    const offId = await seedApproved({
      payoutNo: 'PAY-001106',
      totalAmount: '9.000',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })
    const offKey = randomUUID()
    const off = await pay(offId, TRANSFER, { 'Idempotency-Key': offKey })
    expect(off.status).toBe(200)
    const offBody = await jsonOf(off)
    expect(offBody).toMatchObject({ autoPosted: false, voucher: null })
    expect(await legsOf(offId)).toBe(0)

    await fixture.setAutoPostSales(ids.tenantA, true)
    const offReplay = await pay(offId, TRANSFER, { 'Idempotency-Key': offKey })
    expect(offReplay.status).toBe(200)
    expect(await jsonOf(offReplay)).toEqual(offBody)
    expect(await legsOf(offId)).toBe(0)
    expect(await vouchersOf()).toBe(2)
  })

  it('leaves the sales, the ledger and the payment records untouched', async () => {
    await seedValidAccounting(true)
    // Real ledger evidence, so a change to the sales or to the events would show.
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    await fixture.postEarn({
      tenantId: ids.tenantA,
      branchId: ids.branchKuwait,
      performers: [{ userId: ids.stylistA, shareBps: 10000 }],
      amount: '125.000',
    })
    fixture.setOperationInstant('2026-12-01T08:00:00.000Z')

    const id = await seedApproved({ payoutNo: 'PAY-001107', totalAmount: '12.500' })
    const before = await untouchedRecordsOf(id)

    const response = await pay(id, TRANSFER)
    expect(response.status).toBe(200)
    expect(await vouchersOf()).toBe(2)

    // FR-029: no customer receipt, no change to a sale, to a sale line or to a
    // commission event, and no second statement.
    expect(await untouchedRecordsOf(id)).toEqual(before)
  })

  it('locks the accounting settings before the first entry and reads the header before it writes it', async () => {
    await seedValidAccounting(true)
    const id = await seedApproved({ payoutNo: 'PAY-001108', totalAmount: '18.000' })

    const first = await pay(id, TRANSFER)
    expect(first.status).toBe(200)
    const second = await pay(id, TRANSFER)
    expect(second.status).toBe(409)

    const texts = recorded.map((entry) => entry.text.toLowerCase())
    const headerRead = texts.findIndex(
      (text) => text.trimStart().startsWith('select') && text.includes('commission_payouts'),
    )
    const headerWrite = texts.findIndex(
      (text) => text.trimStart().startsWith('update') && text.includes('commission_payouts'),
    )
    const settingsLock = texts.findIndex(
      (text) => text.includes('accounting_settings') && text.includes('for update'),
    )
    const firstEntry = texts.findIndex(
      (text) => text.trimStart().startsWith('insert') && text.includes('gl_entries'),
    )

    // The header is read before it is written, and the settings snapshot is
    // locked before a single accounting entry is written (research.md R07).
    expect(headerRead).toBeGreaterThanOrEqual(0)
    expect(headerWrite).toBeGreaterThan(headerRead)
    expect(settingsLock).toBeGreaterThanOrEqual(0)
    expect(firstEntry).toBeGreaterThan(settingsLock)

    // One settlement and one voucher, whatever the second request tried.
    expect(await paidStatementsOf()).toBe(1)
    expect(await vouchersOf()).toBe(2)
  })

  it('locks the header and the accounts of the voucher before it writes a single entry', async () => {
    await seedValidAccounting(true)
    const id = await seedApproved({ payoutNo: 'PAY-001109', totalAmount: '18.000' })

    const response = await pay(id, TRANSFER)
    expect(response.status).toBe(200)

    const texts = recorded.map((entry) => entry.text.toLowerCase())

    // The header of the statement is read under a lock: the state the
    // settlement decides on is the state it leaves behind.
    const headerLock = texts.findIndex(
      (text) => text.includes('commission_payouts') && text.includes('for update'),
    )
    expect(headerLock).toBeGreaterThanOrEqual(0)

    // The accounts of the voucher are locked in the order of their
    // identifiers, so two writers of the same accounts never wait for each
    // other (P2-1 of the review of the station). The lock is a NO KEY UPDATE:
    // it moves the balance of the account, but it never changes its key, so a
    // foreign key that names the account may take its KEY SHARE at the same
    // time (P1-3 of the third review).
    const accountLock = texts.findIndex(
      (text) => text.includes('chart_of_accounts') && text.includes('for no key update'),
    )
    expect(accountLock).toBeGreaterThanOrEqual(0)
    expect(texts[accountLock]).toMatch(/order by\s+id/)

    // The locked rows are the ONLY read of the accounts, and they carry the
    // classification the settlement checks: the check runs on the row the
    // writer locked, never on a row read before the lock (P1-3 of the review
    // of the station).
    const accountReads = texts.filter((text) => text.includes('from chart_of_accounts'))
    expect(accountReads).toHaveLength(1)
    expect(accountReads[0]).toContain('for no key update')
    expect(accountReads[0]).toContain('account_type')
    expect(accountReads[0]).toContain('root_type')
    expect(accountReads[0]).toContain('currency')

    // The header is locked before the accounts, and the accounts are locked
    // before the first entry is written.
    expect(headerLock).toBeLessThan(accountLock)
    const firstEntry = texts.findIndex(
      (text) => text.trimStart().startsWith('insert') && text.includes('gl_entries'),
    )
    expect(firstEntry).toBeGreaterThan(accountLock)
  })
})