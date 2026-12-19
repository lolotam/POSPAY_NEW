/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { getSalesSummary, getDailySales, getSalesByItem, type SalesByItemRow } from '@/lib/reports/sales'
import {
  createDish, createOrder, settle, goodsLine, returnOf, returnRow, setAutoPost,
  confirmSplit, sellPart, exceptionActivities,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { authWithCompany } from '@/lib/auth'
import { POST as splitPost } from '../restaurant-orders/[id]/split/route'
import { POST as removePost } from '../restaurant-orders/[id]/service-charge/remove/route'
import { GET as dailySalesRoute } from '../reports/daily-sales/route'
import { GET as salesSummaryRoute } from '../reports/sales-summary/route'
import { GET as glEntriesRoute } from '../accounting/gl-entries/route'
import { PUT as voidSale } from '../sales/[id]/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

type Scenario = ReturnType<typeof splitScenario>

const UTC_DAY = (date: string) => ({ fromDate: date, toDate: date, timeZone: 'UTC' })

function request(path: string, method: string, body?: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  })
}

function listRequest(path: string, params: Record<string, string>) {
  const search = new URLSearchParams(params)
  return new NextRequest('http://localhost/api/' + path + '?' + search.toString(), {
    headers: { ...errorContractHeaders() },
  })
}

/** Each scenario owns one civil day, so the shared database keeps the reports apart. */
async function pinDay(s: Scenario, saleId: string, stamp: string) {
  await s.rows(`update sales set created_at=$1::timestamptz where id=$2`, [stamp, saleId])
}

async function removalRequest(orderId: string, body: object) {
  const removalCall = new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    },
  )
  return removePost(removalCall, { params: Promise.resolve({ id: orderId }) })
}

/** A settled 11.000 invoice of ten dishes with 1.000 of stored service. */
async function chargedInvoice(s: Scenario, name: string, unitPrice = '1.000') {
  const dish = await createDish(s, name, unitPrice)
  const order = await createOrder(s, {
    items: [{ ...dish, quantity: 10 }],
  })
  return { order, invoice: await settle(s, order) }
}

