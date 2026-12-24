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

jest.setTimeout(300000)

interface OrderRow {
  id: string
  status: string
  subtotal: string
  discount_amount: string
  tax_amount: string
  total: string
  confirmed_at: Date | string | null
  confirmed_by: string | null
}

interface OrderLineRow {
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
  unit_price: string
  total: string
}

interface StockRow {
  current: string
  reserved: string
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

async function createSalesOrder(...args: Parameters<typeof createSalesOrderRoute>) {
  return requireResponse(await createSalesOrderRoute(...args), 'createSalesOrder')
}

async function updateSalesOrder(...args: Parameters<typeof updateSalesOrderRoute>) {
  return requireResponse(await updateSalesOrderRoute(...args), 'updateSalesOrder')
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

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function hasUsableError(body: { error?: unknown }): boolean {
  return typeof body.error === 'string' && body.error.trim().length > 0
}

describe('sales orders UOM creation, draft edit and confirmation reservations (T066 supplement)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let caseSeq = 0

  async function stockOf(itemId: string): Promise<StockRow> {
    const res = await pg.query<StockRow>(
      'SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [a.tenantId, a.warehouseId, itemId],
    )
    return res.rows[0]
  }

  async function orderOf(orderId: string): Promise<OrderRow> {
    const res = await pg.query<OrderRow>(
      `SELECT id, status, subtotal::text AS subtotal, discount_amount::text AS discount_amount,
              tax_amount::text AS tax_amount, total::text AS total, confirmed_at, confirmed_by
       FROM sales_orders WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, orderId],
    )
    return res.rows[0]
  }

  async function orderLinesOf(orderId: string): Promise<OrderLineRow[]> {
    const res = await pg.query<OrderLineRow>(
      `SELECT item_id, item_name, item_unit_id, unit_code, base_unit_code,
              conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment,
              unit_version, quantity::text AS quantity,
              base_quantity::text AS base_quantity,
              fulfilled_quantity::text AS fulfilled_quantity,
              unit_price::text AS unit_price, total::text AS total
       FROM sales_order_items
       WHERE tenant_id = $1 AND sales_order_id = $2
       ORDER BY item_name, id`,
      [a.tenantId, orderId],
    )
    return res.rows
  }

  async function sideEffectsCount(): Promise<{ sales: number; movements: number; gl: number }> {
    return {
      sales: await tableCount(pg, 'sales', a.tenantId),
      movements: await tableCount(pg, 'stock_movements', a.tenantId),
      gl: await tableCount(pg, 'gl_entries', a.tenantId),
    }
  }

  async function visibleOrderIdsInB(orderId: string): Promise<Array<{ id: string }>> {
    return asAppUser(pg, b.tenantId, async () =>
      (await pg.query<{ id: string }>('SELECT id FROM sales_orders WHERE id = $1', [orderId])).rows,
    )
  }

  function cartonLine(quantity: number | string, itemUnitId: string, unitVersion = 1, itemName = 'Fixture W Carton') {
    return {
      itemId: wA.itemId,
      itemName,
      quantity,
      unitPrice: 8.4,
      itemUnitId,
      unitVersion,
    }
  }

  async function createOrderForA(body: Record<string, unknown>): Promise<string> {
    mockSession = makeSession(a)
    const res = await createSalesOrder(jsonRequest('http://localhost/api/sales-orders', 'POST', {
      customerId: a.customerId,
      warehouseId: a.warehouseId,
      ...body,
    }))
    expect(res.status).toBe(200)
    const json = (await res.json()) as { id?: unknown }
    expect(typeof json.id).toBe('string')
    return json.id as string
  }

  async function putOrderForA(orderId: string, body: Record<string, unknown>) {
    mockSession = makeSession(a)
    return updateSalesOrder(
      jsonRequest(`http://localhost/api/sales-orders/${orderId}`, 'PUT', body),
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
    a = await createUomTenant(pg, 'uom-so-res-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-so-res-b-' + caseSeq)
    wA = await seedReferenceFixture(pg, a, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '96.000', '0.000')
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 FR-047 AC-1 and FR-049 persist draft snapshots and 25.200 KWD pricing for 3 W cartons without reserving stock', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })
    const order = await orderOf(orderId)

    expect({
      order: {
        status: order.status,
        subtotal: order.subtotal,
        discount_amount: order.discount_amount,
        tax_amount: order.tax_amount,
        total: order.total,
        confirmed_at: isoOrNull(order.confirmed_at),
        confirmed_by: order.confirmed_by,
      },
      lines: await orderLinesOf(orderId),
      stock: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
      visibleToB: await visibleOrderIdsInB(orderId),
    }).toEqual({
      order: {
        status: 'draft',
        subtotal: '25.200',
        discount_amount: '0.000',
        tax_amount: '0.000',
        total: '25.200',
        confirmed_at: null,
        confirmed_by: null,
      },
      lines: [{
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
        fulfilled_quantity: '0.000',
        unit_price: '8.400',
        total: '25.200',
      }],
      stock: { current: '96.000', reserved: '0.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      visibleToB: [],
    })
  })

  it('US5 FR-047 and FR-049 reserve final accepted units after editing a draft order before confirmation', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })

    const editRes = await putOrderForA(orderId, {
      uomContractVersion: 1,
      items: [cartonLine(2, cartonId)],
    })
    const draftAfterEdit = await orderOf(orderId)
    const linesAfterEdit = await orderLinesOf(orderId)
    const stockAfterEdit = await stockOf(wA.itemId)

    const confirmRes = await putOrderForA(orderId, { status: 'confirmed' })
    const confirmedOrder = await orderOf(orderId)

    expect({
      editStatus: editRes.status,
      draftStatus: draftAfterEdit.status,
      draftTotal: draftAfterEdit.total,
      linesAfterEdit,
      stockAfterEdit,
      confirmStatus: confirmRes.status,
      confirmedStatus: confirmedOrder.status,
      confirmedTotal: confirmedOrder.total,
      hasConfirmedAt: confirmedOrder.confirmed_at !== null,
      stockAfterConfirm: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      editStatus: 200,
      draftStatus: 'draft',
      draftTotal: '16.800',
      linesAfterEdit: [{
        item_id: wA.itemId,
        item_name: 'Fixture W Carton',
        item_unit_id: cartonId,
        unit_code: 'carton',
        base_unit_code: 'pcs',
        conversion_factor: '24.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '2.000',
        base_quantity: '48.000',
        fulfilled_quantity: '0.000',
        unit_price: '8.400',
        total: '16.800',
      }],
      stockAfterEdit: { current: '96.000', reserved: '0.000' },
      confirmStatus: 200,
      confirmedStatus: 'confirmed',
      confirmedTotal: '16.800',
      hasConfirmedAt: true,
      stockAfterConfirm: { current: '96.000', reserved: '48.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })
  })

  it('US5 FR-047 AC-1 preserves the accepted 72-piece draft snapshot on confirm after carton factor changes to 20', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })

    await pg.query(
      'UPDATE item_units SET conversion_factor = 20, version = 2 WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, cartonId],
    )

    const confirmRes = await putOrderForA(orderId, { status: 'confirmed' })
    const confirmedOrder = await orderOf(orderId)

    expect({
      confirmStatus: confirmRes.status,
      orderStatus: confirmedOrder.status,
      total: confirmedOrder.total,
      lines: await orderLinesOf(orderId),
      stock: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      confirmStatus: 200,
      orderStatus: 'confirmed',
      total: '25.200',
      lines: [{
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
        fulfilled_quantity: '0.000',
        unit_price: '8.400',
        total: '25.200',
      }],
      stock: { current: '96.000', reserved: '72.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })
  })

  it('US5 FR-048 AC-1 preserves separate snapshots and reserves 29 base pieces totaling 9.550 KWD for mixed WD lines', async () => {
    const wdA = await seedReferenceFixture(pg, a, 'WD')
    const wdCartonId = requireCartonMappingId(wdA, 'WD')
    await setStock(pg, a.tenantId, a.warehouseId, wdA.itemId, '96.000', '0.000')

    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [
        { itemId: wdA.itemId, itemName: 'WD Carton', quantity: 1, unitPrice: 7.8, itemUnitId: wdCartonId, unitVersion: 1 },
        { itemId: wdA.itemId, itemName: 'WD Piece', quantity: 5, unitPrice: 0.35, itemUnitId: wdA.baseMappingId, unitVersion: 1 },
      ],
    })
    const draftOrder = await orderOf(orderId)
    const stockBeforeConfirm = await stockOf(wdA.itemId)

    const confirmRes = await putOrderForA(orderId, { status: 'confirmed' })
    const confirmedOrder = await orderOf(orderId)

    expect({
      draftStatus: draftOrder.status,
      draftSubtotal: draftOrder.subtotal,
      draftTotal: draftOrder.total,
      stockBeforeConfirm,
      confirmStatus: confirmRes.status,
      confirmedStatus: confirmedOrder.status,
      confirmedTotal: confirmedOrder.total,
      lines: await orderLinesOf(orderId),
      stockAfterConfirm: await stockOf(wdA.itemId),
      sideEffects: await sideEffectsCount(),
      visibleToB: await visibleOrderIdsInB(orderId),
    }).toEqual({
      draftStatus: 'draft',
      draftSubtotal: '9.550',
      draftTotal: '9.550',
      stockBeforeConfirm: { current: '96.000', reserved: '0.000' },
      confirmStatus: 200,
      confirmedStatus: 'confirmed',
      confirmedTotal: '9.550',
      lines: [
        {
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
          fulfilled_quantity: '0.000',
          unit_price: '7.800',
          total: '7.800',
        },
        {
          item_id: wdA.itemId,
          item_name: 'WD Piece',
          item_unit_id: wdA.baseMappingId,
          unit_code: 'pcs',
          base_unit_code: 'pcs',
          conversion_factor: '1.000000000',
          quantity_increment: '1.0000',
          unit_version: 1,
          quantity: '5.000',
          base_quantity: '5.000',
          fulfilled_quantity: '0.000',
          unit_price: '0.350',
          total: '1.750',
        },
      ],
      stockAfterConfirm: { current: '96.000', reserved: '29.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      visibleToB: [],
    })
  })

  it('US5 FR-047 and FR-048 refuse grouped insufficiency including unrelated reservations with no partial mutations', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '52.000', '0.000')

    // Reserve 24 of 52 via an unrelated confirmed order, leaving 28 available:
    // each line below fits individually (24 <= 28, 5 <= 28) while their sum (29) fails.
    const unrelatedOrderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(1, cartonId, 1, 'Unrelated W Carton')],
    })
    expect((await putOrderForA(unrelatedOrderId, { status: 'confirmed' })).status).toBe(200)
    const unrelatedBefore = await orderOf(unrelatedOrderId)
    const unrelatedLinesBefore = await orderLinesOf(unrelatedOrderId)

    const mixedOrderId = await createOrderForA({
      uomContractVersion: 1,
      items: [
        cartonLine(1, cartonId, 1, 'W Carton'),
        { itemId: wA.itemId, itemName: 'W Piece', quantity: 5, unitPrice: 0.35, itemUnitId: wA.baseMappingId, unitVersion: 1 },
      ],
    })
    const mixedLinesBefore = await orderLinesOf(mixedOrderId)
    const stockBefore = await stockOf(wA.itemId)

    const confirmRes = await putOrderForA(mixedOrderId, { status: 'confirmed' })
    const confirmBody = (await confirmRes.json()) as { code?: unknown; error?: unknown }
    const mixedAfter = await orderOf(mixedOrderId)
    const unrelatedAfter = await orderOf(unrelatedOrderId)

    expect({
      stockBefore,
      status: confirmRes.status,
      code: confirmBody.code,
      usableError: hasUsableError(confirmBody),
      stockAfter: await stockOf(wA.itemId),
      mixedOrder: {
        status: mixedAfter.status,
        total: mixedAfter.total,
        confirmed_at: isoOrNull(mixedAfter.confirmed_at),
        confirmed_by: mixedAfter.confirmed_by,
      },
      mixedLinesUnchanged: await orderLinesOf(mixedOrderId),
      unrelatedOrder: {
        status: unrelatedAfter.status,
        total: unrelatedAfter.total,
        confirmed_at: isoOrNull(unrelatedAfter.confirmed_at),
      },
      unrelatedLinesUnchanged: await orderLinesOf(unrelatedOrderId),
      sideEffects: await sideEffectsCount(),
      tenantBOrders: await tableCount(pg, 'sales_orders', b.tenantId),
    }).toEqual({
      stockBefore: { current: '52.000', reserved: '24.000' },
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      stockAfter: { current: '52.000', reserved: '24.000' },
      mixedOrder: {
        status: 'draft',
        total: '10.150',
        confirmed_at: null,
        confirmed_by: null,
      },
      mixedLinesUnchanged: mixedLinesBefore,
      unrelatedOrder: {
        status: 'confirmed',
        total: unrelatedBefore.total,
        confirmed_at: isoOrNull(unrelatedBefore.confirmed_at),
      },
      unrelatedLinesUnchanged: unrelatedLinesBefore,
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      tenantBOrders: 0,
    })
  })

  it('US5 FR-047 AC-5 does not reserve stock twice when confirming an already-confirmed order', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    // Headroom above 144 ensures a double-reserve bug commits 144 instead of tripping INSUFFICIENT_STOCK.
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '160.000', '0.000')
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })

    const firstRes = await putOrderForA(orderId, { status: 'confirmed' })
    const afterFirst = await orderOf(orderId)
    const stockAfterFirst = await stockOf(wA.itemId)

    const replayRes = await putOrderForA(orderId, { status: 'confirmed' })
    const replayBody = (await replayRes.json()) as { error?: unknown }
    const afterReplay = await orderOf(orderId)

    expect([200, 400, 409]).toContain(replayRes.status)
    expect({
      firstStatus: firstRes.status,
      stockAfterFirst,
      replayUsable: replayRes.status === 200 || hasUsableError(replayBody),
      orderStatusAfterReplay: afterReplay.status,
      confirmedAtUnchanged: isoOrNull(afterReplay.confirmed_at) === isoOrNull(afterFirst.confirmed_at),
      stockAfterReplay: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      firstStatus: 200,
      stockAfterFirst: { current: '160.000', reserved: '72.000' },
      replayUsable: true,
      orderStatusAfterReplay: 'confirmed',
      confirmedAtUnchanged: true,
      stockAfterReplay: { current: '160.000', reserved: '72.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })
  })

  it('US8 FR-091 AC-2 and FR-092 AC-1 keep factor-one base compatibility for legacy metadata-free draft create, edit and confirm', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const orderId = await createOrderForA({
      items: [{ itemId: wA.itemId, itemName: 'Legacy Water', quantity: 5, unitPrice: 3 }],
    })
    const draftCreated = await orderOf(orderId)
    const linesAfterCreate = await orderLinesOf(orderId)
    const stockAfterCreate = await stockOf(wA.itemId)

    const editRes = await putOrderForA(orderId, {
      items: [{ itemId: wA.itemId, itemName: 'Legacy Water', quantity: 3, unitPrice: 3 }],
    })
    const draftEdited = await orderOf(orderId)
    const linesAfterEdit = await orderLinesOf(orderId)
    const stockAfterEdit = await stockOf(wA.itemId)

    await pg.query('UPDATE item_units SET conversion_factor = 20, version = 2 WHERE tenant_id = $1 AND id = $2', [a.tenantId, cartonId])

    const confirmRes = await putOrderForA(orderId, { status: 'confirmed' })
    const confirmedOrder = await orderOf(orderId)
    const linesAfterConfirm = await orderLinesOf(orderId)
    const expectedFactorOneLine = (quantity: string, total: string): OrderLineRow => ({
      item_id: wA.itemId,
      item_name: 'Legacy Water',
      item_unit_id: wA.baseMappingId,
      unit_code: 'pcs',
      base_unit_code: 'pcs',
      conversion_factor: '1.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      quantity,
      base_quantity: quantity,
      fulfilled_quantity: '0.000',
      unit_price: '3.000',
      total,
    })

    expect({
      draftStatus: draftCreated.status,
      draftTotal: draftCreated.total,
      linesAfterCreate,
      stockAfterCreate,
      editStatus: editRes.status,
      editedStatus: draftEdited.status,
      editedTotal: draftEdited.total,
      linesAfterEdit,
      stockAfterEdit,
      confirmStatus: confirmRes.status,
      confirmedStatus: confirmedOrder.status,
      confirmedTotal: confirmedOrder.total,
      linesAfterConfirm,
      stockAfterConfirm: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      draftStatus: 'draft',
      draftTotal: '15.000',
      linesAfterCreate: [expectedFactorOneLine('5.000', '15.000')],
      stockAfterCreate: { current: '96.000', reserved: '0.000' },
      editStatus: 200,
      editedStatus: 'draft',
      editedTotal: '9.000',
      linesAfterEdit: [expectedFactorOneLine('3.000', '9.000')],
      stockAfterEdit: { current: '96.000', reserved: '0.000' },
      confirmStatus: 200,
      confirmedStatus: 'confirmed',
      confirmedTotal: '9.000',
      linesAfterConfirm: [expectedFactorOneLine('3.000', '9.000')],
      stockAfterConfirm: { current: '96.000', reserved: '3.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })
  })

  it('US5 FR-047 prevents simultaneous edit and confirm from reserving old quantities for a different order', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(1, cartonId)],
    })

    const res = await putOrderForA(orderId, {
      status: 'confirmed',
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })
    const order = await orderOf(orderId)

    expect({
      status: res.status,
      order: {
        status: order.status,
        subtotal: order.subtotal,
        total: order.total,
        hasConfirmedAt: order.confirmed_at !== null,
      },
      lines: await orderLinesOf(orderId),
      stock: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
      visibleToB: await visibleOrderIdsInB(orderId),
    }).toEqual({
      status: 200,
      order: {
        status: 'confirmed',
        subtotal: '25.200',
        total: '25.200',
        hasConfirmedAt: true,
      },
      lines: [{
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
        fulfilled_quantity: '0.000',
        unit_price: '8.400',
        total: '25.200',
      }],
      stock: { current: '96.000', reserved: '72.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      visibleToB: [],
    })
  })

  it('US5 FR-047 refuses simultaneous edit and confirm when edited demand exceeds stock without reserving old draft quantities', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '48.000', '0.000')
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(1, cartonId)],
    })
    const linesBefore = await orderLinesOf(orderId)

    const res = await putOrderForA(orderId, {
      status: 'confirmed',
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })
    const body = (await res.json()) as { code?: unknown; error?: unknown }
    const orderAfter = await orderOf(orderId)

    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      order: {
        status: orderAfter.status,
        subtotal: orderAfter.subtotal,
        total: orderAfter.total,
        confirmed_at: isoOrNull(orderAfter.confirmed_at),
        confirmed_by: orderAfter.confirmed_by,
      },
      lines: await orderLinesOf(orderId),
      stock: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      order: {
        status: 'draft',
        subtotal: '8.400',
        total: '8.400',
        confirmed_at: null,
        confirmed_by: null,
      },
      lines: linesBefore,
      stock: { current: '48.000', reserved: '0.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })
  })

  it.each([
    { label: 'fractional carton quantity violating increment 1', kind: 'bad_increment', expectedStatus: UOM_ERROR_STATUS.UOM_QTY_INCREMENT, expectedCode: 'UOM_QTY_INCREMENT' },
    { label: 'stale carton mapping version', kind: 'stale', expectedStatus: UOM_ERROR_STATUS.UOM_CONFIG_STALE, expectedCode: 'UOM_CONFIG_STALE' },
    { label: 'missing itemUnitId on v1 line', kind: 'missing_unit', expectedStatus: UOM_ERROR_STATUS.UOM_UNIT_REQUIRED, expectedCode: 'UOM_UNIT_REQUIRED' },
    { label: 'cross-tenant carton mapping', kind: 'cross_tenant', expectedStatus: UOM_ERROR_STATUS.UOM_REFERENCE_INVALID, expectedCode: 'UOM_REFERENCE_INVALID' },
  ] as const)(
    'US5 FR-047 and FR-092 refuse draft creation for $label with no partial mutations',
    async ({ kind, expectedStatus, expectedCode }) => {
      const cartonId = requireCartonMappingId(wA, 'W')
      let item: Record<string, unknown> = cartonLine(3, cartonId)
      if (kind === 'bad_increment') {
        item = cartonLine('0.5', cartonId)
      } else if (kind === 'stale') {
        item = cartonLine(3, cartonId, 2)
      } else if (kind === 'missing_unit') {
        item = { itemId: wA.itemId, itemName: 'Fixture W Carton', quantity: 3, unitPrice: 8.4, unitVersion: 1 }
      } else {
        const wB = await seedReferenceFixture(pg, b, 'W')
        item = cartonLine(3, requireCartonMappingId(wB, 'tenant B W'))
      }

      mockSession = makeSession(a)
      const res = await createSalesOrder(jsonRequest('http://localhost/api/sales-orders', 'POST', {
        customerId: a.customerId,
        warehouseId: a.warehouseId,
        uomContractVersion: 1,
        items: [item],
      }))
      const body = (await res.json()) as { code?: unknown; error?: unknown }
      const rawBody = JSON.stringify(body)

      expect({
        status: res.status,
        code: body.code,
        usableError: hasUsableError(body),
        leaksForeignTenant: kind === 'cross_tenant' && (rawBody.includes(b.tenantId) || rawBody.includes(b.slug)),
        ordersA: await tableCount(pg, 'sales_orders', a.tenantId),
        orderLinesA: await tableCount(pg, 'sales_order_items', a.tenantId),
        ordersB: await tableCount(pg, 'sales_orders', b.tenantId),
        stock: await stockOf(wA.itemId),
        sideEffects: await sideEffectsCount(),
      }).toEqual({
        status: expectedStatus,
        code: expectedCode,
        usableError: true,
        leaksForeignTenant: false,
        ordersA: 0,
        orderLinesA: 0,
        ordersB: 0,
        stock: { current: '96.000', reserved: '0.000' },
        sideEffects: { sales: 0, movements: 0, gl: 0 },
      })
    },
  )

  async function seedSecondWarehouse(tenant: UomTenantFixture, code: string, name: string): Promise<string> {
    const res = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, $3, $4, false) RETURNING id`,
      [tenant.tenantId, tenant.branchId, code, name],
    )
    return res.rows[0].id
  }

  async function seedVehicle(tenant: UomTenantFixture, plate: string): Promise<string> {
    const res = await pg.query<{ id: string }>(
      `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
       VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
      [tenant.tenantId, tenant.customerId, plate],
    )
    return res.rows[0].id
  }

  async function seedWorkOrderPart(
    tenant: UomTenantFixture,
    vehicleId: string,
    orderNo: string,
    itemId: string,
    quantity: number,
    options: { status: 'confirmed' | 'invoiced' | 'cancelled'; warehouseId?: string },
  ): Promise<void> {
    const total = (quantity * 0.35).toFixed(3)
    const cancelledReason = options.status === 'cancelled' ? 'Cancelled dynamic commitment control' : null
    const cancelledAt = options.status === 'cancelled' ? '2026-12-01T09:00:00Z' : null
    const wo = await pg.query<{ id: string }>(
      `INSERT INTO work_orders (
         tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
         status, priority, odometer_in, subtotal, tax_amount, total, created_by,
         cancellation_reason, cancelled_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'normal', 12000, $8, '0.000', $8, $9, $10, $11::timestamp)
       RETURNING id`,
      [
        tenant.tenantId,
        orderNo,
        tenant.customerId,
        vehicleId,
        options.warehouseId ?? tenant.warehouseId,
        tenant.branchId,
        options.status,
        total,
        tenant.userId,
        cancelledReason,
        cancelledAt,
      ],
    )
    await pg.query(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
       VALUES ($1, $2, $3, $4, '0.350', '0.000', $5)`,
      [tenant.tenantId, wo.rows[0].id, itemId, quantity.toFixed(3), total],
    )
  }

  async function seedEstimatePart(
    tenant: UomTenantFixture,
    vehicleId: string,
    estimateNo: string,
    itemId: string,
    quantity: number,
    options: { holdStock: boolean; status: 'approved' | 'cancelled' | 'work_order_created'; warehouseId?: string },
  ): Promise<void> {
    const total = (quantity * 0.35).toFixed(3)
    const cancelledReason = options.status === 'cancelled' ? 'Cancelled estimate commitment control' : null
    const cancelledAt = options.status === 'cancelled' ? '2026-12-01T09:00:00Z' : null
    const est = await pg.query<{ id: string }>(
      `INSERT INTO insurance_estimates (
         tenant_id, estimate_no, estimate_type, customer_id, vehicle_id, warehouse_id,
         incident_description, odometer_in, status, revision_number,
         original_subtotal, original_tax_amount, original_total,
         approved_subtotal, approved_tax_amount, approved_total, hold_stock, created_by,
         cancellation_reason, cancelled_at
       ) VALUES ($1, $2, 'direct', $3, $4, $5, 'Sales order availability test', 15000, $6, 1, $7, '0.000', $7, '0.000', '0.000', '0.000', $8, $9, $10, $11::timestamp)
       RETURNING id`,
      [
        tenant.tenantId,
        estimateNo,
        tenant.customerId,
        vehicleId,
        options.warehouseId ?? tenant.warehouseId,
        options.status,
        total,
        options.holdStock,
        tenant.userId,
        cancelledReason,
        cancelledAt,
      ],
    )
    await pg.query(
      `INSERT INTO insurance_estimate_items (
         tenant_id, estimate_id, item_type, item_id, part_name,
         quantity, unit_price, original_amount, approved_amount, status, sort_order
       ) VALUES ($1, $2, 'part', $3, 'Fixture W', $4, '0.350', $5, $5, 'pending', 0)`,
      [tenant.tenantId, est.rows[0].id, itemId, quantity.toFixed(3), total],
    )
  }

  async function seedAggregateCommitments(cartonId: string): Promise<{ unrelatedOrderId: string; vehicleIdA: string }> {
    // 96 physical - 24 persistent (confirmed SO) - 10 active WO - 33 reserving estimate = 29 available.
    const unrelatedOrderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(1, cartonId, 1, 'Unrelated W Carton')],
    })
    expect((await putOrderForA(unrelatedOrderId, { status: 'confirmed' })).status).toBe(200)
    const vehicleIdA = await seedVehicle(a, 'SO-DYN-' + caseSeq)
    await seedWorkOrderPart(a, vehicleIdA, 'WO-SO-DYN-' + caseSeq, wA.itemId, 10, { status: 'confirmed' })
    await seedEstimatePart(a, vehicleIdA, 'EST-SO-DYN-' + caseSeq, wA.itemId, 33, { holdStock: true, status: 'approved' })
    return { unrelatedOrderId, vehicleIdA }
  }

  async function dynamicCommitmentCounts(tenantId: string) {
    return {
      workOrders: await tableCount(pg, 'work_orders', tenantId),
      workOrderParts: await tableCount(pg, 'work_order_parts', tenantId),
      estimates: await tableCount(pg, 'insurance_estimates', tenantId),
      estimateItems: await tableCount(pg, 'insurance_estimate_items', tenantId),
      heldSales: await tableCount(pg, 'held_sales', tenantId),
    }
  }

  it('US5 FR-047 and plan §5.4/§5.6 refuse confirmation one piece over aggregate availability including active work order and reserving estimate', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const { unrelatedOrderId } = await seedAggregateCommitments(cartonId)
    const unrelatedBefore = await orderOf(unrelatedOrderId)
    const unrelatedLinesBefore = await orderLinesOf(unrelatedOrderId)

    // Grouped demand: 1 carton (24) + 6 pieces (6) = 30, one over aggregate available 29.
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [
        cartonLine(1, cartonId, 1, 'W Carton'),
        { itemId: wA.itemId, itemName: 'W Piece', quantity: 6, unitPrice: 0.35, itemUnitId: wA.baseMappingId, unitVersion: 1 },
      ],
    })
    const draftLinesBefore = await orderLinesOf(orderId)
    const stockBefore = await stockOf(wA.itemId)

    const confirmRes = await putOrderForA(orderId, { status: 'confirmed' })
    const confirmBody = (await confirmRes.json()) as { code?: unknown; error?: unknown }
    const orderAfter = await orderOf(orderId)
    const unrelatedAfter = await orderOf(unrelatedOrderId)

    expect({
      stockBefore,
      status: confirmRes.status,
      code: confirmBody.code,
      usableError: hasUsableError(confirmBody),
      stockAfter: await stockOf(wA.itemId),
      orderAfter: {
        status: orderAfter.status,
        subtotal: orderAfter.subtotal,
        total: orderAfter.total,
        confirmed_at: isoOrNull(orderAfter.confirmed_at),
        confirmed_by: orderAfter.confirmed_by,
      },
      draftLinesUnchanged: await orderLinesOf(orderId),
      unrelatedAfter: {
        status: unrelatedAfter.status,
        total: unrelatedAfter.total,
        confirmed_at: isoOrNull(unrelatedAfter.confirmed_at),
      },
      unrelatedLinesUnchanged: await orderLinesOf(unrelatedOrderId),
      commitmentsA: await dynamicCommitmentCounts(a.tenantId),
      sideEffects: await sideEffectsCount(),
      tenantBOrders: await tableCount(pg, 'sales_orders', b.tenantId),
    }).toEqual({
      stockBefore: { current: '96.000', reserved: '24.000' },
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      stockAfter: { current: '96.000', reserved: '24.000' },
      orderAfter: {
        status: 'draft',
        subtotal: '10.500',
        total: '10.500',
        confirmed_at: null,
        confirmed_by: null,
      },
      draftLinesUnchanged: draftLinesBefore,
      unrelatedAfter: {
        status: 'confirmed',
        total: unrelatedBefore.total,
        confirmed_at: isoOrNull(unrelatedBefore.confirmed_at),
      },
      unrelatedLinesUnchanged: unrelatedLinesBefore,
      commitmentsA: { workOrders: 1, workOrderParts: 1, estimates: 1, estimateItems: 1, heldSales: 0 },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      tenantBOrders: 0,
    })
  })

  it('US5 FR-047 and plan §5.4/§5.6 confirm exact aggregate fit of 29 once and reserve only persistent plus grouped new base demand', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    await seedAggregateCommitments(cartonId)

    // Grouped demand: 1 carton (24) + 5 pieces (5) = 29, exact fit for 96 - 24 - 10 - 33 = 29.
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [
        cartonLine(1, cartonId, 1, 'W Carton'),
        { itemId: wA.itemId, itemName: 'W Piece', quantity: 5, unitPrice: 0.35, itemUnitId: wA.baseMappingId, unitVersion: 1 },
      ],
    })

    const confirmRes = await putOrderForA(orderId, { status: 'confirmed' })
    const confirmedOrder = await orderOf(orderId)
    const stockAfterConfirm = await stockOf(wA.itemId)

    const replayRes = await putOrderForA(orderId, { status: 'confirmed' })
    const replayBody = (await replayRes.json()) as { error?: unknown }
    const afterReplay = await orderOf(orderId)

    expect([200, 400, 409]).toContain(replayRes.status)
    expect({
      confirmStatus: confirmRes.status,
      orderStatus: confirmedOrder.status,
      total: confirmedOrder.total,
      hasConfirmedAt: confirmedOrder.confirmed_at !== null,
      stockAfterConfirm,
      replayUsable: replayRes.status === 200 || hasUsableError(replayBody),
      orderStatusAfterReplay: afterReplay.status,
      confirmedAtUnchanged: isoOrNull(afterReplay.confirmed_at) === isoOrNull(confirmedOrder.confirmed_at),
      stockAfterReplay: await stockOf(wA.itemId),
      commitmentsA: await dynamicCommitmentCounts(a.tenantId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      confirmStatus: 200,
      orderStatus: 'confirmed',
      total: '10.150',
      hasConfirmedAt: true,
      stockAfterConfirm: { current: '96.000', reserved: '53.000' },
      replayUsable: true,
      orderStatusAfterReplay: 'confirmed',
      confirmedAtUnchanged: true,
      stockAfterReplay: { current: '96.000', reserved: '53.000' },
      commitmentsA: { workOrders: 1, workOrderParts: 1, estimates: 1, estimateItems: 1, heldSales: 0 },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })
  })

  it('US5 FR-047 and plan §5.4/§5.6 ignore other-warehouse, inactive and foreign dynamic commitments without overcounting', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const { vehicleIdA } = await seedAggregateCommitments(cartonId)

    // Non-applicable noise commitments: including any one of them would push 29 over available.
    const warehouse2Id = await seedSecondWarehouse(a, 'W2', 'Warehouse 2')
    await setStock(pg, a.tenantId, warehouse2Id, wA.itemId, '50.000', '0.000')
    await seedWorkOrderPart(a, vehicleIdA, 'WO-W2-' + caseSeq, wA.itemId, 15, { status: 'confirmed', warehouseId: warehouse2Id })
    await seedEstimatePart(a, vehicleIdA, 'EST-W2-' + caseSeq, wA.itemId, 15, { holdStock: true, status: 'approved', warehouseId: warehouse2Id })
    await seedWorkOrderPart(a, vehicleIdA, 'WO-CANCEL-' + caseSeq, wA.itemId, 10, { status: 'cancelled' })
    await seedWorkOrderPart(a, vehicleIdA, 'WO-INV-' + caseSeq, wA.itemId, 10, { status: 'invoiced' })
    await seedEstimatePart(a, vehicleIdA, 'EST-NOHOLD-' + caseSeq, wA.itemId, 10, { holdStock: false, status: 'approved' })
    await seedEstimatePart(a, vehicleIdA, 'EST-CANCEL-' + caseSeq, wA.itemId, 10, { holdStock: true, status: 'cancelled' })
    await seedEstimatePart(a, vehicleIdA, 'EST-CONV-' + caseSeq, wA.itemId, 10, { holdStock: true, status: 'work_order_created' })

    const wB = await seedReferenceFixture(pg, b, 'W')
    const vehicleIdB = await seedVehicle(b, 'SO-B-' + caseSeq)
    await seedWorkOrderPart(b, vehicleIdB, 'WO-B-' + caseSeq, wB.itemId, 10, { status: 'confirmed' })
    await seedEstimatePart(b, vehicleIdB, 'EST-B-' + caseSeq, wB.itemId, 10, { holdStock: true, status: 'approved' })

    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [
        cartonLine(1, cartonId, 1, 'W Carton'),
        { itemId: wA.itemId, itemName: 'W Piece', quantity: 5, unitPrice: 0.35, itemUnitId: wA.baseMappingId, unitVersion: 1 },
      ],
    })

    const confirmRes = await putOrderForA(orderId, { status: 'confirmed' })
    const confirmedOrder = await orderOf(orderId)
    const w2Stock = (await pg.query<StockRow>(
      'SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [a.tenantId, warehouse2Id, wA.itemId],
    )).rows[0]

    expect({
      confirmStatus: confirmRes.status,
      orderStatus: confirmedOrder.status,
      total: confirmedOrder.total,
      stockW1: await stockOf(wA.itemId),
      stockW2: w2Stock,
      commitmentsA: await dynamicCommitmentCounts(a.tenantId),
      commitmentsB: await dynamicCommitmentCounts(b.tenantId),
      sideEffects: await sideEffectsCount(),
      tenantBOrders: await tableCount(pg, 'sales_orders', b.tenantId),
    }).toEqual({
      confirmStatus: 200,
      orderStatus: 'confirmed',
      total: '10.150',
      stockW1: { current: '96.000', reserved: '53.000' },
      stockW2: { current: '50.000', reserved: '0.000' },
      commitmentsA: { workOrders: 4, workOrderParts: 4, estimates: 5, estimateItems: 5, heldSales: 0 },
      commitmentsB: { workOrders: 1, workOrderParts: 1, estimates: 1, estimateItems: 1, heldSales: 0 },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      tenantBOrders: 0,
    })
  })

  interface ScopedOrderDetail {
    id: string
    warehouse_id: string
    status: string
    subtotal: string
    total: string
    confirmed_at: Date | string | null
    confirmed_by: string | null
    cancellation_reason: string | null
    cancelled_at: Date | string | null
  }

  function makeScopedManagerSession(tenant: UomTenantFixture, userId: string): CompanySession {
    return {
      user: {
        id: userId,
        accountId: null,
        email: tenant.slug + '-manager@example.test',
        name: 'Scoped Manager',
        role: 'manager',
        tenantId: tenant.tenantId,
        tenantSlug: tenant.slug,
        tenantName: tenant.slug,
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: false,
        mode: 'company',
      },
    }
  }

  async function seedScopedBranchFixture(): Promise<{ managerId: string; branch2Id: string; warehouseBId: string }> {
    const branch2 = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default, is_active)
       VALUES ($1, $2, 'B2', 'Branch 2', false, true) RETURNING id`,
      [a.tenantId, a.activityId],
    )
    const branch2Id = branch2.rows[0].id
    const warehouseB = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default, is_active)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false, true) RETURNING id`,
      [a.tenantId, branch2Id],
    )
    const warehouseBId = warehouseB.rows[0].id
    await setStock(pg, a.tenantId, warehouseBId, wA.itemId, '96.000', '0.000')
    const manager = await pg.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
       VALUES ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped', true) RETURNING id`,
      [a.tenantId, a.slug + '-manager@example.test'],
    )
    const managerId = manager.rows[0].id
    await pg.query(
      `INSERT INTO user_scopes (tenant_id, user_id, branch_id, created_by)
       VALUES ($1, $2, $3, $4)`,
      [a.tenantId, managerId, a.branchId, a.userId],
    )
    return { managerId, branch2Id, warehouseBId }
  }

  async function putOrderAsManager(managerId: string, orderId: string, body: Record<string, unknown>) {
    mockSession = makeScopedManagerSession(a, managerId)
    return updateSalesOrder(
      jsonRequest(`http://localhost/api/sales-orders/${orderId}`, 'PUT', body),
      { params: Promise.resolve({ id: orderId }) },
    )
  }

  async function stockOfWarehouse(warehouseId: string, itemId: string): Promise<StockRow> {
    const res = await pg.query<StockRow>(
      'SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [a.tenantId, warehouseId, itemId],
    )
    return res.rows[0]
  }

  async function scopedOrderDetailOf(orderId: string): Promise<ScopedOrderDetail> {
    const res = await pg.query<ScopedOrderDetail>(
      `SELECT id, warehouse_id, status, subtotal::text AS subtotal, total::text AS total,
              confirmed_at, confirmed_by, cancellation_reason, cancelled_at
       FROM sales_orders WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, orderId],
    )
    return res.rows[0]
  }

  it('US5 FR-047 allows a branch-scoped manager to confirm and cancel an in-scope order without affecting sibling branch stock', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const { managerId, warehouseBId } = await seedScopedBranchFixture()
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })

    const confirmRes = await putOrderAsManager(managerId, orderId, { status: 'confirmed' })
    const afterConfirm = await scopedOrderDetailOf(orderId)
    const stockW1AfterConfirm = await stockOfWarehouse(a.warehouseId, wA.itemId)
    const stockW2AfterConfirm = await stockOfWarehouse(warehouseBId, wA.itemId)

    const cancelRes = await putOrderAsManager(managerId, orderId, {
      status: 'cancelled',
      cancellationReason: 'In-scope cancellation',
    })
    const afterCancel = await scopedOrderDetailOf(orderId)

    expect({
      confirmStatus: confirmRes.status,
      confirmedState: {
        warehouse_id: afterConfirm.warehouse_id,
        status: afterConfirm.status,
        total: afterConfirm.total,
        confirmed_by: afterConfirm.confirmed_by,
        hasConfirmedAt: afterConfirm.confirmed_at !== null,
      },
      stockW1AfterConfirm,
      stockW2AfterConfirm,
      cancelStatus: cancelRes.status,
      cancelledState: {
        warehouse_id: afterCancel.warehouse_id,
        status: afterCancel.status,
        total: afterCancel.total,
        cancellation_reason: afterCancel.cancellation_reason,
        hasCancelledAt: afterCancel.cancelled_at !== null,
      },
      stockW1AfterCancel: await stockOfWarehouse(a.warehouseId, wA.itemId),
      stockW2AfterCancel: await stockOfWarehouse(warehouseBId, wA.itemId),
      heldSales: await tableCount(pg, 'held_sales', a.tenantId),
      sideEffects: await sideEffectsCount(),
      tenantBOrders: await tableCount(pg, 'sales_orders', b.tenantId),
    }).toEqual({
      confirmStatus: 200,
      confirmedState: {
        warehouse_id: a.warehouseId,
        status: 'confirmed',
        total: '25.200',
        confirmed_by: managerId,
        hasConfirmedAt: true,
      },
      stockW1AfterConfirm: { current: '96.000', reserved: '72.000' },
      stockW2AfterConfirm: { current: '96.000', reserved: '0.000' },
      cancelStatus: 200,
      cancelledState: {
        warehouse_id: a.warehouseId,
        status: 'cancelled',
        total: '25.200',
        cancellation_reason: 'In-scope cancellation',
        hasCancelledAt: true,
      },
      stockW1AfterCancel: { current: '96.000', reserved: '0.000' },
      stockW2AfterCancel: { current: '96.000', reserved: '0.000' },
      heldSales: 0,
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      tenantBOrders: 0,
    })
  })

  it('US5 FR-047 refuses a branch-scoped manager confirming a draft order in another branch with no effects', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const { managerId, warehouseBId } = await seedScopedBranchFixture()
    const orderBId = await createOrderForA({
      warehouseId: warehouseBId,
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })
    const linesBefore = await orderLinesOf(orderBId)

    const res = await putOrderAsManager(managerId, orderBId, { status: 'confirmed' })
    const body = (await res.json()) as { reason?: unknown; error?: unknown }
    const rawBody = JSON.stringify(body)
    const after = await scopedOrderDetailOf(orderBId)

    expect({
      status: res.status,
      reason: body.reason,
      usableError: hasUsableError(body),
      leaksOrderState: rawBody.includes('draft') || rawBody.includes('Current status'),
      orderAfter: {
        warehouse_id: after.warehouse_id,
        status: after.status,
        subtotal: after.subtotal,
        total: after.total,
        confirmed_at: isoOrNull(after.confirmed_at),
        confirmed_by: after.confirmed_by,
        cancellation_reason: after.cancellation_reason,
        cancelled_at: isoOrNull(after.cancelled_at),
      },
      linesUnchanged: await orderLinesOf(orderBId),
      stockW1: await stockOfWarehouse(a.warehouseId, wA.itemId),
      stockW2: await stockOfWarehouse(warehouseBId, wA.itemId),
      heldSales: await tableCount(pg, 'held_sales', a.tenantId),
      sideEffects: await sideEffectsCount(),
      tenantBOrders: await tableCount(pg, 'sales_orders', b.tenantId),
    }).toEqual({
      status: 403,
      reason: 'BRANCH_OUT_OF_SCOPE',
      usableError: true,
      leaksOrderState: false,
      orderAfter: {
        warehouse_id: warehouseBId,
        status: 'draft',
        subtotal: '25.200',
        total: '25.200',
        confirmed_at: null,
        confirmed_by: null,
        cancellation_reason: null,
        cancelled_at: null,
      },
      linesUnchanged: linesBefore,
      stockW1: { current: '96.000', reserved: '0.000' },
      stockW2: { current: '96.000', reserved: '0.000' },
      heldSales: 0,
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      tenantBOrders: 0,
    })
  })

  it('US5 FR-047 refuses a branch-scoped manager moving an in-scope draft to a sibling warehouse and confirming it with no effects', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const { managerId, warehouseBId } = await seedScopedBranchFixture()
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [cartonLine(1, cartonId)],
    })
    const linesBefore = await orderLinesOf(orderId)

    const res = await putOrderAsManager(managerId, orderId, {
      warehouseId: warehouseBId,
      status: 'confirmed',
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })
    const body = (await res.json()) as { reason?: unknown; error?: unknown }
    const after = await scopedOrderDetailOf(orderId)

    expect({
      status: res.status,
      reason: body.reason,
      usableError: hasUsableError(body),
      orderAfter: {
        warehouse_id: after.warehouse_id,
        status: after.status,
        subtotal: after.subtotal,
        total: after.total,
        confirmed_at: isoOrNull(after.confirmed_at),
        confirmed_by: after.confirmed_by,
        cancellation_reason: after.cancellation_reason,
        cancelled_at: isoOrNull(after.cancelled_at),
      },
      linesUnchanged: await orderLinesOf(orderId),
      stockW1: await stockOfWarehouse(a.warehouseId, wA.itemId),
      stockW2: await stockOfWarehouse(warehouseBId, wA.itemId),
      heldSales: await tableCount(pg, 'held_sales', a.tenantId),
      sideEffects: await sideEffectsCount(),
      tenantBOrders: await tableCount(pg, 'sales_orders', b.tenantId),
    }).toEqual({
      status: 403,
      reason: 'BRANCH_OUT_OF_SCOPE',
      usableError: true,
      orderAfter: {
        warehouse_id: a.warehouseId,
        status: 'draft',
        subtotal: '8.400',
        total: '8.400',
        confirmed_at: null,
        confirmed_by: null,
        cancellation_reason: null,
        cancelled_at: null,
      },
      linesUnchanged: linesBefore,
      stockW1: { current: '96.000', reserved: '0.000' },
      stockW2: { current: '96.000', reserved: '0.000' },
      heldSales: 0,
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      tenantBOrders: 0,
    })
  })

  it('US5 FR-047 refuses a branch-scoped manager cancelling an out-of-scope confirmed reservation with no effects', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const { managerId, warehouseBId } = await seedScopedBranchFixture()
    const orderBId = await createOrderForA({
      warehouseId: warehouseBId,
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })
    expect((await putOrderForA(orderBId, { status: 'confirmed' })).status).toBe(200)
    const before = await scopedOrderDetailOf(orderBId)
    const linesBefore = await orderLinesOf(orderBId)
    const stockW2Before = await stockOfWarehouse(warehouseBId, wA.itemId)

    const res = await putOrderAsManager(managerId, orderBId, {
      status: 'cancelled',
      cancellationReason: 'Unauthorized cross-branch cancellation',
    })
    const body = (await res.json()) as { reason?: unknown; error?: unknown }
    const rawBody = JSON.stringify(body)
    const after = await scopedOrderDetailOf(orderBId)

    expect({
      status: res.status,
      reason: body.reason,
      usableError: hasUsableError(body),
      leaksOrderState: rawBody.includes('confirmed') || rawBody.includes('cancelled'),
      stockW2Before,
      orderAfter: {
        warehouse_id: after.warehouse_id,
        status: after.status,
        subtotal: after.subtotal,
        total: after.total,
        confirmed_at: isoOrNull(after.confirmed_at),
        confirmed_by: after.confirmed_by,
        cancellation_reason: after.cancellation_reason,
        cancelled_at: isoOrNull(after.cancelled_at),
      },
      linesUnchanged: await orderLinesOf(orderBId),
      stockW1: await stockOfWarehouse(a.warehouseId, wA.itemId),
      stockW2After: await stockOfWarehouse(warehouseBId, wA.itemId),
      heldSales: await tableCount(pg, 'held_sales', a.tenantId),
      sideEffects: await sideEffectsCount(),
      tenantBOrders: await tableCount(pg, 'sales_orders', b.tenantId),
    }).toEqual({
      status: 403,
      reason: 'BRANCH_OUT_OF_SCOPE',
      usableError: true,
      leaksOrderState: false,
      stockW2Before: { current: '96.000', reserved: '72.000' },
      orderAfter: {
        warehouse_id: warehouseBId,
        status: 'confirmed',
        subtotal: '25.200',
        total: '25.200',
        confirmed_at: isoOrNull(before.confirmed_at),
        confirmed_by: a.userId,
        cancellation_reason: null,
        cancelled_at: null,
      },
      linesUnchanged: linesBefore,
      stockW1: { current: '96.000', reserved: '0.000' },
      stockW2After: { current: '96.000', reserved: '72.000' },
      heldSales: 0,
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      tenantBOrders: 0,
    })
  })

  it('audit MEDIUM #7 confirms a draft sales order created with empty items when items are supplied in the same PUT', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [],
    })
    const draftOrder = await orderOf(orderId)
    expect(draftOrder.status).toBe('draft')
    expect(await orderLinesOf(orderId)).toEqual([])
    expect(await stockOf(wA.itemId)).toEqual({ current: '96.000', reserved: '0.000' })

    const res = await putOrderForA(orderId, {
      status: 'confirmed',
      uomContractVersion: 1,
      items: [cartonLine(3, cartonId)],
    })
    const confirmedOrder = await orderOf(orderId)

    expect({
      status: res.status,
      order: {
        status: confirmedOrder.status,
        subtotal: confirmedOrder.subtotal,
        total: confirmedOrder.total,
        hasConfirmedAt: confirmedOrder.confirmed_at !== null,
      },
      lines: await orderLinesOf(orderId),
      stock: await stockOf(wA.itemId),
      sideEffects: await sideEffectsCount(),
      visibleToB: await visibleOrderIdsInB(orderId),
    }).toEqual({
      status: 200,
      order: {
        status: 'confirmed',
        subtotal: '25.200',
        total: '25.200',
        hasConfirmedAt: true,
      },
      lines: [{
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
        fulfilled_quantity: '0.000',
        unit_price: '8.400',
        total: '25.200',
      }],
      stock: { current: '96.000', reserved: '72.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
      visibleToB: [],
    })
  })

  it('refuses unrepresentable 4-decimal commercial quantity 0.0001 on catalogue POST, draft PUT, and non-catalogue POST with 400 UOM_QTY_NOT_REPRESENTABLE (PRRT_kwDOWEI51s7IG7qj)', async () => {
    const fA = await seedReferenceFixture(pg, a, 'F')
    await setStock(pg, a.tenantId, a.warehouseId, fA.itemId, '96.000', '0.000')

    const box10Unit = await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar, is_active)
       VALUES ($1, 'BOX10', 'Box of 10', 'صندوق 10', true)
       RETURNING id`,
      [a.tenantId],
    )
    const fineMapping = await pg.query<{ id: string }>(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, is_active, version
       ) VALUES ($1, $2, $3, '10.000000000', '0.0001', false, false, true, false, false, false, true, 1)
       RETURNING id`,
      [a.tenantId, fA.itemId, box10Unit.rows[0].id],
    )
    const fineMappingId = fineMapping.rows[0].id

    const snapshotTables = [
      'sales_orders',
      'sales_order_items',
      'sales',
      'warehouse_stock',
      'stock_movements',
      'gl_entries',
    ] as const
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, snapshotTables)

    const fineLine = {
      itemId: fA.itemId,
      itemName: 'F Fine Box',
      itemUnitId: fineMappingId,
      unitVersion: 1,
      conversionFactor: '10.000000000',
      quantity: 0.0001,
      baseQuantity: '0.001',
      unitPrice: 3.5,
    }

    mockSession = makeSession(a)
    const postRes = await createSalesOrder(jsonRequest('http://localhost/api/sales-orders', 'POST', {
      customerId: a.customerId,
      warehouseId: a.warehouseId,
      uomContractVersion: 1,
      items: [fineLine],
    }))
    const postBody = (await postRes.json()) as { code?: unknown; error?: unknown }

    expect({
      status: postRes.status,
      code: postBody.code,
      usableError: hasUsableError(postBody),
      ordersA: await tableCount(pg, 'sales_orders', a.tenantId),
      orderLinesA: await tableCount(pg, 'sales_order_items', a.tenantId),
      stock: await stockOf(fA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_QTY_NOT_REPRESENTABLE,
      code: 'UOM_QTY_NOT_REPRESENTABLE',
      usableError: true,
      ordersA: 0,
      orderLinesA: 0,
      stock: { current: '96.000', reserved: '0.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })

    const orderId = await createOrderForA({
      uomContractVersion: 1,
      items: [{
        itemId: fA.itemId,
        itemName: 'F Fine Box',
        itemUnitId: fineMappingId,
        unitVersion: 1,
        conversionFactor: '10.000000000',
        quantity: 1,
        baseQuantity: '10.000',
        unitPrice: 3.5,
      }],
    })
    const orderBefore = await orderOf(orderId)
    const linesBefore = await orderLinesOf(orderId)

    const putRes = await putOrderForA(orderId, {
      uomContractVersion: 1,
      items: [fineLine],
    })
    const putBody = (await putRes.json()) as { code?: unknown; error?: unknown }

    expect({
      status: putRes.status,
      code: putBody.code,
      usableError: hasUsableError(putBody),
      orderAfter: await orderOf(orderId),
      linesAfter: await orderLinesOf(orderId),
      ordersA: await tableCount(pg, 'sales_orders', a.tenantId),
      orderLinesA: await tableCount(pg, 'sales_order_items', a.tenantId),
      stock: await stockOf(fA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_QTY_NOT_REPRESENTABLE,
      code: 'UOM_QTY_NOT_REPRESENTABLE',
      usableError: true,
      orderAfter: orderBefore,
      linesAfter: linesBefore,
      ordersA: 1,
      orderLinesA: 1,
      stock: { current: '96.000', reserved: '0.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })

    mockSession = makeSession(a)
    const nonCatalogueRes = await createSalesOrder(jsonRequest('http://localhost/api/sales-orders', 'POST', {
      customerId: a.customerId,
      warehouseId: a.warehouseId,
      items: [{
        itemId: null,
        itemName: 'Non-catalogue Fine Service',
        quantity: 0.0001,
        unitPrice: 10,
      }],
    }))
    const nonCatalogueBody = (await nonCatalogueRes.json()) as { code?: unknown; error?: unknown }

    expect({
      status: nonCatalogueRes.status,
      code: nonCatalogueBody.code,
      usableError: hasUsableError(nonCatalogueBody),
      linesAfter: await orderLinesOf(orderId),
      ordersA: await tableCount(pg, 'sales_orders', a.tenantId),
      orderLinesA: await tableCount(pg, 'sales_order_items', a.tenantId),
      stock: await stockOf(fA.itemId),
      sideEffects: await sideEffectsCount(),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_QTY_NOT_REPRESENTABLE,
      code: 'UOM_QTY_NOT_REPRESENTABLE',
      usableError: true,
      linesAfter: linesBefore,
      ordersA: 1,
      orderLinesA: 1,
      stock: { current: '96.000', reserved: '0.000' },
      sideEffects: { sales: 0, movements: 0, gl: 0 },
    })

    await expectUnchanged(pg, b.tenantId, beforeB)
  })
})
