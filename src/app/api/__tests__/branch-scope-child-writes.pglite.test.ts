/** @jest-environment node */

/**
 * Station 1.9b.i (section 4.6 backlog items 1, 2, 3, 6, 7; section 4.8):
 * - Backlog 1: `stock-transfers/[id]` DELETE never answers 500 on scope refusal (404 under RLS; 403 on PUT source check).
 * - Backlog 2: `purchase-orders/bulk-action` surfaces `BranchScopeError` as 403 (and 404 ROW_NOT_FOUND under RLS),
 *   rolls back the whole batch, never leaks `orderNo`, and broadcasts nothing.
 * - Backlog 3: `restaurant-orders/[id]/items/[itemId]` PUT checks scope even when `quantity` is unchanged
 *   (e.g. `notes`/`status` only), writes nothing, broadcasts nothing.
 * - Backlog 6: child writes (`kitchen-orders/[id]`, `kitchen-orders/[id]/items/[itemId]`,
 *   `work-orders/[id]/inspections`, `sales-orders/[id]`, `pos-profiles/[id]/item-groups`,
 *   `pos-profiles/[id]/payment-methods`, `users/[id]/warehouses`) refuse out-of-scope parents/warehouses,
 *   write nothing, broadcast nothing.
 * - Backlog 7: `warehouses/[id]` PUT and `pos-profiles/[id]` PUT changing `isDefault: true` by a scoped
 *   user (even on an in-scope Branch A resource) answer 403 `BRANCH_OUT_OF_SCOPE`, while company succeeds.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/auth/resolve-user', () => ({
  resolveUserId: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { resolveUserId } from '@/lib/auth/resolve-user'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { PUT as putKitchenOrder } from '@/app/api/kitchen-orders/[id]/route'
import { PUT as putKitchenOrderItem } from '@/app/api/kitchen-orders/[id]/items/[itemId]/route'
import { POST as postProfileItemGroups } from '@/app/api/pos-profiles/[id]/item-groups/route'
import { POST as postProfilePaymentMethods } from '@/app/api/pos-profiles/[id]/payment-methods/route'
import { PUT as putPosProfile } from '@/app/api/pos-profiles/[id]/route'
import { POST as bulkPurchaseOrderAction } from '@/app/api/purchase-orders/bulk-action/route'
import { PUT as putRestaurantOrderItem } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { PUT as putSalesOrder } from '@/app/api/sales-orders/[id]/route'
import { DELETE as deleteStockTransfer, PUT as putStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { PUT as putUserWarehouses } from '@/app/api/users/[id]/warehouses/route'
import { PUT as putWarehouse } from '@/app/api/warehouses/[id]/route'
import { POST as postWorkOrderInspection } from '@/app/api/work-orders/[id]/inspections/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockResolveUserId = resolveUserId as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockBroadcastChange = broadcastChange as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const BRANCH_C = '44444444-4444-4444-8444-444444444443'

const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const WH_C = '55555555-5555-4555-8555-555555555553'
const PROF_A = '55555555-5555-4555-8555-555555555561'
const PROF_B = '55555555-5555-4555-8555-555555555562'

const SUPPLIER_ID = '66666666-6666-4666-8666-666666666661'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666662'
const CAT_ID = '66666666-6666-4666-8666-666666666663'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'

const PO_A = 'a1000000-0000-4000-8000-000000000001'
const PO_B = 'a1000000-0000-4000-8000-000000000002'
const ST_BC = 'a2000000-0000-4000-8000-000000000002'
const ST_BA = 'a2000000-0000-4000-8000-000000000003'
const RO_B = 'a3000000-0000-4000-8000-000000000002'
const RO_ITEM_B = 'a3000000-0000-4000-8000-000000000012'
const KO_B = 'a4000000-0000-4000-8000-000000000002'
const KO_ITEM_B = 'a4000000-0000-4000-8000-000000000012'
const WO_B = 'a5000000-0000-4000-8000-000000000002'
const SO_B = 'a6000000-0000-4000-8000-000000000002'

function actAs(userId: string, role: 'owner' | 'manager' | 'system_manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@cw.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'cw-test',
      tenantName: 'Child Writes Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
  mockResolveUserId.mockResolvedValue(userId)
}

function makeReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json','Idempotency-Key':crypto.randomUUID() } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('Station 1.9b.i (backlog 1, 2, 3, 6, 7): child writes, bulk rollback, and default resets (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'CW Co',
        slug: 'cw-test',
        email: 'owner@cw.test',
        businessType: 'auto_service',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
        { id: BRANCH_C, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch C', code: 'BR-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: false, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: true, isActive: true },
        { id: WH_C, tenantId: TENANT_ID, branchId: BRANCH_C, name: 'WH C', code: 'WH-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.posProfiles).values([
        { id: PROF_A, tenantId: TENANT_ID, branchId: BRANCH_A, warehouseId: WH_A, name: 'Reg A', code: 'RA', isDefault: false },
        { id: PROF_B, tenantId: TENANT_ID, branchId: BRANCH_B, warehouseId: WH_B, name: 'Reg B', code: 'RB', isDefault: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@cw.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@cw.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'CW Sup' })
      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'CW Cust' })
      await tx.insert(schema.categories).values({ id: CAT_ID, tenantId: TENANT_ID, name: 'CW Cat' })
      await tx.insert(schema.items).values({ id: ITEM_ID, tenantId: TENANT_ID, name: 'CW Item', sellingPrice: '10.000', costPrice: '5.000' })

      await tx.insert(schema.purchaseOrders).values([
        { id: PO_A, tenantId: TENANT_ID, orderNo: 'PO-20261210-101', branchId: BRANCH_A, warehouseId: WH_A, supplierId: SUPPLIER_ID, status: 'draft' },
        { id: PO_B, tenantId: TENANT_ID, orderNo: 'PO-20261210-102', branchId: BRANCH_B, warehouseId: WH_B, supplierId: SUPPLIER_ID, status: 'draft' },
      ])
      await tx.insert(schema.purchaseOrderItems).values([
        { tenantId: TENANT_ID, purchaseOrderId: PO_A, itemId: ITEM_ID, itemName: 'CW Item', quantity: '1', unitPrice: '5.000', total: '5.000' },
        { tenantId: TENANT_ID, purchaseOrderId: PO_B, itemId: ITEM_ID, itemName: 'CW Item', quantity: '1', unitPrice: '5.000', total: '5.000' },
      ])

      await tx.insert(schema.stockTransfers).values([
        { id: ST_BC, tenantId: TENANT_ID, transferNo: 'ST202600102', fromWarehouseId: WH_B, toWarehouseId: WH_C, fromBranchId: BRANCH_B, toBranchId: BRANCH_C, status: 'draft' },
        { id: ST_BA, tenantId: TENANT_ID, transferNo: 'ST202600103', fromWarehouseId: WH_B, toWarehouseId: WH_A, fromBranchId: BRANCH_B, toBranchId: BRANCH_A, status: 'pending_approval' },
      ])

      await tx.insert(schema.restaurantOrders).values({
        id: RO_B,
        tenantId: TENANT_ID,
        orderNo: 'RO-000102',
        branchId: BRANCH_B,
        status: 'open',
      })
      await tx.insert(schema.restaurantOrderItems).values({
        id: RO_ITEM_B,
        tenantId: TENANT_ID,
        orderId: RO_B,
        itemId: ITEM_ID,
        itemName: 'CW Item',
        quantity: 2,
        unitPrice: '10.000',
        notes: 'orig-note',
        status: 'pending',
      })
      await tx.insert(schema.kitchenOrders).values({
        id: KO_B,
        tenantId: TENANT_ID,
        restaurantOrderId: RO_B,
        status: 'pending',
      })
      await tx.insert(schema.kitchenOrderItems).values({
        id: KO_ITEM_B,
        tenantId: TENANT_ID,
        kitchenOrderId: KO_B,
        restaurantOrderItemId: RO_ITEM_B,
        status: 'pending',
      })

      await tx.insert(schema.workOrders).values({
        id: WO_B,
        tenantId: TENANT_ID,
        orderNo: 'WO-000102',
        branchId: BRANCH_B,
        status: 'draft',
      })
      await tx.insert(schema.salesOrders).values({
        id: SO_B,
        tenantId: TENANT_ID,
        orderNo: 'SO-20261210-102',
        warehouseId: WH_B,
        customerId: CUSTOMER_ID,
        status: 'draft',
        notes: 'orig-so-note',
      })
    })
  }, 240_000)

  it('qualifies split parent references by tenant, branch and order', async () => {
    const result = await pglite.query(`select conrelid::regclass::text as child from pg_constraint
      where conrelid in ('restaurant_bill_parts'::regclass,'restaurant_bill_part_lines'::regclass)
      and contype='f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (tenant_id, branch_id, order_id%'
      order by child`)
    expect(result.rows).toEqual([{ child: 'restaurant_bill_part_lines' }, { child: 'restaurant_bill_parts' }])
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.clearAllMocks()
    actAs(USER_A, 'manager')
  })

  it('backlog 1: stock-transfers/[id] DELETE and source-scoped PUT never answer 500', async () => {
    const delRes = await deleteStockTransfer(
      makeReq(`http://localhost/api/stock-transfers/${ST_BC}`, 'DELETE'),
      { params: Promise.resolve({ id: ST_BC }) }
    )
    expect(delRes.status).toBe(404)

    // B->A transfer is visible to A-scoped, but approving reserves stock at source B -> 403 BRANCH_OUT_OF_SCOPE
    const putRes = await putStockTransfer(
      makeReq(`http://localhost/api/stock-transfers/${ST_BA}`, 'PUT', { action: 'approve' }),
      { params: Promise.resolve({ id: ST_BA }) }
    )
    expect(putRes.status).toBe(403)
    expect(await putRes.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
  })

  it('backlog 2: purchase-orders/bulk-action surfaces BranchScopeError as 403 (when visible) and 404 under RLS, rolling back PO_A', async () => {
    // Under RLS: PO_B hidden -> 404 ROW_NOT_FOUND, PO_A stays draft, no leak, no broadcast
    const rlsRes = await bulkPurchaseOrderAction(
      makeReq('http://localhost/api/purchase-orders/bulk-action', 'POST', {
        action: 'submit',
        orderIds: [PO_A, PO_B],
      })
    )
    expect(rlsRes).toBeDefined()
    expect(rlsRes!.status).toBe(404)
    expect(await rlsRes!.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()

    // Without RLS role switching (so PO_B is fetched and triggers BranchScopeError inside inner loop/check):
    // must surface BranchScopeError as 403 BRANCH_OUT_OF_SCOPE, roll back PO_A, never leak PO-20261210-102
    delete process.env.DATABASE_APP_ROLE
    try {
      const scopeRes = await bulkPurchaseOrderAction(
        makeReq('http://localhost/api/purchase-orders/bulk-action', 'POST', {
          action: 'submit',
          orderIds: [PO_A, PO_B],
        })
      )
      expect(scopeRes).toBeDefined()
      expect(scopeRes!.status).toBe(403)
      const body = await scopeRes!.json()
      expect(body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
      expect(JSON.stringify(body)).not.toContain('PO-20261210-102')
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [poA] = await withoutTenant((tx) =>
        tx.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, PO_A))
      )
      expect(poA.status).toBe('draft')
    } finally {
      process.env.DATABASE_APP_ROLE = 'app_user'
    }
  })

  it('backlog 3: restaurant-orders/[id]/items/[itemId] PUT checks scope even when quantity is unchanged', async () => {
    const res = await putRestaurantOrderItem(
      makeReq(`http://localhost/api/restaurant-orders/${RO_B}/items/${RO_ITEM_B}`, 'PUT', {
        notes: 'tampered-note',affectedQuantity:1,affectedSentQuantity:0,expectedUpdatedAt:new Date().toISOString(),
      }),
      { params: Promise.resolve({ id: RO_B, itemId: RO_ITEM_B }) }
    )
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()

    const [item] = await withoutTenant((tx) =>
      tx.select().from(schema.restaurantOrderItems).where(eq(schema.restaurantOrderItems.id, RO_ITEM_B))
    )
    expect(item.notes).toBe('orig-note')
    expect(item.status).toBe('pending')
  })

  it('conceals a mismatched allocation and an out-of-branch allocation identically', async () => {
    async function advance(itemId: string) {
      const request = makeReq('http://localhost/api/kitchen-orders/' + KO_B + '/items/' + itemId, 'PUT', {
        expectedStatus: 'pending', expectedRemainingQuantity: 1, status: 'preparing',
      })
      request.headers.set('Idempotency-Key', crypto.randomUUID())
      const response = await putKitchenOrderItem(request, { params: Promise.resolve({ id: KO_B, itemId }) })
      return { status: response.status, body: await response.json() }
    }
    const absent = await advance(crypto.randomUUID())
    expect(absent.status).toBe(404)
    expect(await advance(KO_ITEM_B)).toEqual(absent)
    expect(await advance(RO_ITEM_B)).toEqual(absent)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockBroadcastChange).not.toHaveBeenCalled()
  })

  it('backlog 6: child writes refuse out-of-scope parent/warehouse, write nothing, and broadcast nothing', async () => {
    const koRes = await putKitchenOrder(
      makeReq(`http://localhost/api/kitchen-orders/${KO_B}`, 'PUT', { action: 'all_ready' }),
      { params: Promise.resolve({ id: KO_B }) }
    )
    expect(koRes.status).toBe(404)

    const koItemRes = await putKitchenOrderItem(
      makeReq(`http://localhost/api/kitchen-orders/${KO_B}/items/${KO_ITEM_B}`, 'PUT', { status: 'preparing',expectedStatus:'pending',expectedRemainingQuantity:1 }),
      { params: Promise.resolve({ id: KO_B, itemId: KO_ITEM_B }) }
    )
    expect(koItemRes.status).toBe(404)

    const inspRes = await postWorkOrderInspection(
      makeReq(`http://localhost/api/work-orders/${WO_B}/inspections`, 'POST', { inspectionType: 'check_in' }),
      { params: Promise.resolve({ id: WO_B }) }
    )
    expect(inspRes.status).toBe(404)

    const soRes = await putSalesOrder(
      makeReq(`http://localhost/api/sales-orders/${SO_B}`, 'PUT', { notes: 'tamper' }),
      { params: Promise.resolve({ id: SO_B }) }
    )
    expect(soRes).toBeDefined()
    expect(soRes!.status).toBe(403)
    expect(await soRes!.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    actAs(USER_A, 'system_manager')
    const igRes = await postProfileItemGroups(
      makeReq(`http://localhost/api/pos-profiles/${PROF_B}/item-groups`, 'POST', { categoryIds: [CAT_ID] }),
      { params: Promise.resolve({ id: PROF_B }) }
    )
    expect(igRes.status).toBe(403)
    expect(await igRes.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    const pmRes = await postProfilePaymentMethods(
      makeReq(`http://localhost/api/pos-profiles/${PROF_B}/payment-methods`, 'POST', {
        paymentMethods: [{ paymentMethod: 'cash', isDefault: true }],
      }),
      { params: Promise.resolve({ id: PROF_B }) }
    )
    expect(pmRes.status).toBe(403)
    expect(await pmRes.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    actAs(USER_A, 'manager')
    const uwRes = await putUserWarehouses(
      makeReq(`http://localhost/api/users/${USER_A}/warehouses`, 'PUT', {
        warehouseIds: [WH_B],
        posProfileIds: [],
      }),
      { params: Promise.resolve({ id: USER_A }) }
    )
    expect(uwRes.status).toBe(403)
    expect(await uwRes.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockBroadcastChange).not.toHaveBeenCalled()

    const [ko] = await withoutTenant((tx) => tx.select().from(schema.kitchenOrders).where(eq(schema.kitchenOrders.id, KO_B)))
    const [so] = await withoutTenant((tx) => tx.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, SO_B)))
    const uwRows = await withoutTenant((tx) => tx.select().from(schema.userWarehouses).where(eq(schema.userWarehouses.userId, USER_A)))
    expect(ko.status).toBe('pending')
    expect(so.notes).toBe('orig-so-note')
    expect(uwRows).toHaveLength(0)
  })

  it('backlog 7: scoped user cannot change isDefault on an in-scope warehouse or pos-profile (403), company user succeeds', async () => {
    actAs(USER_A, 'system_manager')
    const whDenied = await putWarehouse(
      makeReq(`http://localhost/api/warehouses/${WH_A}`, 'PUT', { name: 'WH A', code: 'WH-A', isDefault: true }),
      { params: Promise.resolve({ id: WH_A }) }
    )
    expect(whDenied.status).toBe(403)
    expect(await whDenied.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    const profDenied = await putPosProfile(
      makeReq(`http://localhost/api/pos-profiles/${PROF_A}`, 'PUT', { isDefault: true }),
      { params: Promise.resolve({ id: PROF_A }) }
    )
    expect(profDenied.status).toBe(403)
    expect(await profDenied.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()

    // Verify WH_B and PROF_B stayed default
    const [whB] = await withoutTenant((tx) => tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, WH_B)))
    const [profB] = await withoutTenant((tx) => tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, PROF_B)))
    expect(whB.isDefault).toBe(true)
    expect(profB.isDefault).toBe(true)

    // Company twin succeeds
    actAs(OWNER_ID, 'owner')
    const whOk = await putWarehouse(
      makeReq(`http://localhost/api/warehouses/${WH_A}`, 'PUT', { name: 'WH A', code: 'WH-A', isDefault: true }),
      { params: Promise.resolve({ id: WH_A }) }
    )
    expect(whOk.status).toBe(200)

    const profOk = await putPosProfile(
      makeReq(`http://localhost/api/pos-profiles/${PROF_A}`, 'PUT', { isDefault: true }),
      { params: Promise.resolve({ id: PROF_A }) }
    )
    expect(profOk.status).toBe(200)
  })
})
