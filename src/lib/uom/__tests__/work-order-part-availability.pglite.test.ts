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
import { isUomError } from '@/lib/uom/errors'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => mockPool,
  getSharedPool: () => mockPool,
  closeSharedPool: async () => {},
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockSession),
  resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))

import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { POST as addPartRoute, PUT as updatePartRoute } from '@/app/api/work-orders/[id]/parts/route'

jest.setTimeout(300000)

const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const PHYSICAL_STOCK = '30.000'
const BASE_UNIT_PRICE_FILS = 350
const ALT_UNIT_PRICE_FILS = 500
const COMPETING_QTY = 4
const OWN_QTY = 5
const OTHER_OWN_QTY = 3
const SNAPSHOT_TABLES = ['work_orders', 'work_order_parts', 'warehouse_stock', 'stock_movements'] as const

type WorkOrderStatus = 'draft' | 'confirmed'

type PartSeed = {
  itemId: string
  quantity: number
  unitPriceFils: number
}

type SeededOrder = {
  workOrderId: string
  partIds: string[]
}

type PartResponseBody = {
  code?: string
  error?: string
  id?: string
  itemId?: string
  quantity?: string
  unitPrice?: string
  discount?: string
  total?: string
  combined?: boolean
  workOrderUpdatedAt?: string
}

type PartRow = {
  id: string
  item_id: string
  quantity: string
  unit_price: string
  discount: string
  total: string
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

function filsToText(fils: number): string {
  return (fils / 1000).toFixed(3)
}

function lineTotalText(quantity: number, unitPriceFils: number): string {
  return filsToText(quantity * unitPriceFils)
}

function jsonRequest(method: 'POST' | 'PUT', workOrderId: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/work-orders/${workOrderId}/parts`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function routeContext(workOrderId: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: workOrderId }) }
}

async function seedLetterItem(pg: PGlite, tenant: UomTenantFixture, id: string, sku: string): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO items (
       id, tenant_id, name, sku, unit, selling_price, cost_price,
       track_stock, requires_whole_quantity, track_serial_numbers, is_weighable, is_active
     ) VALUES ($1, $2, 'Fixture W Case', $3, 'pcs', '0.350', '0.250', true, true, false, false, true)
     RETURNING id`,
    [id, tenant.tenantId, sku],
  )
  return res.rows[0].id
}

async function seedVehicle(pg: PGlite, tenant: UomTenantFixture, plate: string): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
     VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
    [tenant.tenantId, tenant.customerId, plate],
  )
  return res.rows[0].id
}

async function seedWorkOrder(
  pg: PGlite,
  tenant: UomTenantFixture,
  vehicleId: string,
  orderNo: string,
  status: WorkOrderStatus,
  lines: readonly PartSeed[],
): Promise<SeededOrder> {
  const totalFils = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceFils, 0)
  const total = filsToText(totalFils)
  const wo = await pg.query<{ id: string }>(
    `INSERT INTO work_orders (
       tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
       status, priority, odometer_in, subtotal, tax_amount, total, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'normal', 12000, $8, '0.000', $8, $9)
     RETURNING id`,
    [
      tenant.tenantId,
      orderNo,
      tenant.customerId,
      vehicleId,
      tenant.warehouseId,
      tenant.branchId,
      status,
      total,
      tenant.userId,
    ],
  )
  const workOrderId = wo.rows[0].id
  const partIds: string[] = []
  for (const line of lines) {
    const part = await pg.query<{ id: string }>(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
       VALUES ($1, $2, $3, $4, $5, '0.000', $6) RETURNING id`,
      [
        tenant.tenantId,
        workOrderId,
        line.itemId,
        line.quantity.toFixed(3),
        filsToText(line.unitPriceFils),
        lineTotalText(line.quantity, line.unitPriceFils),
      ],
    )
    partIds.push(part.rows[0].id)
  }
  return { workOrderId, partIds }
}

async function readWorkOrderTotals(pg: PGlite, tenantId: string, workOrderId: string) {
  const res = await pg.query<{ subtotal: string; tax_amount: string; total: string }>(
    `SELECT subtotal::text AS subtotal, tax_amount::text AS tax_amount, total::text AS total
     FROM work_orders
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, workOrderId],
  )
  return res.rows[0] ?? null
}