describe('service charge reporting (US5)', () => {
  it('AC-043 reports gross, reversed and net service once per invoice and per return date', async () => {
    const s = splitScenario()
    const { invoice } = await chargedInvoice(s, 'Report 10')
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    await pinDay(s, invoice.id, '2026-06-01 09:00+00')
    await pinDay(s, returned.id, '2026-06-02 12:00+00')
    const report = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-01'), 'KWD', COMPANY_SCOPE)
    expect(report.summary).toMatchObject({ serviceGross: 1, serviceReversed: 0, serviceNet: 1 })
    const after = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-02'), 'KWD', COMPANY_SCOPE)
    expect(after.summary).toMatchObject({ serviceGross: 0, serviceReversed: 0.4, serviceNet: -0.4 })
    const net = await getSalesSummary(
      s.db, s.f.a.tenantId, { fromDate: '2026-06-01', toDate: '2026-06-02', timeZone: 'UTC' },
      'KWD', COMPANY_SCOPE,
    )
    expect(net.summary).toMatchObject({ serviceGross: 1, serviceReversed: 0.4 })
    expect(net.summary.serviceNet).toBeCloseTo(0.6, 6)
  })

  it('attributes the reversal to the tenant civil day, not the server day (AC-045)', async () => {
    const s = splitScenario()
    const { invoice } = await chargedInvoice(s, 'Zone 10')
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    await pinDay(s, invoice.id, '2026-06-03 09:00+00')
    // 2026-06-04 21:30 UTC is already 2026-06-05 00:30 in Asia/Kuwait.
    await pinDay(s, returned.id, '2026-06-04 21:30+00')
    const kuwait = await getSalesSummary(
      s.db, s.f.a.tenantId, { ...UTC_DAY('2026-06-05'), timeZone: 'Asia/Kuwait' }, 'KWD', COMPANY_SCOPE,
    )
    expect(kuwait.summary).toMatchObject({ serviceReversed: 0.4, serviceGross: 0 })
    const utcSameDay = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-05'), 'KWD', COMPANY_SCOPE)
    expect(utcSameDay.summary.serviceReversed).toBe(0)
    const utcServerDay = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-04'), 'KWD', COMPANY_SCOPE)
    expect(utcServerDay.summary.serviceReversed).toBe(0.4)
    const daily = await getDailySales(
      s.db, s.f.a.tenantId, { fromDate: '2026-06-04', toDate: '2026-06-05', timeZone: 'Asia/Kuwait' },
      'KWD', COMPANY_SCOPE,
    )
    expect(daily.find((row) => row.date === '2026-06-05')).toMatchObject({ serviceReversed: 0.4, serviceNet: -0.4 })
    expect(daily.find((row) => row.date === '2026-06-04')?.serviceReversed ?? 0).toBe(0)
  })

  it('narrows the service amounts by the branch scope of the reader (AC-045)', async () => {
    const s = splitScenario()
    const { invoice } = await chargedInvoice(s, 'Branch 10')
    await pinDay(s, invoice.id, '2026-06-10 09:00+00')
    const company = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-10'), 'KWD', COMPANY_SCOPE)
    expect(company.summary.serviceGross).toBe(1)
    const other = await getSalesSummary(
      s.db, s.f.a.tenantId, UTC_DAY('2026-06-10'), 'KWD',
      { mode: 'scoped', branchIds: [s.f.a2.branchId] },
    )
    expect(other.summary.serviceGross).toBe(0)
    const own = await getSalesSummary(
      s.db, s.f.a.tenantId, UTC_DAY('2026-06-10'), 'KWD',
      { mode: 'scoped', branchIds: [s.f.a1.branchId] },
    )
    expect(own.summary.serviceGross).toBe(1)
  })

  it('AC-044 counts two invoices of one split order and keeps their service apart from the order count', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Split Report 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
    })
    const saved = await confirmSplit(s, order, { mode: 'equal', partCount: 2 }, splitPost)
    expect(saved.split.parts).toHaveLength(2)
    for (const part of saved.split.parts) {
      const response = await sellPart(s, order, part, saved)
      expect(response.status).toBe(200)
      saved.updatedAt = (await response.json()).updatedAt
    }
    await s.rows(
      `update sales set created_at='2026-06-11 09:00+00' where restaurant_order_id=$1`,
      [order.orderId],
    )
    const report = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-11'), 'KWD', COMPANY_SCOPE)
    expect(report.summary.serviceGross).toBe(1)
    expect(await s.rows(
      'select count(*)::int as invoices from sales where restaurant_order_id=$1 and not is_return',
      [order.orderId],
    )).toEqual([{ invoices: 2 }])
    expect(await s.rows(
      'select count(*)::int as orders from restaurant_orders where id=$1', [order.orderId],
    )).toEqual([{ orders: 1 }])
  })

  it('excludes a voided invoice and a removed bill from the commercial service (AC-044)', async () => {
    const s = splitScenario()
    const { invoice } = await chargedInvoice(s, 'Voided 10')
    const voidResponse = await voidSale(
      request('sales/' + invoice.id, 'PUT', { voidReason: 'Customer cancelled' }),
      { params: Promise.resolve({ id: invoice.id }) },
    )
    expect(voidResponse.status).toBe(200)
    const removed = await createDish(s, 'Removed Report 10', '10.000')
    const removedOrder = await createOrder(s, {
      items: [{ itemId: removed.itemId, itemName: removed.itemName, unitPrice: '10.000' }],
    })
    const removal = await removalRequest(removedOrder.orderId, {
      expectedUpdatedAt: removedOrder.updatedAt, reason: 'Guest complaint',
    })
    expect(removal.status).toBe(200)
    const removedBill = await removal.json() as {
      updatedAt: string; total: string
      serviceCharge: { amount: string; base: string; removalId: string; removed: boolean }
    }
    expect(removedBill).toMatchObject({ total: '10.000', serviceCharge: { amount: '0.000', removed: true } })
    const invoice2 = await settle(s, {
      ...removedOrder, updatedAt: removedBill.updatedAt, total: removedBill.total,
      serviceAmount: '0.000', serviceBase: removedBill.serviceCharge.base,
      serviceRemovalId: removedBill.serviceCharge.removalId,
    })
    await pinDay(s, invoice.id, '2026-06-12 09:00+00')
    await pinDay(s, invoice2.id, '2026-06-12 09:05+00')
    const report = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-12'), 'KWD', COMPANY_SCOPE)
    expect(report.summary.serviceGross).toBe(0)
    expect(await returnRow(s, invoice2.id)).toMatchObject({ service_amount: '0.000' })
  })

  it('excludes the dedicated service line from merchandise item reporting (AC-043)', async () => {
    const s = splitScenario()
    const { invoice } = await chargedInvoice(s, 'Items 10', '10.000')
    await pinDay(s, invoice.id, '2026-06-01 09:00+00')
    const items: SalesByItemRow[] = await getSalesByItem(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-06-01', toDate: '2026-06-01' }, 'KWD', COMPANY_SCOPE,
    )
    expect(items.find((row) => row.itemName === 'Service charge')).toBeUndefined()
    const dish = items.find((row) => row.itemName === 'Items 10')
    expect(dish).toBeTruthy()
    expect(dish?.qtySoldExact).toBe('10/1')
    // The merchandise revenue carries the goods only, never the service row.
    expect(dish?.revenue).toBe(100)
  })

  it('keeps the commercial reversal in the totals when the historical posting is missing', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const { invoice } = await chargedInvoice(s, 'Missing Post Report 10')
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    await pinDay(s, invoice.id, '2026-06-20 09:00+00')
    await pinDay(s, returned.id, '2026-06-20 12:00+00')
    expect(await glRowsOf(s, invoice.id)).toEqual([])
    expect(await glRowsOf(s, returned.id)).toEqual([])
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    const report = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-20'), 'KWD', COMPANY_SCOPE)
    expect(report.summary.serviceReversed).toBe(0.4)
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_amount: '0.400',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    })
  })

  it('refuses the protected daily sales report to a cashier without viewReports (AC-045)', async () => {
    const s = splitScenario()
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce({
      user: {
        id: s.f.cashier, tenantId: s.f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'cashier', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    const refused = await dailySalesRoute(
      listRequest('reports/daily-sales', { fromDate: '2026-06-01', toDate: '2026-06-30' }),
    )
    expect(refused.status).toBe(403)
    const allowed = await salesSummaryRoute(
      listRequest('reports/sales-summary', { fromDate: '2026-06-01', toDate: '2026-06-30' }),
    )
    expect(allowed.status).toBe(200)
    const body = await allowed.json() as { summary: { serviceGross: number } }
    expect(typeof body.summary.serviceGross).toBe('number')
  })

  it('exposes the typed service revenue inside the GL detail on the same account (AC-043)', async () => {
    const s = splitScenario()
    await setAutoPost(s, true)
    const income = s.f.accounts.accounts.income
    const { invoice } = await chargedInvoice(s, 'GL Detail 10')
    const response = await glEntriesRoute(
      listRequest('accounting/gl-entries', { voucherType: 'sale', voucherId: invoice.id }),
    )
    expect(response.status).toBe(200)
    const body = await response.json() as {
      data: Array<{ accountId: string; lineKind: string | null; credit: string; debit: string }>
    }
    const typed = body.data.filter((entry) => entry.lineKind !== null)
    expect(typed).toHaveLength(2)
    expect(typed.every((entry) => entry.accountId === income)).toBe(true)
    expect(typed.find((entry) => entry.lineKind === 'goods')).toMatchObject({ credit: '10.000', debit: '0.000' })
    expect(typed.find((entry) => entry.lineKind === 'service_charge')).toMatchObject({ credit: '1.000', debit: '0.000' })
  })
})

async function glRowsOf(s: Scenario, voucherId: string) {
  return s.rows(
    `select account_id, debit, credit, line_kind from gl_entries
     where tenant_id=$1 and voucher_id=$2`,
    [s.f.a.tenantId, voucherId],
  )
}
