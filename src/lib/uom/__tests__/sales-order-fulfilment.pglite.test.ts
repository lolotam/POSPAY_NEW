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
import { UOM_ERROR_STATUS } from '@/lib/uom/errors'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(async () => mockSession), resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id) }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { POST as createSalesOrderRoute } from '@/app/api/sales-orders/route'
import { PUT as updateSalesOrderRoute } from '@/app/api/sales-orders/[id]/route'
import { POST as createSalesOrderInvoiceRoute } from '@/app/api/sales-orders/[id]/create-invoice/route'

jest.setTimeout(300000)

const SNAPSHOT_TABLES = [
  'sales_orders',
  'sales_order_items',
  'sales',
  'sale_items',
  'warehouse_stock',
  'stock_movements',
  'gl_entries',
] as const

const WORK_ORDER_SNAPSHOT_TABLES = [
  ...SNAPSHOT_TABLES,
  'work_orders',
  'work_order_parts',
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
  id: string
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

interface CounterRow {
  series: string
  last_value: string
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

function requireLine(lines: OrderLineRow[], itemName: string): OrderLineRow {
  const line = lines.find((candidate) => candidate.item_name === itemName)
  if (!line) {
    throw new Error(`Missing sales order line: ${itemName}`)
  }
  return line
}

function requireSaleId(body: { sale?: { id?: unknown; salesOrderId?: unknown } | null }): string {
  if (typeof body.sale?.id !== 'string' || body.sale.id.length === 0) {
    throw new Error('Expected invoice response to return sale.id')
  }
  return body.sale.id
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

describe('sales orders UOM fulfilment snapshots, line lineage and atomic refusals (T066/T076)', () => {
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
       ORDER BY item_name, id`,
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
      `SELECT id, sale_id, sales_order_item_id, item_id, item_name,
              item_unit_id, unit_code, base_unit_code,
              conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment,
              unit_version, quantity::text AS quantity,
              base_quantity::text AS base_quantity,
              unit_price::text AS unit_price, total::text AS total,
              line_cogs::text AS line_cogs, returned_cogs::text AS returned_cogs
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY item_name, id`,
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
       ORDER BY id`,
      [tenantId, saleId],
    )
    return res.rows
  }

  async function countersOf(tenantId: string): Promise<CounterRow[]> {
    const res = await pg.query<CounterRow>(
      'SELECT series, last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 ORDER BY series',
      [tenantId],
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

  async function createThreeCartonOrder(tenant: UomTenantFixture, fixture: ReferenceFixture): Promise<string> {
    const cartonId = requireCartonMappingId(fixture, tenant.slug)
    return createAndConfirmOrder(tenant, [{
      itemId: fixture.itemId,
      itemName: 'Fixture W Carton',
      quantity: 3,
      unitPrice: 8.4,
      itemUnitId: cartonId,
      unitVersion: 1,
    }])
  }

  async function invoiceOrder(orderId: string, body: Record<string, unknown>) {
    mockSession = makeSession(a)
    return createSalesOrderInvoice(
      jsonRequest(`http://localhost/api/sales-orders/${orderId}/create-invoice`, 'POST', body),
      { params: Promise.resolve({ id: orderId }) },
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
    a = await createUomTenant(pg, 'uom-so-ful-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-so-ful-b-' + caseSeq)
    wA = await seedReferenceFixture(pg, a, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '96.000', '0.000')
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 FR-047 AC-2 and FR-049 invoice 1 of 3 accepted W cartons after live factor change preserving snapshot, line_cogs and releasing only remainder on cancel', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    expect(await itemCostOf(a.tenantId, wA.itemId)).toBe('0.250')

    // Unrelated confirmed reservation on the same item must survive partial invoice and remainder cancel.
    const unrelatedOrderId = await createAndConfirmOrder(a, [{
      itemId: wA.itemId,
      itemName: 'Unrelated W Piece',
      quantity: 5,
      unitPrice: 0.35,
      itemUnitId: wA.baseMappingId,
      unitVersion: 1,
    }])
    const unrelatedLineId = requireLine(await orderLinesOf(a.tenantId, unrelatedOrderId), 'Unrelated W Piece').id

    const orderId = await createThreeCartonOrder(a, wA)
    const cartonLineId = requireLine(await orderLinesOf(a.tenantId, orderId), 'Fixture W Carton').id
    const stockBeforeInvoice = await stockOf(a, wA.itemId)

    // Mutate the live carton definition after confirmation; accepted snapshot stays 24 / v1 / 8.400.
    // items.cost_price remains 0.250 (locked valuation at invoice issue per plan §1.6).
    await pg.query(
      'UPDATE item_units SET conversion_factor = 20, selling_price = $1, version = 2 WHERE tenant_id = $2 AND id = $3',
      ['7.000', a.tenantId, cartonId],
    )

    const invoiceRes = await invoiceOrder(orderId, { fulfilledQuantities: { [cartonLineId]: 1 } })
    const invoiceBody = (await invoiceRes.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null }
    expect(invoiceRes.status).toBe(200)
    const saleId = requireSaleId(invoiceBody)
    const saleItemsAfterInvoice = await saleItemsOf(a.tenantId, saleId)
    const orderLinesAfterInvoice = await orderLinesOf(a.tenantId, orderId)
    const stockAfterInvoice = await stockOf(a, wA.itemId)

    expect({
      salesOrderId: invoiceBody.sale?.salesOrderId,
      sale: await saleOf(a.tenantId, saleId),
      saleItems: saleItemsAfterInvoice.map(({ id: _id, ...rest }) => rest),
      orderStatus: await orderStatusOf(a.tenantId, orderId),
      orderLines: orderLinesAfterInvoice,
      stockBeforeInvoice,
      stockAfterInvoice,
      movements: await movementsOfSale(a.tenantId, saleId),
      glEntries: await tableCount(pg, 'gl_entries', a.tenantId),
      visibleOrderInB: await visibleIdsInB('sales_orders', orderId),
      visibleSaleInB: await visibleIdsInB('sales', saleId),
    }).toEqual({
      salesOrderId: orderId,
      sale: {
        id: saleId,
        sales_order_id: orderId,
        status: 'pending',
        subtotal: '8.400',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '8.400',
      },
      saleItems: [{
        sale_id: saleId,
        sales_order_item_id: cartonLineId,
        item_id: wA.itemId,
        item_name: 'Fixture W Carton',
        item_unit_id: cartonId,
        unit_code: 'carton',
        base_unit_code: 'pcs',
        conversion_factor: '24.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '1.000',
        base_quantity: '24.000',
        unit_price: '8.400',
        total: '8.400',
        line_cogs: '6.000',
        returned_cogs: null,
      }],
      orderStatus: 'partially_fulfilled',
      orderLines: [{
        id: cartonLineId,
        item_id: wA.itemId,
        item_name: 'Fixture W Carton',
        item_unit_id: cartonId,
        unit_code: 'carton',
        base_unit_code: 'pcs',
        conversion_factor: '24.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '3.000',
        base_quantity: '72.000',
        fulfilled_quantity: '1.000',
        fulfilled_base_quantity: '24.000',
        unit_price: '8.400',
        total: '25.200',
      }],
      stockBeforeInvoice: { current: '96.000', reserved: '77.000' },
      stockAfterInvoice: { current: '72.000', reserved: '53.000' },
      movements: [{
        item_id: wA.itemId,
        type: 'out',
        quantity: '24.000',
        reference_type: 'sale',
        reference_id: saleId,
        warehouse_id: a.warehouseId,
        branch_id: a.branchId,
      }],
      glEntries: 0,
      visibleOrderInB: [],
      visibleSaleInB: [],
    })

    mockSession = makeSession(a)
    const cancelRes = await updateSalesOrder(
      jsonRequest(`http://localhost/api/sales-orders/${orderId}`, 'PUT', {
        status: 'cancelled',
        cancellationReason: 'Cancel remaining 2 cartons',
      }),
      { params: Promise.resolve({ id: orderId }) },
    )
    const unrelatedLineAfterCancel = requireLine(await orderLinesOf(a.tenantId, unrelatedOrderId), 'Unrelated W Piece')

    expect({
      cancelStatus: cancelRes.status,
      orderStatus: await orderStatusOf(a.tenantId, orderId),
      unrelatedOrderStatus: await orderStatusOf(a.tenantId, unrelatedOrderId),
      stockAfterCancel: await stockOf(a, wA.itemId),
      salesCount: await tableCount(pg, 'sales', a.tenantId),
      saleItemsAfterCancel: await saleItemsOf(a.tenantId, saleId),
      orderLinesAfterCancel: await orderLinesOf(a.tenantId, orderId),
      unrelatedLineFulfilled: {
        id: unrelatedLineAfterCancel.id,
        fulfilled_quantity: unrelatedLineAfterCancel.fulfilled_quantity,
        fulfilled_base_quantity: unrelatedLineAfterCancel.fulfilled_base_quantity,
      },
      movementsCount: await tableCount(pg, 'stock_movements', a.tenantId),
      glEntries: await tableCount(pg, 'gl_entries', a.tenantId),
    }).toEqual({
      cancelStatus: 200,
      orderStatus: 'cancelled',
      unrelatedOrderStatus: 'confirmed',
      stockAfterCancel: { current: '72.000', reserved: '5.000' },
      salesCount: 1,
      saleItemsAfterCancel: saleItemsAfterInvoice,
      orderLinesAfterCancel: orderLinesAfterInvoice,
      unrelatedLineFulfilled: {
        id: unrelatedLineId,
        fulfilled_quantity: '0.000',
        fulfilled_base_quantity: '0.000',
      },
      movementsCount: 1,
      glEntries: 0,
    })

    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-048 AC-1..3 keeps same-item carton and piece source lines independent across partial fulfilment, snapshots, line_cogs and remaining allowances', async () => {
    const wdA = await seedReferenceFixture(pg, a, 'WD')
    const wdCartonId = requireCartonMappingId(wdA, 'WD')
    await setStock(pg, a.tenantId, a.warehouseId, wdA.itemId, '96.000', '0.000')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    expect(await itemCostOf(a.tenantId, wdA.itemId)).toBe('0.250')

    const orderId = await createAndConfirmOrder(a, [
      { itemId: wdA.itemId, itemName: 'WD Carton', quantity: 1, unitPrice: 7.8, itemUnitId: wdCartonId, unitVersion: 1 },
      { itemId: wdA.itemId, itemName: 'WD Piece', quantity: 5, unitPrice: 0.35, itemUnitId: wdA.baseMappingId, unitVersion: 1 },
    ])
    const lines = await orderLinesOf(a.tenantId, orderId)
    const cartonLineId = requireLine(lines, 'WD Carton').id
    const pieceLineId = requireLine(lines, 'WD Piece').id

    // Invoice 3 of 5 pieces first; carton line remains completely open.
    const firstRes = await invoiceOrder(orderId, { fulfilledQuantities: { [cartonLineId]: 0, [pieceLineId]: 3 } })
    const firstBody = (await firstRes.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null }
    expect(firstRes.status).toBe(200)
    const firstSaleId = requireSaleId(firstBody)
    const firstSaleItems = await saleItemsOf(a.tenantId, firstSaleId)
    const linesAfterFirst = await orderLinesOf(a.tenantId, orderId)

    expect({
      firstSale: await saleOf(a.tenantId, firstSaleId),
      firstSaleItems: firstSaleItems.map(({ id: _id, ...rest }) => rest),
      orderStatus: await orderStatusOf(a.tenantId, orderId),
      stock: await stockOf(a, wdA.itemId),
      cartonFulfilled: {
        fulfilled_quantity: requireLine(linesAfterFirst, 'WD Carton').fulfilled_quantity,
        fulfilled_base_quantity: requireLine(linesAfterFirst, 'WD Carton').fulfilled_base_quantity,
      },
      pieceFulfilled: {
        fulfilled_quantity: requireLine(linesAfterFirst, 'WD Piece').fulfilled_quantity,
        fulfilled_base_quantity: requireLine(linesAfterFirst, 'WD Piece').fulfilled_base_quantity,
      },
      movements: await movementsOfSale(a.tenantId, firstSaleId),
    }).toEqual({
      firstSale: {
        id: firstSaleId,
        sales_order_id: orderId,
        status: 'pending',
        subtotal: '1.050',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '1.050',
      },
      firstSaleItems: [{
        sale_id: firstSaleId,
        sales_order_item_id: pieceLineId,
        item_id: wdA.itemId,
        item_name: 'WD Piece',
        item_unit_id: wdA.baseMappingId,
        unit_code: 'pcs',
        base_unit_code: 'pcs',
        conversion_factor: '1.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '3.000',
        base_quantity: '3.000',
        unit_price: '0.350',
        total: '1.050',
        line_cogs: '0.750',
        returned_cogs: null,
      }],
      orderStatus: 'partially_fulfilled',
      stock: { current: '93.000', reserved: '26.000' },
      cartonFulfilled: { fulfilled_quantity: '0.000', fulfilled_base_quantity: '0.000' },
      pieceFulfilled: { fulfilled_quantity: '3.000', fulfilled_base_quantity: '3.000' },
      movements: [{
        item_id: wdA.itemId,
        type: 'out',
        quantity: '3.000',
        reference_type: 'sale',
        reference_id: firstSaleId,
        warehouse_id: a.warehouseId,
        branch_id: a.branchId,
      }],
    })

    // Live carton factor/price change must not affect the still-open carton line.
    await pg.query(
      'UPDATE item_units SET conversion_factor = 20, selling_price = $1, version = 2 WHERE tenant_id = $2 AND id = $3',
      ['7.000', a.tenantId, wdCartonId],
    )

    // Piece line overrun fails even though 24 base pieces remain open on the carton line.
    const beforeOverA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const countersBeforeOverA = await countersOf(a.tenantId)
    const overRes = await invoiceOrder(orderId, { fulfilledQuantities: { [cartonLineId]: 0, [pieceLineId]: 3 } })
    const overBody = (await overRes.json()) as { code?: unknown; error?: unknown }
    expect({
      status: overRes.status,
      code: overBody.code,
      usableError: hasUsableError(overBody),
      counters: await countersOf(a.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_FULFILMENT_OVER_QUANTITY,
      code: 'UOM_FULFILMENT_OVER_QUANTITY',
      usableError: true,
      counters: countersBeforeOverA,
    })
    await expectUnchanged(pg, a.tenantId, beforeOverA)

    // Invoice the carton line separately; piece line counters remain at 3 / 3.000.
    const secondRes = await invoiceOrder(orderId, { fulfilledQuantities: { [cartonLineId]: 1, [pieceLineId]: 0 } })
    const secondBody = (await secondRes.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null }
    expect(secondRes.status).toBe(200)
    const secondSaleId = requireSaleId(secondBody)
    const linesAfterSecond = await orderLinesOf(a.tenantId, orderId)

    expect({
      secondSale: await saleOf(a.tenantId, secondSaleId),
      secondSaleItems: (await saleItemsOf(a.tenantId, secondSaleId)).map(({ id: _id, ...rest }) => rest),
      orderStatus: await orderStatusOf(a.tenantId, orderId),
      stock: await stockOf(a, wdA.itemId),
      cartonFulfilled: {
        fulfilled_quantity: requireLine(linesAfterSecond, 'WD Carton').fulfilled_quantity,
        fulfilled_base_quantity: requireLine(linesAfterSecond, 'WD Carton').fulfilled_base_quantity,
      },
      pieceFulfilled: {
        fulfilled_quantity: requireLine(linesAfterSecond, 'WD Piece').fulfilled_quantity,
        fulfilled_base_quantity: requireLine(linesAfterSecond, 'WD Piece').fulfilled_base_quantity,
      },
      movements: await movementsOfSale(a.tenantId, secondSaleId),
    }).toEqual({
      secondSale: {
        id: secondSaleId,
        sales_order_id: orderId,
        status: 'pending',
        subtotal: '7.800',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '7.800',
      },
      secondSaleItems: [{
        sale_id: secondSaleId,
        sales_order_item_id: cartonLineId,
        item_id: wdA.itemId,
        item_name: 'WD Carton',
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
      orderStatus: 'partially_fulfilled',
      stock: { current: '69.000', reserved: '2.000' },
      cartonFulfilled: { fulfilled_quantity: '1.000', fulfilled_base_quantity: '24.000' },
      pieceFulfilled: { fulfilled_quantity: '3.000', fulfilled_base_quantity: '3.000' },
      movements: [{
        item_id: wdA.itemId,
        type: 'out',
        quantity: '24.000',
        reference_type: 'sale',
        reference_id: secondSaleId,
        warehouse_id: a.warehouseId,
        branch_id: a.branchId,
      }],
    })

    // Fulfilling the final 2 pieces completes the order with zero remaining reservation.
    const thirdRes = await invoiceOrder(orderId, { fulfilledQuantities: { [cartonLineId]: 0, [pieceLineId]: 2 } })
    const thirdBody = (await thirdRes.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null }
    expect(thirdRes.status).toBe(200)
    const thirdSaleId = requireSaleId(thirdBody)
    const linesAfterThird = await orderLinesOf(a.tenantId, orderId)

    expect({
      thirdSale: await saleOf(a.tenantId, thirdSaleId),
      thirdSaleItems: (await saleItemsOf(a.tenantId, thirdSaleId)).map(({ id: _id, ...rest }) => rest),
      orderStatus: await orderStatusOf(a.tenantId, orderId),
      stock: await stockOf(a, wdA.itemId),
      cartonFulfilled: {
        fulfilled_quantity: requireLine(linesAfterThird, 'WD Carton').fulfilled_quantity,
        fulfilled_base_quantity: requireLine(linesAfterThird, 'WD Carton').fulfilled_base_quantity,
      },
      pieceFulfilled: {
        fulfilled_quantity: requireLine(linesAfterThird, 'WD Piece').fulfilled_quantity,
        fulfilled_base_quantity: requireLine(linesAfterThird, 'WD Piece').fulfilled_base_quantity,
      },
      movements: await movementsOfSale(a.tenantId, thirdSaleId),
      glEntries: await tableCount(pg, 'gl_entries', a.tenantId),
    }).toEqual({
      thirdSale: {
        id: thirdSaleId,
        sales_order_id: orderId,
        status: 'pending',
        subtotal: '0.700',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '0.700',
      },
      thirdSaleItems: [{
        sale_id: thirdSaleId,
        sales_order_item_id: pieceLineId,
        item_id: wdA.itemId,
        item_name: 'WD Piece',
        item_unit_id: wdA.baseMappingId,
        unit_code: 'pcs',
        base_unit_code: 'pcs',
        conversion_factor: '1.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '2.000',
        base_quantity: '2.000',
        unit_price: '0.350',
        total: '0.700',
        line_cogs: '0.500',
        returned_cogs: null,
      }],
      orderStatus: 'fulfilled',
      stock: { current: '67.000', reserved: '0.000' },
      cartonFulfilled: { fulfilled_quantity: '1.000', fulfilled_base_quantity: '24.000' },
      pieceFulfilled: { fulfilled_quantity: '5.000', fulfilled_base_quantity: '5.000' },
      movements: [{
        item_id: wdA.itemId,
        type: 'out',
        quantity: '2.000',
        reference_type: 'sale',
        reference_id: thirdSaleId,
        warehouse_id: a.warehouseId,
        branch_id: a.branchId,
      }],
      glEntries: 0,
    })

    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it.each([
    { label: 'an unknown line id', kind: 'unknown' },
    { label: 'another same-tenant order line id', kind: 'other_order' },
    { label: 'a foreign-tenant order line id', kind: 'foreign_tenant' },
  ] as const)(
    'US5 FR-048 refuses $label with positive quantity alongside a valid order line atomically',
    async ({ kind }) => {
      await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '160.000', '0.000')
      const orderId = await createThreeCartonOrder(a, wA)
      const validLineId = requireLine(await orderLinesOf(a.tenantId, orderId), 'Fixture W Carton').id

      let invalidLineId: string = randomUUID()
      let foreignOrderId: string | null = null
      if (kind === 'other_order') {
        const otherOrderId = await createThreeCartonOrder(a, wA)
        invalidLineId = requireLine(await orderLinesOf(a.tenantId, otherOrderId), 'Fixture W Carton').id
      } else if (kind === 'foreign_tenant') {
        const wB = await seedReferenceFixture(pg, b, 'W')
        await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '96.000', '0.000')
        foreignOrderId = await createThreeCartonOrder(b, wB)
        invalidLineId = requireLine(await orderLinesOf(b.tenantId, foreignOrderId), 'Fixture W Carton').id
      }

      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
      const countersBeforeA = await countersOf(a.tenantId)
      const countersBeforeB = await countersOf(b.tenantId)

      const res = await invoiceOrder(orderId, {
        fulfilledQuantities: {
          [validLineId]: 1,
          [invalidLineId]: 1,
        },
      })
      const body = (await res.json()) as { code?: unknown; error?: unknown }
      const rawBody = JSON.stringify(body)

      expect({
        status: res.status,
        code: body.code,
        usableError: hasUsableError(body),
        leaksForeignData: kind === 'foreign_tenant' && (
          rawBody.includes(b.tenantId)
          || rawBody.includes(b.slug)
          || (foreignOrderId !== null && rawBody.includes(foreignOrderId))
        ),
        countersA: await countersOf(a.tenantId),
        countersB: await countersOf(b.tenantId),
      }).toEqual({
        status: UOM_ERROR_STATUS.UOM_REFERENCE_INVALID,
        code: 'UOM_REFERENCE_INVALID',
        usableError: true,
        leaksForeignData: false,
        countersA: countersBeforeA,
        countersB: countersBeforeB,
      })

      await expectUnchanged(pg, a.tenantId, beforeA)
      await expectUnchanged(pg, b.tenantId, beforeB)
    },
  )

  it('US5 FR-047 AC-2 and FR-048 refuse case-variant UUID keys for the same line when combined fulfilment exceeds remaining allowance', async () => {
    const orderId = await createThreeCartonOrder(a, wA)
    const lowerLineId = requireLine(await orderLinesOf(a.tenantId, orderId), 'Fixture W Carton').id.toLowerCase()
    const upperLineId = lowerLineId.toUpperCase()
    expect(upperLineId).not.toBe(lowerLineId)

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    // createSalesInvoiceSchema uses z.record(z.string().uuid(), ...), which accepts both cases as distinct keys.
    const res = await invoiceOrder(orderId, {
      fulfilledQuantities: {
        [lowerLineId]: 2,
        [upperLineId]: 2,
      },
    })
    const body = (await res.json()) as { code?: unknown; error?: unknown }

    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      countersA: await countersOf(a.tenantId),
      countersB: await countersOf(b.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_FULFILMENT_OVER_QUANTITY,
      code: 'UOM_FULFILMENT_OVER_QUANTITY',
      usableError: true,
      countersA: countersBeforeA,
      countersB: countersBeforeB,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-047 and plan §1.5/§3.5 refuse partial fulfilment 0.001 of 0.002 accepted half-kg line (0.0005 base) with UOM_QTY_NOT_REPRESENTABLE and no side effects', async () => {
    const fA = await seedReferenceFixture(pg, a, 'F')
    const halfKgUnit = await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'half_kg', 'Half Kilogram', 'نصف كيلوغرام')
       ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
       RETURNING id`,
      [a.tenantId],
    )
    const halfKgMapping = await pg.query<{ id: string }>(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, selling_price, is_active, version
       ) VALUES ($1, $2, $3, '0.500000000', '0.0010', false, true, true, false, false, false, '5.000', true, 1)
       RETURNING id`,
      [a.tenantId, fA.itemId, halfKgUnit.rows[0].id],
    )
    const halfKgMappingId = halfKgMapping.rows[0].id

    const orderId = await createAndConfirmOrder(a, [{
      itemId: fA.itemId,
      itemName: 'Half Kg Pack',
      quantity: 0.002,
      unitPrice: 5,
      itemUnitId: halfKgMappingId,
      unitVersion: 1,
    }])
    const acceptedLine = requireLine(await orderLinesOf(a.tenantId, orderId), 'Half Kg Pack')
    expect({
      item_unit_id: acceptedLine.item_unit_id,
      unit_code: acceptedLine.unit_code,
      base_unit_code: acceptedLine.base_unit_code,
      conversion_factor: acceptedLine.conversion_factor,
      quantity_increment: acceptedLine.quantity_increment,
      unit_version: acceptedLine.unit_version,
      quantity: acceptedLine.quantity,
      base_quantity: acceptedLine.base_quantity,
      fulfilled_quantity: acceptedLine.fulfilled_quantity,
      fulfilled_base_quantity: acceptedLine.fulfilled_base_quantity,
      unit_price: acceptedLine.unit_price,
      total: acceptedLine.total,
      stock: await stockOf(a, fA.itemId),
    }).toEqual({
      item_unit_id: halfKgMappingId,
      unit_code: 'half_kg',
      base_unit_code: 'kg',
      conversion_factor: '0.500000000',
      quantity_increment: '0.0010',
      unit_version: 1,
      quantity: '0.002',
      base_quantity: '0.001',
      fulfilled_quantity: '0.000',
      fulfilled_base_quantity: '0.000',
      unit_price: '5.000',
      total: '0.010',
      stock: { current: '10.000', reserved: '0.001' },
    })

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    // 0.001 satisfies increment 0.0010 and remaining 0.002, but 0.001 * 0.5 = 0.0005 base cannot fit numeric(12,3).
    const res = await invoiceOrder(orderId, { fulfilledQuantities: { [acceptedLine.id]: 0.001 } })
    const body = (await res.json()) as { code?: unknown; error?: unknown }

    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      countersA: await countersOf(a.tenantId),
      countersB: await countersOf(b.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_QTY_NOT_REPRESENTABLE,
      code: 'UOM_QTY_NOT_REPRESENTABLE',
      usableError: true,
      countersA: countersBeforeA,
      countersB: countersBeforeB,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-047 and plan §1.2 refuse partial fulfilment 0.5 of saved increment-1 W carton line (12 integral base) with UOM_QTY_INCREMENT and no side effects', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const orderId = await createThreeCartonOrder(a, wA)
    const acceptedLine = requireLine(await orderLinesOf(a.tenantId, orderId), 'Fixture W Carton')

    // Relax the live mapping increment after confirmation; fulfilment must enforce the saved snapshot increment 1.0000.
    await pg.query(
      "UPDATE item_units SET quantity_increment = '0.5000', version = 2 WHERE tenant_id = $1 AND id = $2",
      [a.tenantId, cartonId],
    )

    expect({
      quantity_increment: acceptedLine.quantity_increment,
      conversion_factor: acceptedLine.conversion_factor,
      unit_version: acceptedLine.unit_version,
      quantity: acceptedLine.quantity,
      base_quantity: acceptedLine.base_quantity,
      stock: await stockOf(a, wA.itemId),
    }).toEqual({
      quantity_increment: '1.0000',
      conversion_factor: '24.000000000',
      unit_version: 1,
      quantity: '3.000',
      base_quantity: '72.000',
      stock: { current: '96.000', reserved: '72.000' },
    })

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    // 0.5 * 24 = 12 integral base units, yet 0.5 violates the saved increment 1.0000.
    const res = await invoiceOrder(orderId, { fulfilledQuantities: { [acceptedLine.id]: 0.5 } })
    const body = (await res.json()) as { code?: unknown; error?: unknown }

    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      countersA: await countersOf(a.tenantId),
      countersB: await countersOf(b.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_QTY_INCREMENT,
      code: 'UOM_QTY_INCREMENT',
      usableError: true,
      countersA: countersBeforeA,
      countersB: countersBeforeB,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-047 and plan §1.2 refuse partial fulfilment 0.1 of whole-piece carton line with saved increment 0.1000 (2.4 base) with UOM_QTY_NOT_DIVISIBLE and no side effects', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    // Valid scale-3 increment per plan §1.2 and spec Edge Cases: commercial 0.1 is allowed while physical W stock requires whole pieces.
    await pg.query(
      "UPDATE item_units SET quantity_increment = '0.1000', version = 2 WHERE tenant_id = $1 AND id = $2",
      [a.tenantId, cartonId],
    )

    const orderId = await createAndConfirmOrder(a, [{
      itemId: wA.itemId,
      itemName: 'Fixture W Carton',
      quantity: 1,
      unitPrice: 8.4,
      itemUnitId: cartonId,
      unitVersion: 2,
    }])
    const acceptedLine = requireLine(await orderLinesOf(a.tenantId, orderId), 'Fixture W Carton')
    expect({
      quantity_increment: acceptedLine.quantity_increment,
      conversion_factor: acceptedLine.conversion_factor,
      unit_version: acceptedLine.unit_version,
      quantity: acceptedLine.quantity,
      base_quantity: acceptedLine.base_quantity,
      stock: await stockOf(a, wA.itemId),
    }).toEqual({
      quantity_increment: '0.1000',
      conversion_factor: '24.000000000',
      unit_version: 2,
      quantity: '1.000',
      base_quantity: '24.000',
      stock: { current: '96.000', reserved: '24.000' },
    })

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    // 0.1 passes increment 0.1000 and representability (2.400), but 2.4 pieces violates whole-piece stock.
    const res = await invoiceOrder(orderId, { fulfilledQuantities: { [acceptedLine.id]: 0.1 } })
    const body = (await res.json()) as { code?: unknown; error?: unknown }

    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      countersA: await countersOf(a.tenantId),
      countersB: await countersOf(b.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_QTY_NOT_DIVISIBLE,
      code: 'UOM_QTY_NOT_DIVISIBLE',
      usableError: true,
      countersA: countersBeforeA,
      countersB: countersBeforeB,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  async function createOneCartonOrder(tenant: UomTenantFixture, fixture: ReferenceFixture): Promise<string> {
    const cartonId = requireCartonMappingId(fixture, tenant.slug)
    return createAndConfirmOrder(tenant, [{
      itemId: fixture.itemId,
      itemName: 'Fixture W Carton',
      quantity: 1,
      unitPrice: 8.4,
      itemUnitId: cartonId,
      unitVersion: 1,
    }])
  }

  async function seedActiveWorkOrderPart(
    tenant: UomTenantFixture,
    itemId: string,
    orderNo: string,
    quantity: number,
  ): Promise<void> {
    const vehicle = await pg.query<{ id: string }>(
      `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
       VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
      [tenant.tenantId, tenant.customerId, 'SO-FUL-' + caseSeq],
    )
    const total = (quantity * 0.35).toFixed(3)
    const wo = await pg.query<{ id: string }>(
      `INSERT INTO work_orders (
         tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
         status, priority, odometer_in, subtotal, tax_amount, total, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, 'confirmed', 'normal', 12000, $7, '0.000', $7, $8)
       RETURNING id`,
      [
        tenant.tenantId,
        orderNo,
        tenant.customerId,
        vehicle.rows[0].id,
        tenant.warehouseId,
        tenant.branchId,
        total,
        tenant.userId,
      ],
    )
    await pg.query(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
       VALUES ($1, $2, $3, $4, '0.350', '0.000', $5)`,
      [tenant.tenantId, wo.rows[0].id, itemId, quantity.toFixed(3), total],
    )
  }

  it('US5 FR-047/SC-005 and plan §5.4/§5.6 invoice first 24-piece order at 49 current, 48 persistent and 1 dynamic by crediting only its own reservation', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '49.000', '0.000')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, WORK_ORDER_SNAPSHOT_TABLES)

    const firstOrderId = await createOneCartonOrder(a, wA)
    const secondOrderId = await createOneCartonOrder(a, wA)
    await seedActiveWorkOrderPart(a, wA.itemId, 'WO-SO-FUL-FIT-' + caseSeq, 1)

    const firstLineId = requireLine(await orderLinesOf(a.tenantId, firstOrderId), 'Fixture W Carton').id
    const secondLineBefore = requireLine(await orderLinesOf(a.tenantId, secondOrderId), 'Fixture W Carton')
    const stockBefore = await stockOf(a, wA.itemId)
    const woBefore = await captureTenantSnapshot(pg, a.tenantId, ['work_orders', 'work_order_parts'])

    // 49 current - (48 persistent - 24 own) - 1 dynamic = 24 available >= 24 demand.
    const res = await invoiceOrder(firstOrderId, { fulfilledQuantities: { [firstLineId]: 1 } })
    const body = (await res.json()) as { sale?: { id?: unknown; salesOrderId?: unknown } | null }
    expect(res.status).toBe(200)
    const saleId = requireSaleId(body)
    const firstLineAfter = requireLine(await orderLinesOf(a.tenantId, firstOrderId), 'Fixture W Carton')
    const secondLineAfter = requireLine(await orderLinesOf(a.tenantId, secondOrderId), 'Fixture W Carton')

    expect({
      salesOrderId: body.sale?.salesOrderId,
      stockBefore,
      stockAfter: await stockOf(a, wA.itemId),
      sale: await saleOf(a.tenantId, saleId),
      saleItems: (await saleItemsOf(a.tenantId, saleId)).map(({ id: _id, ...rest }) => rest),
      firstOrderStatus: await orderStatusOf(a.tenantId, firstOrderId),
      firstLineFulfilled: {
        fulfilled_quantity: firstLineAfter.fulfilled_quantity,
        fulfilled_base_quantity: firstLineAfter.fulfilled_base_quantity,
      },
      secondOrderStatus: await orderStatusOf(a.tenantId, secondOrderId),
      secondLineUnchanged: secondLineAfter,
      movements: await movementsOfSale(a.tenantId, saleId),
      glEntries: await tableCount(pg, 'gl_entries', a.tenantId),
    }).toEqual({
      salesOrderId: firstOrderId,
      stockBefore: { current: '49.000', reserved: '48.000' },
      stockAfter: { current: '25.000', reserved: '24.000' },
      sale: {
        id: saleId,
        sales_order_id: firstOrderId,
        status: 'pending',
        subtotal: '8.400',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '8.400',
      },
      saleItems: [{
        sale_id: saleId,
        sales_order_item_id: firstLineId,
        item_id: wA.itemId,
        item_name: 'Fixture W Carton',
        item_unit_id: cartonId,
        unit_code: 'carton',
        base_unit_code: 'pcs',
        conversion_factor: '24.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '1.000',
        base_quantity: '24.000',
        unit_price: '8.400',
        total: '8.400',
        line_cogs: '6.000',
        returned_cogs: null,
      }],
      firstOrderStatus: 'fulfilled',
      firstLineFulfilled: {
        fulfilled_quantity: '1.000',
        fulfilled_base_quantity: '24.000',
      },
      secondOrderStatus: 'confirmed',
      secondLineUnchanged: secondLineBefore,
      movements: [{
        item_id: wA.itemId,
        type: 'out',
        quantity: '24.000',
        reference_type: 'sale',
        reference_id: saleId,
        warehouse_id: a.warehouseId,
        branch_id: a.branchId,
      }],
      glEntries: 0,
    })

    await expectUnchanged(pg, a.tenantId, woBefore)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-047/SC-005 and plan §5.4/§5.6 refuse invoicing first 24-piece order after count drops to 48 current with 48 persistent and 1 dynamic', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '49.000', '0.000')
    const firstOrderId = await createOneCartonOrder(a, wA)
    await createOneCartonOrder(a, wA)
    await seedActiveWorkOrderPart(a, wA.itemId, 'WO-SO-FUL-SHORT-' + caseSeq, 1)

    // Intervening physical count decrease by 1 after confirmation leaves 48 - (48 - 24) - 1 = 23 < 24.
    await pg.query(
      "UPDATE warehouse_stock SET current_stock = '48.000' WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3",
      [a.tenantId, a.warehouseId, wA.itemId],
    )
    expect(await stockOf(a, wA.itemId)).toEqual({ current: '48.000', reserved: '48.000' })

    const firstLineId = requireLine(await orderLinesOf(a.tenantId, firstOrderId), 'Fixture W Carton').id
    const beforeA = await captureTenantSnapshot(pg, a.tenantId, WORK_ORDER_SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, WORK_ORDER_SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    const res = await invoiceOrder(firstOrderId, { fulfilledQuantities: { [firstLineId]: 1 } })
    const body = (await res.json()) as { code?: unknown; error?: unknown }

    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      countersA: await countersOf(a.tenantId),
      countersB: await countersOf(b.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      countersA: countersBeforeA,
      countersB: countersBeforeB,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-047/SC-005 and plan §5.4/§5.6 refuse invoicing second 24-piece order at 47 current and 48 persistent without dynamic commitments', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '49.000', '0.000')
    await createOneCartonOrder(a, wA)
    const secondOrderId = await createOneCartonOrder(a, wA)

    // No dynamic commitments: count drops to 47 after confirmation, leaving 47 - (48 - 24) = 23 < 24.
    await pg.query(
      "UPDATE warehouse_stock SET current_stock = '47.000' WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3",
      [a.tenantId, a.warehouseId, wA.itemId],
    )
    expect({
      stock: await stockOf(a, wA.itemId),
      workOrders: await tableCount(pg, 'work_orders', a.tenantId),
    }).toEqual({
      stock: { current: '47.000', reserved: '48.000' },
      workOrders: 0,
    })

    const secondLineId = requireLine(await orderLinesOf(a.tenantId, secondOrderId), 'Fixture W Carton').id
    const beforeA = await captureTenantSnapshot(pg, a.tenantId, WORK_ORDER_SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, WORK_ORDER_SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    const res = await invoiceOrder(secondOrderId, { fulfilledQuantities: { [secondLineId]: 1 } })
    const body = (await res.json()) as { code?: unknown; error?: unknown }

    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      countersA: await countersOf(a.tenantId),
      countersB: await countersOf(b.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      countersA: countersBeforeA,
      countersB: countersBeforeB,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })
})
