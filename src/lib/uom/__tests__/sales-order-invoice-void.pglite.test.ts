/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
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

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(async () => mockSession), resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id) }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
// Model the detached audit writer separately from this fixture's single PGlite session.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log'),
  logActivity: jest.fn(async () => {}),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { POST as createSalesOrderRoute } from '@/app/api/sales-orders/route'
import { PUT as updateSalesOrderRoute } from '@/app/api/sales-orders/[id]/route'
import { POST as createSalesOrderInvoiceRoute } from '@/app/api/sales-orders/[id]/create-invoice/route'
import { PUT as voidSaleRoute } from '@/app/api/sales/[id]/route'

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

interface OrderLineRow {
  id: string
  item_id: string | null
  item_name: string
  item_unit_id: string | null
  unit_code: string | null
  base_unit_code: string | null
  conversion_factor: string | null
  quantity_increment: string | null
  unit_version: number | null
  quantity: string
  base_quantity: string | null
  fulfilled_quantity: string
  fulfilled_base_quantity: string | null
  unit_price: string
  total: string
}

interface SaleRow {
  id: string
  sales_order_id: string | null
  status: string
  subtotal: string
  discount_amount: string
  tax_amount: string
  total: string
}

interface SaleItemRow {
  sale_id: string
  sales_order_item_id: string | null
  item_id: string | null
  item_name: string
  item_unit_id: string | null
  unit_code: string | null
  base_unit_code: string | null
  conversion_factor: string | null
  quantity_increment: string | null
  unit_version: number | null
  quantity: string
  base_quantity: string | null
  unit_price: string
  total: string
  line_cogs: string | null
  returned_cogs: string | null
}

