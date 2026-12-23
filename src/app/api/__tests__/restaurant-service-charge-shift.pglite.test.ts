/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import { fromMinor, toMinor } from '@/lib/money'
import { authWithCompany } from '@/lib/auth'
import { openBillsVersion } from '@/lib/pos/open-bills-version'
import {
  createDish, createOrder, settle, goodsLine, returnOf, saleBody,
  type TestOrder,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { POST as closeShiftRoute } from '../pos-opening-entries/[id]/close/route'
import { GET as posDailySummaryRoute } from '../pos-daily-summary/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

type Scenario = ReturnType<typeof splitScenario>

interface OpenBillSummary {
  id: string
  total: string
  status: string | null
  splitVersion?: string
}

interface CloseShiftBody {
  success: boolean
  closingEntry: { id: string }
  summary: { serviceGross: number; serviceReversed: number; serviceNet: number }
}

interface DailySummaryBody {
  totalShifts: number
  summary: { serviceGross: string; serviceReversed: string; serviceNet: string }
}

function ownerSession(s: Scenario, userId: string) {
  return {
    user: {
      id: userId,
      tenantId: s.f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  }
}

function closeRequest(openingId: string, body: object) {
  return closeShiftRoute(
    new NextRequest(`http://localhost/api/pos-opening-entries/${openingId}/close`, {
      method: 'POST',
      headers: {
        ...errorContractHeaders(),
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: openingId }) },
  )
}

function summaryRequest(params: Record<string, string>) {
  const search = new URLSearchParams(params)
  return posDailySummaryRoute(
    new NextRequest(`http://localhost/api/pos-daily-summary?${search.toString()}`, {
      headers: { ...errorContractHeaders() },
    }),
  )
}

function dayInTimeZone(isoUtc: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(isoUtc))
}

function shiftCalendarDay(day: string, offsetDays: number): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

async function createBranchOrder(
  s: Scenario,
  input: {
    branchId: string
    warehouseId: string
    posOpeningEntryId: string
    item: { itemId: string; itemName: string; unitPrice: string }
    quantity: number
    rateBps?: number
  },
): Promise<TestOrder> {
  const rateBps = input.rateBps ?? 1000
  const subtotalMinor = toMinor(input.item.unitPrice, 'KWD') * BigInt(input.quantity)
  const serviceMinor = (subtotalMinor * BigInt(rateBps) + BigInt(5000)) / BigInt(10000)
  const totalMinor = subtotalMinor + serviceMinor
  const orderId = crypto.randomUUID()
  const tableId = crypto.randomUUID()
  const lineId = crypto.randomUUID()
  const tenantId = s.f.a.tenantId

  await s.rows(
    'insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)',
    [tableId, tenantId, orderId],
  )
  await s.rows(
    `insert into restaurant_orders
      (id, tenant_id, branch_id, table_id, order_no, status, order_type, subtotal,
       discount_type, discount_value, discount_amount, tip_amount, total,
       service_policy_revision, service_rate_bps, service_base, service_amount, service_currency)
     values ($1,$2,$3,$4,$5,'open','dine_in',$6,null,null,'0.000','0.000',$7,1,$8,$6,$9,'KWD')`,
    [
      orderId, tenantId, input.branchId, tableId, orderId,
      fromMinor(subtotalMinor, 'KWD'), fromMinor(totalMinor, 'KWD'),
      rateBps, fromMinor(serviceMinor, 'KWD'),
    ],
  )
  await s.rows(
    `update restaurant_tables set status='occupied', current_order_id=$1 where id=$2`,
    [orderId, tableId],
  )
  await s.rows(
    `insert into restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [lineId, tenantId, orderId, input.item.itemId, input.item.itemName, input.quantity, input.item.unitPrice],
  )
  const [stamp] = await s.rows(
    `select updated_at AT TIME ZONE 'UTC' as updated_at from restaurant_orders where id=$1`,
    [orderId],
  )
  return {
    orderId,
    tableId,
    orderType: 'dine_in',
    warehouseId: input.warehouseId,
    posOpeningEntryId: input.posOpeningEntryId,
    updatedAt: (stamp.updated_at as Date).toISOString(),
    subtotal: fromMinor(subtotalMinor, 'KWD'),
    discountAmount: '0.000',
    tipAmount: '0.000',
    serviceBase: fromMinor(subtotalMinor, 'KWD'),
    serviceAmount: fromMinor(serviceMinor, 'KWD'),
    servicePolicyRevision: 1,
    serviceRateBps: rateBps,
    serviceRemovalId: null,
    total: fromMinor(totalMinor, 'KWD'),
    items: [{
      id: lineId,
      itemId: input.item.itemId,
      itemName: input.item.itemName,
      unitPrice: input.item.unitPrice,
      quantity: input.quantity,
    }],
  }
}

describe('service charge shift close and POS daily summary (AC-043/AC-045)', () => {
  it('reconciles gross, reversed and net service across shift close and pos-daily-summary by closing day and branch', async () => {
    const s = splitScenario()
    const [tenantRow] = await s.rows(
      'select timezone from tenants where id=$1',
      [s.f.a.tenantId],
    )
    const timeZone = String(tenantRow.timezone)

    // Target shift on branch A1 (opening cash 20.000): 11.000 sale (1.000 service)
    // and 4.400 partial return (0.400 service) -> expected cash 26.600.
    const a1Dish = await createDish(s, 'Shift A1 Dish', '1.000')
    const a1Order = await createOrder(s, { items: [{ ...a1Dish, quantity: 10 }] })
    const a1Sale = await settle(s, a1Order)
    const a1Line = await goodsLine(s, a1Sale.id)
    const a1ReturnRes = await returnOf(s, a1Sale.id, a1Line, 4)
    expect(a1ReturnRes.status).toBe(200)
    const a1Return = await a1ReturnRes.json() as { id: string }

    // Move only the sale timestamp back 24h so sale day precedes close day while staying <= closingTime.
    await s.rows(
      `update sales set created_at = created_at - interval '24 hours' where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, a1Sale.id],
    )
    const [saleStampRow] = await s.rows(
      `select to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as stamp
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, a1Sale.id],
    )
    const a1SaleStamp = String(saleStampRow.stamp)
    const a1SaleDay = dayInTimeZone(a1SaleStamp, timeZone)

    // Out-of-scope shift on branch A2 (opening cash 100.000): 5.500 sale (0.500 service) -> expected cash 105.500.
    const a2Dish = await createDish(s, 'Shift A2 Dish', '1.000')
    const a2Order = await createBranchOrder(s, {
      branchId: s.f.a2.branchId,
      warehouseId: s.f.a2.warehouseId,
      posOpeningEntryId: s.f.openings[2].id,
      item: a2Dish,
      quantity: 5,
    })
    const a2SaleRes = await s.sale(saleBody(a2Order))
    expect(a2SaleRes.status).toBe(200)

    const a2CloseRes = await closeRequest(s.f.openings[2].id, {
      actualAmounts: [{ paymentMethod: 'cash', amount: '105.500' }],
    })
    expect(a2CloseRes.status).toBe(200)
    const a2Close = await a2CloseRes.json() as CloseShiftBody
    expect(a2Close.summary).toMatchObject({
      serviceGross: 0.5,
      serviceReversed: 0,
      serviceNet: 0.5,
    })

    // Branch A1 carries the unused fixture open bills (SPLIT-T7, SPLIT-T8); confirm them
    // via a different owner (colleague) through the real B8 confirmation flow.
    ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession(s, s.f.colleague))
    let a1Close: CloseShiftBody
    try {
      const blocked = await closeRequest(s.f.openings[0].id, {
        actualAmounts: [{ paymentMethod: 'cash', amount: '26.600' }],
      })
      expect(blocked.status).toBe(409)
      const blockedBody = await blocked.json() as { code: string; openBills: OpenBillSummary[] }
      expect(blockedBody.code).toBe('OPEN_TABLE_BILLS_CHANGED')
      expect(blockedBody.openBills.length).toBeGreaterThan(0)

      const a1CloseRes = await closeRequest(s.f.openings[0].id, {
        actualAmounts: [{ paymentMethod: 'cash', amount: '26.600' }],
        openBillsConfirmation: {
          shiftId: s.f.openings[0].id,
          billIds: blockedBody.openBills.map((bill) => bill.id),
          listVersion: openBillsVersion(blockedBody.openBills),
        },
      })
      expect(a1CloseRes.status).toBe(200)
      a1Close = await a1CloseRes.json() as CloseShiftBody
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession(s, s.f.cashier))
    }
    expect(a1Close.summary).toMatchObject({
      serviceGross: 1,
      serviceReversed: 0.4,
      serviceNet: 0.6,
    })

    const [a1CloseStampRow] = await s.rows(
      `select to_char(closing_time, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as stamp
       from pos_closing_entries where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, a1Close.closingEntry.id],
    )
    const [a2CloseStampRow] = await s.rows(
      `select to_char(closing_time, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as stamp
       from pos_closing_entries where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, a2Close.closingEntry.id],
    )
    const a1CloseStamp = String(a1CloseStampRow.stamp)
    const a1CloseDay = dayInTimeZone(a1CloseStamp, timeZone)
    const a2CloseDay = dayInTimeZone(String(a2CloseStampRow.stamp), timeZone)
    const latestCloseDay = a1CloseDay >= a2CloseDay ? a1CloseDay : a2CloseDay
    const nextDay = shiftCalendarDay(latestCloseDay, 1)

    expect(Date.parse(a1SaleStamp)).toBeLessThanOrEqual(Date.parse(a1CloseStamp))
    expect(a1SaleDay).not.toBe(a1CloseDay)

    // Confirm the return belongs to the same shift and is included.
    expect(await s.rows(
      'select pos_opening_entry_id, service_amount::text as service_amount from sales where tenant_id=$1 and id=$2',
      [s.f.a.tenantId, a1Return.id],
    )).toEqual([{ pos_opening_entry_id: s.f.openings[0].id, service_amount: '0.400' }])

    // Target branch + closing day reconciles with A1 shift close (including previous-day sale).
    const a1DailyRes = await summaryRequest({ date: a1CloseDay, branchId: s.f.a1.branchId })
    expect(a1DailyRes.status).toBe(200)
    const a1Daily = await a1DailyRes.json() as DailySummaryBody
    expect(a1Daily.totalShifts).toBe(1)
    expect(a1Daily.summary).toMatchObject({
      serviceGross: '1.000',
      serviceReversed: '0.400',
      serviceNet: '0.600',
    })
    expect(Number(a1Daily.summary.serviceGross)).toBe(a1Close.summary.serviceGross)
    expect(Number(a1Daily.summary.serviceReversed)).toBe(a1Close.summary.serviceReversed)
    expect(Number(a1Daily.summary.serviceNet)).toBe(a1Close.summary.serviceNet)

    // Sale day has no closed shift, so pos-daily-summary reports zero even though sale.createdAt is on that day.
    const saleDayRes = await summaryRequest({ date: a1SaleDay, branchId: s.f.a1.branchId })
    expect(saleDayRes.status).toBe(200)
    const saleDaySummary = await saleDayRes.json() as DailySummaryBody
    expect(saleDaySummary.totalShifts).toBe(0)
    expect(saleDaySummary.summary).toMatchObject({
      serviceGross: '0',
      serviceReversed: '0',
      serviceNet: '0.000',
    })

    // Out-of-scope branch A2 on its own closing day never leaks A1.
    const a2DailyRes = await summaryRequest({ date: a2CloseDay, branchId: s.f.a2.branchId })
    expect(a2DailyRes.status).toBe(200)
    const a2Daily = await a2DailyRes.json() as DailySummaryBody
    expect(a2Daily.totalShifts).toBe(1)
    expect(a2Daily.summary).toMatchObject({
      serviceGross: '0.500',
      serviceReversed: '0',
      serviceNet: '0.500',
    })

    // Company aggregate follows the actual closing days (combined if same day, independent across midnight).
    if (a2CloseDay === a1CloseDay) {
      const allDailyRes = await summaryRequest({ date: a1CloseDay, branchId: 'all' })
      expect(allDailyRes.status).toBe(200)
      const allDaily = await allDailyRes.json() as DailySummaryBody
      expect(allDaily.totalShifts).toBe(2)
      expect(allDaily.summary).toMatchObject({
        serviceGross: '1.500',
        serviceReversed: '0.400',
        serviceNet: '1.100',
      })
    } else {
      const allDay1Res = await summaryRequest({ date: a1CloseDay, branchId: 'all' })
      expect(allDay1Res.status).toBe(200)
      const allDay1 = await allDay1Res.json() as DailySummaryBody
      expect(allDay1.totalShifts).toBe(1)
      expect(allDay1.summary).toMatchObject({
        serviceGross: '1.000',
        serviceReversed: '0.400',
        serviceNet: '0.600',
      })

      const allDay2Res = await summaryRequest({ date: a2CloseDay, branchId: 'all' })
      expect(allDay2Res.status).toBe(200)
      const allDay2 = await allDay2Res.json() as DailySummaryBody
      expect(allDay2.totalShifts).toBe(1)
      expect(allDay2.summary).toMatchObject({
        serviceGross: '0.500',
        serviceReversed: '0',
        serviceNet: '0.500',
      })
    }

    // The day after the latest closing has no closed shift.
    const nextDayRes = await summaryRequest({ date: nextDay, branchId: s.f.a1.branchId })
    expect(nextDayRes.status).toBe(200)
    const nextDaySummary = await nextDayRes.json() as DailySummaryBody
    expect(nextDaySummary.totalShifts).toBe(0)
    expect(nextDaySummary.summary).toMatchObject({
      serviceGross: '0',
      serviceReversed: '0',
      serviceNet: '0.000',
    })

    // Role without managePOS is refused by pos-daily-summary without bypassing permission checks.
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce({
      user: {
        id: s.f.cashier,
        tenantId: s.f.a.tenantId,
        tenantSlug: 'kitchen-a',
        role: 'accounts_manager',
        mode: 'company',
        isOwner: false,
        businessType: 'restaurant',
      },
    })
    const refused = await summaryRequest({ date: a1CloseDay, branchId: s.f.a1.branchId })
    expect(refused.status).toBe(403)
  })
})
