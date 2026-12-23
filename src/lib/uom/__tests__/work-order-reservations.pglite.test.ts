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
import { withTenant } from '@/lib/db/tenant-context'
import { accountingSettings, chartOfAccounts, fiscalYears } from '@/lib/db/schema'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'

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
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))
jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

import { GET as listItems } from '@/app/api/items/route'
import { GET as getItemReservations } from '@/app/api/items/[id]/reservations/route'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { POST as invoiceWorkOrderRoute } from '@/app/api/work-orders/[id]/invoice/route'

jest.setTimeout(300000)

type WorkOrderStatus = 'draft' | 'confirmed' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled'

type SeededWorkOrder = {
  workOrderId: string
  partId: string
  orderNo: string
}

type ListBody = {
  data?: Array<{
    id?: string
    currentStock?: string
    reservedStock?: string
    availableStock?: string
  }>
}

type ReservationEntry = {
  id?: string
  type?: string
  quantity?: number
  referenceId?: string
  referenceNo?: string
}

type DetailBody = {
  item?: { id?: string; currentStock?: string }
  totalReserved?: number
  availableStock?: number
  reservations?: ReservationEntry[]
}

const ACTIVE_STATUSES = ['draft', 'confirmed', 'in_progress', 'completed'] as const
const UNIT_PRICE_FILS = 350

function requireResponse<T extends { status: number; json(): Promise<unknown> }>(
  response: T | undefined,
  label: string,
): T {
  if (response === undefined) {
    throw new Error(`${label} returned undefined response`)
  }
  return response
}

async function invoiceWorkOrder(...args: Parameters<typeof invoiceWorkOrderRoute>) {
  return requireResponse(await invoiceWorkOrderRoute(...args), 'invoiceWorkOrder')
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

function jsonPost(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function lineTotalText(quantity: number): string {
  return ((quantity * UNIT_PRICE_FILS) / 1000).toFixed(3)
}

async function seedVehicle(pg: PGlite, tenant: UomTenantFixture, plate: string): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
     VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
    [tenant.tenantId, tenant.customerId, plate],
  )
  return res.rows[0].id
}

async function seedWorkOrderWithPart(
  pg: PGlite,
  tenant: UomTenantFixture,
  vehicleId: string,
  orderNo: string,
  itemId: string,
  quantity: number,
  status: WorkOrderStatus,
): Promise<SeededWorkOrder> {
  const total = lineTotalText(quantity)
  const cancelledReason = status === 'cancelled' ? 'Cancelled in reservation regression' : null
  const cancelledAt = status === 'cancelled' ? '2026-12-01T09:00:00Z' : null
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
      tenant.warehouseId,
      tenant.branchId,
      status,
      total,
      tenant.userId,
      cancelledReason,
      cancelledAt,
    ],
  )
  const workOrderId = wo.rows[0].id
  const part = await pg.query<{ id: string }>(
    `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
     VALUES ($1, $2, $3, $4, '0.350', '0.000', $5) RETURNING id`,
    [tenant.tenantId, workOrderId, itemId, quantity.toFixed(3), total],
  )
  return { workOrderId, partId: part.rows[0].id, orderNo }
}