async function readOrderParts(pg: PGlite, tenantId: string, workOrderId: string): Promise<PartRow[]> {
  const res = await pg.query<PartRow>(
    `SELECT id, item_id, quantity::text AS quantity, unit_price::text AS unit_price,
            discount::text AS discount, total::text AS total
     FROM work_order_parts
     WHERE tenant_id = $1 AND work_order_id = $2
     ORDER BY unit_price ASC, id ASC`,
    [tenantId, workOrderId],
  )
  return res.rows
}

async function readStock(pg: PGlite, tenantId: string, warehouseId: string, itemId: string) {
  const res = await pg.query<{ current: string; reserved: string }>(
    `SELECT current_stock::text AS current, reserved_stock::text AS reserved
     FROM warehouse_stock
     WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
    [tenantId, warehouseId, itemId],
  )
  return res.rows[0] ?? null
}

function expectWorkOrderBroadcast(tenant: UomTenantFixture, workOrderId: string): void {
  expect(mockLogAndBroadcast).toHaveBeenCalledTimes(2)
  expect(mockLogAndBroadcast).toHaveBeenNthCalledWith(
    1,
    tenant.tenantId,
    'work-order',
    'updated',
    workOrderId,
    { userId: tenant.userId, branchIds: [tenant.branchId] },
  )
  expect(mockLogAndBroadcast).toHaveBeenNthCalledWith(
    2,
    tenant.tenantId,
    'warehouse-stock',
    'updated',
    '',
    { userId: tenant.userId, branchIds: [tenant.branchId] },
  )
}

describe('work-orders/[id]/parts availability bounds and own-line credits (T071, §5.4)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture
  let vehicleIdA: string
  let competingB: SeededOrder
  let caseSeq = 0

  async function seedScenario(persistentReserved: string, ownLines: readonly PartSeed[], itemId = wA.itemId) {
    await setStock(pg, a.tenantId, a.warehouseId, itemId, PHYSICAL_STOCK, persistentReserved)
    const competingA = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-COMP', 'confirmed', [
      { itemId, quantity: COMPETING_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
    ])
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-OWN', 'draft', ownLines)
    return { competingA, own }
  }

  function requireResponse(response: Response | undefined, label: string): Response {
    if (response === undefined) {
      throw new Error(`${label} returned undefined response`)
    }
    return response
  }

  async function postPart(workOrderId: string, body: unknown): Promise<Response> {
    mockSession = makeSession(a)
    return requireResponse(
      await addPartRoute(jsonRequest('POST', workOrderId, body), routeContext(workOrderId)),
      'POST /api/work-orders/[id]/parts',
    )
  }

  async function putPart(workOrderId: string, body: unknown): Promise<Response> {
    mockSession = makeSession(a)
    return requireResponse(
      await updatePartRoute(jsonRequest('PUT', workOrderId, body), routeContext(workOrderId)),
      'PUT /api/work-orders/[id]/parts',
    )
  }

  async function expectRefusedWithoutMutation(
    response: Response,
    expectedAvailable: number,
    beforeA: Record<string, Record<string, unknown>[]>,
    beforeB: Record<string, Record<string, unknown>[]>,
  ) {
    const body = (await response.json()) as PartResponseBody
    expect(response.status).toBe(400)
    expect(body).toEqual({ error: `Insufficient stock. Available: ${expectedAvailable}` })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
  }

  async function expectUnrepresentableRefusal(
    run: () => Promise<Response>,
    beforeA: Record<string, Record<string, unknown>[]>,
    beforeB: Record<string, Record<string, unknown>[]>,
  ) {
    let response: Response | undefined
    let thrown: unknown = null
    try {
      response = await run()
    } catch (error) {
      thrown = error
    }
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    if (thrown !== null) {
      if (isUomError(thrown)) {
        throw new Error(
          `Expected HTTP 400 UOM_QTY_NOT_REPRESENTABLE response, but route threw ${thrown.code}: ${thrown.message}`,
          { cause: thrown },
        )
      }
      throw thrown
    }
    if (!response) {
      throw new Error('Expected HTTP 400 UOM_QTY_NOT_REPRESENTABLE response, got undefined')
    }
    const body = (await response.json()) as PartResponseBody
    expect(response.status).toBe(400)
    expect(body.code).toBe('UOM_QTY_NOT_REPRESENTABLE')
    expect(typeof body.error).toBe('string')
    expect(body.error?.length).toBeGreaterThan(0)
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
    jest.clearAllMocks()
    a = await createUomTenant(pg, `uom-wo-part-avail-a-${caseSeq}`)
    b = await createUomTenant(pg, `uom-wo-part-avail-b-${caseSeq}`)
    wA = await seedReferenceFixture(pg, a, 'W')
    wB = await seedReferenceFixture(pg, b, 'W')
    vehicleIdA = await seedVehicle(pg, a, `WOP-A-${caseSeq}`)
    const vehicleIdB = await seedVehicle(pg, b, `WOP-B-${caseSeq}`)
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '50.000', '5.000')
    competingB = await seedWorkOrder(pg, b, vehicleIdB, 'WO-B-COMP', 'confirmed', [
      { itemId: wB.itemId, quantity: 8, unitPriceFils: BASE_UNIT_PRICE_FILS },
    ])
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it.each([
    { label: 'persistent 2', persistent: '2.000', addQty: 20, expectedAvailable: 19 },
    { label: 'control without persistent reservation', persistent: '0.000', addQty: 22, expectedAvailable: 21 },
  ])(
    'POST refuses adding $addQty when $label, competing 4, and own 5 leave $expectedAvailable available',
    async ({ persistent, addQty, expectedAvailable }) => {
      const { own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
      ])
      const foreignOrders = await asAppUser(pg, a.tenantId, async () =>
        (await pg.query('SELECT id FROM work_orders WHERE tenant_id = $1 AND id = $2', [b.tenantId, competingB.workOrderId])).rows,
      )
      expect(foreignOrders).toEqual([])

      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const res = await postPart(own.workOrderId, { itemId: wA.itemId, quantity: addQty })
      await expectRefusedWithoutMutation(res, expectedAvailable, beforeA, beforeB)
    },
  )

  it.each([
    { label: 'persistent 2', persistent: '2.000', addQty: 19, expectedTotalQty: 24, expectedTotal: '8.400' },
    { label: 'control without persistent reservation', persistent: '0.000', addQty: 21, expectedTotalQty: 26, expectedTotal: '9.100' },
  ])(
    'POST merges matching-price addition of $addQty into existing line ($label -> $expectedTotalQty total)',
    async ({ persistent, addQty, expectedTotalQty, expectedTotal }) => {
      const { competingA, own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
      ])
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const res = await postPart(own.workOrderId, { itemId: wA.itemId, quantity: addQty })
      const body = (await res.json()) as PartResponseBody

      expect(res.status).toBe(200)
      expect(body).toMatchObject({
        id: own.partIds[0],
        itemId: wA.itemId,
        quantity: expectedTotalQty.toFixed(3),
        unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
        discount: '0.000',
        total: expectedTotal,
        combined: true,
      })
      expect(typeof body.workOrderUpdatedAt).toBe('string')
      expect(await readOrderParts(pg, a.tenantId, own.workOrderId)).toEqual([
        {
          id: own.partIds[0],
          item_id: wA.itemId,
          quantity: expectedTotalQty.toFixed(3),
          unit_price: filsToText(BASE_UNIT_PRICE_FILS),
          discount: '0.000',
          total: expectedTotal,
        },
      ])
      expect(await readWorkOrderTotals(pg, a.tenantId, own.workOrderId)).toEqual({
        subtotal: expectedTotal,
        tax_amount: '0.000',
        total: expectedTotal,
      })
      expect((await readOrderParts(pg, a.tenantId, competingA.workOrderId))[0]?.quantity).toBe('4.000')
      expect(await readStock(pg, a.tenantId, a.warehouseId, wA.itemId)).toEqual({
        current: PHYSICAL_STOCK,
        reserved: persistent,
      })
      expect(await tableCount(pg, 'stock_movements', a.tenantId)).toBe(0)
      await expectUnchanged(pg, b.tenantId, beforeB)
      expectWorkOrderBroadcast(a, own.workOrderId)
    },
  )

  it('POST keeps a different-price addition of 19 as a separate line with total order demand 24', async () => {
    const { own } = await seedScenario('2.000', [
      { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
    ])
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const res = await postPart(own.workOrderId, {
      itemId: wA.itemId,
      quantity: 19,
      unitPrice: filsToText(ALT_UNIT_PRICE_FILS),
    })
    const body = (await res.json()) as PartResponseBody

    expect(res.status).toBe(200)
    expect(body.id).toBeTruthy()
    expect(body.id).not.toBe(own.partIds[0])
    expect(body.combined).toBeUndefined()
    expect(body).toMatchObject({
      itemId: wA.itemId,
      quantity: '19.000',
      unitPrice: filsToText(ALT_UNIT_PRICE_FILS),
      discount: '0.000',
      total: '9.500',
    })
    expect(typeof body.workOrderUpdatedAt).toBe('string')
    const parts = await readOrderParts(pg, a.tenantId, own.workOrderId)
    expect(parts).toEqual([
      {
        id: own.partIds[0],
        item_id: wA.itemId,
        quantity: '5.000',
        unit_price: filsToText(BASE_UNIT_PRICE_FILS),
        discount: '0.000',
        total: '1.750',
      },
      {
        id: body.id,
        item_id: wA.itemId,
        quantity: '19.000',
        unit_price: filsToText(ALT_UNIT_PRICE_FILS),
        discount: '0.000',
        total: '9.500',
      },
    ])
    expect(parts.reduce((sum, row) => sum + Number(row.quantity), 0)).toBe(24)
    expect(await readWorkOrderTotals(pg, a.tenantId, own.workOrderId)).toEqual({
      subtotal: '11.250',
      tax_amount: '0.000',
      total: '11.250',
    })
    expect(await readStock(pg, a.tenantId, a.warehouseId, wA.itemId)).toEqual({
      current: PHYSICAL_STOCK,
      reserved: '2.000',
    })
    expect(await tableCount(pg, 'stock_movements', a.tenantId)).toBe(0)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expectWorkOrderBroadcast(a, own.workOrderId)
  })

  it.each([
    { label: 'persistent 2', persistent: '2.000', targetQty: 25, expectedAvailable: 19 },
    { label: 'control without persistent reservation', persistent: '0.000', targetQty: 27, expectedAvailable: 21 },
  ])(
    'PUT refuses raising own line from 5 to $targetQty when $label leaves $expectedAvailable additional',
    async ({ persistent, targetQty, expectedAvailable }) => {
      const { own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
      ])
      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const res = await putPart(own.workOrderId, {
        partId: own.partIds[0],
        quantity: targetQty,
        unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
      })
      await expectRefusedWithoutMutation(res, expectedAvailable, beforeA, beforeB)
    },
  )

  it.each([
    { label: 'persistent 2', persistent: '2.000', targetQty: 24, expectedTotal: '8.400' },
    { label: 'control without persistent reservation', persistent: '0.000', targetQty: 26, expectedTotal: '9.100' },
  ])(
    'PUT allows raising own line from 5 to exact bound $targetQty ($label)',
    async ({ persistent, targetQty, expectedTotal }) => {
      const { competingA, own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
      ])
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const res = await putPart(own.workOrderId, {
        partId: own.partIds[0],
        quantity: targetQty,
        unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
      })
      const body = (await res.json()) as PartResponseBody

      expect(res.status).toBe(200)
      expect(body).toMatchObject({
        id: own.partIds[0],
        itemId: wA.itemId,
        quantity: targetQty.toFixed(3),
        unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
        discount: '0.000',
        total: expectedTotal,
      })
      expect(typeof body.workOrderUpdatedAt).toBe('string')
      expect(await readOrderParts(pg, a.tenantId, own.workOrderId)).toEqual([
        {
          id: own.partIds[0],
          item_id: wA.itemId,
          quantity: targetQty.toFixed(3),
          unit_price: filsToText(BASE_UNIT_PRICE_FILS),
          discount: '0.000',
          total: expectedTotal,
        },
      ])
      expect(await readWorkOrderTotals(pg, a.tenantId, own.workOrderId)).toEqual({
        subtotal: expectedTotal,
        tax_amount: '0.000',
        total: expectedTotal,
      })
      expect((await readOrderParts(pg, a.tenantId, competingA.workOrderId))[0]?.quantity).toBe('4.000')
      expect(await readStock(pg, a.tenantId, a.warehouseId, wA.itemId)).toEqual({
        current: PHYSICAL_STOCK,
        reserved: persistent,
      })
      expect(await tableCount(pg, 'stock_movements', a.tenantId)).toBe(0)
      await expectUnchanged(pg, b.tenantId, beforeB)
      expectWorkOrderBroadcast(a, own.workOrderId)
    },
  )

  it.each([
    {
      label: 'persistent 2',
      persistent: '2.000',
      expectedAvailable: 16,
      refusedQty: 22,
      validQty: 21,
      validLineTotal: '7.350',
      validOrderTotal: '8.850',
    },
    {
      label: 'control without persistent reservation',
      persistent: '0.000',
      expectedAvailable: 18,
      refusedQty: 24,
      validQty: 23,
      validLineTotal: '8.050',
      validOrderTotal: '9.550',
    },
  ])(
    'PUT does not credit another same-item line of the same work order ($label)',
    async ({ persistent, expectedAvailable, refusedQty, validQty, validLineTotal, validOrderTotal }) => {
      const { competingA, own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
        { itemId: wA.itemId, quantity: OTHER_OWN_QTY, unitPriceFils: ALT_UNIT_PRICE_FILS },
      ])
      const [editedPartId, otherPartId] = own.partIds
      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const refused = await putPart(own.workOrderId, {
        partId: editedPartId,
        quantity: refusedQty,
        unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
      })
      await expectRefusedWithoutMutation(refused, expectedAvailable, beforeA, beforeB)

      const allowed = await putPart(own.workOrderId, {
        partId: editedPartId,
        quantity: validQty,
        unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
      })
      const body = (await allowed.json()) as PartResponseBody

      expect(allowed.status).toBe(200)
      expect(body).toMatchObject({
        id: editedPartId,
        itemId: wA.itemId,
        quantity: validQty.toFixed(3),
        unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
        total: validLineTotal,
      })
      expect(await readOrderParts(pg, a.tenantId, own.workOrderId)).toEqual([
        {
          id: editedPartId,
          item_id: wA.itemId,
          quantity: validQty.toFixed(3),
          unit_price: filsToText(BASE_UNIT_PRICE_FILS),
          discount: '0.000',
          total: validLineTotal,
        },
        {
          id: otherPartId,
          item_id: wA.itemId,
          quantity: OTHER_OWN_QTY.toFixed(3),
          unit_price: filsToText(ALT_UNIT_PRICE_FILS),
          discount: '0.000',
          total: '1.500',
        },
      ])
      expect(await readWorkOrderTotals(pg, a.tenantId, own.workOrderId)).toEqual({
        subtotal: validOrderTotal,
        tax_amount: '0.000',
        total: validOrderTotal,
      })
      expect((await readOrderParts(pg, a.tenantId, competingA.workOrderId))[0]?.quantity).toBe('4.000')
      expect(await readStock(pg, a.tenantId, a.warehouseId, wA.itemId)).toEqual({
        current: PHYSICAL_STOCK,
        reserved: persistent,
      })
      expect(await tableCount(pg, 'stock_movements', a.tenantId)).toBe(0)
      await expectUnchanged(pg, b.tenantId, beforeB)
      expectWorkOrderBroadcast(a, own.workOrderId)
    },
  )

  it('POST enforces 19 available for an uppercase UUID matching a lowercase DB item ID', async () => {
    const seededId = `0a000000-0000-4000-8000-${caseSeq.toString(16).padStart(10, '0')}ab`
    const lowerItemId = await seedLetterItem(pg, a, seededId, 'FIX-W-CASE')
    const upperItemId = lowerItemId.toUpperCase()
    expect(lowerItemId).toBe(lowerItemId.toLowerCase())
    expect(lowerItemId).toMatch(/[a-f]/)
    expect(upperItemId).not.toBe(lowerItemId)

    const { competingA, own } = await seedScenario(
      '2.000',
      [{ itemId: lowerItemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS }],
      lowerItemId,
    )
    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const refused = await postPart(own.workOrderId, { itemId: upperItemId, quantity: 20 })
    await expectRefusedWithoutMutation(refused, 19, beforeA, beforeB)

    const control = await postPart(own.workOrderId, { itemId: lowerItemId, quantity: 19 })
    const body = (await control.json()) as PartResponseBody

    expect(control.status).toBe(200)
    expect(body).toMatchObject({
      id: own.partIds[0],
      itemId: lowerItemId,
      quantity: '24.000',
      unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
      discount: '0.000',
      total: '8.400',
      combined: true,
    })
    expect(typeof body.workOrderUpdatedAt).toBe('string')
    expect((await readOrderParts(pg, a.tenantId, competingA.workOrderId))[0]?.quantity).toBe('4.000')
    expect(await readStock(pg, a.tenantId, a.warehouseId, lowerItemId)).toEqual({
      current: PHYSICAL_STOCK,
      reserved: '2.000',
    })
    expect(await tableCount(pg, 'stock_movements', a.tenantId)).toBe(0)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expectWorkOrderBroadcast(a, own.workOrderId)
  })

  it.each(['POST', 'PUT'] as const)(
    '%s refuses unrepresentable positive quantity 1.0001 with 400 UOM_QTY_NOT_REPRESENTABLE and no mutation',
    async (method) => {
      const { own } = await seedScenario('2.000', [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: BASE_UNIT_PRICE_FILS },
      ])
      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const run = method === 'POST'
        ? () => postPart(own.workOrderId, { itemId: wA.itemId, quantity: 1.0001 })
        : () => putPart(own.workOrderId, {
            partId: own.partIds[0],
            quantity: 1.0001,
            unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
          })

      await expectUnrepresentableRefusal(run, beforeA, beforeB)
    },
  )

  it('PUT allows increasing quantity on a non-stock part of a warehouse-bound work order with no warehouse_stock row (audit HIGH #4)', async () => {
    const nonStock = await pg.query<{ id: string }>(
      `INSERT INTO items (
         tenant_id, name, sku, unit, selling_price, cost_price,
         track_stock, requires_whole_quantity, track_serial_numbers, is_weighable, is_active
       ) VALUES ($1, 'Workshop Consumable Fee', $2, 'pcs', '0.350', '0.000', false, false, false, false, true)
       RETURNING id`,
      [a.tenantId, `NONSTOCK-WO-PUT-${caseSeq}`],
    )
    const nonStockItemId = nonStock.rows[0].id
    expect(await readStock(pg, a.tenantId, a.warehouseId, nonStockItemId)).toBeNull()

    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-NONSTOCK', 'draft', [
      { itemId: nonStockItemId, quantity: 2, unitPriceFils: BASE_UNIT_PRICE_FILS },
    ])
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const res = await putPart(own.workOrderId, {
      partId: own.partIds[0],
      quantity: 5,
      unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
    })
    const body = (await res.json()) as PartResponseBody

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      id: own.partIds[0],
      itemId: nonStockItemId,
      quantity: '5.000',
      unitPrice: filsToText(BASE_UNIT_PRICE_FILS),
      discount: '0.000',
      total: '1.750',
    })
    expect(typeof body.workOrderUpdatedAt).toBe('string')
    expect(await readOrderParts(pg, a.tenantId, own.workOrderId)).toEqual([
      {
        id: own.partIds[0],
        item_id: nonStockItemId,
        quantity: '5.000',
        unit_price: filsToText(BASE_UNIT_PRICE_FILS),
        discount: '0.000',
        total: '1.750',
      },
    ])
    expect(await readWorkOrderTotals(pg, a.tenantId, own.workOrderId)).toEqual({
      subtotal: '1.750',
      tax_amount: '0.000',
      total: '1.750',
    })
    expect(await readStock(pg, a.tenantId, a.warehouseId, nonStockItemId)).toBeNull()
    expect(await tableCount(pg, 'stock_movements', a.tenantId)).toBe(0)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expectWorkOrderBroadcast(a, own.workOrderId)
  })
})
