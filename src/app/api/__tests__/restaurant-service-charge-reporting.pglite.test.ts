/** @jest-environment node */
import { freshSplitScenario, splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { getSalesSummary, getDailySales, getSalesByItem, type SalesByItemRow } from '@/lib/reports/sales'
import { getTableTurnover, getMenuPerformance } from '@/lib/reports/business-specific'
import { fromMinor, toMinor } from '@/lib/money'
import {
  createDish, createOrder, settle, goodsLine, returnOf, returnRow, setAutoPost,
  ensureCardMode, confirmSplit, sellPart, exceptionActivities,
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
// Keep the deferred void logger off the scenario's only PGlite client.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))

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
    expect(saved.split.parts.map((part) => ({
      subtotal: part.subtotal, serviceAmount: part.serviceAmount, total: part.total,
    }))).toEqual([
      { subtotal: '5.000', serviceAmount: '0.500', total: '5.500' },
      { subtotal: '5.000', serviceAmount: '0.500', total: '5.500' },
    ])
    await s.rows(`update restaurant_orders set created_at='2026-06-11 09:00+00' where id=$1`, [order.orderId])
    await s.rows(`update restaurant_bill_parts set created_at='2026-06-11 09:00+00' where order_id=$1`, [order.orderId])

    const [firstPart, secondPart] = saved.split.parts
    const firstResponse = await sellPart(s, order, firstPart, saved)
    expect(firstResponse.status).toBe(200)
    saved.updatedAt = (await firstResponse.json()).updatedAt
    await s.rows(
      `update sales set created_at='2026-06-11 09:00+00' where restaurant_order_id=$1`,
      [order.orderId],
    )
    const afterFirst = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-11'), 'KWD', COMPANY_SCOPE)
    expect(afterFirst.summary).toMatchObject({
      serviceGross: 0.5, serviceReversed: 0, serviceNet: 0.5,
      totalSales: 5.5, orderCount: 1, splitUnissuedCount: 1,
    })
    expect(toMinor(afterFirst.summary.splitIssued, 'KWD')).toBe(BigInt(5500))
    expect(toMinor(afterFirst.summary.splitUnissued, 'KWD')).toBe(BigInt(5500))

    const secondResponse = await sellPart(s, order, secondPart, saved)
    expect(secondResponse.status).toBe(200)
    saved.updatedAt = (await secondResponse.json()).updatedAt
    await s.rows(
      `update sales set created_at='2026-06-11 09:00+00' where restaurant_order_id=$1`,
      [order.orderId],
    )
    const report = await getSalesSummary(s.db, s.f.a.tenantId, UTC_DAY('2026-06-11'), 'KWD', COMPANY_SCOPE)
    expect(report.summary).toMatchObject({
      serviceGross: 1, serviceReversed: 0, serviceNet: 1,
      totalSales: 11, orderCount: 2, splitUnissuedCount: 0,
    })
    expect(toMinor(report.summary.splitIssued, 'KWD')).toBe(BigInt(11000))
    expect(toMinor(report.summary.splitUnissued, 'KWD')).toBe(BigInt(0))
    expect(await s.rows(
      'select count(*)::int as invoices from sales where restaurant_order_id=$1 and not is_return',
      [order.orderId],
    )).toEqual([{ invoices: 2 }])
    expect(await s.rows(
      'select count(*)::int as orders from restaurant_orders where id=$1', [order.orderId],
    )).toEqual([{ orders: 1 }])

    const tableRows = await getTableTurnover(
      s.db, s.f.a.tenantId, { fromDate: '2026-06-11', toDate: '2026-06-11' }, 'KWD', COMPANY_SCOPE,
    )
    expect(tableRows.find((row: { tableId: string | null }) => row.tableId === order.tableId)).toMatchObject({
      tableId: order.tableId,
      orderCount: 1,
      splitOrderCount: 1,
      totalRevenue: 11,
      avgOrderValue: 11,
    })
    const menuRows = await getMenuPerformance(
      s.db, s.f.a.tenantId, { fromDate: '2026-06-11', toDate: '2026-06-11' }, 'KWD', COMPANY_SCOPE,
    )
    expect(menuRows.find((row: { itemId: string | null }) => row.itemId === dish.itemId)).toMatchObject({
      itemId: dish.itemId,
      itemName: 'Split Report 10',
      timesOrdered: 1,
      orderCount: 1,
      totalRevenue: 10,
    })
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

  it('refuses the protected daily sales and sales summary reports to a cashier without viewReports and enforces routed totals and scope (AC-043, AC-045)', async () => {
    const s = splitScenario()
    const { invoice } = await chargedInvoice(s, 'Routed Report 10')
    const line = await goodsLine(s, invoice.id)
    const returnedResponse = await returnOf(s, invoice.id, line, 4)
    expect(returnedResponse.status).toBe(200)
    const returned = await returnedResponse.json() as { id: string }
    await pinDay(s, invoice.id, '2026-07-01 09:00+00')
    // 2026-07-01 21:30 UTC is already 2026-07-02 00:30 in Asia/Kuwait.
    await pinDay(s, returned.id, '2026-07-01 21:30+00')

    const ownRange = { fromDate: '2026-07-01', toDate: '2026-07-02', branchId: s.f.a1.branchId }
    const cashierSession = {
      user: {
        id: s.f.cashier, tenantId: s.f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'cashier', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    }
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(cashierSession)
    const refused = await dailySalesRoute(listRequest('reports/daily-sales', ownRange))
    expect(refused.status).toBe(403)
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(cashierSession)
    const refusedSummary = await salesSummaryRoute(listRequest('reports/sales-summary', ownRange))
    expect(refusedSummary.status).toBe(403)

    type DailyRow = { date: string; serviceGross: number; serviceReversed: number; serviceNet: number }
    type SummaryBody = { summary: { serviceGross: number; serviceReversed: number; serviceNet: number } }

    const dailyAllowed = await dailySalesRoute(listRequest('reports/daily-sales', ownRange))
    expect(dailyAllowed.status).toBe(200)
    const dailyRows = await dailyAllowed.json() as DailyRow[]
    expect(dailyRows).toHaveLength(2)
    expect(dailyRows.find((row) => row.date === '2026-07-01')).toMatchObject({
      serviceGross: 1, serviceReversed: 0, serviceNet: 1,
    })
    expect(dailyRows.find((row) => row.date === '2026-07-02')).toMatchObject({
      serviceGross: 0, serviceReversed: 0.4, serviceNet: -0.4,
    })

    const allowed = await salesSummaryRoute(listRequest('reports/sales-summary', ownRange))
    expect(allowed.status).toBe(200)
    const body = await allowed.json() as SummaryBody
    expect(body.summary).toMatchObject({ serviceGross: 1, serviceReversed: 0.4, serviceNet: 0.6 })

    const saleDay = await salesSummaryRoute(listRequest('reports/sales-summary', {
      fromDate: '2026-07-01', toDate: '2026-07-01', branchId: s.f.a1.branchId,
    }))
    expect(saleDay.status).toBe(200)
    expect((await saleDay.json() as SummaryBody).summary).toMatchObject({
      serviceGross: 1, serviceReversed: 0, serviceNet: 1,
    })

    const returnDay = await salesSummaryRoute(listRequest('reports/sales-summary', {
      fromDate: '2026-07-02', toDate: '2026-07-02', branchId: s.f.a1.branchId,
    }))
    expect(returnDay.status).toBe(200)
    expect((await returnDay.json() as SummaryBody).summary).toMatchObject({
      serviceGross: 0, serviceReversed: 0.4, serviceNet: -0.4,
    })

    const otherBranch = { fromDate: '2026-07-01', toDate: '2026-07-02', branchId: s.f.a2.branchId }
    const otherDaily = await dailySalesRoute(listRequest('reports/daily-sales', otherBranch))
    expect(otherDaily.status).toBe(200)
    expect(await otherDaily.json()).toEqual([])
    const otherSummary = await salesSummaryRoute(listRequest('reports/sales-summary', otherBranch))
    expect(otherSummary.status).toBe(200)
    expect((await otherSummary.json() as SummaryBody).summary).toMatchObject({
      serviceGross: 0, serviceReversed: 0, serviceNet: 0,
    })

    const outsideDates = { fromDate: '2026-07-03', toDate: '2026-07-03', branchId: s.f.a1.branchId }
    const outsideDaily = await dailySalesRoute(listRequest('reports/daily-sales', outsideDates))
    expect(outsideDaily.status).toBe(200)
    expect(await outsideDaily.json()).toEqual([])
    const outsideSummary = await salesSummaryRoute(listRequest('reports/sales-summary', outsideDates))
    expect(outsideSummary.status).toBe(200)
    expect((await outsideSummary.json() as SummaryBody).summary).toMatchObject({
      serviceGross: 0, serviceReversed: 0, serviceNet: 0,
    })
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

  it('AC-043, AC-045 reconciles a mixed-tender multi-item sale and cross-day return once without multiplying service (R04)', async () => {
    const s = splitScenario()
    await ensureCardMode(s)
    const food = await createDish(s, 'Mixed Method Food', '6.000')
    const side = await createDish(s, 'Mixed Method Side', '4.000')
    const order = await createOrder(s, {
      items: [
        { ...food, quantity: 1 },
        { ...side, quantity: 1 },
      ],
    })
    const invoice = await settle(s, order, {
      payments: [{ method: 'cash', amount: '5.000' }, { method: 'card', amount: '6.000' }],
    })

    const salePayments = await s.rows(
      `select method, amount from payments where tenant_id=$1 and sale_id=$2`,
      [s.f.a.tenantId, invoice.id],
    )
    expect(salePayments).toHaveLength(2)
    expect(salePayments).toEqual(expect.arrayContaining([
      { method: 'card', amount: '6.000' },
      { method: 'cash', amount: '5.000' },
    ]))
    expect(await s.rows(
      `select line_kind, count(*)::int as n from sale_items where tenant_id=$1 and sale_id=$2
       group by line_kind order by line_kind`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([
      { line_kind: 'goods', n: 2 },
      { line_kind: 'service_charge', n: 1 },
    ])

    const sideLine = await goodsLine(s, invoice.id, 'Mixed Method Side')
    const returnResponse = await returnOf(s, invoice.id, sideLine, 1)
    expect(returnResponse.status).toBe(200)
    const returned = await returnResponse.json() as { id: string }
    expect(await returnRow(s, returned.id)).toMatchObject({ total: '4.400', service_amount: '0.400' })
    const returnRefunds = await s.rows(
      `select method, amount from refunds where tenant_id=$1 and sale_id=$2`,
      [s.f.a.tenantId, returned.id],
    )
    // Spec 019 FR-023 keeps the existing proportional tender refund policy
    // (splitRefundByTender in src/lib/sales/tenders.ts:342-380, station 3.4 D3):
    // 4.400 refunded over 5.000 cash + 6.000 card (11.000) splits to 2.000 + 2.400.
    expect(returnRefunds).toHaveLength(2)
    expect(returnRefunds).toEqual(expect.arrayContaining([
      { method: 'cash', amount: '2.000' },
      { method: 'card', amount: '2.400' },
    ]))
    expect(fromMinor(
      returnRefunds.reduce((sum, row) => sum + toMinor(String(row.amount), 'KWD'), BigInt(0)),
      'KWD',
    )).toBe('4.400')

    // 2026-07-10 09:00 UTC is 2026-07-10 12:00 in Asia/Kuwait;
    // 2026-07-10 21:30 UTC is already 2026-07-11 00:30 in Asia/Kuwait.
    await pinDay(s, invoice.id, '2026-07-10 09:00+00')
    await s.rows(
      `update payments set created_at=$1::timestamptz where tenant_id=$2 and sale_id=$3`,
      ['2026-07-10 09:00+00', s.f.a.tenantId, invoice.id],
    )
    await pinDay(s, returned.id, '2026-07-10 21:30+00')
    await s.rows(
      `update refunds set created_at=$1::timestamptz where tenant_id=$2 and sale_id=$3`,
      ['2026-07-10 21:30+00', s.f.a.tenantId, returned.id],
    )
    await s.rows(
      `update payments set created_at=$1::timestamptz where tenant_id=$2 and sale_id=$3`,
      ['2026-07-10 21:30+00', s.f.a.tenantId, returned.id],
    )

    type ServiceFields = { serviceGross: number; serviceReversed: number; serviceNet: number }
    type PaymentSummaryRow = ServiceFields & {
      group: string; totalSales: number; totalReturns: number; netSales: number; orderCount: number
    }
    type SummaryResult = {
      summary: ServiceFields & {
        totalSales: number; totalReturns: number; netSales: number; orderCount: number; returnCount: number
      }
      data: PaymentSummaryRow[]
    }

    const sumService = (rows: readonly ServiceFields[], field: keyof ServiceFields) =>
      fromMinor(rows.reduce((sum, row) => sum + toMinor(String(row[field]), 'KWD'), BigInt(0)), 'KWD')
    const sumAmount = (rows: readonly PaymentSummaryRow[], field: 'totalSales' | 'totalReturns' | 'netSales') =>
      fromMinor(rows.reduce((sum, row) => sum + toMinor(String(row[field]), 'KWD'), BigInt(0)), 'KWD')

    const ownBranch = { mode: 'scoped' as const, branchIds: [s.f.a1.branchId] }
    const otherBranch = { mode: 'scoped' as const, branchIds: [s.f.a2.branchId] }

    const saleDay = await getSalesSummary(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-07-10', toDate: '2026-07-10', groupBy: 'payment_method', timeZone: 'Asia/Kuwait' },
      'KWD', ownBranch,
    ) as SummaryResult
    expect(saleDay.summary).toMatchObject({
      totalSales: 11, totalReturns: 0, netSales: 11, orderCount: 1, returnCount: 0,
      serviceGross: 1, serviceReversed: 0, serviceNet: 1,
    })
    expect(saleDay.data).toHaveLength(2)
    expect(saleDay.data.find((row) => row.group === 'cash')).toMatchObject({ totalSales: 5, orderCount: 1 })
    expect(saleDay.data.find((row) => row.group === 'card')).toMatchObject({ totalSales: 6, orderCount: 1 })
    expect(sumAmount(saleDay.data, 'totalSales')).toBe('11.000')
    expect(sumService(saleDay.data, 'serviceGross')).toBe('1.000')
    expect(sumService(saleDay.data, 'serviceReversed')).toBe('0.000')
    expect(sumService(saleDay.data, 'serviceNet')).toBe('1.000')

    const returnDay = await getSalesSummary(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-07-11', toDate: '2026-07-11', groupBy: 'payment_method', timeZone: 'Asia/Kuwait' },
      'KWD', ownBranch,
    ) as SummaryResult
    expect(returnDay.summary).toMatchObject({
      totalSales: 0, totalReturns: 4.4, netSales: -4.4, orderCount: 0, returnCount: 1,
      serviceGross: 0, serviceReversed: 0.4, serviceNet: -0.4,
    })
    expect(returnDay.data).toHaveLength(2)
    expect(returnDay.data.find((row) => row.group === 'cash')).toMatchObject({
      totalSales: 0, totalReturns: 2, netSales: -2, orderCount: 0,
    })
    expect(returnDay.data.find((row) => row.group === 'card')).toMatchObject({
      totalSales: 0, totalReturns: 2.4, netSales: -2.4, orderCount: 0,
    })
    expect(sumAmount(returnDay.data, 'totalReturns')).toBe('4.400')
    expect(sumAmount(returnDay.data, 'netSales')).toBe('-4.400')
    expect(sumService(returnDay.data, 'serviceGross')).toBe('0.000')
    expect(sumService(returnDay.data, 'serviceReversed')).toBe('0.400')
    expect(sumService(returnDay.data, 'serviceNet')).toBe('-0.400')

    const combined = await getSalesSummary(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-07-10', toDate: '2026-07-11', groupBy: 'payment_method', timeZone: 'Asia/Kuwait' },
      'KWD', ownBranch,
    ) as SummaryResult
    expect(combined.summary).toMatchObject({
      totalSales: 11, totalReturns: 4.4, netSales: 6.6, orderCount: 1, returnCount: 1,
      serviceGross: 1, serviceReversed: 0.4, serviceNet: 0.6,
    })
    expect(combined.data).toHaveLength(2)
    expect(combined.data.find((row) => row.group === 'cash')).toMatchObject({
      totalSales: 5, totalReturns: 2, netSales: 3, orderCount: 1,
    })
    expect(combined.data.find((row) => row.group === 'card')).toMatchObject({
      totalSales: 6, totalReturns: 2.4, netSales: 3.6, orderCount: 1,
    })
    expect(sumAmount(combined.data, 'totalSales')).toBe('11.000')
    expect(sumAmount(combined.data, 'totalReturns')).toBe('4.400')
    expect(sumAmount(combined.data, 'netSales')).toBe('6.600')
    expect(sumService(combined.data, 'serviceGross')).toBe('1.000')
    expect(sumService(combined.data, 'serviceReversed')).toBe('0.400')
    expect(sumService(combined.data, 'serviceNet')).toBe('0.600')

    const routed = await salesSummaryRoute(listRequest('reports/sales-summary', {
      fromDate: '2026-07-10', toDate: '2026-07-11', groupBy: 'payment_method', branchId: s.f.a1.branchId,
    }))
    expect(routed.status).toBe(200)
    const routedBody = await routed.json() as SummaryResult
    expect(routedBody.summary).toMatchObject({ serviceGross: 1, serviceReversed: 0.4, serviceNet: 0.6 })
    expect(routedBody.data).toHaveLength(2)
    expect(routedBody.data.find((row) => row.group === 'cash')).toMatchObject({
      totalSales: 5, totalReturns: 2, netSales: 3, orderCount: 1,
    })
    expect(routedBody.data.find((row) => row.group === 'card')).toMatchObject({
      totalSales: 6, totalReturns: 2.4, netSales: 3.6, orderCount: 1,
    })
    expect(sumAmount(routedBody.data, 'totalSales')).toBe('11.000')
    expect(sumAmount(routedBody.data, 'totalReturns')).toBe('4.400')
    expect(sumAmount(routedBody.data, 'netSales')).toBe('6.600')
    expect(sumService(routedBody.data, 'serviceGross')).toBe('1.000')
    expect(sumService(routedBody.data, 'serviceReversed')).toBe('0.400')
    expect(sumService(routedBody.data, 'serviceNet')).toBe('0.600')

    const daily = await getDailySales(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-07-10', toDate: '2026-07-11', timeZone: 'Asia/Kuwait' },
      'KWD', ownBranch,
    )
    expect(daily).toHaveLength(2)
    expect(daily.find((row) => row.date === '2026-07-10')).toMatchObject({
      totalSales: 11, orderCount: 1, serviceGross: 1, serviceReversed: 0, serviceNet: 1,
      payments: { cash: 5, card: 6 },
    })
    expect(daily.find((row) => row.date === '2026-07-11')).toMatchObject({
      totalSales: 0, orderCount: 0, serviceGross: 0, serviceReversed: 0.4, serviceNet: -0.4,
    })
    expect(sumService(daily, 'serviceGross')).toBe('1.000')
    expect(sumService(daily, 'serviceReversed')).toBe('0.400')
    expect(sumService(daily, 'serviceNet')).toBe('0.600')

    const otherCombined = await getSalesSummary(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-07-10', toDate: '2026-07-11', groupBy: 'payment_method', timeZone: 'Asia/Kuwait' },
      'KWD', otherBranch,
    ) as SummaryResult
    expect(otherCombined.summary).toMatchObject({ serviceGross: 0, serviceReversed: 0, serviceNet: 0 })
    expect(otherCombined.data).toEqual([])
    expect(await getDailySales(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-07-10', toDate: '2026-07-11', timeZone: 'Asia/Kuwait' },
      'KWD', otherBranch,
    )).toEqual([])

    const otherRouted = await salesSummaryRoute(listRequest('reports/sales-summary', {
      fromDate: '2026-07-10', toDate: '2026-07-11', groupBy: 'payment_method', branchId: s.f.a2.branchId,
    }))
    expect(otherRouted.status).toBe(200)
    const otherRoutedBody = await otherRouted.json() as SummaryResult
    expect(otherRoutedBody.summary).toMatchObject({ serviceGross: 0, serviceReversed: 0, serviceNet: 0 })
    expect(otherRoutedBody.data).toEqual([])
  })

  it('includes return-only days in getDailySales only for service reversals or delivery fee returns', async () => {
    const s = splitScenario()

    // 2026-07-20: ordinary non-service, non-delivery return only.
    const ordinaryDish = await createDish(s, 'Ordinary Return Only', '5.000')
    const ordinaryOrder = await createOrder(s, {
      items: [{ ...ordinaryDish, quantity: 1 }],
      snapshot: false,
    })
    const ordinaryInvoice = await settle(s, ordinaryOrder)
    await pinDay(s, ordinaryInvoice.id, '2026-07-19 09:00+00')
    const ordinaryLine = await goodsLine(s, ordinaryInvoice.id)
    const ordinaryReturnRes = await returnOf(s, ordinaryInvoice.id, ordinaryLine, 1)
    expect(ordinaryReturnRes.status).toBe(200)
    const ordinaryReturn = await ordinaryReturnRes.json() as { id: string }
    await pinDay(s, ordinaryReturn.id, '2026-07-20 09:00+00')
    const [ordinaryMeta] = await s.rows(
      'select is_return, service_amount, delivery_fee_charged from sales where id=$1',
      [ordinaryReturn.id],
    )
    expect(ordinaryMeta.is_return).toBe(true)
    expect(Number(ordinaryMeta.service_amount ?? 0)).toBe(0)
    expect(Number(ordinaryMeta.delivery_fee_charged ?? 0)).toBe(0)

    // 2026-07-21: service-charge reversal return only.
    const { invoice: serviceInvoice } = await chargedInvoice(s, 'Daily Service Return 10')
    await pinDay(s, serviceInvoice.id, '2026-07-19 09:05+00')
    const serviceLine = await goodsLine(s, serviceInvoice.id)
    const serviceReturnRes = await returnOf(s, serviceInvoice.id, serviceLine, 4)
    expect(serviceReturnRes.status).toBe(200)
    const serviceReturn = await serviceReturnRes.json() as { id: string }
    await pinDay(s, serviceReturn.id, '2026-07-21 09:00+00')
    const [serviceMeta] = await s.rows(
      'select is_return, service_amount, delivery_fee_charged from sales where id=$1',
      [serviceReturn.id],
    )
    expect(serviceMeta.is_return).toBe(true)
    expect(Number(serviceMeta.service_amount ?? 0)).toBeGreaterThan(0)

    // 2026-07-22: delivery-fee return only.
    const delivery = await freshSplitScenario(false, '0.751')
    const { body: deliveryPartBody } = await delivery.confirm()
    const deliveryInvoiceRes = await delivery.sale(deliveryPartBody)
    expect(deliveryInvoiceRes.status).toBe(200)
    const deliveryInvoice = await deliveryInvoiceRes.json() as { id: string }
    await pinDay(s, deliveryInvoice.id, '2026-07-19 09:10+00')
    const deliveryLines = await delivery.rows(
      'select id, item_id, item_name, unit_price, total from sale_items where sale_id=$1 order by item_name',
      [deliveryInvoice.id],
    )
    let deliveryFeeReturnId = ''
    for (const [i, line] of deliveryLines.entries()) {
      const amount = i === 0 ? '3.000' : '0.715'
      const res = await delivery.sale({
        warehouseId: deliveryPartBody.warehouseId,
        posOpeningEntryId: deliveryPartBody.posOpeningEntryId,
        isReturn: true,
        returnAgainst: deliveryInvoice.id,
        refundMethod: 'cash',
        refundAmount: amount,
        subtotal: '-' + String(line.total),
        total: '-' + amount,
        cartItems: [{
          itemId: line.item_id,
          name: line.item_name,
          originalSaleItemId: line.id,
          unitPrice: line.unit_price,
          quantity: -1,
        }],
      })
      expect(res.status).toBe(200)
      const returned = await res.json() as { id: string }
      if (i === 0) {
        await pinDay(s, returned.id, '2026-07-19 09:15+00')
      } else {
        deliveryFeeReturnId = returned.id
        await pinDay(s, returned.id, '2026-07-22 09:00+00')
      }
    }
    const [deliveryMeta] = await s.rows(
      'select is_return, service_amount, delivery_fee_charged from sales where id=$1',
      [deliveryFeeReturnId],
    )
    expect(deliveryMeta.is_return).toBe(true)
    expect(Number(deliveryMeta.delivery_fee_charged ?? 0)).toBeGreaterThan(0)

    const daily = await getDailySales(
      s.db, s.f.a.tenantId,
      { fromDate: '2026-07-20', toDate: '2026-07-22', timeZone: 'UTC' },
      'KWD', COMPANY_SCOPE,
    )
    expect(daily.map((row) => row.date)).toEqual(['2026-07-21', '2026-07-22'])
    expect(daily.find((row) => row.date === '2026-07-20')).toBeUndefined()
    expect(daily.find((row) => row.date === '2026-07-21')).toMatchObject({
      totalSales: 0,
      orderCount: 0,
      serviceGross: 0,
      serviceReversed: 0.4,
      serviceNet: -0.4,
      deliveryFees: '0.000',
    })
    expect(daily.find((row) => row.date === '2026-07-22')).toMatchObject({
      totalSales: 0,
      orderCount: 0,
      serviceGross: 0,
      serviceReversed: 0,
      serviceNet: 0,
      deliveryFees: '-0.465',
    })
  }, 120_000)
})

async function glRowsOf(s: Scenario, voucherId: string) {
  return s.rows(
    `select account_id, debit, credit, line_kind from gl_entries
     where tenant_id=$1 and voucher_id=$2`,
    [s.f.a.tenantId, voucherId],
  )
}
