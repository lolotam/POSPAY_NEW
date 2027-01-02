/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  asAppUser,
  captureTenantSnapshot,
  createUomTenant,
  expectUnchanged,
  seedReferenceFixture,
  setStock,
  tableCount,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import { eq } from 'drizzle-orm'
import { withTenant } from '@/lib/db/tenant-context'
import { accountingSettings, chartOfAccounts, costCenters, fiscalYears, taxTemplateItems, taxTemplates } from '@/lib/db/schema'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(async () => mockSession), resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id) }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
// Post-commit activity runs separately from the sale on a real connection pool.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { POST as createSalesOrderRoute } from '@/app/api/sales-orders/route'
import { PUT as updateSalesOrderRoute } from '@/app/api/sales-orders/[id]/route'
import { POST as createSalesOrderInvoiceRoute } from '@/app/api/sales-orders/[id]/create-invoice/route'
import { PUT as voidSaleRoute } from '@/app/api/sales/[id]/route'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { computeReturnAmount } from '@/lib/sales/return-amount'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

jest.setTimeout(300000)

const SNAPSHOT_TABLES = [
  'sales_orders',
  'sales_order_items',
  'sales',
  'sale_items',
  'payments',
  'warehouse_stock',
  'stock_movements',
  'gl_entries',
] as const

interface StockRow {
  current: string
  reserved: string
}

interface OrderLineCounterRow {
  id: string
  fulfilled_quantity: string
  fulfilled_base_quantity: string | null
}

interface SaleHeaderRow {
  id: string
  invoice_no: string
  status: string
  subtotal: string
  discount_amount: string
  tax_amount: string
  total: string
}

interface GlSummaryRow {
  debit: string
  credit: string
  count: number
}

interface GlEntryRow {
  id: string
  account_id: string
  posting_date: string
  debit: string
  credit: string
  party_type: string | null
  party_id: string | null
}

interface LedgerAccounts {
  cash: string
  bank: string
  receivable: string
  income: string
  advanceReceived: string
  cogs: string
  stock: string
  tax: string
}

interface SeedLedgerOptions {
  autoPostSales?: boolean
  defaultCashAccountId?: boolean
  defaultReceivableAccountId?: boolean
  defaultCOGSAccountId?: boolean
  defaultTaxAccountId?: boolean
  defaultTaxTemplateId?: string | null
}

function requireResponse<T extends { status: number; json(): Promise<unknown> }>(response: T | undefined, label: string): T {
  if (response === undefined) {
    throw new Error(`${label} returned undefined response`)
  }
  return response
}

function requireCartonMappingId(fixture: ReferenceFixture, label: string): string {
  if (!fixture.cartonMappingId) {
    throw new Error(`Missing cartonMappingId for ${label}`)
  }
  return fixture.cartonMappingId
}

function requireSaleId(body: { sale?: { id?: unknown } | null }): string {
  if (typeof body.sale?.id !== 'string' || body.sale.id.length === 0) {
    throw new Error('Expected invoice response to return sale.id')
  }
  return body.sale.id
}

function makeSession(tenant: UomTenantFixture): CompanySession {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.slug + '-owner@example.test',
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
  }
}