async function seedInvoicePrerequisites(pg: PGlite, tenant: UomTenantFixture, seq: number): Promise<void> {
  const accounts = {
    cash: randomUUID(),
    bank: randomUUID(),
    receivable: randomUUID(),
    income: randomUUID(),
    advanceReceived: randomUUID(),
    wip: randomUUID(),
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
      { id: accounts.wip, tenantId: tenant.tenantId, currency: 'KWD', name: 'Work In Progress', accountNumber: '1310', rootType: 'asset', accountType: 'current_asset' },
      { id: accounts.cogs, tenantId: tenant.tenantId, currency: 'KWD', name: 'COGS', accountNumber: '5010', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { id: accounts.stock, tenantId: tenant.tenantId, currency: 'KWD', name: 'Stock', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      { id: accounts.tax, tenantId: tenant.tenantId, currency: 'KWD', name: 'Tax', accountNumber: '2200', rootType: 'liability', accountType: 'tax' },
    ])
    await tx.insert(accountingSettings).values({
      tenantId: tenant.tenantId,
      defaultCashAccountId: accounts.cash,
      defaultBankAccountId: accounts.bank,
      defaultReceivableAccountId: accounts.receivable,
      defaultIncomeAccountId: accounts.income,
      defaultAdvanceReceivedAccountId: accounts.advanceReceived,
      defaultTaxAccountId: accounts.tax,
      defaultWipAccountId: accounts.wip,
      defaultCOGSAccountId: accounts.cogs,
      defaultStockAccountId: accounts.stock,
      currentFiscalYearId: fiscalYearId,
      autoPostSales: true,
      autoPostPurchases: true,
    })
  })
  const posProfile = await pg.query<{ id: string }>(
    `INSERT INTO pos_profiles (tenant_id, branch_id, name, code, warehouse_id)
     VALUES ($1, $2, 'Main POS', $3, $4) RETURNING id`,
    [tenant.tenantId, tenant.branchId, `POS-WOR-${seq}`, tenant.warehouseId],
  )
  await pg.query(
    `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default)
     VALUES ($1, $2, $3, true)`,
    [tenant.tenantId, posProfile.rows[0].id, tenant.userId],
  )
  await pg.query(
    `INSERT INTO pos_opening_entries (tenant_id, branch_id, entry_number, pos_profile_id, user_id, warehouse_id, status, opening_time)
     VALUES ($1, $2, $3, $4, $5, $6, 'open', '2026-12-01T08:00:00Z')`,
    [tenant.tenantId, tenant.branchId, `OPEN-WOR-${seq}`, posProfile.rows[0].id, tenant.userId, tenant.warehouseId],
  )
}

