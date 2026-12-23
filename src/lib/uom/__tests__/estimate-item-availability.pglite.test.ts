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
import {
  POST as addItemRoute,
  PUT as updateItemRoute,
} from '@/app/api/insurance-estimates/[id]/items/route'

jest.setTimeout(300000)

const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const PHYSICAL_STOCK = '30.000'
const UNIT_PRICE_FILS = 350
const SIBLING_PRICE_FILS = 500
const COMPETING_QTY = 4
const OWN_QTY = 5
const SIBLING_QTY = 3
const SNAPSHOT_TABLES = [
  'insurance_estimates',
  'insurance_estimate_items',
  'work_orders',
  'work_order_parts',
  'warehouse_stock',
  'stock_movements',
] as const

type PartSeed = {
  itemId: string
  quantity: number
  unitPriceFils: number
}

type SeededEstimate = {
  estimateId: string
  lineIds: string[]
}

type EstimateItemResponseBody = {
  error?: string
  code?: string
  id?: string
  estimateId?: string
  itemType?: string
  itemId?: string | null
  quantity?: string | null
  unitPrice?: string | null
  originalAmount?: string
  approvedAmount?: string | null
  status?: string
  sortOrder?: number
  stockWarning?: string
  estimateUpdatedAt?: string
}

type EstimateItemRow = {
  id: string
  item_id: string | null
  quantity: string | null
  unit_price: string | null
  original_amount: string
  approved_amount: string | null
  status: string
  sort_order: number
}

function makeSession(tenant: UomTenantFixture): CompanySession {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: `${tenant.slug}-owner@example.test`,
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

function lineAmountText(quantity: number, unitPriceFils: number): string {
  return filsToText(quantity * unitPriceFils)
}

function jsonRequest(method: 'POST' | 'PUT', estimateId: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/insurance-estimates/${estimateId}/items`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function routeContext(estimateId: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: estimateId }) }
}

async function seedVehicle(pg: PGlite, tenant: UomTenantFixture, plate: string): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
     VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
    [tenant.tenantId, tenant.customerId, plate],
  )
  return res.rows[0].id
}

async function seedConfirmedWorkOrder(
  pg: PGlite,
  tenant: UomTenantFixture,
  vehicleId: string,
  orderNo: string,
  itemId: string,
  quantity: number,
): Promise<string> {
  const total = lineAmountText(quantity, UNIT_PRICE_FILS)
  const wo = await pg.query<{ id: string }>(
    `INSERT INTO work_orders (
       tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
       status, priority, odometer_in, subtotal, tax_amount, total, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, 'confirmed', 'normal', 12000, $7, '0.000', $7, $8)
     RETURNING id`,
    [tenant.tenantId, orderNo, tenant.customerId, vehicleId, tenant.warehouseId, tenant.branchId, total, tenant.userId],
  )
  const workOrderId = wo.rows[0].id
  await pg.query(
    `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
     VALUES ($1, $2, $3, $4, $5, '0.000', $6)`,
    [tenant.tenantId, workOrderId, itemId, quantity.toFixed(3), filsToText(UNIT_PRICE_FILS), total],
  )
  return workOrderId
}

async function seedEstimateWithParts(
  pg: PGlite,
  tenant: UomTenantFixture,
  vehicleId: string,
  estimateNo: string,
  holdStock: boolean,
  lines: readonly PartSeed[],
): Promise<SeededEstimate> {
  const totalFils = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceFils, 0)
  const total = filsToText(totalFils)
  const est = await pg.query<{ id: string }>(
    `INSERT INTO insurance_estimates (
       tenant_id, estimate_no, estimate_type, customer_id, vehicle_id, warehouse_id,
       incident_description, odometer_in, status, revision_number,
       original_subtotal, original_tax_amount, original_total,
       approved_subtotal, approved_tax_amount, approved_total, hold_stock, created_by
     ) VALUES ($1, $2, 'direct', $3, $4, $5, 'Estimate item availability test', 15000, 'draft', 1, $6, '0.000', $6, '0.000', '0.000', '0.000', $7, $8)
     RETURNING id`,
    [tenant.tenantId, estimateNo, tenant.customerId, vehicleId, tenant.warehouseId, total, holdStock, tenant.userId],
  )
  const estimateId = est.rows[0].id
  const lineIds: string[] = []
  for (const [sortOrder, line] of lines.entries()) {
    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO insurance_estimate_items (
         tenant_id, estimate_id, item_type, item_id, part_name,
         quantity, unit_price, original_amount, approved_amount, status, sort_order
       ) VALUES ($1, $2, 'part', $3, 'Fixture W', $4, $5, $6, NULL, 'pending', $7)
       RETURNING id`,
      [
        tenant.tenantId,
        estimateId,
        line.itemId,
        line.quantity.toFixed(3),
        filsToText(line.unitPriceFils),
        lineAmountText(line.quantity, line.unitPriceFils),
        sortOrder,
      ],
    )
    lineIds.push(inserted.rows[0].id)
  }
  return { estimateId, lineIds }
}

