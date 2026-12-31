/** @jest-environment node */

import { NextRequest } from 'next/server'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createSalon46Fixture,
  SALON_46_IDS as ids,
  type Salon46Fixture,
} from './salon-4-6-fixture'
import { prepareSalonStatement } from '@/lib/commissions/statements/prepare'
import { approveSalonStatement } from '@/lib/commissions/statements/approve'
import {
  readSalonStatement,
  readSalonStatementCsvSnapshot,
  type SalonStatementDetail,
} from '@/lib/commissions/statements/read'
import { serializeSalonStatementCsv } from '@/lib/commissions/statements/csv'

let fixture: Salon46Fixture
let testPool: ReturnType<typeof pgliteAsPool>

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => testPool,
  getTenantPool: () => testPool,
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
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { POST as payRoute } from '@/app/api/salon-statements/[id]/pay/route'
import { GET as detailRoute } from '@/app/api/salon-statements/[id]/route'

jest.setTimeout(180_000)

async function actAs(userId: string) {
  const session = await fixture.session(userId, ids.tenantA)
  jest.mocked(authWithCompany).mockResolvedValue(session as never)
  jest.mocked(resolveUserIdRequired).mockResolvedValue(userId)
}

async function earn(amount: string, currency = 'KWD') {
  return fixture.postEarn({
    tenantId: ids.tenantA,
    branchId: ids.branchKuwait,
    performers: [{ userId: ids.stylistA, shareBps: 10000 }],
    amount,
    currency,
  })
}

async function returnSale(sale: { saleId: string; lineId: string }) {
  return fixture.postReturn({
    tenantId: ids.tenantA,
    originalSaleId: sale.saleId,
    originalLineId: sale.lineId,
    branchId: ids.branchKuwait,
    quantity: '1.000',
  })
}

async function prepare(month: string, currency = 'KWD') {
  const result = await fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    prepareSalonStatement(tx, {
      tenantId: ids.tenantA,
      actorId: ids.managerA,
      userId: ids.stylistA,
      month,
      currency,
    }),
  )
  expect(result.kind).toBe('statement')
  if (result.kind !== 'statement') throw new Error(`Unexpected prepare: ${result.kind}`)
  return result.body
}

async function approve(statement: { id: string; reviewDigest: string }) {
  return fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    approveSalonStatement(tx, {
      tenantId: ids.tenantA,
      actorId: ids.managerA,
      statementId: statement.id,
      reviewDigest: statement.reviewDigest,
    }),
  )
}

async function detail(id: string) {
  const result = await fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    readSalonStatement(tx, ids.tenantA, id, { page: 1, pageSize: 1 }),
  )
  if (!result) throw new Error(`Missing statement ${id}`)
  return result
}

async function csv(id: string) {
  const snapshot = await fixture.inTenantTransaction(ids.tenantA, '*', (tx) =>
    readSalonStatementCsvSnapshot(tx, ids.tenantA, id),
  )
  if (!snapshot) throw new Error(`Missing CSV snapshot ${id}`)
  // Synthetic fixture text contains no CSV delimiters or quotes.
  const [header, ...lines] = serializeSalonStatementCsv(snapshot).slice(1).trimEnd().split('\r\n')
  const columns = header.split(',')
  return lines.map((line) => Object.fromEntries(line.split(',').map((v, i) => [columns[i], v])))
}

async function membership(id: string) {
  return fixture.query<{
    event_id: string | null
    carry_from_id: string | null
    claimed: boolean
    amount: string
    branch_id: string | null
    source_sale_id: string | null
    source_line_id: string | null
  }>(
    'SELECT l.event_id, l.carry_from_id, l.claimed,' +
      ' COALESCE(e.commission_amount, c.total_amount)::text AS amount,' +
      ' e.branch_id, e.source_sale_id, e.source_line_id' +
      ' FROM salon_statement_lines l' +
      ' LEFT JOIN salon_commission_entries e ON e.tenant_id=l.tenant_id AND e.id=l.event_id' +
      ' LEFT JOIN commission_payouts c ON c.tenant_id=l.tenant_id AND c.id=l.carry_from_id' +
      ' WHERE l.tenant_id=$1 AND l.payout_id=$2 ORDER BY l.event_id NULLS LAST, l.carry_from_id',
    [ids.tenantA, id],
  )
}

