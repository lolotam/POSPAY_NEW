/** @jest-environment node */

// T071 / AC-068 & AC-069 (route-level PGlite coverage):
// 1. Two independent restaurants on 10.000 KWD dine-in merchandise:
//    A at 10% (11.000 KWD) vs B at 15% (11.500 KWD), separate persisted records,
//    non-disclosing cross-company refusal across read, mutation/removal,
//    settlement, void, refund, and report/branch filters, with no foreign effects.
// 2. A genuinely legacy KWD 10.000 invoice without service evidence stays at zero
//    after enabling 10% service, verified via historical read and reporting
//    (without duplicating posting-exceptions AC-069 refund-only coverage).

import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import { toMinor } from '@/lib/money'
import { receiptDocument } from '@/lib/print/saved-receipt'
import { capturePrintContext, createPrintFormatting } from '@/lib/print/print-context'
import { publicNumber } from '@/lib/print/documents'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedSplitFixture } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => {
  const loadResolvers = () =>
    jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')

  return {
    authWithCompany: jest.fn(),
    get resolveUserId() {
      return loadResolvers().resolveUserId
    },
    get resolveUserIdRequired() {
      return loadResolvers().resolveUserIdRequired
    },
  }
})
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null), invalidateStorageCache: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

import { GET as getPolicyRoute, PUT as putPolicyRoute } from '@/app/api/tenant/service-charge/route'
import { POST as createOrderRoute } from '@/app/api/restaurant-orders/route'
import { GET as getOrderRoute, PUT as updateOrderRoute } from '@/app/api/restaurant-orders/[id]/route'
import { POST as removeServiceChargeRoute } from '@/app/api/restaurant-orders/[id]/service-charge/remove/route'
import { POST as createSaleRoute } from '@/app/api/sales/route'
import { GET as getSaleRoute, PUT as voidSaleRoute } from '@/app/api/sales/[id]/route'
import { GET as dailySalesRoute } from '@/app/api/reports/daily-sales/route'
import { GET as salesSummaryRoute } from '@/app/api/reports/sales-summary/route'
import { GET as glEntriesRoute } from '@/app/api/accounting/gl-entries/route'
import { GET as exceptionsRoute } from '@/app/api/accounting/service-charge-exceptions/route'

const CURRENCY = 'KWD'
const PRINT_FMT = createPrintFormatting(capturePrintContext({ locale: 'en', currency: CURRENCY }))
const LEGACY_DAY = '2026-09-11'
const LEGACY_INSTANT = '2026-09-11 09:00+00'
const SCOPE_DAY = '2026-09-10'
const SCOPE_INSTANT = '2026-09-10 09:00+00'

interface TenantCtx {
  key: 'A' | 'B'
  tenantId: string
  slug: string
  userId: string
  branchId: string
  warehouseId: string
  openingId: string
  incomeAccountId: string
  ratePercentage: string
  rateBps: number
  expectedService: string
  expectedTotal: string
}

interface OrderJson {
  id: string
  orderNo: string
  updatedAt: string
  subtotal: string
  total: string
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceAmount: string | null
  serviceCurrency: string | null
  items: Array<{ id: string; itemId: string | null; itemName: string }>
}

type ReceiptSale = Parameters<typeof receiptDocument>[0]

type SaleDetailJson = Omit<ReceiptSale, 'items'> & {
  id: string
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceRemovalId: string | null
  servicePostingException: string | null
  servicePostingEvidenceStatus: string | null
  serviceReturnPostingBasis: string | null
  items: Array<ReceiptSale['items'][number] & { itemId: string | null }>
}

function rowText(html: string, label: string): string[] {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`<span>${escaped}</span><span[^>]*>(.*?)</span>`, 'g')
  return Array.from(html.matchAll(pattern), m => m[1].replace(/<[^>]+>/g, '').trim())
}

interface DailySalesRow {
  date: string
  totalSales: number
  orderCount: number
  serviceGross: number
  serviceReversed: number
  serviceNet: number
}