async function readEstimateTotals(pg: PGlite, tenantId: string, estimateId: string) {
  const res = await pg.query<{
    original_subtotal: string
    original_tax_amount: string
    original_total: string
    approved_subtotal: string
    approved_tax_amount: string
    approved_total: string
  }>(
    `SELECT original_subtotal::text, original_tax_amount::text, original_total::text,
            approved_subtotal::text, approved_tax_amount::text, approved_total::text
     FROM insurance_estimates
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, estimateId],
  )
  return res.rows[0] ?? null
}

async function readEstimateItems(
  pg: PGlite,
  tenantId: string,
  estimateId: string,
): Promise<EstimateItemRow[]> {
  const res = await pg.query<EstimateItemRow>(
    `SELECT id, item_id, quantity::text, unit_price::text, original_amount::text,
            approved_amount::text, status, sort_order
     FROM insurance_estimate_items
     WHERE tenant_id = $1 AND estimate_id = $2
     ORDER BY sort_order ASC, id ASC`,
    [tenantId, estimateId],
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

async function readCompetingPartQty(pg: PGlite, tenantId: string, workOrderId: string) {
  const res = await pg.query<{ quantity: string }>(
    `SELECT quantity::text FROM work_order_parts WHERE tenant_id = $1 AND work_order_id = $2`,
    [tenantId, workOrderId],
  )
  return res.rows[0]?.quantity ?? null
}

describe('insurance-estimates/[id]/items availability bounds and single own-line credit (T071, §5.4)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let vehicleIdA: string
  let competingBWoId: string
  let foreignBEstId: string
  let caseSeq = 0

  async function seedScenario(
    persistent: string,
    ownLines: readonly PartSeed[],
    holdStock = true,
  ) {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, PHYSICAL_STOCK, persistent)
    const competingWoId = await seedConfirmedWorkOrder(
      pg,
      a,
      vehicleIdA,
      'WO-A-COMP',
      wA.itemId,
      COMPETING_QTY,
    )
    const own = await seedEstimateWithParts(pg, a, vehicleIdA, 'EST-A-OWN', holdStock, ownLines)
    return { competingWoId, own }
  }

  async function postItem(estimateId: string, body: unknown): Promise<Response> {
    mockSession = makeSession(a)
    const response = await addItemRoute(jsonRequest('POST', estimateId, body), routeContext(estimateId))
    if (!response) {
      throw new Error(`POST /api/insurance-estimates/${estimateId}/items returned no response`)
    }
    return response
  }

  async function putItem(estimateId: string, body: unknown): Promise<Response> {
    mockSession = makeSession(a)
    const response = await updateItemRoute(jsonRequest('PUT', estimateId, body), routeContext(estimateId))
    if (!response) {
      throw new Error(`PUT /api/insurance-estimates/${estimateId}/items returned no response`)
    }
    return response
  }

  async function expectRefusedWithoutMutation(
    response: Response,
    expectedError: string,
    beforeA: Record<string, Record<string, unknown>[]>,
    beforeB: Record<string, Record<string, unknown>[]>,
  ) {
    const body = (await response.json()) as EstimateItemResponseBody
    expect(response.status).toBe(400)
    expect(body).toEqual({ error: expectedError, code: 'INSUFFICIENT_STOCK' })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
  }

  async function expectCommittedState(
    estimateId: string,
    competingWoId: string,
    persistent: string,
    expectedLines: EstimateItemRow[],
    expectedTotal: string,
    beforeB: Record<string, Record<string, unknown>[]>,
  ) {
    expect(await readEstimateItems(pg, a.tenantId, estimateId)).toEqual(expectedLines)
    expect(await readEstimateTotals(pg, a.tenantId, estimateId)).toEqual({
      original_subtotal: expectedTotal,
      original_tax_amount: '0.000',
      original_total: expectedTotal,
      approved_subtotal: '0.000',
      approved_tax_amount: '0.000',
      approved_total: '0.000',
    })
    expect(await readCompetingPartQty(pg, a.tenantId, competingWoId)).toBe('4.000')
    expect(await readStock(pg, a.tenantId, a.warehouseId, wA.itemId)).toEqual({
      current: PHYSICAL_STOCK,
      reserved: persistent,
    })
    expect(await tableCount(pg, 'stock_movements', a.tenantId)).toBe(0)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    expect(mockLogAndBroadcast).toHaveBeenCalledWith(a.tenantId, 'estimate', 'updated', estimateId, {
      userId: a.userId,
    })
  }

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)

    b = await createUomTenant(pg, 'uom-est-item-avail-b')
    const wB = await seedReferenceFixture(pg, b, 'W')
    const vehicleIdB = await seedVehicle(pg, b, 'ESTI-B-1')
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '50.000', '5.000')
    competingBWoId = await seedConfirmedWorkOrder(pg, b, vehicleIdB, 'WO-B-COMP', wB.itemId, 8)
    foreignBEstId = (
      await seedEstimateWithParts(pg, b, vehicleIdB, 'EST-B-OWN', true, [
        { itemId: wB.itemId, quantity: 7, unitPriceFils: UNIT_PRICE_FILS },
      ])
    ).estimateId
  })

  beforeEach(async () => {
    caseSeq += 1
    mockSession = null
    jest.clearAllMocks()
    a = await createUomTenant(pg, `uom-est-item-avail-a-${caseSeq}`)
    wA = await seedReferenceFixture(pg, a, 'W')
    vehicleIdA = await seedVehicle(pg, a, `ESTI-A-${caseSeq}`)
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it.each([
    {
      label: 'persistent 2',
      persistent: '2.000',
      refusedQty: 20,
      allowedQty: 19,
      expectedAvailable: 19,
      newAmount: '6.650',
      expectedTotal: '8.400',
      checkIsolation: true,
    },
    {
      label: 'control without persistent reservation',
      persistent: '0.000',
      refusedQty: 22,
      allowedQty: 21,
      expectedAvailable: 21,
      newAmount: '7.350',
      expectedTotal: '9.100',
      checkIsolation: false,
    },
  ])(
    'POST on holdStock estimate refuses $refusedQty and allows $allowedQty ($label)',
    async ({
      persistent,
      refusedQty,
      allowedQty,
      expectedAvailable,
      newAmount,
      expectedTotal,
      checkIsolation,
    }) => {
      const { competingWoId, own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: UNIT_PRICE_FILS },
      ])
      if (checkIsolation) {
        const foreignRows = await asAppUser(pg, a.tenantId, async () => ({
          wo: (
            await pg.query('SELECT id FROM work_orders WHERE tenant_id = $1 AND id = $2', [
              b.tenantId,
              competingBWoId,
            ])
          ).rows,
          est: (
            await pg.query('SELECT id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [
              b.tenantId,
              foreignBEstId,
            ])
          ).rows,
        }))
        expect(foreignRows).toEqual({ wo: [], est: [] })
      }

      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
      const refused = await postItem(own.estimateId, {
        itemType: 'part',
        itemId: wA.itemId,
        partName: 'Fixture W',
        quantity: String(refusedQty),
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      await expectRefusedWithoutMutation(
        refused,
        `Insufficient stock for Fixture W. Available: ${expectedAvailable}`,
        beforeA,
        beforeB,
      )

      const allowed = await postItem(own.estimateId, {
        itemType: 'part',
        itemId: wA.itemId,
        partName: 'Fixture W',
        quantity: String(allowedQty),
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      const body = (await allowed.json()) as EstimateItemResponseBody
      expect(allowed.status).toBe(200)
      expect(body.id).toBeTruthy()
      expect(body.id).not.toBe(own.lineIds[0])
      expect(body.stockWarning).toBeUndefined()
      expect(body).toMatchObject({
        estimateId: own.estimateId,
        itemType: 'part',
        itemId: wA.itemId,
        quantity: allowedQty.toFixed(3),
        unitPrice: filsToText(UNIT_PRICE_FILS),
        originalAmount: newAmount,
        approvedAmount: null,
        status: 'pending',
        sortOrder: 1,
      })
      expect(typeof body.estimateUpdatedAt).toBe('string')

      await expectCommittedState(
        own.estimateId,
        competingWoId,
        persistent,
        [
          {
            id: own.lineIds[0],
            item_id: wA.itemId,
            quantity: OWN_QTY.toFixed(3),
            unit_price: filsToText(UNIT_PRICE_FILS),
            original_amount: lineAmountText(OWN_QTY, UNIT_PRICE_FILS),
            approved_amount: null,
            status: 'pending',
            sort_order: 0,
          },
          {
            id: body.id as string,
            item_id: wA.itemId,
            quantity: allowedQty.toFixed(3),
            unit_price: filsToText(UNIT_PRICE_FILS),
            original_amount: newAmount,
            approved_amount: null,
            status: 'pending',
            sort_order: 1,
          },
        ],
        expectedTotal,
        beforeB,
      )
    },
  )

  it.each([
    {
      label: 'persistent 2',
      persistent: '2.000',
      refusedQty: 25,
      allowedQty: 24,
      expectedTotal: '8.400',
    },
    {
      label: 'control without persistent reservation',
      persistent: '0.000',
      refusedQty: 27,
      allowedQty: 26,
      expectedTotal: '9.100',
    },
  ])(
    'PUT on holdStock estimate replaces 5 with $allowedQty and refuses $refusedQty ($label)',
    async ({ persistent, refusedQty, allowedQty, expectedTotal }) => {
      const { competingWoId, own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: UNIT_PRICE_FILS },
      ])
      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const refused = await putItem(own.estimateId, {
        itemId: own.lineIds[0],
        quantity: String(refusedQty),
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      await expectRefusedWithoutMutation(
        refused,
        `Insufficient stock. Available: ${allowedQty}`,
        beforeA,
        beforeB,
      )

      const allowed = await putItem(own.estimateId, {
        itemId: own.lineIds[0],
        quantity: String(allowedQty),
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      const body = (await allowed.json()) as EstimateItemResponseBody
      expect(allowed.status).toBe(200)
      expect(body).toMatchObject({
        id: own.lineIds[0],
        estimateId: own.estimateId,
        itemId: wA.itemId,
        quantity: allowedQty.toFixed(3),
        unitPrice: filsToText(UNIT_PRICE_FILS),
        originalAmount: expectedTotal,
        approvedAmount: null,
        status: 'pending',
        sortOrder: 0,
      })
      expect(typeof body.estimateUpdatedAt).toBe('string')

      await expectCommittedState(
        own.estimateId,
        competingWoId,
        persistent,
        [
          {
            id: own.lineIds[0],
            item_id: wA.itemId,
            quantity: allowedQty.toFixed(3),
            unit_price: filsToText(UNIT_PRICE_FILS),
            original_amount: expectedTotal,
            approved_amount: null,
            status: 'pending',
            sort_order: 0,
          },
        ],
        expectedTotal,
        beforeB,
      )
    },
  )

  it.each([
    {
      label: 'persistent 2',
      persistent: '2.000',
      postRefusedQty: 17,
      postAvailable: 16,
      putRefusedQty: 22,
      putAllowedQty: 21,
      editedAmount: '7.350',
      expectedTotal: '8.850',
    },
    {
      label: 'control without persistent reservation',
      persistent: '0.000',
      postRefusedQty: 19,
      postAvailable: 18,
      putRefusedQty: 24,
      putAllowedQty: 23,
      editedAmount: '8.050',
      expectedTotal: '9.550',
    },
  ])(
    'credits only the single edited line when a sibling same-item line exists ($label)',
    async ({
      persistent,
      postRefusedQty,
      postAvailable,
      putRefusedQty,
      putAllowedQty,
      editedAmount,
      expectedTotal,
    }) => {
      const { competingWoId, own } = await seedScenario(persistent, [
        { itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: UNIT_PRICE_FILS },
        { itemId: wA.itemId, quantity: SIBLING_QTY, unitPriceFils: SIBLING_PRICE_FILS },
      ])
      const [editedLineId, siblingLineId] = own.lineIds
      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const postRefused = await postItem(own.estimateId, {
        itemType: 'part',
        itemId: wA.itemId,
        partName: 'Fixture W',
        quantity: String(postRefusedQty),
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      await expectRefusedWithoutMutation(
        postRefused,
        `Insufficient stock for Fixture W. Available: ${postAvailable}`,
        beforeA,
        beforeB,
      )

      const putRefused = await putItem(own.estimateId, {
        itemId: editedLineId,
        quantity: String(putRefusedQty),
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      await expectRefusedWithoutMutation(
        putRefused,
        `Insufficient stock. Available: ${putAllowedQty}`,
        beforeA,
        beforeB,
      )

      const putAllowed = await putItem(own.estimateId, {
        itemId: editedLineId,
        quantity: String(putAllowedQty),
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      const body = (await putAllowed.json()) as EstimateItemResponseBody
      expect(putAllowed.status).toBe(200)
      expect(body).toMatchObject({
        id: editedLineId,
        itemId: wA.itemId,
        quantity: putAllowedQty.toFixed(3),
        unitPrice: filsToText(UNIT_PRICE_FILS),
        originalAmount: editedAmount,
      })

      await expectCommittedState(
        own.estimateId,
        competingWoId,
        persistent,
        [
          {
            id: editedLineId,
            item_id: wA.itemId,
            quantity: putAllowedQty.toFixed(3),
            unit_price: filsToText(UNIT_PRICE_FILS),
            original_amount: editedAmount,
            approved_amount: null,
            status: 'pending',
            sort_order: 0,
          },
          {
            id: siblingLineId,
            item_id: wA.itemId,
            quantity: SIBLING_QTY.toFixed(3),
            unit_price: filsToText(SIBLING_PRICE_FILS),
            original_amount: lineAmountText(SIBLING_QTY, SIBLING_PRICE_FILS),
            approved_amount: null,
            status: 'pending',
            sort_order: 1,
          },
        ],
        expectedTotal,
        beforeB,
      )
    },
  )

  it.each([
    {
      label: 'persistent 2 leaves 24 available and warns on 25',
      persistent: '2.000',
      expectedWarning: 'Fixture W: need 25, available 24',
    },
    {
      label: 'control without persistent reservation leaves 26 available and omits warning on 25',
      persistent: '0.000',
      expectedWarning: undefined,
    },
  ])(
    'non-holding POST saves 25 without refusal ($label)',
    async ({ persistent, expectedWarning }) => {
      const { competingWoId, own } = await seedScenario(
        persistent,
        [{ itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: UNIT_PRICE_FILS }],
        false,
      )
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const res = await postItem(own.estimateId, {
        itemType: 'part',
        itemId: wA.itemId,
        partName: 'Fixture W',
        quantity: '25',
        unitPrice: filsToText(UNIT_PRICE_FILS),
      })
      const body = (await res.json()) as EstimateItemResponseBody
      expect(res.status).toBe(200)
      expect(body.id).toBeTruthy()
      expect(body.id).not.toBe(own.lineIds[0])
      expect(body.stockWarning).toBe(expectedWarning)
      expect(body).toMatchObject({
        estimateId: own.estimateId,
        itemType: 'part',
        itemId: wA.itemId,
        quantity: '25.000',
        unitPrice: filsToText(UNIT_PRICE_FILS),
        originalAmount: '8.750',
        approvedAmount: null,
        status: 'pending',
        sortOrder: 1,
      })

      await expectCommittedState(
        own.estimateId,
        competingWoId,
        persistent,
        [
          {
            id: own.lineIds[0],
            item_id: wA.itemId,
            quantity: OWN_QTY.toFixed(3),
            unit_price: filsToText(UNIT_PRICE_FILS),
            original_amount: lineAmountText(OWN_QTY, UNIT_PRICE_FILS),
            approved_amount: null,
            status: 'pending',
            sort_order: 0,
          },
          {
            id: body.id as string,
            item_id: wA.itemId,
            quantity: '25.000',
            unit_price: filsToText(UNIT_PRICE_FILS),
            original_amount: '8.750',
            approved_amount: null,
            status: 'pending',
            sort_order: 1,
          },
        ],
        '10.500',
        beforeB,
      )
    },
  )

  it.each([
    { method: 'POST' as const, holdStock: true },
    { method: 'POST' as const, holdStock: false },
    { method: 'PUT' as const, holdStock: true },
    { method: 'PUT' as const, holdStock: false },
  ])(
    '$method refuses unrepresentable positive quantity 1.0001 on holdStock=$holdStock with 400 UOM_QTY_NOT_REPRESENTABLE and no mutation',
    async ({ method, holdStock }) => {
      const { own } = await seedScenario(
        '2.000',
        [{ itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: UNIT_PRICE_FILS }],
        holdStock,
      )
      const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

      const res =
        method === 'POST'
          ? await postItem(own.estimateId, {
              itemType: 'part',
              itemId: wA.itemId,
              partName: 'Fixture W',
              quantity: '1.0001',
              unitPrice: filsToText(UNIT_PRICE_FILS),
            })
          : await putItem(own.estimateId, {
              itemId: own.lineIds[0],
              quantity: '1.0001',
              unitPrice: filsToText(UNIT_PRICE_FILS),
            })
      const body = (await res.json()) as EstimateItemResponseBody

      expect(res.status).toBe(400)
      expect(body.code).toBe('UOM_QTY_NOT_REPRESENTABLE')
      expect(typeof body.error).toBe('string')
      expect(body.error?.length).toBeGreaterThan(0)
      await expectUnchanged(pg, a.tenantId, beforeA)
      await expectUnchanged(pg, b.tenantId, beforeB)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    },
  )

  it('non-holding PUT accepts representable positive quantity 1.001 with unchanged stock and exact persisted quantity', async () => {
    const { competingWoId, own } = await seedScenario(
      '2.000',
      [{ itemId: wA.itemId, quantity: OWN_QTY, unitPriceFils: UNIT_PRICE_FILS }],
      false,
    )
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const res = await putItem(own.estimateId, {
      itemId: own.lineIds[0],
      quantity: '1.001',
      unitPrice: filsToText(UNIT_PRICE_FILS),
    })
    const body = (await res.json()) as EstimateItemResponseBody
    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      id: own.lineIds[0],
      estimateId: own.estimateId,
      itemId: wA.itemId,
      quantity: '1.001',
      unitPrice: filsToText(UNIT_PRICE_FILS),
      originalAmount: '0.350',
      approvedAmount: null,
      status: 'pending',
      sortOrder: 0,
    })
    expect(typeof body.estimateUpdatedAt).toBe('string')

    await expectCommittedState(
      own.estimateId,
      competingWoId,
      '2.000',
      [
        {
          id: own.lineIds[0],
          item_id: wA.itemId,
          quantity: '1.001',
          unit_price: filsToText(UNIT_PRICE_FILS),
          original_amount: '0.350',
          approved_amount: null,
          status: 'pending',
          sort_order: 0,
        },
      ],
      '0.350',
      beforeB,
    )
  })
})
