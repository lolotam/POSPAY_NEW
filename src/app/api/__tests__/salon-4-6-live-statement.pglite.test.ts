/** @jest-environment node */

import { NextRequest } from 'next/server'
import Papa from 'papaparse'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createSalon46Fixture,
  SALON_46_IDS as ids,
  type Salon46Fixture,
} from '@/lib/commissions/__tests__/salon-4-6-fixture'

let fixture: Salon46Fixture
let mockPool: ReturnType<typeof pgliteAsPool>

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({
  auth: jest.fn(), authWithCompany: jest.fn(), resolveUserId: jest.fn(), resolveUserIdRequired: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null), adjustFileStorage: jest.fn(async () => {}),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as prepare } from '@/app/api/salon-statements/route'
import { POST as approve } from '@/app/api/salon-statements/[id]/approve/route'
import { POST as pay } from '@/app/api/salon-statements/[id]/pay/route'
import { GET as detail } from '@/app/api/salon-statements/[id]/route'
import { GET as exportCsv } from '@/app/api/salon-statements/[id]/export/route'
import type { SalonStatementDetail } from '@/lib/commissions/statements/read'

jest.setTimeout(180_000)
const originalRole = process.env.DATABASE_APP_ROLE

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  fixture = await createSalon46Fixture({ migrations: 'all' })
  const pool = pgliteAsPool(fixture.pglite)
  const client = await pool.connect()
  mockPool = Object.assign(pool, { query: client.query })
  client.release()
})

afterAll(async () => {
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  __resetAppRoleCheckForTests()
  if (fixture) await fixture.close()
})

async function actAs(userId: string) {
  const session = await fixture.session(userId, ids.tenantA)
  jest.mocked(authWithCompany).mockResolvedValue(session as never)
  jest.mocked(resolveUserIdRequired).mockResolvedValue(userId)
}

function post(url: string, body: unknown) {
  return new NextRequest(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

function earn(instant: string) {
  fixture.setOperationInstant(instant)
  return fixture.postEarn({
    tenantId: ids.tenantA, branchId: ids.branchKuwait, currency: 'SAR', amount: '12.350',
    performers: [{ userId: ids.stylistA, shareBps: 10000 }],
  })
}

async function snapshot() {
  const state: Record<string, unknown> = {}
  for (const table of [
    'commission_payouts', 'salon_statement_lines', 'salon_commission_entries',
    'chart_of_accounts', 'gl_entries', 'journal_entries', 'payments', 'payment_entries',
  ]) {
    state[table] = await fixture.query(
      `SELECT to_jsonb(t)::text AS evidence FROM ${table} t WHERE tenant_id=$1 ORDER BY evidence`,
      [ids.tenantA],
    )
  }
  return state
}

it('LIVE-STATEMENT management GET and CSV bind SAR 1.24 to the same claimed 1.235 event, not its equal late peer', async () => {
  await fixture.query('UPDATE tenants SET currency=$1 WHERE id=$2', ['SAR', ids.tenantA])
  const sale = await earn('2026-11-10T09:00:00.000Z')
  fixture.setOperationInstant('2026-12-05T09:00:00.000Z')
  await actAs(ids.managerA)
  const base = 'http://localhost/api/salon-statements'
  const draft = await prepare(post(base, { userId: ids.stylistA, month: '2026-11', currency: 'SAR' }))
  expect(draft.status).toBe(201)
  const { id, reviewDigest } = await draft.json() as { id: string; reviewDigest: string }
  const url = `${base}/${id}`
  const context = { params: Promise.resolve({ id }) }
  expect((await approve(post(`${url}/approve`, { reviewDigest }), context)).status).toBe(200)
  await actAs(ids.payerA)
  const paymentReference = 'LIVE-STATEMENT-SAR'
  const paid = await pay(post(`${url}/pay`, { paymentMethod: 'bank_transfer', paymentReference }), context)
  expect(paid.status).toBe(200)

  // Equal amounts make a substituted event invisible to a totals-only comparison.
  const late = await earn('2026-11-20T09:00:00.000Z')
  fixture.setOperationInstant('2026-12-06T09:00:00.000Z')
  const ledger = await fixture.query<{ id: string; source_sale_id: string; amount: string }>(
    `SELECT id, source_sale_id, commission_amount::text AS amount FROM salon_commission_entries
      WHERE tenant_id=$1 AND user_id=$2 ORDER BY posted_at, id`, [ids.tenantA, ids.stylistA],
  )
  expect(ledger).toMatchObject([
    { source_sale_id: sale.saleId, amount: '1.235' }, { source_sale_id: late.saleId, amount: '1.235' },
  ])
  const stored = await fixture.query<{ event_id: string }>(
    `SELECT p.id, p.status, p.currency, p.total_amount::text AS due, p.settled_amount::text AS settled,
            p.payment_reference, (p.settled_amount - p.total_amount)::text AS difference,
            l.claimed, l.event_id, e.source_sale_id, e.source_line_id, e.commission_amount::text AS amount
       FROM commission_payouts p JOIN salon_statement_lines l ON l.tenant_id=p.tenant_id AND l.payout_id=p.id
       LEFT JOIN salon_commission_entries e ON e.tenant_id=l.tenant_id AND e.id=l.event_id
      WHERE p.tenant_id=$1 AND p.id=$2`, [ids.tenantA, id],
  )
  expect(stored).toEqual([{
    id, status: 'paid', currency: 'SAR', due: '1.235', settled: '1.240', difference: '0.005',
    payment_reference: paymentReference, claimed: true, event_id: ledger[0].id,
    source_sale_id: sale.saleId, source_line_id: sale.lineId, amount: '1.235',
  }])

  await actAs(ids.managerA)
  const before = await snapshot()
  const response = await detail(new NextRequest(url), context)
  expect(response.status).toBe(200)
  const body = await response.json() as SalonStatementDetail
  const file = await exportCsv(new NextRequest(`${url}/export`), context)
  expect(file.status).toBe(200)
  expect(file.headers.get('content-type')).toBe('text/csv; charset=utf-8')
  const csv = Papa.parse<Record<string, string>>(await file.text(), { header: true, skipEmptyLines: true })
  expect(csv.errors).toEqual([])
  expect(await snapshot()).toEqual(before)
  expect(body).toMatchObject({
    id, currency: 'SAR', status: 'PAID', eventCount: 1, carrySources: [],
    totals: { net: '1.235', due: '1.235', settled: '1.24', difference: '0.005' },
    payment: { reference: paymentReference, settledAmount: '1.24' },
    events: { total: 1, items: [{
      id: stored[0].event_id, sourceSaleId: sale.saleId, sourceLineId: sale.lineId, commissionAmount: '1.235',
    }] },
  })
  const [event] = body.events.items
  const identity = { statement_id: body.id, currency: body.currency, status: body.status }
  expect(csv.data).toMatchObject([
    { ...identity, record_type: 'STATEMENT' },
    {
      ...identity, record_type: 'EVENT', event_id: event.id, source_sale_id: event.sourceSaleId,
      source_line_id: event.sourceLineId, commission_amount: event.commissionAmount,
    },
    {
      ...identity, record_type: 'TOTAL', event_count: '1', net: body.totals.net,
      exact_due: body.totals.due, settled: body.totals.settled, rounding_difference: body.totals.difference,
      payment_reference: paymentReference,
    },
  ])
})