function jsonRequest(url: string, method: 'POST' | 'PUT', body: unknown): NextRequest {
  return new NextRequest(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

function hasUsableError(body: { error?: unknown }): boolean {
  return typeof body.error === 'string' && body.error.trim().length > 0
}

function sortedIds(ids: readonly string[]): string[] {
  return [...ids].sort()
}

async function createSalesOrder(...args: Parameters<typeof createSalesOrderRoute>) {
  return requireResponse(await createSalesOrderRoute(...args), 'createSalesOrder')
}

async function updateSalesOrder(...args: Parameters<typeof updateSalesOrderRoute>) {
  return requireResponse(await updateSalesOrderRoute(...args), 'updateSalesOrder')
}

async function createSalesOrderInvoice(...args: Parameters<typeof createSalesOrderInvoiceRoute>) {
  return requireResponse(await createSalesOrderInvoiceRoute(...args), 'createSalesOrderInvoice')
}

async function voidSale(...args: Parameters<typeof voidSaleRoute>) {
  return requireResponse(await voidSaleRoute(...args), 'voidSale')
}

async function seedLedger(tenant: UomTenantFixture, options: SeedLedgerOptions = {}): Promise<LedgerAccounts> {
  const autoPostSales = options.autoPostSales ?? true
  const includeCash = options.defaultCashAccountId ?? true
  const includeReceivable = options.defaultReceivableAccountId ?? true
  const includeCOGS = options.defaultCOGSAccountId ?? true
  const includeTax = options.defaultTaxAccountId ?? true
  const defaultTaxTemplateId = options.defaultTaxTemplateId ?? null

  const accounts: LedgerAccounts = {
    cash: randomUUID(),
    bank: randomUUID(),
    receivable: randomUUID(),
    income: randomUUID(),
    advanceReceived: randomUUID(),
    cogs: randomUUID(),
    stock: randomUUID(),
    tax: randomUUID(),
  }

  await withTenant(makeSession(tenant), async (tx) => {
    const fiscalYearId = randomUUID()
    await tx.insert(fiscalYears).values({
      id: fiscalYearId,
      tenantId: tenant.tenantId,
      name: 'FY 2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await tx.insert(chartOfAccounts).values([
      { id: accounts.cash, tenantId: tenant.tenantId, currency: 'KWD', name: 'Cash', accountNumber: '1010', rootType: 'asset', accountType: 'cash' },
      { id: accounts.bank, tenantId: tenant.tenantId, currency: 'KWD', name: 'Bank', accountNumber: '1020', rootType: 'asset', accountType: 'bank' },
      { id: accounts.receivable, tenantId: tenant.tenantId, currency: 'KWD', name: 'Receivable', accountNumber: '1200', rootType: 'asset', accountType: 'receivable' },
      { id: accounts.income, tenantId: tenant.tenantId, currency: 'KWD', name: 'Income', accountNumber: '4010', rootType: 'income', accountType: 'income_account' },
      { id: accounts.advanceReceived, tenantId: tenant.tenantId, currency: 'KWD', name: 'AdvanceReceived', accountNumber: '2100', rootType: 'liability', accountType: 'current_liability' },
      { id: accounts.cogs, tenantId: tenant.tenantId, currency: 'KWD', name: 'COGS', accountNumber: '5010', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { id: accounts.stock, tenantId: tenant.tenantId, currency: 'KWD', name: 'Stock', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      { id: accounts.tax, tenantId: tenant.tenantId, currency: 'KWD', name: 'Tax', accountNumber: '2200', rootType: 'liability', accountType: 'tax' },
    ])
    await tx.insert(accountingSettings).values({
      tenantId: tenant.tenantId,
      defaultCashAccountId: includeCash ? accounts.cash : null,
      defaultBankAccountId: accounts.bank,
      defaultReceivableAccountId: includeReceivable ? accounts.receivable : null,
      defaultIncomeAccountId: accounts.income,
      defaultAdvanceReceivedAccountId: accounts.advanceReceived,
      defaultTaxAccountId: includeTax ? accounts.tax : null,
      defaultCOGSAccountId: includeCOGS ? accounts.cogs : null,
      defaultStockAccountId: accounts.stock,
      defaultTaxTemplateId,
      currentFiscalYearId: fiscalYearId,
      autoPostSales,
      autoPostPurchases: true,
    })
  })

  return accounts
}

// Contract suite for Wave-2 Slice 2D (PM70 / 035 T047 / 018 US5 FR-047 AC-3):
// sales-order invoicing posts balanced GL entries atomically with stock and
// fulfilment updates, voids reverse them cleanly, and replays stay idempotent.
describe('sales order invoice GL posting and void reversal (PM70 / T047)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let caseSeq = 0

  async function stockOf(tenant: UomTenantFixture, itemId: string): Promise<StockRow> {
    const res = await pg.query<StockRow>(
      'SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [tenant.tenantId, tenant.warehouseId, itemId],
    )
    return res.rows[0]
  }

  async function itemCostOf(tenantId: string, itemId: string): Promise<string> {
    const res = await pg.query<{ cost_price: string }>(
      'SELECT cost_price::text AS cost_price FROM items WHERE tenant_id = $1 AND id = $2',
      [tenantId, itemId],
    )
    return res.rows[0].cost_price
  }

  async function orderStatusOf(tenantId: string, orderId: string): Promise<string | undefined> {
    const res = await pg.query<{ status: string }>(
      'SELECT status FROM sales_orders WHERE tenant_id = $1 AND id = $2',
      [tenantId, orderId],
    )
    return res.rows[0]?.status
  }

  async function orderLinesOf(tenantId: string, orderId: string): Promise<OrderLineCounterRow[]> {
    const res = await pg.query<OrderLineCounterRow>(
      `SELECT id, fulfilled_quantity::text AS fulfilled_quantity,
              fulfilled_base_quantity::text AS fulfilled_base_quantity
       FROM sales_order_items
       WHERE tenant_id = $1 AND sales_order_id = $2
       ORDER BY id ASC`,
      [tenantId, orderId],
    )
    return res.rows
  }

  async function saleOf(tenantId: string, saleId: string): Promise<SaleHeaderRow> {
    const res = await pg.query<SaleHeaderRow>(
      `SELECT id, invoice_no, status,
              subtotal::text AS subtotal,
              discount_amount::text AS discount_amount,
              tax_amount::text AS tax_amount,
              total::text AS total
       FROM sales
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, saleId],
    )
    return res.rows[0]
  }

  async function movementLabelsOfSale(tenantId: string, saleId: string): Promise<string[]> {
    const res = await pg.query<{ type: string; quantity: string }>(
      `SELECT type, quantity::text AS quantity
       FROM stock_movements
       WHERE tenant_id = $1 AND reference_id = $2`,
      [tenantId, saleId],
    )
    return res.rows.map((row) => `${row.type}:${row.quantity}`).sort()
  }

  async function invCounterOf(tenantId: string): Promise<string | null> {
    const res = await pg.query<{ last_value: string }>(
      "SELECT last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 AND series = 'INV'",
      [tenantId],
    )
    return res.rows[0]?.last_value ?? null
  }

  async function seedInvCounter(tenantId: string, value: number): Promise<void> {
    await pg.query(
      `INSERT INTO document_counters (tenant_id, series, last_value)
       VALUES ($1, 'INV', $2)
       ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = $2`,
      [tenantId, value],
    )
  }

  async function saleItemLineCogsOf(tenantId: string, saleId: string): Promise<Array<string | null>> {
    const res = await pg.query<{ line_cogs: string | null }>(
      'SELECT line_cogs::text AS line_cogs FROM sale_items WHERE tenant_id = $1 AND sale_id = $2 ORDER BY id ASC',
      [tenantId, saleId],
    )
    return res.rows.map((row) => row.line_cogs)
  }

  async function glSummaryForAccount(tenantId: string, accountId: string, voucherId?: string): Promise<GlSummaryRow> {
    const params = voucherId ? [tenantId, accountId, voucherId] : [tenantId, accountId]
    const voucherFilter = voucherId ? " AND voucher_type = 'sale' AND voucher_id = $3" : ''
    const res = await pg.query<GlSummaryRow>(
      `SELECT COALESCE(SUM(debit), 0)::numeric(14,3)::text AS debit,
              COALESCE(SUM(credit), 0)::numeric(14,3)::text AS credit,
              count(*)::int AS count
       FROM gl_entries
       WHERE tenant_id = $1 AND account_id = $2${voucherFilter}`,
      params,
    )
    return res.rows[0]
  }

  async function glSummaryForVoucher(tenantId: string, voucherId: string): Promise<GlSummaryRow> {
    const res = await pg.query<GlSummaryRow>(
      `SELECT COALESCE(SUM(debit), 0)::numeric(14,3)::text AS debit,
              COALESCE(SUM(credit), 0)::numeric(14,3)::text AS credit,
              count(*)::int AS count
       FROM gl_entries
       WHERE tenant_id = $1 AND voucher_type = 'sale' AND voucher_id = $2`,
      [tenantId, voucherId],
    )
    return res.rows[0]
  }

  async function glEntriesForVoucher(tenantId: string, voucherId: string): Promise<GlEntryRow[]> {
    const res = await pg.query<GlEntryRow>(
      `SELECT id, account_id, posting_date::text AS posting_date,
              debit::text AS debit, credit::text AS credit,
              party_type, party_id
       FROM gl_entries
       WHERE tenant_id = $1 AND voucher_type = 'sale' AND voucher_id = $2
       ORDER BY id ASC`,
      [tenantId, voucherId],
    )
    return res.rows
  }

  async function visibleIdsInB(
    table: 'sales_orders' | 'sales' | 'gl_entries',
    column: 'id' | 'voucher_id',
    recordId: string,
  ): Promise<Array<{ id: string }>> {
    return asAppUser(pg, b.tenantId, async () =>
      (await pg.query<{ id: string }>(`SELECT id FROM ${table} WHERE ${column} = $1`, [recordId])).rows,
    )
  }

  async function createAndConfirmOrder(
    tenant: UomTenantFixture,
    items: Array<Record<string, unknown>>,
  ): Promise<string> {
    mockSession = makeSession(tenant)
    const createRes = await createSalesOrder(jsonRequest('http://localhost/api/sales-orders', 'POST', {
      customerId: tenant.customerId,
      warehouseId: tenant.warehouseId,
      uomContractVersion: 1,
      items,
    }))
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as { id?: unknown }
    expect(typeof created.id).toBe('string')
    const orderId = created.id as string

    mockSession = makeSession(tenant)
    const confirmRes = await updateSalesOrder(
      jsonRequest(`http://localhost/api/sales-orders/${orderId}`, 'PUT', { status: 'confirmed' }),
      { params: Promise.resolve({ id: orderId }) },
    )
    expect(confirmRes.status).toBe(200)
    return orderId
  }

  async function invoiceOrder(orderId: string, body: Record<string, unknown>) {
    mockSession = makeSession(a)
    return createSalesOrderInvoice(
      jsonRequest(`http://localhost/api/sales-orders/${orderId}/create-invoice`, 'POST', body),
      { params: Promise.resolve({ id: orderId }) },
    )
  }

  async function voidInvoice(saleId: string, voidReason: string) {
    mockSession = makeSession(a)
    return voidSale(
      jsonRequest(`http://localhost/api/sales/${saleId}`, 'PUT', { voidReason }),
      { params: Promise.resolve({ id: saleId }) },
    )
  }

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)
  })

  beforeEach(async () => {
    caseSeq += 1
    mockSession = null
    a = await createUomTenant(pg, 'uom-so-gl-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-so-gl-b-' + caseSeq)
    wA = await seedReferenceFixture(pg, a, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '96.000', '0.000')
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('Case 1 (PM70 core): posts balanced 4-line sale voucher on partial carton invoice, reverses on void, and rejects repeat void', async () => {
    const accounts = await seedLedger(a)
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    expect(await itemCostOf(a.tenantId, wA.itemId)).toBe('0.250')

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton', quantity: 3, unitPrice: 8.4, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)
    expect(await stockOf(a, wA.itemId)).toEqual({ current: '96.000', reserved: '72.000' })
    expect(await tableCount(pg, 'gl_entries', a.tenantId)).toBe(0)

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const invoiceBody = (await invoiceRes.json()) as { sale?: { id?: unknown; total?: unknown } | null }
    const saleId = requireSaleId(invoiceBody)
    const saleBeforeVoid = await saleOf(a.tenantId, saleId)
    const [lineBeforeVoid] = await orderLinesOf(a.tenantId, orderId)
    const entriesBeforeVoid = await glEntriesForVoucher(a.tenantId, saleId)
    const receivableRowsBeforeVoid = entriesBeforeVoid.filter((row) => row.account_id === accounts.receivable)

    expect({
      saleTotal: saleBeforeVoid.total,
      stockBeforeVoid: await stockOf(a, wA.itemId),
      fulfilledBeforeVoid: {
        fulfilled_quantity: lineBeforeVoid.fulfilled_quantity,
        fulfilled_base_quantity: lineBeforeVoid.fulfilled_base_quantity,
      },
      movementsBeforeVoid: await movementLabelsOfSale(a.tenantId, saleId),
      receivableBeforeVoid: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      receivableParty: {
        party_type: receivableRowsBeforeVoid[0]?.party_type ?? null,
        party_id: receivableRowsBeforeVoid[0]?.party_id ?? null,
      },
      revenueBeforeVoid: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      cogsBeforeVoid: await glSummaryForAccount(a.tenantId, accounts.cogs, saleId),
      stockGlBeforeVoid: await glSummaryForAccount(a.tenantId, accounts.stock, saleId),
      voucherBeforeVoid: await glSummaryForVoucher(a.tenantId, saleId),
    }).toEqual({
      saleTotal: '8.400',
      stockBeforeVoid: { current: '72.000', reserved: '48.000' },
      fulfilledBeforeVoid: {
        fulfilled_quantity: '1.000',
        fulfilled_base_quantity: '24.000',
      },
      movementsBeforeVoid: ['out:24.000'],
      receivableBeforeVoid: { debit: '8.400', credit: '0.000', count: 1 },
      receivableParty: {
        party_type: 'customer',
        party_id: a.customerId,
      },
      revenueBeforeVoid: { debit: '0.000', credit: '8.400', count: 1 },
      cogsBeforeVoid: { debit: '6.000', credit: '0.000', count: 1 },
      stockGlBeforeVoid: { debit: '0.000', credit: '6.000', count: 1 },
      voucherBeforeVoid: { debit: '14.400', credit: '14.400', count: 4 },
    })

    const voidRes = await voidInvoice(saleId, 'PM70 test void')
    const [lineAfterVoid] = await orderLinesOf(a.tenantId, orderId)

    expect({
      voidStatus: voidRes.status,
      stockAfterVoid: await stockOf(a, wA.itemId),
      fulfilledAfterVoid: {
        fulfilled_quantity: lineAfterVoid.fulfilled_quantity,
        fulfilled_base_quantity: lineAfterVoid.fulfilled_base_quantity,
      },
      orderStatusAfterVoid: await orderStatusOf(a.tenantId, orderId),
      saleStatusAfterVoid: (await saleOf(a.tenantId, saleId)).status,
      movementsAfterVoid: await movementLabelsOfSale(a.tenantId, saleId),
      receivableAfterVoid: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      revenueAfterVoid: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      cogsAfterVoid: await glSummaryForAccount(a.tenantId, accounts.cogs, saleId),
      stockGlAfterVoid: await glSummaryForAccount(a.tenantId, accounts.stock, saleId),
      voucherCountAfterVoid: (await glSummaryForVoucher(a.tenantId, saleId)).count,
    }).toEqual({
      voidStatus: 200,
      stockAfterVoid: { current: '96.000', reserved: '72.000' },
      fulfilledAfterVoid: {
        fulfilled_quantity: '0.000',
        fulfilled_base_quantity: '0.000',
      },
      orderStatusAfterVoid: 'confirmed',
      saleStatusAfterVoid: 'void',
      movementsAfterVoid: ['in:24.000', 'out:24.000'],
      receivableAfterVoid: { debit: '8.400', credit: '8.400', count: 2 },
      revenueAfterVoid: { debit: '8.400', credit: '8.400', count: 2 },
      cogsAfterVoid: { debit: '6.000', credit: '6.000', count: 2 },
      stockGlAfterVoid: { debit: '6.000', credit: '6.000', count: 2 },
      voucherCountAfterVoid: 8,
    })

    const afterFirstVoidA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const repeatVoidRes = await voidInvoice(saleId, 'PM70 repeated void')
    const repeatVoidBody = (await repeatVoidRes.json()) as { error?: unknown }
    expect(repeatVoidRes.status).toBe(400)
    expect(hasUsableError(repeatVoidBody)).toBe(true)
    await expectUnchanged(pg, a.tenantId, afterFirstVoidA)

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 2: skips GL posting on invoice and void when autoPostSales is false while preserving stock and order restoration', async () => {
    await seedLedger(a, { autoPostSales: false })
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton', quantity: 3, unitPrice: 8.4, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown } | null })
    expect((await saleOf(a.tenantId, saleId)).total).toBe('8.400')
    expect(await tableCount(pg, 'gl_entries', a.tenantId)).toBe(0)

    const voidRes = await voidInvoice(saleId, 'Auto-post disabled void')
    expect({
      voidStatus: voidRes.status,
      glCountAfterVoid: await tableCount(pg, 'gl_entries', a.tenantId),
      stockAfterVoid: await stockOf(a, wA.itemId),
      orderStatusAfterVoid: await orderStatusOf(a.tenantId, orderId),
      saleStatusAfterVoid: (await saleOf(a.tenantId, saleId)).status,
    }).toEqual({
      voidStatus: 200,
      glCountAfterVoid: 0,
      stockAfterVoid: { current: '96.000', reserved: '72.000' },
      orderStatusAfterVoid: 'confirmed',
      saleStatusAfterVoid: 'void',
    })

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 3: posts credit sales-order invoice and void reversal when defaultCashAccountId is null', async () => {
    const accounts = await seedLedger(a, { defaultCashAccountId: false })
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton', quantity: 3, unitPrice: 8.4, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown } | null })

    expect(await glSummaryForAccount(a.tenantId, accounts.receivable, saleId)).toEqual({
      debit: '8.400',
      credit: '0.000',
      count: 1,
    })

    const voidRes = await voidInvoice(saleId, 'No-cash credit invoice void')
    expect({
      voidStatus: voidRes.status,
      receivableAfterVoid: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      voucherCountAfterVoid: (await glSummaryForVoucher(a.tenantId, saleId)).count,
    }).toEqual({
      voidStatus: 200,
      receivableAfterVoid: { debit: '8.400', credit: '8.400', count: 2 },
      voucherCountAfterVoid: 8,
    })

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 4: rolls back invoice, line, stock, movement, order status and GL atomically with 400 GL_ACCOUNTS_MISSING when receivable account is missing', async () => {
    await seedLedger(a, { defaultReceivableAccountId: false })
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton', quantity: 3, unitPrice: 8.4, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)
    const afterConfirmA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    await seedInvCounter(a.tenantId, 41)
    const invCounterBefore = await invCounterOf(a.tenantId)
    expect(invCounterBefore).toBe('41')
    jest.mocked(logAndBroadcast).mockClear()

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    const invoiceBody = (await invoiceRes.json()) as { code?: unknown; error?: unknown }

    expect({
      status: invoiceRes.status,
      code: invoiceBody.code,
      usableError: hasUsableError(invoiceBody),
    }).toEqual({
      status: 400,
      code: 'GL_ACCOUNTS_MISSING',
      usableError: true,
    })

    await expectUnchanged(pg, a.tenantId, afterConfirmA)
    expect(await invCounterOf(a.tenantId)).toBe('41')
    expect(jest.mocked(logAndBroadcast).mock.calls).toEqual([])
    expect(await visibleIdsInB('sales_orders', 'id', orderId)).toEqual([])
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 5: guarantees idempotent at-most-one original GL posting before and after void when postSaleToGL is replayed', async () => {
    const accounts = await seedLedger(a)
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton', quantity: 3, unitPrice: 8.4, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown } | null })
    const saleRow = await saleOf(a.tenantId, saleId)
    const originalEntries = await glEntriesForVoucher(a.tenantId, saleId)
    const originalEntryIds = sortedIds(originalEntries.map((row) => row.id))
    expect(originalEntryIds).toHaveLength(4)

    const replayPayload = {
      saleId,
      invoiceNumber: saleRow.invoice_no,
      saleDate: originalEntries[0].posting_date,
      subtotal: saleRow.subtotal,
      tax: saleRow.tax_amount,
      discount: saleRow.discount_amount,
      total: saleRow.total,
      amountPaid: '0',
      creditAmount: '0',
      costOfGoodsSold: '6.000',
      paymentMethod: 'credit',
      customerId: a.customerId,
    }

    const replayBeforeVoid = await withTenant(makeSession(a), async (tx) =>
      postSaleToGL(tx, a.tenantId, replayPayload),
    )
    expect({
      replayIds: replayBeforeVoid ? sortedIds(replayBeforeVoid) : null,
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      totalGlRows: await tableCount(pg, 'gl_entries', a.tenantId),
    }).toEqual({
      replayIds: originalEntryIds,
      receivable: { debit: '8.400', credit: '0.000', count: 1 },
      totalGlRows: 4,
    })

    const voidRes = await voidInvoice(saleId, 'Idempotency check void')
    expect(voidRes.status).toBe(200)

    const replayAfterVoid = await withTenant(makeSession(a), async (tx) =>
      postSaleToGL(tx, a.tenantId, replayPayload),
    )
    expect({
      replayIds: replayAfterVoid ? sortedIds(replayAfterVoid) : null,
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      totalGlRows: await tableCount(pg, 'gl_entries', a.tenantId),
    }).toEqual({
      replayIds: originalEntryIds,
      receivable: { debit: '8.400', credit: '8.400', count: 2 },
      totalGlRows: 8,
    })

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 6: posts balanced 5-line voucher for discount + tax sales-order invoice and reverses all 5 accounts on void', async () => {
    const accounts = await seedLedger(a)
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const orderId = await createAndConfirmOrder(a, [
      {
        itemId: wA.itemId,
        itemName: 'Fixture W Carton Discount Tax',
        quantity: 1,
        unitPrice: 8.4,
        discount: 1,
        taxAmount: 0.5,
        itemUnitId: wCartonId,
        unitVersion: 1,
      },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown } | null })
    const saleBeforeVoid = await saleOf(a.tenantId, saleId)

    expect({
      saleAmounts: {
        subtotal: saleBeforeVoid.subtotal,
        discount_amount: saleBeforeVoid.discount_amount,
        tax_amount: saleBeforeVoid.tax_amount,
        total: saleBeforeVoid.total,
      },
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      tax: await glSummaryForAccount(a.tenantId, accounts.tax, saleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, saleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, saleId),
      voucher: await glSummaryForVoucher(a.tenantId, saleId),
    }).toEqual({
      saleAmounts: {
        subtotal: '8.400',
        discount_amount: '1.000',
        tax_amount: '0.500',
        total: '7.900',
      },
      receivable: { debit: '7.900', credit: '0.000', count: 1 },
      revenue: { debit: '0.000', credit: '7.400', count: 1 },
      tax: { debit: '0.000', credit: '0.500', count: 1 },
      cogs: { debit: '6.000', credit: '0.000', count: 1 },
      stock: { debit: '0.000', credit: '6.000', count: 1 },
      voucher: { debit: '13.900', credit: '13.900', count: 5 },
    })

    const voidRes = await voidInvoice(saleId, 'Discount and tax void')
    expect({
      voidStatus: voidRes.status,
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      tax: await glSummaryForAccount(a.tenantId, accounts.tax, saleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, saleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, saleId),
      voucherCount: (await glSummaryForVoucher(a.tenantId, saleId)).count,
    }).toEqual({
      voidStatus: 200,
      receivable: { debit: '7.900', credit: '7.900', count: 2 },
      revenue: { debit: '7.400', credit: '7.400', count: 2 },
      tax: { debit: '0.500', credit: '0.500', count: 2 },
      cogs: { debit: '6.000', credit: '6.000', count: 2 },
      stock: { debit: '6.000', credit: '6.000', count: 2 },
      voucherCount: 10,
    })

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 7: enforces strictAccounts on tracked COGS and taxed invoices with atomic rollback and zero broadcasts', async () => {
    const accounts = await seedLedger(a, { defaultCOGSAccountId: false })
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    // (a) Missing defaultCOGSAccountId on a tracked 1-carton invoice
    const cogsOrderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton Missing COGS', quantity: 1, unitPrice: 8.4, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [cogsOrderLine] = await orderLinesOf(a.tenantId, cogsOrderId)
    const afterConfirmCogsA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    await seedInvCounter(a.tenantId, 41)
    const invCounterBeforeCogs = await invCounterOf(a.tenantId)
    expect(invCounterBeforeCogs).toBe('41')
    jest.mocked(logAndBroadcast).mockClear()

    const cogsRes = await invoiceOrder(cogsOrderId, {
      fulfilledQuantities: { [cogsOrderLine.id]: 1 },
    })
    const cogsBody = (await cogsRes.json()) as { code?: unknown; error?: unknown }

    expect({
      status: cogsRes.status,
      code: cogsBody.code,
      usableError: hasUsableError(cogsBody),
    }).toEqual({
      status: 400,
      code: 'GL_ACCOUNTS_MISSING',
      usableError: true,
    })
    await expectUnchanged(pg, a.tenantId, afterConfirmCogsA)
    expect(await invCounterOf(a.tenantId)).toBe('41')
    expect(jest.mocked(logAndBroadcast).mock.calls).toEqual([])
    expect(await visibleIdsInB('sales_orders', 'id', cogsOrderId)).toEqual([])
    await expectUnchanged(pg, b.tenantId, beforeB)

    // (b) Restore defaultCOGSAccountId and clear defaultTaxAccountId on a taxed invoice
    const updatedSettings = await withTenant(makeSession(a), async (tx) =>
      tx.update(accountingSettings)
        .set({
          defaultCOGSAccountId: accounts.cogs,
          defaultTaxAccountId: null,
        })
        .where(eq(accountingSettings.tenantId, a.tenantId))
        .returning({ cogs: accountingSettings.defaultCOGSAccountId, tax: accountingSettings.defaultTaxAccountId }),
    )
    expect(updatedSettings).toEqual([{ cogs: accounts.cogs, tax: null }])

    const taxOrderId = await createAndConfirmOrder(a, [
      {
        itemId: wA.itemId,
        itemName: 'Fixture W Carton Missing Tax Account',
        quantity: 1,
        unitPrice: 8.4,
        taxAmount: 0.5,
        itemUnitId: wCartonId,
        unitVersion: 1,
      },
    ])
    const [taxOrderLine] = await orderLinesOf(a.tenantId, taxOrderId)
    const afterConfirmTaxA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    await seedInvCounter(a.tenantId, 41)
    const invCounterBeforeTax = await invCounterOf(a.tenantId)
    expect(invCounterBeforeTax).toBe('41')
    jest.mocked(logAndBroadcast).mockClear()

    const taxRes = await invoiceOrder(taxOrderId, {
      fulfilledQuantities: { [taxOrderLine.id]: 1 },
    })
    const taxBody = (await taxRes.json()) as { code?: unknown; error?: unknown }

    expect({
      status: taxRes.status,
      code: taxBody.code,
      usableError: hasUsableError(taxBody),
    }).toEqual({
      status: 400,
      code: 'GL_ACCOUNTS_MISSING',
      usableError: true,
    })
    expect(String(taxBody.error)).toMatch(/tax account/i)
    await expectUnchanged(pg, a.tenantId, afterConfirmTaxA)
    expect(await invCounterOf(a.tenantId)).toBe('41')
    expect(jest.mocked(logAndBroadcast).mock.calls).toEqual([])
    expect(await visibleIdsInB('sales_orders', 'id', taxOrderId)).toEqual([])
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 8: rejects cross-tenant costCenterId with 400, atomic rollback, intact INV counter, and zero broadcasts', async () => {
    await seedLedger(a)
    await seedLedger(b)
    const bCostCenterId = randomUUID()
    await withTenant(makeSession(b), async (tx) => {
      await tx.insert(costCenters).values({
        id: bCostCenterId,
        tenantId: b.tenantId,
        name: 'Tenant B Cost Center',
        isGroup: false,
        isActive: true,
      })
    })
    const wCartonId = requireCartonMappingId(wA, 'W')

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton Cross-Tenant CC', quantity: 1, unitPrice: 8.4, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)
    const afterConfirmA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    await seedInvCounter(a.tenantId, 41)
    const invCounterBefore = await invCounterOf(a.tenantId)
    expect(invCounterBefore).toBe('41')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    jest.mocked(logAndBroadcast).mockClear()

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
      costCenterId: bCostCenterId,
    })
    const invoiceBody = (await invoiceRes.json()) as { code?: unknown; error?: unknown }

    expect({
      status: invoiceRes.status,
      code: invoiceBody.code,
      usableError: hasUsableError(invoiceBody),
    }).toEqual({
      status: 400,
      code: 'INVALID_COST_CENTER',
      usableError: true,
    })
    await expectUnchanged(pg, a.tenantId, afterConfirmA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(await invCounterOf(a.tenantId)).toBe('41')
    expect(jest.mocked(logAndBroadcast).mock.calls).toEqual([])
    expect(await visibleIdsInB('sales_orders', 'id', orderId)).toEqual([])
  })

  it('Case 9: posts balanced 5-line voucher for 10% inclusive default sales tax template and reverses all 5 accounts on void', async () => {
    const templateId = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplates).values({
        id: templateId,
        tenantId: a.tenantId,
        name: 'VAT 10% Inclusive',
        isActive: true,
      })
    })
    const accounts = await seedLedger(a, { defaultTaxTemplateId: templateId })
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplateItems).values({
        id: randomUUID(),
        tenantId: a.tenantId,
        taxTemplateId: templateId,
        taxName: 'VAT',
        rate: '10',
        accountId: accounts.tax,
        includedInPrice: true,
      })
    })
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton VAT Inclusive', quantity: 1, unitPrice: 11, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown } | null })
    const saleBeforeVoid = await saleOf(a.tenantId, saleId)
    const saleLines = (await pg.query<{ tax_amount: string; total: string }>(
      'SELECT tax_amount::text AS tax_amount, total::text AS total FROM sale_items WHERE tenant_id = $1 AND sale_id = $2 ORDER BY id ASC',
      [a.tenantId, saleId],
    )).rows
    expect(saleLines).toEqual([{ tax_amount: '1.000', total: '11.000' }])

    expect({
      saleAmounts: {
        subtotal: saleBeforeVoid.subtotal,
        tax_amount: saleBeforeVoid.tax_amount,
        total: saleBeforeVoid.total,
      },
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      tax: await glSummaryForAccount(a.tenantId, accounts.tax, saleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, saleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, saleId),
      voucher: await glSummaryForVoucher(a.tenantId, saleId),
    }).toEqual({
      saleAmounts: {
        subtotal: '11.000',
        tax_amount: '1.000',
        total: '11.000',
      },
      receivable: { debit: '11.000', credit: '0.000', count: 1 },
      revenue: { debit: '0.000', credit: '10.000', count: 1 },
      tax: { debit: '0.000', credit: '1.000', count: 1 },
      cogs: { debit: '6.000', credit: '0.000', count: 1 },
      stock: { debit: '0.000', credit: '6.000', count: 1 },
      voucher: { debit: '17.000', credit: '17.000', count: 5 },
    })

    const voidRes = await voidInvoice(saleId, 'VAT 10% inclusive void')
    expect({
      voidStatus: voidRes.status,
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      tax: await glSummaryForAccount(a.tenantId, accounts.tax, saleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, saleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, saleId),
      voucherCount: (await glSummaryForVoucher(a.tenantId, saleId)).count,
    }).toEqual({
      voidStatus: 200,
      receivable: { debit: '11.000', credit: '11.000', count: 2 },
      revenue: { debit: '10.000', credit: '10.000', count: 2 },
      tax: { debit: '1.000', credit: '1.000', count: 2 },
      cogs: { debit: '6.000', credit: '6.000', count: 2 },
      stock: { debit: '6.000', credit: '6.000', count: 2 },
      voucherCount: 10,
    })

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 10: posts balanced 2-line AR/Revenue voucher without stock movements or COGS GL entries for non-stock catalogue item', async () => {
    const accounts = await seedLedger(a)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const nonStockItemRes = await pg.query<{ id: string }>(
      `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock,
          requires_whole_quantity, track_serial_numbers, is_weighable, is_active)
       VALUES ($1, 'Non-Stock Service Item', $2, 'pcs', '5.000', '2.000', false, false, false, false, true)
       RETURNING id`,
      [a.tenantId, `NON-STOCK-${caseSeq}`],
    )
    const nonStockItemId = nonStockItemRes.rows[0].id
    const baseMappingRes = await pg.query<{ id: string }>(
      `SELECT id FROM item_units
       WHERE tenant_id = $1 AND item_id = $2 AND is_base = true AND is_active = true
       LIMIT 1`,
      [a.tenantId, nonStockItemId],
    )
    const nonStockBaseMappingId = baseMappingRes.rows[0]?.id
    if (!nonStockBaseMappingId) {
      throw new Error('Expected active base item_units row for non-stock item')
    }

    const orderId = await createAndConfirmOrder(a, [
      { itemId: nonStockItemId, itemName: 'Non-Stock Service Item', quantity: 1, unitPrice: 5, itemUnitId: nonStockBaseMappingId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown } | null })

    expect({
      lineCogs: await saleItemLineCogsOf(a.tenantId, saleId),
      movements: await movementLabelsOfSale(a.tenantId, saleId),
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, saleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, saleId),
      voucher: await glSummaryForVoucher(a.tenantId, saleId),
    }).toEqual({
      lineCogs: ['2.000'],
      movements: [],
      receivable: { debit: '5.000', credit: '0.000', count: 1 },
      revenue: { debit: '0.000', credit: '5.000', count: 1 },
      cogs: { debit: '0.000', credit: '0.000', count: 0 },
      stock: { debit: '0.000', credit: '0.000', count: 0 },
      voucher: { debit: '5.000', credit: '5.000', count: 2 },
    })

    const voidRes = await voidInvoice(saleId, 'Non-stock item void')
    expect({
      voidStatus: voidRes.status,
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, saleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, saleId),
      voucherCount: (await glSummaryForVoucher(a.tenantId, saleId)).count,
      orderStatusAfterVoid: await orderStatusOf(a.tenantId, orderId),
    }).toEqual({
      voidStatus: 200,
      receivable: { debit: '5.000', credit: '5.000', count: 2 },
      revenue: { debit: '5.000', credit: '5.000', count: 2 },
      voucherCount: 4,
      orderStatusAfterVoid: 'confirmed',
    })

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 11: keeps exclusive and inclusive tax template lines aligned with computeReturnAmount for partial returns', async () => {
    interface StoredSaleItemRow {
      id: string
      item_id: string | null
      item_name: string
      unit_price: string
      quantity: string
      total: string
      discount: string | null
      tax_amount: string | null
      tax_breakdown: unknown
    }

    const exclusiveTemplateId = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplates).values({
        id: exclusiveTemplateId,
        tenantId: a.tenantId,
        name: 'VAT 10% Exclusive',
        isActive: true,
      })
    })
    const accounts = await seedLedger(a, { defaultTaxTemplateId: exclusiveTemplateId })
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplateItems).values({
        id: randomUUID(),
        tenantId: a.tenantId,
        taxTemplateId: exclusiveTemplateId,
        taxName: 'VAT',
        rate: '10',
        accountId: accounts.tax,
        includedInPrice: false,
      })
    })

    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    // (a) 10% Exclusive template (includedInPrice: false): 2 cartons @ 10
    const exclOrderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton VAT Exclusive', quantity: 2, unitPrice: 10, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [exclOrderLine] = await orderLinesOf(a.tenantId, exclOrderId)
    const exclInvoiceRes = await invoiceOrder(exclOrderId, {
      fulfilledQuantities: { [exclOrderLine.id]: 2 },
    })
    expect(exclInvoiceRes.status).toBe(200)
    const exclSaleId = requireSaleId((await exclInvoiceRes.json()) as { sale?: { id?: unknown } | null })
    const exclSale = await saleOf(a.tenantId, exclSaleId)
    const exclSaleItems = (await pg.query<StoredSaleItemRow>(
      `SELECT id, item_id, item_name,
              unit_price::text AS unit_price,
              quantity::text AS quantity,
              total::text AS total,
              discount::text AS discount,
              tax_amount::text AS tax_amount,
              tax_breakdown
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY id ASC`,
      [a.tenantId, exclSaleId],
    )).rows

    expect({
      saleAmounts: {
        subtotal: exclSale.subtotal,
        discount_amount: exclSale.discount_amount,
        tax_amount: exclSale.tax_amount,
        total: exclSale.total,
      },
      saleLines: exclSaleItems.map((row) => ({ tax_amount: row.tax_amount, total: row.total })),
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, exclSaleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, exclSaleId),
      tax: await glSummaryForAccount(a.tenantId, accounts.tax, exclSaleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, exclSaleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, exclSaleId),
      voucher: await glSummaryForVoucher(a.tenantId, exclSaleId),
    }).toEqual({
      saleAmounts: {
        subtotal: '20.000',
        discount_amount: '0.000',
        tax_amount: '2.000',
        total: '22.000',
      },
      saleLines: [{ tax_amount: '2.000', total: '20.000' }],
      receivable: { debit: '22.000', credit: '0.000', count: 1 },
      revenue: { debit: '0.000', credit: '20.000', count: 1 },
      tax: { debit: '0.000', credit: '2.000', count: 1 },
      cogs: { debit: '12.000', credit: '0.000', count: 1 },
      stock: { debit: '0.000', credit: '12.000', count: 1 },
      voucher: { debit: '34.000', credit: '34.000', count: 5 },
    })

    const exclReturn = computeReturnAmount({
      originalTotal: exclSale.total,
      originalSubtotal: exclSale.subtotal,
      originalDiscount: exclSale.discount_amount,
      originalLines: exclSaleItems.map((line) => ({
        id: line.id,
        itemId: line.item_id,
        itemName: line.item_name,
        unitPrice: line.unit_price,
        quantity: line.quantity,
        total: line.total,
        discount: line.discount,
        taxAmount: line.tax_amount,
        taxBreakdown: line.tax_breakdown,
      })),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [{
        quantity: 1,
        originalSaleItemId: exclSaleItems[0].id,
        unitPrice: exclSaleItems[0].unit_price,
        itemId: exclSaleItems[0].item_id,
      }],
      currency: 'KWD',
    })
    expect(exclReturn.ok).toBe(true)
    if (exclReturn.ok) {
      expect({
        subtotal: exclReturn.amount.subtotal,
        discount: exclReturn.amount.discount,
        tax: exclReturn.amount.tax,
        total: exclReturn.amount.total,
      }).toEqual({
        subtotal: '10.000',
        discount: '0.000',
        tax: '1.000',
        total: '11.000',
      })
    }

    // (b) 10% Inclusive template (includedInPrice: true): 2 cartons @ 11
    const inclusiveTemplateId = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplates).values({
        id: inclusiveTemplateId,
        tenantId: a.tenantId,
        name: 'VAT 10% Inclusive',
        isActive: true,
      })
      await tx.insert(taxTemplateItems).values({
        id: randomUUID(),
        tenantId: a.tenantId,
        taxTemplateId: inclusiveTemplateId,
        taxName: 'VAT',
        rate: '10',
        accountId: accounts.tax,
        includedInPrice: true,
      })
      const updated = await tx.update(accountingSettings)
        .set({ defaultTaxTemplateId: inclusiveTemplateId })
        .where(eq(accountingSettings.tenantId, a.tenantId))
        .returning({ defaultTaxTemplateId: accountingSettings.defaultTaxTemplateId })
      expect(updated).toEqual([{ defaultTaxTemplateId: inclusiveTemplateId }])
    })

    const inclOrderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton VAT Inclusive', quantity: 2, unitPrice: 11, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [inclOrderLine] = await orderLinesOf(a.tenantId, inclOrderId)
    const inclInvoiceRes = await invoiceOrder(inclOrderId, {
      fulfilledQuantities: { [inclOrderLine.id]: 2 },
    })
    expect(inclInvoiceRes.status).toBe(200)
    const inclSaleId = requireSaleId((await inclInvoiceRes.json()) as { sale?: { id?: unknown } | null })
    const inclSale = await saleOf(a.tenantId, inclSaleId)
    const inclSaleItems = (await pg.query<StoredSaleItemRow>(
      `SELECT id, item_id, item_name,
              unit_price::text AS unit_price,
              quantity::text AS quantity,
              total::text AS total,
              discount::text AS discount,
              tax_amount::text AS tax_amount,
              tax_breakdown
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY id ASC`,
      [a.tenantId, inclSaleId],
    )).rows

    expect({
      saleAmounts: {
        subtotal: inclSale.subtotal,
        tax_amount: inclSale.tax_amount,
        total: inclSale.total,
      },
      saleLines: inclSaleItems.map((row) => ({ tax_amount: row.tax_amount, total: row.total })),
    }).toEqual({
      saleAmounts: {
        subtotal: '22.000',
        tax_amount: '2.000',
        total: '22.000',
      },
      saleLines: [{ tax_amount: '2.000', total: '22.000' }],
    })

    const inclReturn = computeReturnAmount({
      originalTotal: inclSale.total,
      originalSubtotal: inclSale.subtotal,
      originalDiscount: inclSale.discount_amount,
      originalLines: inclSaleItems.map((line) => ({
        id: line.id,
        itemId: line.item_id,
        itemName: line.item_name,
        unitPrice: line.unit_price,
        quantity: line.quantity,
        total: line.total,
        discount: line.discount,
        taxAmount: line.tax_amount,
        taxBreakdown: line.tax_breakdown,
      })),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [{
        quantity: 1,
        originalSaleItemId: inclSaleItems[0].id,
        unitPrice: inclSaleItems[0].unit_price,
        itemId: inclSaleItems[0].item_id,
      }],
      currency: 'KWD',
    })
    expect(inclReturn.ok).toBe(true)
    if (inclReturn.ok) {
      expect({
        subtotal: inclReturn.amount.subtotal,
        tax: inclReturn.amount.tax,
        total: inclReturn.amount.total,
      }).toEqual({
        subtotal: '11.000',
        tax: '1.000',
        total: '11.000',
      })
    }

    expect({
      exclOrderVisibleToB: await visibleIdsInB('sales_orders', 'id', exclOrderId),
      exclSaleVisibleToB: await visibleIdsInB('sales', 'id', exclSaleId),
      exclGlVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', exclSaleId),
      inclOrderVisibleToB: await visibleIdsInB('sales_orders', 'id', inclOrderId),
      inclSaleVisibleToB: await visibleIdsInB('sales', 'id', inclSaleId),
      inclGlVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', inclSaleId),
    }).toEqual({
      exclOrderVisibleToB: [],
      exclSaleVisibleToB: [],
      exclGlVisibleToB: [],
      inclOrderVisibleToB: [],
      inclSaleVisibleToB: [],
      inclGlVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 12: rejects effective taxRate exceeding numeric(5,2) before counter/writes and propagates valid defaultCostCenterId to GL', async () => {
    const overflowTemplateId = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplates).values({
        id: overflowTemplateId,
        tenantId: a.tenantId,
        name: 'Overflow 1000%',
        isActive: true,
      })
    })
    const accounts = await seedLedger(a, { defaultTaxTemplateId: overflowTemplateId })
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplateItems).values(
        Array.from({ length: 10 }, (_, idx) => ({
          id: randomUUID(),
          tenantId: a.tenantId,
          taxTemplateId: overflowTemplateId,
          taxName: `Overflow Tax ${idx + 1}`,
          rate: '100',
          accountId: accounts.tax,
          includedInPrice: false,
        })),
      )
    })

    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    // (a) Overflow taxRate (> 999.99%) refuses with 400 before counter or writes
    const orderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Carton Overflow Tax', quantity: 1, unitPrice: 10, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const [orderLine] = await orderLinesOf(a.tenantId, orderId)
    await seedInvCounter(a.tenantId, 41)
    expect(await invCounterOf(a.tenantId)).toBe('41')
    const afterConfirmA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    jest.mocked(logAndBroadcast).mockClear()

    const overflowRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    const overflowBody = (await overflowRes.json()) as { error?: unknown }

    expect({
      status: overflowRes.status,
      usableError: hasUsableError(overflowBody),
    }).toEqual({
      status: 400,
      usableError: true,
    })
    expect(String(overflowBody.error)).toMatch(/tax rate/i)
    await expectUnchanged(pg, a.tenantId, afterConfirmA)
    expect(await invCounterOf(a.tenantId)).toBe('41')
    expect(jest.mocked(logAndBroadcast).mock.calls).toEqual([])

    // (b) Valid defaultCostCenterId propagates to GL entries while sales.cost_center_id stays null
    const ccA = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(costCenters).values({
        id: ccA,
        tenantId: a.tenantId,
        name: 'Tenant A Default Cost Center',
        isGroup: false,
        isActive: true,
      })
      const updated = await tx.update(accountingSettings)
        .set({
          defaultTaxTemplateId: null,
          defaultCostCenterId: ccA,
        })
        .where(eq(accountingSettings.tenantId, a.tenantId))
        .returning({
          defaultTaxTemplateId: accountingSettings.defaultTaxTemplateId,
          defaultCostCenterId: accountingSettings.defaultCostCenterId,
        })
      expect(updated).toEqual([{
        defaultTaxTemplateId: null,
        defaultCostCenterId: ccA,
      }])
    })

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [orderLine.id]: 1 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown } | null })
    expect(await invCounterOf(a.tenantId)).toBe('42')
    expect((await saleOf(a.tenantId, saleId)).invoice_no).toBe('INV-000042')

    const saleCcRow = (await pg.query<{ cost_center_id: string | null }>(
      'SELECT cost_center_id FROM sales WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, saleId],
    )).rows[0]
    expect(saleCcRow?.cost_center_id).toBeNull()

    const glCcRows = (await pg.query<{ cost_center_id: string | null }>(
      `SELECT cost_center_id
       FROM gl_entries
       WHERE tenant_id = $1 AND voucher_type = 'sale' AND voucher_id = $2
       ORDER BY id ASC`,
      [a.tenantId, saleId],
    )).rows
    expect(glCcRows).toHaveLength(4)
    expect(glCcRows.every((row) => row.cost_center_id === ccA)).toBe(true)

    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', 'id', orderId),
      saleVisibleToB: await visibleIdsInB('sales', 'id', saleId),
      glVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', saleId),
    }).toEqual({
      orderVisibleToB: [],
      saleVisibleToB: [],
      glVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 13: isolates per-line discounts from invoice discount under exclusive and inclusive tax templates for partial returns', async () => {
    interface StoredSaleItemRow {
      id: string
      item_id: string | null
      item_name: string
      unit_price: string
      quantity: string
      total: string
      discount: string | null
      tax_amount: string | null
      tax_breakdown: unknown
    }

    const findLineByName = (rows: readonly StoredSaleItemRow[], itemName: string): StoredSaleItemRow => {
      const matched = rows.find((row) => row.item_name === itemName)
      if (!matched) {
        throw new Error(`Expected sale_items row named "${itemName}"`)
      }
      return matched
    }

    const toReturnSourceLines = (rows: readonly StoredSaleItemRow[]) =>
      rows.map((line) => ({
        id: line.id,
        itemId: line.item_id,
        itemName: line.item_name,
        unitPrice: line.unit_price,
        quantity: line.quantity,
        total: line.total,
        discount: line.discount,
        taxAmount: line.tax_amount,
        taxBreakdown: line.tax_breakdown,
      }))

    const wCartonId = requireCartonMappingId(wA, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '192.000', '0.000')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    // (a) 10% Exclusive template (includedInPrice: false)
    const exclusiveTemplateId = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplates).values({
        id: exclusiveTemplateId,
        tenantId: a.tenantId,
        name: 'VAT 10% Exclusive Line Disc',
        isActive: true,
      })
    })
    const accounts = await seedLedger(a, { defaultTaxTemplateId: exclusiveTemplateId })
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplateItems).values({
        id: randomUUID(),
        tenantId: a.tenantId,
        taxTemplateId: exclusiveTemplateId,
        taxName: 'VAT',
        rate: '10',
        accountId: accounts.tax,
        includedInPrice: false,
      })
    })

    const exclOrderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Discounted', quantity: 2, unitPrice: 10, discount: 4, itemUnitId: wCartonId, unitVersion: 1 },
      { itemId: wA.itemId, itemName: 'Fixture W Full Price', quantity: 2, unitPrice: 10, discount: 0, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const exclOrderLines = await orderLinesOf(a.tenantId, exclOrderId)
    expect(exclOrderLines).toHaveLength(2)

    const exclInvoiceRes = await invoiceOrder(exclOrderId, {
      fulfilledQuantities: {
        [exclOrderLines[0].id]: 2,
        [exclOrderLines[1].id]: 2,
      },
    })
    expect(exclInvoiceRes.status).toBe(200)
    const exclSaleId = requireSaleId((await exclInvoiceRes.json()) as { sale?: { id?: unknown } | null })
    const exclSale = await saleOf(a.tenantId, exclSaleId)
    const exclSaleItems = (await pg.query<StoredSaleItemRow>(
      `SELECT id, item_id, item_name,
              unit_price::text AS unit_price,
              quantity::text AS quantity,
              total::text AS total,
              discount::text AS discount,
              tax_amount::text AS tax_amount,
              tax_breakdown
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY id ASC`,
      [a.tenantId, exclSaleId],
    )).rows
    expect(exclSaleItems).toHaveLength(2)
    const exclDiscountedLine = findLineByName(exclSaleItems, 'Fixture W Discounted')
    const exclFullPriceLine = findLineByName(exclSaleItems, 'Fixture W Full Price')

    expect({
      saleAmounts: {
        subtotal: exclSale.subtotal,
        discount_amount: exclSale.discount_amount,
        tax_amount: exclSale.tax_amount,
        total: exclSale.total,
      },
      discountedLine: {
        discount: exclDiscountedLine.discount,
        tax_amount: exclDiscountedLine.tax_amount,
        total: exclDiscountedLine.total,
      },
      fullPriceLine: {
        discount: exclFullPriceLine.discount,
        tax_amount: exclFullPriceLine.tax_amount,
        total: exclFullPriceLine.total,
      },
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, exclSaleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, exclSaleId),
      tax: await glSummaryForAccount(a.tenantId, accounts.tax, exclSaleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, exclSaleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, exclSaleId),
      voucher: await glSummaryForVoucher(a.tenantId, exclSaleId),
    }).toEqual({
      saleAmounts: {
        subtotal: '36.000',
        discount_amount: '0.000',
        tax_amount: '3.600',
        total: '39.600',
      },
      discountedLine: {
        discount: '4.000',
        tax_amount: '1.600',
        total: '16.000',
      },
      fullPriceLine: {
        discount: '0.000',
        tax_amount: '2.000',
        total: '20.000',
      },
      receivable: { debit: '39.600', credit: '0.000', count: 1 },
      revenue: { debit: '0.000', credit: '36.000', count: 1 },
      tax: { debit: '0.000', credit: '3.600', count: 1 },
      cogs: { debit: '24.000', credit: '0.000', count: 1 },
      stock: { debit: '0.000', credit: '24.000', count: 1 },
      voucher: { debit: '63.600', credit: '63.600', count: 5 },
    })

    const exclReturnDiscounted = computeReturnAmount({
      originalTotal: exclSale.total,
      originalSubtotal: exclSale.subtotal,
      originalDiscount: exclSale.discount_amount,
      originalLines: toReturnSourceLines(exclSaleItems),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [{
        quantity: 1,
        originalSaleItemId: exclDiscountedLine.id,
        unitPrice: exclDiscountedLine.unit_price,
        itemId: exclDiscountedLine.item_id,
      }],
      currency: 'KWD',
    })
    expect(exclReturnDiscounted.ok).toBe(true)
    if (exclReturnDiscounted.ok) {
      expect({
        subtotal: exclReturnDiscounted.amount.subtotal,
        discount: exclReturnDiscounted.amount.discount,
        tax: exclReturnDiscounted.amount.tax,
        total: exclReturnDiscounted.amount.total,
      }).toEqual({
        subtotal: '8.000',
        discount: '0.000',
        tax: '0.800',
        total: '8.800',
      })
    }

    const exclReturnFullPrice = computeReturnAmount({
      originalTotal: exclSale.total,
      originalSubtotal: exclSale.subtotal,
      originalDiscount: exclSale.discount_amount,
      originalLines: toReturnSourceLines(exclSaleItems),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [{
        quantity: 1,
        originalSaleItemId: exclFullPriceLine.id,
        unitPrice: exclFullPriceLine.unit_price,
        itemId: exclFullPriceLine.item_id,
      }],
      currency: 'KWD',
    })
    expect(exclReturnFullPrice.ok).toBe(true)
    if (exclReturnFullPrice.ok) {
      expect({
        subtotal: exclReturnFullPrice.amount.subtotal,
        discount: exclReturnFullPrice.amount.discount,
        tax: exclReturnFullPrice.amount.tax,
        total: exclReturnFullPrice.amount.total,
      }).toEqual({
        subtotal: '10.000',
        discount: '0.000',
        tax: '1.000',
        total: '11.000',
      })
    }

    // (b) 10% Inclusive template (includedInPrice: true)
    const inclusiveTemplateId = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplates).values({
        id: inclusiveTemplateId,
        tenantId: a.tenantId,
        name: 'VAT 10% Inclusive Line Disc',
        isActive: true,
      })
      await tx.insert(taxTemplateItems).values({
        id: randomUUID(),
        tenantId: a.tenantId,
        taxTemplateId: inclusiveTemplateId,
        taxName: 'VAT',
        rate: '10',
        accountId: accounts.tax,
        includedInPrice: true,
      })
      const updated = await tx.update(accountingSettings)
        .set({ defaultTaxTemplateId: inclusiveTemplateId })
        .where(eq(accountingSettings.tenantId, a.tenantId))
        .returning({ defaultTaxTemplateId: accountingSettings.defaultTaxTemplateId })
      expect(updated).toEqual([{ defaultTaxTemplateId: inclusiveTemplateId }])
    })

    const inclOrderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Fixture W Incl Discounted', quantity: 2, unitPrice: 11, discount: 4.4, itemUnitId: wCartonId, unitVersion: 1 },
      { itemId: wA.itemId, itemName: 'Fixture W Incl Full Price', quantity: 2, unitPrice: 11, discount: 0, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const inclOrderLines = await orderLinesOf(a.tenantId, inclOrderId)
    expect(inclOrderLines).toHaveLength(2)

    const inclInvoiceRes = await invoiceOrder(inclOrderId, {
      fulfilledQuantities: {
        [inclOrderLines[0].id]: 2,
        [inclOrderLines[1].id]: 2,
      },
    })
    expect(inclInvoiceRes.status).toBe(200)
    const inclSaleId = requireSaleId((await inclInvoiceRes.json()) as { sale?: { id?: unknown } | null })
    const inclSale = await saleOf(a.tenantId, inclSaleId)
    const inclSaleItems = (await pg.query<StoredSaleItemRow>(
      `SELECT id, item_id, item_name,
              unit_price::text AS unit_price,
              quantity::text AS quantity,
              total::text AS total,
              discount::text AS discount,
              tax_amount::text AS tax_amount,
              tax_breakdown
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY id ASC`,
      [a.tenantId, inclSaleId],
    )).rows
    expect(inclSaleItems).toHaveLength(2)
    const inclDiscountedLine = findLineByName(inclSaleItems, 'Fixture W Incl Discounted')
    const inclFullPriceLine = findLineByName(inclSaleItems, 'Fixture W Incl Full Price')

    expect({
      saleAmounts: {
        subtotal: inclSale.subtotal,
        discount_amount: inclSale.discount_amount,
        tax_amount: inclSale.tax_amount,
        total: inclSale.total,
      },
      discountedLine: {
        discount: inclDiscountedLine.discount,
        tax_amount: inclDiscountedLine.tax_amount,
        total: inclDiscountedLine.total,
      },
      fullPriceLine: {
        discount: inclFullPriceLine.discount,
        tax_amount: inclFullPriceLine.tax_amount,
        total: inclFullPriceLine.total,
      },
    }).toEqual({
      saleAmounts: {
        subtotal: '39.600',
        discount_amount: '0.000',
        tax_amount: '3.600',
        total: '39.600',
      },
      discountedLine: {
        discount: '4.400',
        tax_amount: '1.600',
        total: '17.600',
      },
      fullPriceLine: {
        discount: '0.000',
        tax_amount: '2.000',
        total: '22.000',
      },
    })

    const inclReturnDiscounted = computeReturnAmount({
      originalTotal: inclSale.total,
      originalSubtotal: inclSale.subtotal,
      originalDiscount: inclSale.discount_amount,
      originalLines: toReturnSourceLines(inclSaleItems),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [{
        quantity: 1,
        originalSaleItemId: inclDiscountedLine.id,
        unitPrice: inclDiscountedLine.unit_price,
        itemId: inclDiscountedLine.item_id,
      }],
      currency: 'KWD',
    })
    expect(inclReturnDiscounted.ok).toBe(true)
    if (inclReturnDiscounted.ok) {
      expect({
        subtotal: inclReturnDiscounted.amount.subtotal,
        discount: inclReturnDiscounted.amount.discount,
        tax: inclReturnDiscounted.amount.tax,
        total: inclReturnDiscounted.amount.total,
      }).toEqual({
        subtotal: '8.800',
        discount: '0.000',
        tax: '0.800',
        total: '8.800',
      })
    }

    const inclReturnFullPrice = computeReturnAmount({
      originalTotal: inclSale.total,
      originalSubtotal: inclSale.subtotal,
      originalDiscount: inclSale.discount_amount,
      originalLines: toReturnSourceLines(inclSaleItems),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [{
        quantity: 1,
        originalSaleItemId: inclFullPriceLine.id,
        unitPrice: inclFullPriceLine.unit_price,
        itemId: inclFullPriceLine.item_id,
      }],
      currency: 'KWD',
    })
    expect(inclReturnFullPrice.ok).toBe(true)
    if (inclReturnFullPrice.ok) {
      expect({
        subtotal: inclReturnFullPrice.amount.subtotal,
        discount: inclReturnFullPrice.amount.discount,
        tax: inclReturnFullPrice.amount.tax,
        total: inclReturnFullPrice.amount.total,
      }).toEqual({
        subtotal: '11.000',
        discount: '0.000',
        tax: '1.000',
        total: '11.000',
      })
    }

    expect({
      exclOrderVisibleToB: await visibleIdsInB('sales_orders', 'id', exclOrderId),
      exclSaleVisibleToB: await visibleIdsInB('sales', 'id', exclSaleId),
      exclGlVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', exclSaleId),
      inclOrderVisibleToB: await visibleIdsInB('sales_orders', 'id', inclOrderId),
      inclSaleVisibleToB: await visibleIdsInB('sales', 'id', inclSaleId),
      inclGlVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', inclSaleId),
    }).toEqual({
      exclOrderVisibleToB: [],
      exclSaleVisibleToB: [],
      exclGlVisibleToB: [],
      inclOrderVisibleToB: [],
      inclSaleVisibleToB: [],
      inclGlVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('Case 14: rejects zero-gross negative-net line with sole item-level tax template while preserving true legacy multi-line invoices', async () => {
    const accounts = await seedLedger(a)
    const wCartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    // (a) Zero-gross negative-net line carrying the ONLY item-level tax template (defaultTaxTemplateId: null)
    const itemTemplateId = randomUUID()
    await withTenant(makeSession(a), async (tx) => {
      await tx.insert(taxTemplates).values({
        id: itemTemplateId,
        tenantId: a.tenantId,
        name: 'Item VAT 10%',
        isActive: true,
      })
      await tx.insert(taxTemplateItems).values({
        id: randomUUID(),
        tenantId: a.tenantId,
        taxTemplateId: itemTemplateId,
        taxName: 'VAT',
        rate: '10',
        accountId: accounts.tax,
        includedInPrice: false,
      })
    })

    const zeroItemRes = await pg.query<{ id: string }>(
      `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, tax_template_id, track_stock,
          requires_whole_quantity, track_serial_numbers, is_weighable, is_active)
       VALUES ($1, 'Zero Gross Templated Item', $2, 'pcs', '0.000', '0.000', $3, false, false, false, false, true)
       RETURNING id`,
      [a.tenantId, `ZERO-GROSS-${caseSeq}`, itemTemplateId],
    )
    const zeroItemId = zeroItemRes.rows[0].id
    const zeroBaseUnitRes = await pg.query<{ id: string }>(
      `SELECT id FROM item_units
       WHERE tenant_id = $1 AND item_id = $2
         AND is_base = true AND is_active = true AND allow_sale = true AND version = 1
       LIMIT 1`,
      [a.tenantId, zeroItemId],
    )
    const zeroBaseUnitId = zeroBaseUnitRes.rows[0]?.id
    if (!zeroBaseUnitId) {
      throw new Error('Expected active base item_units row (allow_sale = true, version = 1) for zero-gross templated item')
    }

    const rejectOrderId = await createAndConfirmOrder(a, [
      { itemId: zeroItemId, itemName: 'Zero Gross Templated Item', quantity: 1, unitPrice: 0, discount: 1, itemUnitId: zeroBaseUnitId, unitVersion: 1 },
      { itemId: wA.itemId, itemName: 'Fixture W Untemplated', quantity: 1, unitPrice: 10, discount: 0, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const rejectOrderLines = await orderLinesOf(a.tenantId, rejectOrderId)
    expect(rejectOrderLines).toHaveLength(2)

    await seedInvCounter(a.tenantId, 41)
    const afterConfirmA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const invCounterBefore = await invCounterOf(a.tenantId)
    expect(invCounterBefore).toBe('41')
    jest.mocked(logAndBroadcast).mockClear()

    const rejectRes = await invoiceOrder(rejectOrderId, {
      fulfilledQuantities: {
        [rejectOrderLines[0].id]: 1,
        [rejectOrderLines[1].id]: 1,
      },
    })
    const rejectBody = (await rejectRes.json()) as { error?: unknown }

    expect({
      status: rejectRes.status,
      usableError: hasUsableError(rejectBody),
    }).toEqual({
      status: 400,
      usableError: true,
    })
    expect(String(rejectBody.error)).toMatch(/discount exceeds item subtotal/i)
    await expectUnchanged(pg, a.tenantId, afterConfirmA)
    expect(await invCounterOf(a.tenantId)).toBe('41')
    expect(jest.mocked(logAndBroadcast).mock.calls).toEqual([])

    // (b) True legacy multi-line invoice (no default template, no item templates)
    const legacyOrderId = await createAndConfirmOrder(a, [
      { itemId: wA.itemId, itemName: 'Legacy Negative Line', quantity: 1, unitPrice: 10, discount: 11, taxAmount: 2, itemUnitId: wCartonId, unitVersion: 1 },
      { itemId: wA.itemId, itemName: 'Legacy Positive Line', quantity: 1, unitPrice: 10, discount: 0, taxAmount: 0, itemUnitId: wCartonId, unitVersion: 1 },
    ])
    const legacyOrderLines = await orderLinesOf(a.tenantId, legacyOrderId)
    expect(legacyOrderLines).toHaveLength(2)

    const legacyInvoiceRes = await invoiceOrder(legacyOrderId, {
      fulfilledQuantities: {
        [legacyOrderLines[0].id]: 1,
        [legacyOrderLines[1].id]: 1,
      },
    })
    expect(legacyInvoiceRes.status).toBe(200)
    const legacySaleId = requireSaleId((await legacyInvoiceRes.json()) as { sale?: { id?: unknown } | null })
    const legacySale = await saleOf(a.tenantId, legacySaleId)

    expect({
      saleAmounts: {
        subtotal: legacySale.subtotal,
        discount_amount: legacySale.discount_amount,
        tax_amount: legacySale.tax_amount,
        total: legacySale.total,
      },
      receivable: await glSummaryForAccount(a.tenantId, accounts.receivable, legacySaleId),
      revenue: await glSummaryForAccount(a.tenantId, accounts.income, legacySaleId),
      tax: await glSummaryForAccount(a.tenantId, accounts.tax, legacySaleId),
      cogs: await glSummaryForAccount(a.tenantId, accounts.cogs, legacySaleId),
      stock: await glSummaryForAccount(a.tenantId, accounts.stock, legacySaleId),
      voucher: await glSummaryForVoucher(a.tenantId, legacySaleId),
    }).toEqual({
      saleAmounts: {
        subtotal: '20.000',
        discount_amount: '11.000',
        tax_amount: '2.000',
        total: '11.000',
      },
      receivable: { debit: '11.000', credit: '0.000', count: 1 },
      revenue: { debit: '0.000', credit: '9.000', count: 1 },
      tax: { debit: '0.000', credit: '2.000', count: 1 },
      cogs: { debit: '12.000', credit: '0.000', count: 1 },
      stock: { debit: '0.000', credit: '12.000', count: 1 },
      voucher: { debit: '23.000', credit: '23.000', count: 5 },
    })

    expect({
      rejectOrderVisibleToB: await visibleIdsInB('sales_orders', 'id', rejectOrderId),
      legacyOrderVisibleToB: await visibleIdsInB('sales_orders', 'id', legacyOrderId),
      legacySaleVisibleToB: await visibleIdsInB('sales', 'id', legacySaleId),
      legacyGlVisibleToB: await visibleIdsInB('gl_entries', 'voucher_id', legacySaleId),
    }).toEqual({
      rejectOrderVisibleToB: [],
      legacyOrderVisibleToB: [],
      legacySaleVisibleToB: [],
      legacyGlVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })
})