interface MovementRow {
  item_id: string
  type: string
  quantity: string
  reference_type: string | null
  reference_id: string | null
  warehouse_id: string | null
  branch_id: string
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

function requireSaleId(body: { sale?: { id?: unknown; salesOrderId?: unknown } | null }): string {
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

// Contract test for T066 AC-3 and T110: voiding a sales-order invoice with
// two lines for the same item must restore the exact stored base quantity,
// stock, reservation and both fulfilment counters on the invoiced source line
// only, emit a single sale_void movement, and ignore repeated PUT voids.
describe('sales order invoice void on same-item multi-line carton fulfilment (T066 AC-3 / T110)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wdA: ReferenceFixture
  let caseSeq = 0

  async function stockOf(tenant: UomTenantFixture, itemId: string): Promise<StockRow> {
    const res = await pg.query<StockRow>(
      'SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [tenant.tenantId, tenant.warehouseId, itemId],
    )
    return res.rows[0]
  }

  async function orderStatusOf(tenantId: string, orderId: string): Promise<string | undefined> {
    const res = await pg.query<{ status: string }>(
      'SELECT status FROM sales_orders WHERE tenant_id = $1 AND id = $2',
      [tenantId, orderId],
    )
    return res.rows[0]?.status
  }

  async function orderLinesOf(tenantId: string, orderId: string): Promise<OrderLineRow[]> {
    const res = await pg.query<OrderLineRow>(
      `SELECT id, item_id, item_name, item_unit_id, unit_code, base_unit_code,
              conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment,
              unit_version, quantity::text AS quantity,
              base_quantity::text AS base_quantity,
              fulfilled_quantity::text AS fulfilled_quantity,
              fulfilled_base_quantity::text AS fulfilled_base_quantity,
              unit_price::text AS unit_price, total::text AS total
       FROM sales_order_items
       WHERE tenant_id = $1 AND sales_order_id = $2
       ORDER BY id ASC`,
      [tenantId, orderId],
    )
    return res.rows
  }

  async function saleOf(tenantId: string, saleId: string): Promise<SaleRow> {
    const res = await pg.query<SaleRow>(
      `SELECT id, sales_order_id, status,
              subtotal::text AS subtotal, discount_amount::text AS discount_amount,
              tax_amount::text AS tax_amount, total::text AS total
       FROM sales WHERE tenant_id = $1 AND id = $2`,
      [tenantId, saleId],
    )
    return res.rows[0]
  }

  async function saleItemsOf(tenantId: string, saleId: string): Promise<SaleItemRow[]> {
    const res = await pg.query<SaleItemRow>(
      `SELECT sale_id, sales_order_item_id, item_id, item_name,
              item_unit_id, unit_code, base_unit_code,
              conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment,
              unit_version, quantity::text AS quantity,
              base_quantity::text AS base_quantity,
              unit_price::text AS unit_price, total::text AS total,
              line_cogs::text AS line_cogs, returned_cogs::text AS returned_cogs
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY id ASC`,
      [tenantId, saleId],
    )
    return res.rows
  }

  async function movementsOfSale(tenantId: string, saleId: string): Promise<MovementRow[]> {
    const res = await pg.query<MovementRow>(
      `SELECT item_id, type, quantity::text AS quantity,
              reference_type, reference_id, warehouse_id, branch_id
       FROM stock_movements
       WHERE tenant_id = $1 AND reference_id = $2
       ORDER BY type ASC, reference_type ASC, id ASC`,
      [tenantId, saleId],
    )
    return res.rows
  }

  async function itemCostOf(tenantId: string, itemId: string): Promise<string> {
    const res = await pg.query<{ cost_price: string }>(
      'SELECT cost_price::text AS cost_price FROM items WHERE tenant_id = $1 AND id = $2',
      [tenantId, itemId],
    )
    return res.rows[0].cost_price
  }

  async function visibleIdsInB(table: 'sales_orders' | 'sales', recordId: string): Promise<Array<{ id: string }>> {
    return asAppUser(pg, b.tenantId, async () =>
      (await pg.query<{ id: string }>(`SELECT id FROM ${table} WHERE id = $1`, [recordId])).rows,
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
    a = await createUomTenant(pg, 'uom-so-void-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-so-void-b-' + caseSeq)
    wdA = await seedReferenceFixture(pg, a, 'WD')
    await setStock(pg, a.tenantId, a.warehouseId, wdA.itemId, '120.000', '0.000')
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 FR-047 AC-3 / FR-048 voids one 24-piece carton invoice on the second same-item line, leaves the first line intact, emits one sale_void movement, and rejects repeated PUT void without double effect', async () => {
    const wdCartonId = requireCartonMappingId(wdA, 'WD')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    expect(await itemCostOf(a.tenantId, wdA.itemId)).toBe('0.250')

    // Two distinct order lines for the exact same WD item (each 2 cartons = 48 base pieces).
    const orderId = await createAndConfirmOrder(a, [
      { itemId: wdA.itemId, itemName: 'WD Carton Line 1', quantity: 2, unitPrice: 7.8, itemUnitId: wdCartonId, unitVersion: 1 },
      { itemId: wdA.itemId, itemName: 'WD Carton Line 2', quantity: 2, unitPrice: 7.8, itemUnitId: wdCartonId, unitVersion: 1 },
    ])

    // Pick lines in ascending id order so the target invoice belongs to the
    // second line by id — catching any matcher that falls back to itemId.
    const linesAtConfirm = await orderLinesOf(a.tenantId, orderId)
    expect(linesAtConfirm).toHaveLength(2)
    const [otherLine, targetLine] = linesAtConfirm
    expect(otherLine.id).not.toBe(targetLine.id)
    expect(otherLine.item_id).toBe(wdA.itemId)
    expect(targetLine.item_id).toBe(wdA.itemId)
    expect(await stockOf(a, wdA.itemId)).toEqual({ current: '120.000', reserved: '96.000' })
    expect(await orderStatusOf(a.tenantId, orderId)).toBe('confirmed')

    // Invoice 1 carton on the earlier line; this invoice stays active.
    const otherInvoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [otherLine.id]: 1, [targetLine.id]: 0 },
    })
    expect(otherInvoiceRes.status).toBe(200)
    const otherSaleId = requireSaleId((await otherInvoiceRes.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null })

    // Invoice 1 carton on the target (later-id) line; this invoice will be voided.
    const targetInvoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [otherLine.id]: 0, [targetLine.id]: 1 },
    })
    expect(targetInvoiceRes.status).toBe(200)
    const targetSaleId = requireSaleId((await targetInvoiceRes.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null })

    const linesBeforeVoid = await orderLinesOf(a.tenantId, orderId)
    const otherLineBeforeVoid = linesBeforeVoid[0]
    const targetLineBeforeVoid = linesBeforeVoid[1]
    const otherSaleBeforeVoid = await saleOf(a.tenantId, otherSaleId)
    const targetSaleBeforeVoid = await saleOf(a.tenantId, targetSaleId)
    const otherSaleItemsBeforeVoid = await saleItemsOf(a.tenantId, otherSaleId)
    const targetSaleItemsBeforeVoid = await saleItemsOf(a.tenantId, targetSaleId)
    const otherMovementsBeforeVoid = await movementsOfSale(a.tenantId, otherSaleId)
    const targetMovementsBeforeVoid = await movementsOfSale(a.tenantId, targetSaleId)

    expect({
      stockBeforeVoid: await stockOf(a, wdA.itemId),
      orderStatusBeforeVoid: await orderStatusOf(a.tenantId, orderId),
      otherLineBeforeVoid: {
        id: otherLineBeforeVoid.id,
        base_quantity: otherLineBeforeVoid.base_quantity,
        fulfilled_quantity: otherLineBeforeVoid.fulfilled_quantity,
        fulfilled_base_quantity: otherLineBeforeVoid.fulfilled_base_quantity,
      },
      targetLineBeforeVoid: {
        id: targetLineBeforeVoid.id,
        base_quantity: targetLineBeforeVoid.base_quantity,
        fulfilled_quantity: targetLineBeforeVoid.fulfilled_quantity,
        fulfilled_base_quantity: targetLineBeforeVoid.fulfilled_base_quantity,
      },
      otherSaleBeforeVoid,
      targetSaleBeforeVoid,
      otherSaleItemsBeforeVoid,
      targetSaleItemsBeforeVoid,
      otherMovementsBeforeVoid,
      targetMovementsBeforeVoid,
      glEntriesBeforeVoid: await tableCount(pg, 'gl_entries', a.tenantId),
    }).toEqual({
      stockBeforeVoid: { current: '72.000', reserved: '48.000' },
      orderStatusBeforeVoid: 'partially_fulfilled',
      otherLineBeforeVoid: {
        id: otherLine.id,
        base_quantity: '48.000',
        fulfilled_quantity: '1.000',
        fulfilled_base_quantity: '24.000',
      },
      targetLineBeforeVoid: {
        id: targetLine.id,
        base_quantity: '48.000',
        fulfilled_quantity: '1.000',
        fulfilled_base_quantity: '24.000',
      },
      otherSaleBeforeVoid: {
        id: otherSaleId,
        sales_order_id: orderId,
        status: 'pending',
        subtotal: '7.800',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '7.800',
      },
      targetSaleBeforeVoid: {
        id: targetSaleId,
        sales_order_id: orderId,
        status: 'pending',
        subtotal: '7.800',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '7.800',
      },
      otherSaleItemsBeforeVoid: [{
        sale_id: otherSaleId,
        sales_order_item_id: otherLine.id,
        item_id: wdA.itemId,
        item_name: otherLine.item_name,
        item_unit_id: wdCartonId,
        unit_code: 'carton',
        base_unit_code: 'pcs',
        conversion_factor: '24.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '1.000',
        base_quantity: '24.000',
        unit_price: '7.800',
        total: '7.800',
        line_cogs: '6.000',
        returned_cogs: null,
      }],
      targetSaleItemsBeforeVoid: [{
        sale_id: targetSaleId,
        sales_order_item_id: targetLine.id,
        item_id: wdA.itemId,
        item_name: targetLine.item_name,
        item_unit_id: wdCartonId,
        unit_code: 'carton',
        base_unit_code: 'pcs',
        conversion_factor: '24.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '1.000',
        base_quantity: '24.000',
        unit_price: '7.800',
        total: '7.800',
        line_cogs: '6.000',
        returned_cogs: null,
      }],
      otherMovementsBeforeVoid: [{
        item_id: wdA.itemId,
        type: 'out',
        quantity: '24.000',
        reference_type: 'sale',
        reference_id: otherSaleId,
        warehouse_id: a.warehouseId,
        branch_id: a.branchId,
      }],
      targetMovementsBeforeVoid: [{
        item_id: wdA.itemId,
        type: 'out',
        quantity: '24.000',
        reference_type: 'sale',
        reference_id: targetSaleId,
        warehouse_id: a.warehouseId,
        branch_id: a.branchId,
      }],
      glEntriesBeforeVoid: 0,
    })

    // Live carton factor/price change must not affect the stored 24-piece void reversal.
    await pg.query(
      'UPDATE item_units SET conversion_factor = 20, selling_price = $1, version = 2 WHERE tenant_id = $2 AND id = $3',
      ['7.000', a.tenantId, wdCartonId],
    )

    // First real PUT void of the target invoice.
    const firstVoidRes = await voidInvoice(targetSaleId, 'Void second carton line')
    const linesAfterFirstVoid = await orderLinesOf(a.tenantId, orderId)
    const otherLineAfterFirstVoid = linesAfterFirstVoid[0]
    const targetLineAfterFirstVoid = linesAfterFirstVoid[1]
    const targetMovementsAfterFirstVoid = await movementsOfSale(a.tenantId, targetSaleId)
    const voidMovementsAfterFirstVoid = targetMovementsAfterFirstVoid.filter((row) => row.reference_type === 'sale_void')

    expect({
      firstVoidStatus: firstVoidRes.status,
      stockAfterFirstVoid: await stockOf(a, wdA.itemId),
      orderStatusAfterFirstVoid: await orderStatusOf(a.tenantId, orderId),
      otherLineAfterFirstVoid,
      targetLineAfterFirstVoid: {
        id: targetLineAfterFirstVoid.id,
        item_id: targetLineAfterFirstVoid.item_id,
        item_unit_id: targetLineAfterFirstVoid.item_unit_id,
        conversion_factor: targetLineAfterFirstVoid.conversion_factor,
        unit_version: targetLineAfterFirstVoid.unit_version,
        quantity: targetLineAfterFirstVoid.quantity,
        base_quantity: targetLineAfterFirstVoid.base_quantity,
        fulfilled_quantity: targetLineAfterFirstVoid.fulfilled_quantity,
        fulfilled_base_quantity: targetLineAfterFirstVoid.fulfilled_base_quantity,
      },
      otherSaleAfterFirstVoid: await saleOf(a.tenantId, otherSaleId),
      targetSaleStatusAfterFirstVoid: (await saleOf(a.tenantId, targetSaleId)).status,
      otherSaleItemsAfterFirstVoid: await saleItemsOf(a.tenantId, otherSaleId),
      targetSaleItemsAfterFirstVoid: await saleItemsOf(a.tenantId, targetSaleId),
      salesCountAfterFirstVoid: await tableCount(pg, 'sales', a.tenantId),
      otherMovementsAfterFirstVoid: await movementsOfSale(a.tenantId, otherSaleId),
      targetMovementsAfterFirstVoid,
      voidMovementsCountAfterFirstVoid: voidMovementsAfterFirstVoid.length,
      glEntriesAfterFirstVoid: await tableCount(pg, 'gl_entries', a.tenantId),
    }).toEqual({
      firstVoidStatus: 200,
      stockAfterFirstVoid: { current: '96.000', reserved: '72.000' },
      orderStatusAfterFirstVoid: 'partially_fulfilled',
      otherLineAfterFirstVoid: otherLineBeforeVoid,
      targetLineAfterFirstVoid: {
        id: targetLine.id,
        item_id: wdA.itemId,
        item_unit_id: wdCartonId,
        conversion_factor: '24.000000000',
        unit_version: 1,
        quantity: '2.000',
        base_quantity: '48.000',
        fulfilled_quantity: '0.000',
        fulfilled_base_quantity: '0.000',
      },
      otherSaleAfterFirstVoid: otherSaleBeforeVoid,
      targetSaleStatusAfterFirstVoid: 'void',
      otherSaleItemsAfterFirstVoid: otherSaleItemsBeforeVoid,
      targetSaleItemsAfterFirstVoid: targetSaleItemsBeforeVoid,
      salesCountAfterFirstVoid: 2,
      otherMovementsAfterFirstVoid: otherMovementsBeforeVoid,
      targetMovementsAfterFirstVoid: [
        {
          item_id: wdA.itemId,
          type: 'in',
          quantity: '24.000',
          reference_type: 'sale_void',
          reference_id: targetSaleId,
          warehouse_id: a.warehouseId,
          branch_id: a.branchId,
        },
        {
          item_id: wdA.itemId,
          type: 'out',
          quantity: '24.000',
          reference_type: 'sale',
          reference_id: targetSaleId,
          warehouse_id: a.warehouseId,
          branch_id: a.branchId,
        },
      ],
      voidMovementsCountAfterFirstVoid: 1,
      glEntriesAfterFirstVoid: 0,
    })

    // Repeated PUT void must fail without duplicating any stock, reservation,
    // counter, movement or invoice effect.
    const afterFirstVoidA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const secondVoidRes = await voidInvoice(targetSaleId, 'Void second carton line')
    const secondVoidBody = (await secondVoidRes.json()) as { error?: unknown }

    expect({
      secondVoidStatus: secondVoidRes.status,
      secondVoidError: secondVoidBody.error,
      usableError: hasUsableError(secondVoidBody),
    }).toEqual({
      secondVoidStatus: 400,
      secondVoidError: 'This sale has already been voided',
      usableError: true,
    })
    await expectUnchanged(pg, a.tenantId, afterFirstVoidA)

    // Tenant B remains isolated and untouched.
    expect({
      orderVisibleToB: await visibleIdsInB('sales_orders', orderId),
      otherSaleVisibleToB: await visibleIdsInB('sales', otherSaleId),
      targetSaleVisibleToB: await visibleIdsInB('sales', targetSaleId),
    }).toEqual({
      orderVisibleToB: [],
      otherSaleVisibleToB: [],
      targetSaleVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('audit MEDIUM #8 voids an invoice for a confirmed sales order with only a non-catalogue line, restoring fulfilled_quantity to 0.000 and status to confirmed', async () => {
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const orderId = await createAndConfirmOrder(a, [
      { itemId: null, itemName: 'Custom Non-Catalogue Service', quantity: '2.000', unitPrice: 5 },
    ])
    const linesAtConfirm = await orderLinesOf(a.tenantId, orderId)
    expect(linesAtConfirm).toHaveLength(1)
    const [serviceLine] = linesAtConfirm
    expect(serviceLine.item_id).toBeNull()
    expect(serviceLine.quantity).toBe('2.000')
    expect(serviceLine.fulfilled_quantity).toBe('0.000')
    // Migration 0183's uom_sales_order_items_counter_sync_trg mirrors fulfilled_quantity into fulfilled_base_quantity when item_unit_id IS NULL.
    expect(serviceLine.fulfilled_base_quantity).toBe('0.000')
    expect(await orderStatusOf(a.tenantId, orderId)).toBe('confirmed')
    expect(await stockOf(a, wdA.itemId)).toEqual({ current: '120.000', reserved: '0.000' })

    const invoiceRes = await invoiceOrder(orderId, {
      fulfilledQuantities: { [serviceLine.id]: 2 },
    })
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId((await invoiceRes.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null })

    const [lineAfterInvoice] = await orderLinesOf(a.tenantId, orderId)
    expect(lineAfterInvoice.fulfilled_quantity).toBe('2.000')
    expect(lineAfterInvoice.fulfilled_base_quantity).toBe('2.000')
    expect(await orderStatusOf(a.tenantId, orderId)).toBe('fulfilled')
    const [saleItemBeforeVoid] = await saleItemsOf(a.tenantId, saleId)
    expect(saleItemBeforeVoid.item_id).toBeNull()
    expect(saleItemBeforeVoid.sales_order_item_id).toBe(serviceLine.id)
    expect(saleItemBeforeVoid.quantity).toBe('2.000')

    const voidRes = await voidInvoice(saleId, 'Void non-catalogue service invoice')
    const [lineAfterVoid] = await orderLinesOf(a.tenantId, orderId)

    expect({
      voidStatus: voidRes.status,
      saleStatus: (await saleOf(a.tenantId, saleId)).status,
      orderStatus: await orderStatusOf(a.tenantId, orderId),
      fulfilledQuantity: lineAfterVoid.fulfilled_quantity,
      fulfilledBaseQuantity: lineAfterVoid.fulfilled_base_quantity,
      stockAfterVoid: await stockOf(a, wdA.itemId),
      movements: await movementsOfSale(a.tenantId, saleId),
      orderVisibleToB: await visibleIdsInB('sales_orders', orderId),
      saleVisibleToB: await visibleIdsInB('sales', saleId),
    }).toEqual({
      voidStatus: 200,
      saleStatus: 'void',
      orderStatus: 'confirmed',
      fulfilledQuantity: '0.000',
      fulfilledBaseQuantity: '0.000',
      stockAfterVoid: { current: '120.000', reserved: '0.000' },
      movements: [],
      orderVisibleToB: [],
      saleVisibleToB: [],
    })
    await expectUnchanged(pg, b.tenantId, beforeB)
  })
})