interface SalesSummaryJson {
  summary: {
    totalSales: number
    orderCount: number
    serviceGross: number
    serviceReversed: number
    serviceNet: number
  }
}

interface GlEntriesJson {
  data: Array<{ accountId: string; lineKind: string | null; debit: string; credit: string }>
  pagination: { page: number; pageSize: number; total: number; totalPages: number }
}

const oldRole = process.env.DATABASE_APP_ROLE
let tenantA: TenantCtx
let tenantB: TenantCtx

beforeAll(async () => {
  pg = await createMigratedPglite()
  const f = await seedSplitFixture(pg, CURRENCY, true)
  const ledgerB = await ledger({ pg, a: f.b }, true, CURRENCY)
  process.env.DATABASE_APP_ROLE = 'app_user'

  tenantA = {
    key: 'A',
    tenantId: f.a.tenantId,
    slug: 'kitchen-a',
    userId: f.cashier,
    branchId: f.a1.branchId,
    warehouseId: f.a1.warehouseId,
    openingId: f.openings[0].id,
    incomeAccountId: f.accounts.accounts.income,
    ratePercentage: '10',
    rateBps: 1000,
    expectedService: '1.000',
    expectedTotal: '11.000',
  }
  tenantB = {
    key: 'B',
    tenantId: f.b.tenantId,
    slug: 'kitchen-b',
    userId: f.foreign,
    branchId: f.b1.branchId,
    warehouseId: f.b1.warehouseId,
    openingId: f.openings[3].id,
    incomeAccountId: ledgerB.accounts.income,
    ratePercentage: '15',
    rateBps: 1500,
    expectedService: '1.500',
    expectedTotal: '11.500',
  }
}, 120000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

beforeEach(() => {
  jest.clearAllMocks()
})

function setActiveTenantFixture(ctx: TenantCtx) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: ctx.userId,
      tenantId: ctx.tenantId,
      tenantSlug: ctx.slug,
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
}

async function rows(sql: string, args: unknown[] = []) {
  return (await pg.query<Record<string, unknown>>(sql, args)).rows
}

function jsonRequest(path: string, method: 'POST' | 'PUT', body: object, key = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: {
      ...errorContractHeaders(),
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  })
}

function getRequest(path: string, params?: Record<string, string>) {
  const suffix = params ? '?' + new URLSearchParams(params).toString() : ''
  return new NextRequest('http://localhost/api/' + path + suffix, {
    headers: { ...errorContractHeaders() },
  })
}

async function resetPolicy(tenantId: string) {
  await rows(
    `update tenants set service_charge_enabled=false, service_charge_rate_bps=null,
       service_charge_revision=0, service_charge_updated_at=null where id=$1`,
    [tenantId],
  )
}

async function configurePolicy(ctx: TenantCtx) {
  setActiveTenantFixture(ctx)
  const initial = await getPolicyRoute()
  expect(initial.status).toBe(200)
  expect(await initial.json()).toMatchObject({
    enabled: false, rateBps: 0, percentage: '0.00', revision: '0',
  })

  const updated = await putPolicyRoute(
    jsonRequest('tenant/service-charge', 'PUT', {
      enabled: true, percentage: ctx.ratePercentage, expectedRevision: '0',
    }),
  )
  expect(updated.status).toBe(200)
  const saved = await updated.json() as Record<string, unknown>
  expect(saved).toMatchObject({
    enabled: true,
    rateBps: ctx.rateBps,
    percentage: `${ctx.ratePercentage}.00`,
    revision: '1',
  })
  expect(await (await getPolicyRoute()).json()).toEqual(saved)
}