async function header(id: string) {
  const [row] = await fixture.query<Record<string, unknown>>(
    'SELECT * FROM commission_payouts WHERE tenant_id=$1 AND id=$2', [ids.tenantA, id],
  )
  return row
}

async function economicSnapshot() {
  const tables = [
    'commission_payouts', 'salon_statement_lines', 'salon_commission_entries',
    'sales', 'sale_items', 'payments', 'payment_entries', 'gl_entries', 'journal_entries',
  ]
  const result: Record<string, unknown> = {}
  for (const table of tables) {
    result[table] = await fixture.query(
      `SELECT to_jsonb(t)::text AS evidence FROM ${table} t WHERE tenant_id=$1 ORDER BY to_jsonb(t)::text`,
      [ids.tenantA],
    )
  }
  return result
}

async function expectNoDisbursement() {
  const [row] = await fixture.query(
    'SELECT (SELECT count(*)::int FROM gl_entries) AS gl,' +
      ' (SELECT count(*)::int FROM journal_entries) AS journal,' +
      ' (SELECT count(*)::int FROM payments) AS payments,' +
      ' (SELECT count(*)::int FROM payment_entries) AS payment_entries,' +
      ' (SELECT count(*)::int FROM commission_payouts WHERE paid_at IS NOT NULL) AS paid',
  )
  expect(row).toEqual({ gl: 0, journal: 0, payments: 0, payment_entries: 0, paid: 0 })
}

async function pay(id: string) {
  return payRoute(new NextRequest(`http://localhost/api/salon-statements/${id}/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentMethod: 'bank_transfer', paymentReference: 'EX1-SYNTHETIC' }),
  }), { params: Promise.resolve({ id }) })
}

async function getDetail(id: string) {
  return detailRoute(new NextRequest(`http://localhost/api/salon-statements/${id}`), {
    params: Promise.resolve({ id }),
  })
}

async function approvedAmount(currency: string, amount: string) {
  await fixture.query('UPDATE tenants SET currency=$1 WHERE id=$2', [currency, ids.tenantA])
  fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
  await earn(amount, currency)
  const draft = await prepare('2026-11', currency)
  fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
  expect((await approve(draft)).kind).toBe('approved')
  return draft
}

async function paidPrecision(currency: string) {
  const draft = await approvedAmount(currency, '12.350')
  expect(draft).toMatchObject({ net: '1.235', due: '1.235' })
  await actAs(ids.payerA)
  const response = await pay(draft.id)
  expect(response.status).toBe(200)
  const payment = await response.json()
  await actAs(ids.managerA)
  const detailResponse = await getDetail(draft.id)
  expect(detailResponse.status).toBe(200)
  const body = await detailResponse.json() as SalonStatementDetail
  const [stored] = await fixture.query<{ amount: string }>(
    'SELECT settled_amount::text AS amount FROM commission_payouts WHERE tenant_id=$1 AND id=$2',
    [ids.tenantA, draft.id],
  )
  console.info('EX1 precision evidence', JSON.stringify({
    currency, id: draft.id, post: payment, totals: body.totals,
    payment: body.payment, stored: stored.amount,
    events: body.events.items.map((e) => ({ id: e.id, amount: e.commissionAmount })),
  }))
  return { draft, payment, body, stored: stored.amount }
}

