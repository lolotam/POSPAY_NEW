/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import { withTenant } from '@/lib/db'
import {
  createDish, createOrder, orderVersion, settle, saleBody, allLines, serviceLines, type TestOrder,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { getSalesByStaff, type SalesByStaffResult } from '@/lib/reports/sales-by-staff'
import { saleAuditModule } from '@/lib/audit/sale-audit'
import { GET as marginAnalysisRoute } from '../reports/margin-analysis/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

type Scenario = ReturnType<typeof splitScenario>

interface MarginCostAvailability {
  recognizedCost: number
  estimatedCost: number
  costAvailability: 'recognized' | 'estimated' | 'mixed' | null
}

interface MarginRow extends MarginCostAvailability {
  name: string
  sku: string
  totalRevenue: number
  totalCost: number
  grossProfit: number
  marginPct: number
  unitsSold: number
}

interface MarginResponse {
  summary: MarginCostAvailability & {
    totalRevenue: number
    totalCost: number
    totalProfit: number
    overallMarginPct: number
    itemCount: number
  }
  groupBy: string
  data: MarginRow[]
}

function ownerSession(s: Scenario) {
  return {
    user: {
      id: s.f.cashier,
      tenantId: s.f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  }
}

function listRequest(path: string, params: Record<string, string>) {
  const search = new URLSearchParams(params)
  return new NextRequest('http://localhost/api/' + path + '?' + search.toString(), {
    headers: { ...errorContractHeaders() },
  })
}

/** Store an exact UTC wall-clock timestamp so date filters stay deterministic across time zones. */
async function pinDay(s: Scenario, saleId: string, instant: string) {
  await s.rows(
    `update sales set created_at = ($1::timestamptz AT TIME ZONE 'UTC') where id = $2`,
    [instant, saleId],
  )
}

async function createCategory(s: Scenario, name: string): Promise<string> {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into categories (id, tenant_id, name) values ($1, $2, $3)`,
    [id, s.f.a.tenantId, name],
  )
  return id
}

async function assignCategoryAndCost(s: Scenario, itemId: string, categoryId: string, costPrice: string) {
  await s.rows(
    `update items set category_id = $1, cost_price = $2 where tenant_id = $3 and id = $4`,
    [categoryId, costPrice, s.f.a.tenantId, itemId],
  )
}

/**
 * Match restaurant_order_items.performers with the checkout payload so verifyCheckout passes
 * without bypassing POST /api/sales. Note: order-entry (restaurant-bill.ts:95) restricts
 * performers to item.kind === 'service', while verifyCheckout/sales route accepts matching
 * performers on restaurant lines directly.
 */
async function assignOrderLinePerformer(
  s: Scenario,
  order: TestOrder,
  userId: string,
  shareBps = 10000,
): Promise<TestOrder> {
  const performers = [{ userId, shareBps }]
  for (const item of order.items) {
    await s.rows(
      `update restaurant_order_items set performers = $1::jsonb where tenant_id = $2 and id = $3`,
      [JSON.stringify(performers), s.f.a.tenantId, item.id],
    )
  }
  return { ...order, updatedAt: await orderVersion(s, order.orderId) }
}

function performerOverride(order: TestOrder, userId: string, shareBps = 10000) {
  const cartItems = saleBody(order).cartItems as Array<Record<string, unknown>>
  return {
    cartItems: cartItems.map((item) => ({ ...item, performers: [{ userId, shareBps }] })),
  }
}

/** Settle a real simple KWD dine-in bill: 10.000 goods, 1.000 service, zero tax/tip/discount. */
async function settleChargedSimpleBill(
  s: Scenario,
  name: string,
  instant: string,
  options: { categoryId?: string; costPrice?: string; performerUserId?: string; quantity?: number; unitPrice?: string } = {},
) {
  const quantity = options.quantity ?? 2
  const unitPrice = options.unitPrice ?? '5.000'
  const dish = await createDish(s, name, unitPrice)
  if (options.categoryId && options.costPrice !== undefined) {
    await assignCategoryAndCost(s, dish.itemId, options.categoryId, options.costPrice)
  }
  let order = await createOrder(s, {
    items: [{ ...dish, quantity }],
    rateBps: 1000,
  })
  if (options.performerUserId) {
    order = await assignOrderLinePerformer(s, order, options.performerUserId)
  }
  const invoice = await settle(
    s,
    order,
    options.performerUserId ? performerOverride(order, options.performerUserId) : {},
  )
  await pinDay(s, invoice.id, instant)

  const [header] = await s.rows(
    `select subtotal, discount_amount, tax_amount, tip_amount, service_amount, total, paid_amount
     from sales where tenant_id = $1 and id = $2`,
    [s.f.a.tenantId, invoice.id],
  )
  expect(header).toMatchObject({
    subtotal: '10.000',
    discount_amount: '0.000',
    tax_amount: '0.000',
    tip_amount: '0.000',
    service_amount: '1.000',
    total: '11.000',
    paid_amount: '11.000',
  })

  const lines = await allLines(s, invoice.id)
  expect(lines).toHaveLength(2)
  const svc = await serviceLines(s, invoice.id)
  expect(svc).toHaveLength(1)
  expect(svc[0]).toMatchObject({
    item_id: null,
    item_name: 'Service charge',
    quantity: '1.000',
    unit_price: '1.000',
    total: '1.000',
    line_kind: 'service_charge',
  })
  const goods = lines.find((line) => line.line_kind === 'goods')
  expect(goods).toMatchObject({
    item_id: dish.itemId,
    item_name: name,
    total: '10.000',
    line_kind: 'goods',
  })

  return { dish, order, invoice, goodsLine: goods!, serviceLine: svc[0] }
}

/** Settle a real uncharged control bill (disabled 0 bps policy, zero tax/tip/discount). */
async function settleUnchargedControlBill(
  s: Scenario,
  name: string,
  instant: string,
  options: { categoryId?: string; costPrice?: string; performerUserId?: string; quantity?: number; unitPrice?: string } = {},
) {
  const quantity = options.quantity ?? 1
  const unitPrice = options.unitPrice ?? '5.000'
  const dish = await createDish(s, name, unitPrice)
  if (options.categoryId && options.costPrice !== undefined) {
    await assignCategoryAndCost(s, dish.itemId, options.categoryId, options.costPrice)
  }
  let order = await createOrder(s, {
    items: [{ ...dish, quantity }],
    rateBps: 0,
  })
  if (options.performerUserId) {
    order = await assignOrderLinePerformer(s, order, options.performerUserId)
  }
  const invoice = await settle(
    s,
    order,
    options.performerUserId ? performerOverride(order, options.performerUserId) : {},
  )
  await pinDay(s, invoice.id, instant)
  expect(await serviceLines(s, invoice.id)).toEqual([])
  return { dish, order, invoice }
}

describe('service charge non-stock sale-line consumers (T071 / N05)', () => {
  it('excludes the service_charge line from GET /api/reports/margin-analysis for groupBy=item and groupBy=category', async () => {
    const s = splitScenario()
    const day = '2026-08-01'
    const instant = '2026-08-01 09:00+00'
    const mainsId = await createCategory(s, 'Mains')
    const drinksId = await createCategory(s, 'Drinks')

    const { invoice: charged } = await settleChargedSimpleBill(s, 'Lamb Kebab', instant, {
      categoryId: mainsId, costPrice: '2.000', quantity: 2, unitPrice: '5.000',
    })
    const { invoice: uncharged } = await settleUnchargedControlBill(s, 'Mint Tea', instant, {
      categoryId: drinksId, costPrice: '1.000', quantity: 1, unitPrice: '5.000',
    })

    expect(await s.rows(
      `select item_name, line_cogs, returned_cogs from sale_items
       where tenant_id = $1 and sale_id in ($2, $3) and item_id is not null
       order by item_name`,
      [s.f.a.tenantId, charged.id, uncharged.id],
    )).toEqual([
      { item_name: 'Lamb Kebab', line_cogs: null, returned_cogs: null },
      { item_name: 'Mint Tea', line_cogs: null, returned_cogs: null },
    ])

    const itemRes = await marginAnalysisRoute(
      listRequest('reports/margin-analysis', { fromDate: day, toDate: day, groupBy: 'item' }),
    )
    expect(itemRes.status).toBe(200)
    const itemBody = await itemRes.json() as MarginResponse
    expect(itemBody.groupBy).toBe('item')
    expect(itemBody.summary).toEqual({
      totalRevenue: 15,
      totalCost: 5,
      totalProfit: 10,
      overallMarginPct: 66.7,
      itemCount: 2,
      recognizedCost: 0,
      estimatedCost: 5,
      costAvailability: 'estimated',
    })
    expect(itemBody.data).toHaveLength(2)
    expect(itemBody.data.find((row) => row.name === 'Service charge')).toBeUndefined()
    expect(itemBody.data.find((row) => row.name === 'Lamb Kebab')).toMatchObject({
      name: 'Lamb Kebab',
      totalRevenue: 10,
      totalCost: 4,
      grossProfit: 6,
      marginPct: 60,
      unitsSold: 2,
      recognizedCost: 0,
      estimatedCost: 4,
      costAvailability: 'estimated',
    })
    expect(itemBody.data.find((row) => row.name === 'Mint Tea')).toMatchObject({
      name: 'Mint Tea',
      totalRevenue: 5,
      totalCost: 1,
      grossProfit: 4,
      marginPct: 80,
      unitsSold: 1,
      recognizedCost: 0,
      estimatedCost: 1,
      costAvailability: 'estimated',
    })

    const categoryRes = await marginAnalysisRoute(
      listRequest('reports/margin-analysis', { fromDate: day, toDate: day, groupBy: 'category' }),
    )
    expect(categoryRes.status).toBe(200)
    const categoryBody = await categoryRes.json() as MarginResponse
    expect(categoryBody.groupBy).toBe('category')
    expect(categoryBody.summary).toEqual({
      totalRevenue: 15,
      totalCost: 5,
      totalProfit: 10,
      overallMarginPct: 66.7,
      itemCount: 2,
      recognizedCost: 0,
      estimatedCost: 5,
      costAvailability: 'estimated',
    })
    expect(categoryBody.data).toHaveLength(2)
    expect(categoryBody.data.find((row) => row.name === 'Uncategorized')).toBeUndefined()
    expect(categoryBody.data.find((row) => row.name === 'Mains')).toMatchObject({
      name: 'Mains',
      totalRevenue: 10,
      totalCost: 4,
      grossProfit: 6,
      marginPct: 60,
      unitsSold: 2,
      recognizedCost: 0,
      estimatedCost: 4,
      costAvailability: 'estimated',
    })
    expect(categoryBody.data.find((row) => row.name === 'Drinks')).toMatchObject({
      name: 'Drinks',
      totalRevenue: 5,
      totalCost: 1,
      grossProfit: 4,
      marginPct: 80,
      unitsSold: 1,
      recognizedCost: 0,
      estimatedCost: 1,
      costAvailability: 'estimated',
    })
  })

  it('excludes the service_charge line from unassigned metrics in getSalesByStaff when goods are unassigned', async () => {
    const s = splitScenario()
    const day = '2026-08-05'
    const instant = '2026-08-05 09:00+00'

    await settleChargedSimpleBill(s, 'Grilled Chicken', instant, {
      quantity: 2, unitPrice: '5.000',
    })
    await settleUnchargedControlBill(s, 'Orange Juice', instant, {
      quantity: 1, unitPrice: '5.000', performerUserId: s.f.waiter,
    })

    const report: SalesByStaffResult = await withTenant(
      ownerSession(s),
      (db) => getSalesByStaff(
        db,
        s.f.a.tenantId,
        { fromDate: day, toDate: day, branchId: s.f.a1.branchId },
        'KWD',
      ),
    )

    expect(report.data).toEqual([
      {
        userId: s.f.waiter,
        staffName: 'waiter',
        lines: 1,
        quantity: 1,
        soldLines: 1,
        returnedLines: 0,
        soldQuantity: 1,
        returnedQuantity: 0,
        netSales: '5.000',
        returns: '0.000',
        netAfterReturns: '5.000',
      },
      {
        userId: null,
        staffName: null,
        lines: 1,
        quantity: 2,
        soldLines: 1,
        returnedLines: 0,
        soldQuantity: 2,
        returnedQuantity: 0,
        netSales: '10.000',
        returns: '0.000',
        netAfterReturns: '10.000',
      },
    ])
    expect(report.totals).toEqual({
      lines: 2,
      quantity: 3,
      soldLines: 2,
      returnedLines: 0,
      soldQuantity: 3,
      returnedQuantity: 0,
      netSales: '15.000',
      returns: '0.000',
      netAfterReturns: '15.000',
    })
  })

  it('creates no unassigned performer row in getSalesByStaff when the charged bill goods line is assigned', async () => {
    const s = splitScenario()
    const day = '2026-08-06'
    const instant = '2026-08-06 09:00+00'

    const { goodsLine, serviceLine } = await settleChargedSimpleBill(s, 'Sea Bass', instant, {
      quantity: 1, unitPrice: '10.000', performerUserId: s.f.waiter,
    })

    const goodsPerformers = await s.rows(
      `select user_id, share_bps from sale_item_performers where tenant_id = $1 and sale_item_id = $2`,
      [s.f.a.tenantId, goodsLine.id],
    )
    expect(goodsPerformers).toEqual([{ user_id: s.f.waiter, share_bps: 10000 }])
    const servicePerformers = await s.rows(
      `select user_id, share_bps from sale_item_performers where tenant_id = $1 and sale_item_id = $2`,
      [s.f.a.tenantId, serviceLine.id],
    )
    expect(servicePerformers).toEqual([])

    const report: SalesByStaffResult = await withTenant(
      ownerSession(s),
      (db) => getSalesByStaff(
        db,
        s.f.a.tenantId,
        { fromDate: day, toDate: day, branchId: s.f.a1.branchId },
        'KWD',
      ),
    )

    expect(report.data.find((row) => row.userId === null)).toBeUndefined()
    expect(report.data).toEqual([
      {
        userId: s.f.waiter,
        staffName: 'waiter',
        lines: 1,
        quantity: 1,
        soldLines: 1,
        returnedLines: 0,
        soldQuantity: 1,
        returnedQuantity: 0,
        netSales: '10.000',
        returns: '0.000',
        netAfterReturns: '10.000',
      },
    ])
    expect(report.totals).toEqual({
      lines: 1,
      quantity: 1,
      soldLines: 1,
      returnedLines: 0,
      soldQuantity: 1,
      returnedQuantity: 0,
      netSales: '10.000',
      returns: '0.000',
      netAfterReturns: '10.000',
    })
  })

  it('reports no spurious subtotal or grand total mismatch for a valid charged receipt in saleAuditModule.run while still detecting genuine mismatches', async () => {
    const s = splitScenario()
    const instant = '2026-08-10 09:00+00'

    const { invoice: validCharged } = await settleChargedSimpleBill(s, 'Audit Dish', instant)
    const { invoice: validUncharged } = await settleUnchargedControlBill(s, 'Audit Tea', instant)

    // Positive controls on separate non-split receipts: genuine mismatches must still be flagged.
    const { invoice: badUnchargedGrandTotal } = await settleUnchargedControlBill(s, 'Bad Total Tea', instant)
    await s.rows(
      `update sales set total = '6.000' where tenant_id = $1 and id = $2`,
      [s.f.a.tenantId, badUnchargedGrandTotal.id],
    )

    const { invoice: badUnchargedSubtotal } = await settleUnchargedControlBill(s, 'Bad Subtotal Tea', instant)
    await s.rows(
      `update sale_items set total = '4.000' where tenant_id = $1 and sale_id = $2 and (line_kind = 'goods' or line_kind is null)`,
      [s.f.a.tenantId, badUnchargedSubtotal.id],
    )

    const { invoice: badChargedGrandTotal } = await settleChargedSimpleBill(s, 'Bad Charged Total Dish', instant)
    await s.rows(
      `update sales set total = '11.500' where tenant_id = $1 and id = $2`,
      [s.f.a.tenantId, badChargedGrandTotal.id],
    )

    const { invoice: badChargedSubtotal } = await settleChargedSimpleBill(s, 'Bad Charged Subtotal Dish', instant)
    await s.rows(
      `update sale_items set total = '9.000' where tenant_id = $1 and sale_id = $2 and line_kind = 'goods'`,
      [s.f.a.tenantId, badChargedSubtotal.id],
    )

    const findings = await saleAuditModule.run(s.f.a.tenantId)
    const findingsFor = (saleId: string) => findings.filter((finding) => finding.entityId === saleId)

    expect(findingsFor(validCharged.id)).toEqual([])
    expect(findingsFor(validUncharged.id)).toEqual([])

    expect(findingsFor(badUnchargedGrandTotal.id)).toEqual([
      {
        category: 'sales',
        severity: 'high',
        title: `Grand total mismatch on ${badUnchargedGrandTotal.invoiceNo}`,
        message: 'Expected 5.000, actual 6.000',
        entityType: 'sale',
        entityId: badUnchargedGrandTotal.id,
      },
    ])

    expect(findingsFor(badUnchargedSubtotal.id)).toEqual([
      {
        category: 'sales',
        severity: 'high',
        title: `Subtotal mismatch on ${badUnchargedSubtotal.invoiceNo}`,
        message: 'Sum of items: 4.000, sale subtotal: 5.000',
        entityType: 'sale',
        entityId: badUnchargedSubtotal.id,
      },
    ])

    expect(findingsFor(badChargedGrandTotal.id)).toEqual([
      {
        category: 'sales',
        severity: 'high',
        title: `Grand total mismatch on ${badChargedGrandTotal.invoiceNo}`,
        message: 'Expected 11.000, actual 11.500',
        entityType: 'sale',
        entityId: badChargedGrandTotal.id,
      },
    ])

    expect(findingsFor(badChargedSubtotal.id)).toEqual([
      {
        category: 'sales',
        severity: 'high',
        title: `Subtotal mismatch on ${badChargedSubtotal.invoiceNo}`,
        message: 'Sum of items: 9.000, sale subtotal: 10.000',
        entityType: 'sale',
        entityId: badChargedSubtotal.id,
      },
    ])
  })
})