describe('work-order active status reservations across shared resolver and item GETs (T068/T070/T071)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture
  let vehicleIdA: string
  let vehicleIdB: string
  let caseSeq = 0

  async function stockOf(tenantId: string, warehouseId: string, itemId: string) {
    const res = await pg.query<{ current: string; reserved: string }>(
      `SELECT current_stock::text AS current, reserved_stock::text AS reserved
       FROM warehouse_stock
       WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [tenantId, warehouseId, itemId],
    )
    return res.rows[0] ?? null
  }

  async function movementsOf(tenantId: string) {
    const res = await pg.query<{
      item_id: string
      warehouse_id: string
      type: string
      quantity: string
      reference_type: string | null
      reference_id: string | null
    }>(
      `SELECT item_id, warehouse_id, type, quantity::text AS quantity, reference_type, reference_id
       FROM stock_movements
       WHERE tenant_id = $1
       ORDER BY id`,
      [tenantId],
    )
    return res.rows
  }

  async function observeReaders() {
    const sessionA = makeSession(a)
    const resolver = await withTenant(sessionA, (db) =>
      loadSaleStockReservations(db, { tenantId: a.tenantId, warehouseId: a.warehouseId }),
    )

    mockSession = sessionA
    const listRes = await listItems(
      new NextRequest(`http://localhost/api/items?warehouseId=${a.warehouseId}&ids=${wA.itemId}`),
    )
    const listBody = (await listRes.json()) as ListBody
    const itemRow = Array.isArray(listBody.data) ? listBody.data.find((row) => row.id === wA.itemId) : undefined

    mockSession = sessionA
    const detailRes = await getItemReservations(
      new NextRequest(`http://localhost/api/items/${wA.itemId}/reservations`),
      { params: Promise.resolve({ id: wA.itemId }) },
    )
    const detailBody = (await detailRes.json()) as DetailBody
    const reservations = (Array.isArray(detailBody.reservations) ? detailBody.reservations : [])
      .map((entry) => ({
        id: entry.id ?? null,
        type: entry.type ?? null,
        quantity: entry.quantity ?? null,
        referenceId: entry.referenceId ?? null,
        referenceNo: entry.referenceNo ?? null,
      }))
      .sort((left, right) => (left.referenceId ?? '').localeCompare(right.referenceId ?? ''))

    return {
      resolver: {
        held: resolver.heldSnapshot.get(wA.itemId) ?? 0,
        dynamic: resolver.snapshot.get(wA.itemId) ?? 0,
        dynamicMills: resolver.snapshotMills.get(wA.itemId) ?? BigInt(0),
      },
      list: {
        status: listRes.status,
        id: itemRow?.id ?? null,
        current: itemRow?.currentStock !== undefined ? Number(itemRow.currentStock) : null,
        reserved: itemRow?.reservedStock !== undefined ? Number(itemRow.reservedStock) : null,
        available: itemRow?.availableStock !== undefined ? Number(itemRow.availableStock) : null,
      },
      detail: {
        status: detailRes.status,
        id: detailBody.item?.id ?? null,
        current: detailBody.item?.currentStock !== undefined ? Number(detailBody.item.currentStock) : null,
        totalReserved: detailBody.totalReserved ?? null,
        available: detailBody.availableStock ?? null,
        reservations,
      },
      stockA: await stockOf(a.tenantId, a.warehouseId, wA.itemId),
      stockB: await stockOf(b.tenantId, b.warehouseId, wB.itemId),
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }
  }

  async function invoiceCompletedOrder(workOrder: SeededWorkOrder, quantity: number): Promise<string> {
    mockSession = makeSession(a)
    const res = await invoiceWorkOrder(
      jsonPost(`http://localhost/api/work-orders/${workOrder.workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: (quantity * UNIT_PRICE_FILS) / 1000,
      }),
      { params: Promise.resolve({ id: workOrder.workOrderId }) },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { id?: unknown }
    expect(typeof body.id).toBe('string')
    const saleId = body.id as string
    const woRow = (
      await pg.query<{ status: string; sale_id: string | null }>(
        'SELECT status, sale_id FROM work_orders WHERE tenant_id = $1 AND id = $2',
        [a.tenantId, workOrder.workOrderId],
      )
    ).rows[0]
    expect(woRow).toEqual({ status: 'invoiced', sale_id: saleId })
    return saleId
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
    a = await createUomTenant(pg, `uom-wo-res-a-${caseSeq}`)
    b = await createUomTenant(pg, `uom-wo-res-b-${caseSeq}`)
    wA = await seedReferenceFixture(pg, a, 'W')
    wB = await seedReferenceFixture(pg, b, 'W')
    vehicleIdA = await seedVehicle(pg, a, `WOR-A-${caseSeq}`)
    vehicleIdB = await seedVehicle(pg, b, `WOR-B-${caseSeq}`)
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '50.000', '5.000')
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it.each(ACTIVE_STATUSES)(
    'US5 FR-044 AC-4 reserves 4 committed parts once for %s work order alongside persistent 2 of 30',
    async (status) => {
      const woA = await seedWorkOrderWithPart(pg, a, vehicleIdA, `WO-A-${status.toUpperCase()}`, wA.itemId, 4, status)
      const woB = await seedWorkOrderWithPart(pg, b, vehicleIdB, `WO-B-${status.toUpperCase()}`, wB.itemId, 8, status)

      const foreignWorkOrders = await asAppUser(pg, a.tenantId, async () =>
        (await pg.query('SELECT id FROM work_orders WHERE tenant_id = $1 AND id = $2', [b.tenantId, woB.workOrderId])).rows,
      )
      const observed = await observeReaders()

      // Physical stock remains 30.000 until invoicing; dynamic work-order commitment is 4,
      // and both item GETs count persistent 2.000 + dynamic 4 once (= 6 reserved, 24 available).
      expect({ ...observed, foreignWorkOrders, movementsA: await movementsOf(a.tenantId) }).toEqual({
        resolver: { held: 0, dynamic: 4, dynamicMills: BigInt(4000) },
        list: { status: 200, id: wA.itemId, current: 30, reserved: 6, available: 24 },
        detail: {
          status: 200,
          id: wA.itemId,
          current: 30,
          totalReserved: 6,
          available: 24,
          reservations: [
            {
              id: woA.partId,
              type: 'work_order',
              quantity: 4,
              referenceId: woA.workOrderId,
              referenceNo: woA.orderNo,
            },
          ],
        },
        stockA: { current: '30.000', reserved: '2.000' },
        stockB: { current: '50.000', reserved: '5.000' },
        holdsA: 0,
        holdsB: 0,
        foreignWorkOrders: [],
        movementsA: [],
      })
    },
  )

  it('US5 FR-044 AC-4 stops reserving an invoiced work order after consuming 4 physically and keeps persistent 2 counted once', async () => {
    await seedInvoicePrerequisites(pg, a, caseSeq)
    const woA = await seedWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-INVOICED', wA.itemId, 4, 'completed')
    await seedWorkOrderWithPart(pg, b, vehicleIdB, 'WO-B-COMPLETED', wB.itemId, 8, 'completed')

    await invoiceCompletedOrder(woA, 4)

    const observed = await observeReaders()
    // Physical consumption happened at invoice (30 -> 26); dynamic reservation dropped to 0,
    // leaving only persistent 2.000 reserved and 24 available.
    expect({ ...observed, movementsA: await movementsOf(a.tenantId) }).toEqual({
      resolver: { held: 0, dynamic: 0, dynamicMills: BigInt(0) },
      list: { status: 200, id: wA.itemId, current: 26, reserved: 2, available: 24 },
      detail: {
        status: 200,
        id: wA.itemId,
        current: 26,
        totalReserved: 2,
        available: 24,
        reservations: [],
      },
      stockA: { current: '26.000', reserved: '2.000' },
      stockB: { current: '50.000', reserved: '5.000' },
      holdsA: 0,
      holdsB: 0,
      movementsA: [
        {
          item_id: wA.itemId,
          warehouse_id: a.warehouseId,
          type: 'out',
          quantity: '4.000',
          reference_type: 'work_order',
          reference_id: woA.workOrderId,
        },
      ],
    })
  })

  it('US5 FR-044 AC-4 stops reserving a cancelled work order without consuming physical 30 or persistent 2', async () => {
    await seedWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-CANCELLED', wA.itemId, 4, 'cancelled')
    await seedWorkOrderWithPart(pg, b, vehicleIdB, 'WO-B-DRAFT', wB.itemId, 8, 'draft')

    const observed = await observeReaders()
    expect({ ...observed, movementsA: await movementsOf(a.tenantId) }).toEqual({
      resolver: { held: 0, dynamic: 0, dynamicMills: BigInt(0) },
      list: { status: 200, id: wA.itemId, current: 30, reserved: 2, available: 28 },
      detail: {
        status: 200,
        id: wA.itemId,
        current: 30,
        totalReserved: 2,
        available: 28,
        reservations: [],
      },
      stockA: { current: '30.000', reserved: '2.000' },
      stockB: { current: '50.000', reserved: '5.000' },
      holdsA: 0,
      holdsB: 0,
      movementsA: [],
    })
  })

  it('US5 FR-044 AC-4 aggregates each active status once together and excludes invoiced and cancelled rows on the same item', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '35.000', '2.000')
    await seedInvoicePrerequisites(pg, a, caseSeq)

    const activeOrders: SeededWorkOrder[] = []
    for (const status of ACTIVE_STATUSES) {
      activeOrders.push(
        await seedWorkOrderWithPart(pg, a, vehicleIdA, `WO-A-MIX-${status.toUpperCase()}`, wA.itemId, 1, status),
      )
    }
    await seedWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-MIX-CANCELLED', wA.itemId, 6, 'cancelled')
    const toInvoice = await seedWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-MIX-INVOICED', wA.itemId, 5, 'completed')
    await seedWorkOrderWithPart(pg, b, vehicleIdB, 'WO-B-MIX-CONFIRMED', wB.itemId, 8, 'confirmed')

    await invoiceCompletedOrder(toInvoice, 5)

    const expectedReservations = activeOrders
      .map((wo) => ({
        id: wo.partId,
        type: 'work_order',
        quantity: 1,
        referenceId: wo.workOrderId,
        referenceNo: wo.orderNo,
      }))
      .sort((left, right) => left.referenceId.localeCompare(right.referenceId))

    const observed = await observeReaders()
    // 35 physical - 5 invoiced consumption = 30 on hand; 2 persistent + (1+1+1+1) active = 6 reserved, 24 available.
    expect({ ...observed, movementsA: await movementsOf(a.tenantId) }).toEqual({
      resolver: { held: 0, dynamic: 4, dynamicMills: BigInt(4000) },
      list: { status: 200, id: wA.itemId, current: 30, reserved: 6, available: 24 },
      detail: {
        status: 200,
        id: wA.itemId,
        current: 30,
        totalReserved: 6,
        available: 24,
        reservations: expectedReservations,
      },
      stockA: { current: '30.000', reserved: '2.000' },
      stockB: { current: '50.000', reserved: '5.000' },
      holdsA: 0,
      holdsB: 0,
      movementsA: [
        {
          item_id: wA.itemId,
          warehouse_id: a.warehouseId,
          type: 'out',
          quantity: '5.000',
          reference_type: 'work_order',
          reference_id: toInvoice.workOrderId,
        },
      ],
    })
  })

  it('refuses POST /api/work-orders when a draft work order with warehouse_id = NULL reserves all 10 units (PRRT_kwDOWEI51s7IFkYZ)', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '10.000', '0.000')
    const tenantBSnapshot = await captureTenantSnapshot(pg, b.tenantId, [
      'work_orders',
      'work_order_parts',
      'warehouse_stock',
    ])

    const wo = await pg.query<{ id: string }>(
      `INSERT INTO work_orders (
         tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
         status, priority, odometer_in, subtotal, tax_amount, total, created_by
       ) VALUES ($1, $2, $3, $4, NULL, $5, 'draft', 'normal', 12000, $6, '0.000', $6, $7)
       RETURNING id`,
      [
        a.tenantId,
        `WO-A-NULL-WH-${caseSeq}`,
        a.customerId,
        vehicleIdA,
        a.branchId,
        lineTotalText(10),
        a.userId,
      ],
    )
    const nullWarehouseWorkOrderId = wo.rows[0].id
    await pg.query(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
       VALUES ($1, $2, $3, '10.000', '0.350', '0.000', $4)`,
      [a.tenantId, nullWarehouseWorkOrderId, wA.itemId, lineTotalText(10)],
    )

    mockSession = makeSession(a)
    const res = requireResponse(
      await createWorkOrder(
        jsonPost('http://localhost/api/work-orders', {
          customerId: a.customerId,
          vehicleId: vehicleIdA,
          warehouseId: a.warehouseId,
          odometerIn: 12000,
          priority: 'normal',
          services: [],
          parts: [{ itemId: wA.itemId, quantity: 1, unitPrice: '0.350', discount: '0' }],
        }),
      ),
      'createWorkOrder',
    )
    const body = (await res.json()) as { code?: unknown; error?: unknown }

    expect(res.status).toBe(400)
    expect(body.code).toBe('INSUFFICIENT_STOCK')
    expect(typeof body.error).toBe('string')
    expect(body.error).toContain('Insufficient stock')
    expect(body.error).toContain('Available: 0.000')
    expect(await tableCount(pg, 'work_orders', a.tenantId)).toBe(1)
    expect(await tableCount(pg, 'work_order_parts', a.tenantId)).toBe(1)
    expect(await stockOf(a.tenantId, a.warehouseId, wA.itemId)).toEqual({
      current: '10.000',
      reserved: '0.000',
    })

    const visibleToB = await asAppUser(pg, b.tenantId, async () =>
      (
        await pg.query(
          'SELECT id FROM work_orders WHERE tenant_id = $1 AND id = $2',
          [a.tenantId, nullWarehouseWorkOrderId],
        )
      ).rows,
    )
    expect(visibleToB).toEqual([])
    await expectUnchanged(pg, b.tenantId, tenantBSnapshot)
  })
})