describe('EX1 A-P08.2 stored statement membership and precision', () => {
  const originalRole = process.env.DATABASE_APP_ROLE

  beforeAll(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  })
  afterAll(() => {
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
    __resetAppRoleCheckForTests()
  })
  beforeEach(async () => {
    jest.clearAllMocks()
    fixture = await createSalon46Fixture({ migrations: 'all' })
    testPool = pgliteAsPool(fixture.pglite)
  })
  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('EX1 AC1 carries -3.000 into 10.000 as stored 7.000, freezes CSV and opens supplement', async () => {
    fixture.setOperationInstant('2026-09-10T09:00:00.000Z')
    const oldSale = await earn('30.000')
    fixture.setOperationInstant('2026-10-10T09:00:00.000Z')
    await returnSale(oldSale)
    const source = await prepare('2026-10')
    expect(source).toMatchObject({ net: '-3.000', due: '-3.000' })
    fixture.setOperationInstant('2026-11-05T09:00:00.000Z')
    expect((await approve(source)).kind).toBe('approved')
    expect(await header(source.id)).toMatchObject({ disposition: 'carry_forward', total_amount: '-3.000' })
    const sourceBefore = await header(source.id)
    await expectNoDisbursement()

    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    const currentSale = await earn('100.000')
    const draft = await prepare('2026-11')
    expect(draft).toMatchObject({ eventCount: 1, net: '10.000', carryIn: '-3.000', due: '7.000' })
    const draftLines = await membership(draft.id)
    expect(draftLines).toHaveLength(2)
    expect(draftLines.every((l) => !l.claimed)).toBe(true)
    expect(draftLines[0]).toMatchObject({
      amount: '10.000', branch_id: ids.branchKuwait,
      source_sale_id: currentSale.saleId, source_line_id: currentSale.lineId,
    })
    expect(draftLines[1]).toMatchObject({ carry_from_id: source.id, amount: '-3.000' })
    const beforeCutoff = await economicSnapshot()
    expect((await approve(draft)).kind).toBe('month_open')
    expect(await economicSnapshot()).toEqual(beforeCutoff)

    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    expect((await approve(draft)).kind).toBe('approved')
    expect(await header(draft.id)).toMatchObject({ total_amount: '7.000', disposition: 'payable' })
    const approvedLines = await membership(draft.id)
    expect(approvedLines).toEqual(draftLines.map((l) => ({ ...l, claimed: true })))
    expect(await header(source.id)).toEqual(sourceBefore)
    expect((await detail(source.id)).carryDestinations.map((d) => d.id)).toEqual([draft.id])
    const frozenHeader = await header(draft.id)
    const rows = await csv(draft.id)
    expect(rows.filter((r) => r.record_type === 'EVENT').map((r) => [r.event_id, r.commission_amount]))
      .toEqual([[approvedLines[0].event_id, '10.000']])
    expect(rows.find((r) => r.record_type === 'CARRY')).toMatchObject({ carry_source_id: source.id, carry_amount: '-3.000' })
    expect(rows.find((r) => r.record_type === 'TOTAL')).toMatchObject({
      event_count: '1', net: '10.000', carry_in: '-3.000', exact_due: '7.000', payable: '7.000', settled: '',
    })

    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    const lateSale = await earn('20.000')
    const supplement = await prepare('2026-11')
    expect(supplement).toMatchObject({ edition: 2, eventCount: 1, net: '2.000', carryIn: '0.000', due: '2.000' })
    expect(await membership(supplement.id)).toEqual([expect.objectContaining({ source_sale_id: lateSale.saleId, claimed: false })])
    expect(await header(draft.id)).toEqual(frozenHeader)
    expect(await membership(draft.id)).toEqual(approvedLines)
    expect(await csv(draft.id)).toEqual(rows)
    await expectNoDisbursement()
  })

  it('EX1 AC1 exact zero closes without payout and refuses settlement unchanged', async () => {
    fixture.setOperationInstant('2026-11-10T09:00:00.000Z')
    const sale = await earn('30.000')
    await returnSale(sale)
    const draft = await prepare('2026-11')
    expect(draft).toMatchObject({ eventCount: 2, net: '0.000', due: '0.000' })
    fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
    expect((await approve(draft)).kind).toBe('approved')
    expect(await header(draft.id)).toMatchObject({ disposition: 'closed_zero', paid_by: null, settled_amount: null })
    expect((await membership(draft.id)).every((l) => l.claimed)).toBe(true)
    const before = await economicSnapshot()
    await actAs(ids.payerA)
    const response = await pay(draft.id)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'NOT_PAYABLE' })
    expect(await economicSnapshot()).toEqual(before)
    expect(logAndBroadcast).not.toHaveBeenCalled()
    await expectNoDisbursement()
  })

  it('EX1 AC1 positive SAR subprecision 0.004 carries exactly into 0.104', async () => {
    const draft = await approvedAmount('SAR', '0.040')
    expect(await header(draft.id)).toMatchObject({ disposition: 'carry_forward', total_amount: '0.004', settled_amount: null })
    fixture.setOperationInstant('2026-12-10T09:00:00.000Z')
    await earn('1.000', 'SAR')
    const next = await prepare('2026-12', 'SAR')
    expect(next).toMatchObject({ net: '0.100', carryIn: '0.004', due: '0.104' })
    expect((await membership(next.id)).find((l) => l.carry_from_id === draft.id))
      .toMatchObject({ amount: '0.004', claimed: false })
    await expectNoDisbursement()
  })

  it('EX1 AC2 SAR positive control rounds once in POST and DB and preserves exact events and CSV', async () => {
    const { draft, payment, body, stored } = await paidPrecision('SAR')
    expect(payment).toMatchObject({ due: '1.235', settled: '1.24', difference: '0.005', autoPosted: false, voucher: null })
    expect(stored).toBe('1.240')
    expect(body.totals).toMatchObject({ due: '1.235', net: '1.235', difference: '0.005' })
    expect(body.events.items[0].commissionAmount).toBe('1.235')
    expect((await csv(draft.id)).find((r) => r.record_type === 'TOTAL')).toMatchObject({
      exact_due: '1.235', settled: '1.24', rounding_difference: '0.005',
    })
  })

  it.each(['totals.settled', 'payment.settledAmount'] as const)(
    'EX1 AC2 SAR GET display %s uses currency precision per api.md:24', async (field) => {
      const { payment, body, stored } = await paidPrecision('SAR')
      expect(payment.settled).toBe('1.24')
      expect(stored).toBe('1.240')
      const display = field === 'totals.settled' ? body.totals.settled : body.payment?.settledAmount
      expect(display).toBe('1.24')
    },
  )

  it('EX1 AC2 KWD control retains three decimals in POST, GET, DB and CSV', async () => {
    const { draft, payment, body, stored } = await paidPrecision('KWD')
    expect(payment).toMatchObject({ due: '1.235', settled: '1.235', difference: '0.000' })
    expect(stored).toBe('1.235')
    expect(body.totals).toMatchObject({ due: '1.235', settled: '1.235', difference: '0.000' })
    expect(body.payment?.settledAmount).toBe('1.235')
    expect(body.events.items[0].commissionAmount).toBe('1.235')
    expect((await csv(draft.id)).find((r) => r.record_type === 'TOTAL')).toMatchObject({ settled: '1.235' })
  })

  it('EX1 AC3 currency change refuses payment with zero economic delta', async () => {
    const draft = await approvedAmount('KWD', '70.000')
    await fixture.query('UPDATE tenants SET currency=$1 WHERE id=$2', ['SAR', ids.tenantA])
    const before = await economicSnapshot()
    await actAs(ids.payerA)
    const response = await pay(draft.id)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'CURRENCY_MISMATCH' })
    expect(await economicSnapshot()).toEqual(before)
    expect(logAndBroadcast).not.toHaveBeenCalled()
    await expectNoDisbursement()
  })

  it('EX1 AC3 branch-limited actor cannot read or settle company statement and leaves state unchanged', async () => {
    const draft = await approvedAmount('KWD', '70.000')
    const before = await economicSnapshot()
    await actAs(ids.scopedA)
    const readResponse = await getDetail(draft.id)
    expect(readResponse.status).toBe(403)
    expect(await readResponse.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    const payResponse = await pay(draft.id)
    expect(payResponse.status).toBe(403)
    expect(await payResponse.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    expect(await economicSnapshot()).toEqual(before)
    expect(logAndBroadcast).not.toHaveBeenCalled()
    await actAs(ids.managerA)
    const authorized = await getDetail(draft.id)
    expect(authorized.status).toBe(200)
    expect(await authorized.json()).toMatchObject({ id: draft.id, totals: { due: '7.000' } })
    await expectNoDisbursement()
  })
})