async function createTenantDish(ctx: TenantCtx, name: string, unitPrice = '10.000') {
  const id = crypto.randomUUID()
  await rows(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
     values ($1,$2,$3,$4,$5,'0.000',false)`,
    [id, ctx.tenantId, name, `${ctx.key}-SC-${id}`, unitPrice],
  )
  return { itemId: id, itemName: name, unitPrice }
}

async function createChargedOrder(ctx: TenantCtx, dish: { itemId: string; itemName: string; unitPrice: string }) {
  setActiveTenantFixture(ctx)
  const tableId = crypto.randomUUID()
  await rows('insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)', [
    tableId, ctx.tenantId, `${ctx.key}-T-${tableId.slice(0, 8)}`,
  ])
  const response = await createOrderRoute(
    jsonRequest('restaurant-orders', 'POST', {
      tableId,
      orderType: 'dine_in',
      posOpeningEntryId: ctx.openingId,
      items: [{
        itemId: dish.itemId,
        itemName: dish.itemName,
        quantity: 1,
        unitPrice: dish.unitPrice,
        notes: null,
        modifiers: [],
      }],
    }),
  )
  expect(response.status).toBe(200)
  const bill = await response.json() as OrderJson
  expect(bill).toMatchObject({
    subtotal: '10.000',
    total: ctx.expectedTotal,
    servicePolicyRevision: 1,
    serviceRateBps: ctx.rateBps,
    serviceBase: '10.000',
    serviceAmount: ctx.expectedService,
    serviceCurrency: CURRENCY,
  })
  return bill
}

function settlementPayload(
  ctx: TenantCtx,
  order: OrderJson,
  expectedService: string,
  expectedTotal: string,
  rateBps: number,
) {
  const item = order.items[0]
  return {
    restaurantOrderId: order.id,
    orderType: 'dine_in',
    expectedUpdatedAt: order.updatedAt,
    warehouseId: ctx.warehouseId,
    posOpeningEntryId: ctx.openingId,
    cartItems: [{
      restaurantOrderItemId: item.id,
      itemId: item.itemId,
      name: item.itemName,
      quantity: 1,
      unitPrice: '10.000',
      total: '10.000',
      modifiers: [],
      discount: '0.000',
      taxAmount: '0.000',
    }],
    subtotal: '10.000',
    discount: '0.000',
    tax: '0.000',
    tipAmount: '0.000',
    total: expectedTotal,
    serviceAmount: expectedService,
    serviceBase: '10.000',
    serviceRateBps: rateBps,
    servicePolicyRevision: '1',
    payments: [{ method: 'cash', amount: expectedTotal }],
  }
}

async function settleOrder(ctx: TenantCtx, order: OrderJson) {
  setActiveTenantFixture(ctx)
  const response = await createSaleRoute(
    jsonRequest(
      'sales',
      'POST',
      settlementPayload(ctx, order, ctx.expectedService, ctx.expectedTotal, ctx.rateBps),
    ),
  )
  expect(response.status).toBe(200)
  return await response.json() as { id: string; invoiceNo: string }
}

async function pinSaleDay(saleId: string, instant: string) {
  await rows(
    `update sales set created_at = ($1::timestamptz AT TIME ZONE 'UTC') where id = $2`,
    [instant, saleId],
  )
}

async function tenantCounts(tenantId: string) {
  const [counts] = await rows(
    `select
       (select count(*)::int from restaurant_orders where tenant_id=$1) as orders,
       (select count(*)::int from sales where tenant_id=$1) as sales,
       (select count(*)::int from sale_items where tenant_id=$1) as sale_items,
       (select count(*)::int from gl_entries where tenant_id=$1) as gl_entries,
       (select count(*)::int from activity_logs where tenant_id=$1
          and metadata->>'event' in ('service_charge_removed','service_charge_original_posting_missing')) as service_activities`,
    [tenantId],
  )
  return counts
}

async function snapshotTenantB(openOrderId: string, saleId: string) {
  const [order] = await rows(
    `select status, sale_id, tip_amount, subtotal, total, service_amount,
       service_removed_amount, service_removal_id,
       updated_at AT TIME ZONE 'UTC' as updated_at
     from restaurant_orders where tenant_id=$1 and id=$2`,
    [tenantB.tenantId, openOrderId],
  )
  const [sale] = await rows(
    `select status, voided_at, total, service_amount
     from sales where tenant_id=$1 and id=$2`,
    [tenantB.tenantId, saleId],
  )
  const [policy] = await rows(
    `select service_charge_enabled, service_charge_rate_bps, service_charge_revision
     from tenants where id=$1`,
    [tenantB.tenantId],
  )
  return {
    order: { ...order, updated_at: (order.updated_at as Date).toISOString() },
    sale,
    policy,
    counts: await tenantCounts(tenantB.tenantId),
  }
}

async function expectNonDisclosing(
  response: Response,
  expectedStatus: number,
  expectedBody: Record<string, unknown>,
  forbiddenTokens: string[],
) {
  expect(response.status).toBe(expectedStatus)
  const raw = await response.text()
  const parsed = JSON.parse(raw) as Record<string, unknown>
  expect(parsed).toMatchObject(expectedBody)
  for (const token of forbiddenTokens) {
    expect(raw).not.toContain(token)
  }
}

describe('service charge history and cross-company scope (T071, AC-068 & AC-069)', () => {
  it('keeps a legacy KWD 10.000 invoice without service evidence at zero after enabling 10% service (AC-069)', async () => {
    await resetPolicy(tenantA.tenantId)
    const dish = await createTenantDish(tenantA, 'Legacy Historical Dish', '10.000')
    const legacySaleId = crypto.randomUUID()
    const legacyInvoiceNo = 'LEG-' + legacySaleId.slice(0, 8)

    await rows(
      `insert into sales
         (id, tenant_id, invoice_no, branch_id, warehouse_id, pos_opening_entry_id,
          subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
          status, is_return, created_by, created_at)
       values ($1,$2,$3,$4,$5,$6,'10.000','0.000','0.000','10.000','10.000','cash',
               'completed',false,$7,($8::timestamptz AT TIME ZONE 'UTC'))`,
      [
        legacySaleId, tenantA.tenantId, legacyInvoiceNo, tenantA.branchId,
        tenantA.warehouseId, tenantA.openingId, tenantA.userId, LEGACY_INSTANT,
      ],
    )
    await rows(
      `insert into sale_items
         (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       values ($1,$2,$3,$4,'1.000','10.000','10.000')`,
      [tenantA.tenantId, legacySaleId, dish.itemId, dish.itemName],
    )
    await rows(
      `insert into payments
         (tenant_id, sale_id, branch_id, pos_opening_entry_id, amount, method)
       values ($1,$2,$3,$4,'10.000','cash')`,
      [tenantA.tenantId, legacySaleId, tenantA.branchId, tenantA.openingId],
    )

    // Enable 10% after the historical invoice already exists.
    await configurePolicy(tenantA)

    // Historical read preserves NULL service evidence and merchandise-only items.
    const detailResponse = await getSaleRoute(
      getRequest('sales/' + legacySaleId),
      { params: Promise.resolve({ id: legacySaleId }) },
    )
    expect(detailResponse.status).toBe(200)
    const detail = await detailResponse.json() as SaleDetailJson
    expect(detail).toMatchObject({
      id: legacySaleId,
      invoiceNo: legacyInvoiceNo,
      subtotal: '10.000',
      total: '10.000',
      servicePolicyRevision: null,
      serviceRateBps: null,
      serviceBase: null,
      serviceAmount: null,
      serviceRemovalId: null,
      servicePostingException: null,
      servicePostingEvidenceStatus: null,
      serviceReturnPostingBasis: null,
    })
    expect(detail.items).toHaveLength(1)
    expect(detail.items[0]).toMatchObject({
      itemId: dish.itemId, itemName: dish.itemName, lineKind: null,
    })
    expect(detail.items[0].total).toMatch(/^\d+(?:\.\d{1,3})?$/)
    expect(toMinor(detail.items[0].total, CURRENCY)).toBe(BigInt(10000))

    // Print and reprint payload (GET /api/sales/[id] -> receiptDocument) keeps
    // legacy invoices at zero service without adding a service row.
    expect(detail.receipt).toMatchObject({
      currency: CURRENCY,
      business: { name: tenantA.slug },
      payments: [expect.objectContaining({ method: 'cash', amount: '10.000' })],
    })
    expect(detail.receipt?.payments).toHaveLength(1)
    for (const copy of [false, true]) {
      const { html } = receiptDocument(detail, {
        locale: 'en',
        copy,
        fallbackCurrency: CURRENCY,
        t: (key, values) => (values ? key + JSON.stringify(values) : key),
        formatting: PRINT_FMT,
      }, new Map())
      expect(html.includes('<strong>printCopy.mark</strong>')).toBe(copy)
      expect(rowText(html, 'receipt.receiptLabel')).toEqual([publicNumber(legacyInvoiceNo)])
      expect(rowText(html, 'receipt.subtotalLabel')).toEqual([PRINT_FMT.formatMoney('10.000', { symbol: false })])
      expect(rowText(html, 'receipt.totalLabel')).toEqual([PRINT_FMT.formatMoney('10.000', { symbol: true })])
      expect(html).toContain(dish.itemName)
      for (const forbidden of [
        'service.serviceCharge', 'service.serviceChargeGeneric', 'Service charge',
        '10%', '1.000', '11.000', 'servicePostingException', 'serviceRemovalId',
      ]) {
        expect(html).not.toContain(forbidden)
      }
    }

    // Commercial reports include the invoice total with zero recognized service.
    const dayRange = { fromDate: LEGACY_DAY, toDate: LEGACY_DAY, branchId: tenantA.branchId }
    const dailyResponse = await dailySalesRoute(getRequest('reports/daily-sales', dayRange))
    expect(dailyResponse.status).toBe(200)
    const dailyRows = await dailyResponse.json() as DailySalesRow[]
    expect(dailyRows).toEqual([
      expect.objectContaining({
        date: LEGACY_DAY,
        totalSales: 10,
        orderCount: 1,
        serviceGross: 0,
        serviceReversed: 0,
        serviceNet: 0,
      }),
    ])

    const summaryResponse = await salesSummaryRoute(getRequest('reports/sales-summary', dayRange))
    expect(summaryResponse.status).toBe(200)
    const summaryBody = await summaryResponse.json() as SalesSummaryJson
    expect(summaryBody.summary).toMatchObject({
      totalSales: 10,
      orderCount: 1,
      serviceGross: 0,
      serviceReversed: 0,
      serviceNet: 0,
    })

    // No missing-posting marker or inferred service activity/posting exists.
    const legacyGlResponse = await glEntriesRoute(
      getRequest('accounting/gl-entries', { voucherType: 'sale', voucherId: legacySaleId, pageSize: '20' }),
    )
    expect(legacyGlResponse.status).toBe(200)
    expect(await legacyGlResponse.json()).toEqual({
      data: [],
      pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    })

    const exceptionsResponse = await exceptionsRoute(
      getRequest('accounting/service-charge-exceptions', dayRange),
    )
    expect(exceptionsResponse.status).toBe(200)
    expect(await exceptionsResponse.json()).toMatchObject({
      data: [],
      voided: [],
      summary: {
        count: 0,
        voidedCount: 0,
        originalServiceTotal: '0.000',
        reversedServiceTotal: '0.000',
      },
    })

    expect(await rows(
      `select service_policy_revision, service_rate_bps, service_base, service_amount,
         service_removal_id, service_posting_exception, service_posting_evidence_status,
         service_return_posting_basis
       from sales where tenant_id=$1 and id=$2`,
      [tenantA.tenantId, legacySaleId],
    )).toEqual([{
      service_policy_revision: null,
      service_rate_bps: null,
      service_base: null,
      service_amount: null,
      service_removal_id: null,
      service_posting_exception: null,
      service_posting_evidence_status: null,
      service_return_posting_basis: null,
    }])
    expect(await rows(
      `select id from sale_items where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'`,
      [tenantA.tenantId, legacySaleId],
    )).toEqual([])
    expect(await rows(
      `select id from gl_entries where tenant_id=$1 and voucher_id=$2 and line_kind='service_charge'`,
      [tenantA.tenantId, legacySaleId],
    )).toEqual([])
    expect(await rows(
      `select id from activity_logs where tenant_id=$1 and entity_id=$2
         and metadata->>'event' in ('service_charge_removed','service_charge_original_posting_missing')`,
      [tenantA.tenantId, legacySaleId],
    )).toEqual([])
  }, 120000)

  it('isolates 10% restaurant A (11.000) and 15% restaurant B (11.500) with non-disclosing cross-company refusals (AC-068)', async () => {
    await resetPolicy(tenantA.tenantId)
    await resetPolicy(tenantB.tenantId)
    await configurePolicy(tenantA)
    await configurePolicy(tenantB)

    const dishA = await createTenantDish(tenantA, 'A Ten Dish', '10.000')
    const dishB = await createTenantDish(tenantB, 'B Fifteen Dish', '10.000')

    const orderA = await createChargedOrder(tenantA, dishA)
    const saleA = await settleOrder(tenantA, orderA)
    await pinSaleDay(saleA.id, SCOPE_INSTANT)

    const orderB = await createChargedOrder(tenantB, dishB)
    const saleB = await settleOrder(tenantB, orderB)
    await pinSaleDay(saleB.id, SCOPE_INSTANT)
    const openOrderB = await createChargedOrder(tenantB, dishB)

    const [goodsLineB] = await rows(
      `select id from sale_items where tenant_id=$1 and sale_id=$2 and line_kind='goods'`,
      [tenantB.tenantId, saleB.id],
    )
    expect(goodsLineB).toBeTruthy()

    // Separate persisted headers, typed service lines, and typed GL entries.
    for (const [ctx, order, sale] of [
      [tenantA, orderA, saleA],
      [tenantB, orderB, saleB],
    ] as const) {
      expect(await rows(
        `select restaurant_order_id, subtotal, total, service_policy_revision,
           service_rate_bps, service_base, service_amount
         from sales where tenant_id=$1 and id=$2`,
        [ctx.tenantId, sale.id],
      )).toEqual([{
        restaurant_order_id: order.id,
        subtotal: '10.000',
        total: ctx.expectedTotal,
        service_policy_revision: 1,
        service_rate_bps: ctx.rateBps,
        service_base: '10.000',
        service_amount: ctx.expectedService,
      }])
      expect(await rows(
        `select line_kind, item_id, total from sale_items
         where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'`,
        [ctx.tenantId, sale.id],
      )).toEqual([{ line_kind: 'service_charge', item_id: null, total: ctx.expectedService }])
      expect(await rows(
        `select account_id, line_kind, debit, credit from gl_entries
         where tenant_id=$1 and voucher_type='sale' and voucher_id=$2 and line_kind is not null
         order by line_kind`,
        [ctx.tenantId, sale.id],
      )).toEqual([
        { account_id: ctx.incomeAccountId, line_kind: 'goods', debit: '0.000', credit: '10.000' },
        { account_id: ctx.incomeAccountId, line_kind: 'service_charge', debit: '0.000', credit: ctx.expectedService },
      ])

      setActiveTenantFixture(ctx)
      const dayRange = { fromDate: SCOPE_DAY, toDate: SCOPE_DAY }
      const ownOrder = await getOrderRoute(
        getRequest('restaurant-orders/' + order.id),
        { params: Promise.resolve({ id: order.id }) },
      )
      expect(ownOrder.status).toBe(200)
      expect(await ownOrder.json()).toMatchObject({
        id: order.id, serviceAmount: ctx.expectedService, total: ctx.expectedTotal,
      })

      const ownSale = await getSaleRoute(
        getRequest('sales/' + sale.id),
        { params: Promise.resolve({ id: sale.id }) },
      )
      expect(ownSale.status).toBe(200)
      const ownSaleBody = await ownSale.json() as SaleDetailJson
      expect(ownSaleBody).toMatchObject({
        id: sale.id, serviceAmount: ctx.expectedService, total: ctx.expectedTotal,
      })
      expect(ownSaleBody.receipt).toMatchObject({
        currency: CURRENCY,
        business: { name: ctx.slug },
        payments: [expect.objectContaining({ method: 'cash', amount: ctx.expectedTotal })],
      })
      expect(ownSaleBody.receipt?.payments).toHaveLength(1)

      const ownDaily = await dailySalesRoute(getRequest('reports/daily-sales', dayRange))
      expect(ownDaily.status).toBe(200)
      expect(await ownDaily.json()).toEqual([
        expect.objectContaining({
          date: SCOPE_DAY,
          totalSales: Number(ctx.expectedTotal),
          orderCount: 1,
          serviceGross: Number(ctx.expectedService),
          serviceReversed: 0,
          serviceNet: Number(ctx.expectedService),
        }),
      ])

      const ownSummary = await salesSummaryRoute(getRequest('reports/sales-summary', dayRange))
      expect(ownSummary.status).toBe(200)
      expect((await ownSummary.json() as SalesSummaryJson).summary).toMatchObject({
        totalSales: Number(ctx.expectedTotal),
        orderCount: 1,
        serviceGross: Number(ctx.expectedService),
        serviceReversed: 0,
        serviceNet: Number(ctx.expectedService),
      })

      const ownGl = await glEntriesRoute(
        getRequest('accounting/gl-entries', { voucherType: 'sale', voucherId: sale.id, pageSize: '20' }),
      )
      expect(ownGl.status).toBe(200)
      const ownGlBody = await ownGl.json() as GlEntriesJson
      expect(ownGlBody.data.filter((entry) => entry.lineKind === 'service_charge')).toEqual([
        expect.objectContaining({
          accountId: ctx.incomeAccountId,
          lineKind: 'service_charge',
          debit: '0.000',
          credit: ctx.expectedService,
        }),
      ])
    }

    const beforeB = await snapshotTenantB(openOrderB.id, saleB.id)
    const beforeACounts = await tenantCounts(tenantA.tenantId)
    const forbiddenTokens = [saleB.invoiceNo, openOrderB.orderNo, '1.500', '11.500', 'kitchen-b', 'B Fifteen Dish']

    setActiveTenantFixture(tenantA)
    const crossCompanyProbes: Array<{
      name: string
      run: () => Promise<Response>
      status: number
      body: Record<string, unknown>
      extraForbiddenTokens?: string[]
      checkHeaders?: (headers: Headers) => void
    }> = [
      {
        name: 'read foreign order',
        run: () => getOrderRoute(
          getRequest('restaurant-orders/' + openOrderB.id),
          { params: Promise.resolve({ id: openOrderB.id }) },
        ),
        status: 404,
        body: { error: 'Restaurant order not found' },
      },
      {
        name: 'read foreign invoice',
        run: () => getSaleRoute(
          getRequest('sales/' + saleB.id),
          { params: Promise.resolve({ id: saleB.id }) },
        ),
        status: 404,
        body: { error: 'Sale not found', issue: { code: 'SALE_NOT_FOUND' } },
        extraForbiddenTokens: ['receipt', 'payments', 'business', 'profile'],
        checkHeaders: (headers: Headers) => {
          expect(headers.get('X-PosPay-Branch-Timezone')).toBeNull()
        },
      },
      {
        name: 'read foreign GL entries',
        run: () => glEntriesRoute(
          getRequest('accounting/gl-entries', { voucherType: 'sale', voucherId: saleB.id, pageSize: '20' }),
        ),
        status: 200,
        body: { data: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } },
      },
      {
        name: 'mutate foreign order',
        run: () => updateOrderRoute(
          jsonRequest('restaurant-orders/' + openOrderB.id, 'PUT', {
            expectedUpdatedAt: openOrderB.updatedAt, tipAmount: '0.500',
          }),
          { params: Promise.resolve({ id: openOrderB.id }) },
        ),
        status: 404,
        body: { reason: 'ROW_NOT_FOUND' },
      },
      {
        name: 'remove foreign service charge',
        run: () => removeServiceChargeRoute(
          jsonRequest('restaurant-orders/' + openOrderB.id + '/service-charge/remove', 'POST', {
            expectedUpdatedAt: openOrderB.updatedAt, reason: 'Cross tenant probe',
          }),
          { params: Promise.resolve({ id: openOrderB.id }) },
        ),
        status: 404,
        body: { error: 'Restaurant order not found' },
      },
      {
        name: 'settle foreign order',
        run: () => createSaleRoute(
          jsonRequest(
            'sales',
            'POST',
            settlementPayload(tenantA, openOrderB, tenantB.expectedService, tenantB.expectedTotal, tenantB.rateBps),
          ),
        ),
        status: 404,
        body: { error: 'Restaurant order not found' },
      },
      {
        name: 'void foreign invoice',
        run: () => voidSaleRoute(
          jsonRequest('sales/' + saleB.id, 'PUT', { voidReason: 'Cross tenant probe' }),
          { params: Promise.resolve({ id: saleB.id }) },
        ),
        status: 404,
        body: { error: 'Sale not found', issue: { code: 'SALE_NOT_FOUND' } },
      },
      {
        name: 'refund foreign invoice',
        run: () => createSaleRoute(
          jsonRequest('sales', 'POST', {
            warehouseId: tenantA.warehouseId,
            posOpeningEntryId: tenantA.openingId,
            isReturn: true,
            returnAgainst: saleB.id,
            refundMethod: 'cash',
            refundAmount: tenantB.expectedTotal,
            subtotal: '-' + tenantB.expectedTotal,
            total: '-' + tenantB.expectedTotal,
            cartItems: [{
              itemId: dishB.itemId,
              name: dishB.itemName,
              originalSaleItemId: String(goodsLineB.id),
              unitPrice: '10.000',
              quantity: -1,
            }],
          }),
        ),
        status: 400,
        body: { error: 'Original sale not found' },
      },
      {
        name: 'daily sales foreign branch filter',
        run: () => dailySalesRoute(
          getRequest('reports/daily-sales', {
            fromDate: SCOPE_DAY, toDate: SCOPE_DAY, branchId: tenantB.branchId,
          }),
        ),
        status: 404,
        body: { error: 'Branch not found' },
      },
      {
        name: 'sales summary foreign branch filter',
        run: () => salesSummaryRoute(
          getRequest('reports/sales-summary', {
            fromDate: SCOPE_DAY, toDate: SCOPE_DAY, branchId: tenantB.branchId,
          }),
        ),
        status: 404,
        body: { error: 'Branch not found' },
      },
      {
        name: 'exceptions report foreign branch filter',
        run: () => exceptionsRoute(
          getRequest('accounting/service-charge-exceptions', {
            fromDate: SCOPE_DAY, toDate: SCOPE_DAY, branchId: tenantB.branchId,
          }),
        ),
        status: 404,
        body: { error: 'Branch not found' },
      },
    ]

    for (const probe of crossCompanyProbes) {
      const response = await probe.run()
      probe.checkHeaders?.(response.headers)
      await expectNonDisclosing(
        response,
        probe.status,
        probe.body,
        probe.extraForbiddenTokens ? [...forbiddenTokens, ...probe.extraForbiddenTokens] : forbiddenTokens,
      )
    }

    // Tenant B records and Tenant A counts stay completely unchanged.
    expect(await snapshotTenantB(openOrderB.id, saleB.id)).toEqual(beforeB)
    expect(await tenantCounts(tenantA.tenantId)).toEqual(beforeACounts)
  }, 120000)
})
