/** @jest-environment node */
import { NextRequest } from 'next/server'
import {
  addOrderItem,
  assignStation,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenCreatedEvents,
  kitchenRows,
  mockPublication,
  pg,
  seedItem,
  seedTable,
  sendOrder,
  sendOrderRaw,
  setActor,
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'

type OrderType = 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'

interface CreatedOrder {
  id: string
  branchId: string
  orderType: OrderType
  tableId: string | null
  updatedAt: string
  items: Array<{ id: string; itemId: string | null; quantity: number }>
}

interface SendSuccess {
  order: CreatedOrder
  batch: { id: string; restaurantOrderId: string; batchNo: number | null } | null
  sentQuantity: number
}

interface ValidationErrorBody {
  error: string
  details?: Array<{ field: string; message: string }>
  issue?: { code: string }
  fieldIssues?: Array<{ field: string; code: string; params?: Record<string, unknown> }>
}

interface IdempotencyRow {
  tenant_id: string
  scope: string
  key: string
  user_id: string
  branch_id: string | null
  route_resources: Record<string, unknown>
  request_hash: string
  status: string
  response_status: number | null
  response_body: Record<string, unknown> | null
  resource_id: string | null
}

async function snapshotOrder(orderId: string) {
  const order = await pg.query('select * from restaurant_orders where id = $1', [orderId])
  const items = await pg.query(
    'select * from restaurant_order_items where order_id = $1 order by id',
    [orderId],
  )
  const kitchen = await kitchenRows(orderId)
  return {
    order: order.rows[0] ?? null,
    items: items.rows,
    kitchen,
  }
}

async function idempotencyRow(key: string, tenantId: string = f.a.tenantId): Promise<IdempotencyRow | null> {
  const result = await pg.query<IdempotencyRow>(
    `select tenant_id, scope, key, user_id, branch_id, route_resources, request_hash,
            status, response_status, response_body, resource_id
     from idempotency_keys
     where tenant_id = $1 and scope = 'restaurant.send' and key = $2`,
    [tenantId, key.toLowerCase()],
  )
  return result.rows[0] ?? null
}

async function createBill(
  item: { id: string; sellingPrice: string },
  options: {
    branch?: 'a1' | 'a2'
    orderType: OrderType
    withTable?: boolean
  },
): Promise<CreatedOrder> {
  await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true })
  const openingId = options.branch === 'a2' ? f.openings[2].id : f.openings[0].id
  const tableId = options.orderType === 'dine_in' && options.withTable
    ? await seedTable(f.a.tenantId, `Guard ${crypto.randomUUID().slice(0, 8)}`)
    : undefined
  const res = await createOrder({
    orderType: options.orderType,
    posOpeningEntryId: openingId,
    ...(tableId ? { tableId } : {}),
    items: [{ itemId: item.id, quantity: 1, unitPrice: item.sellingPrice }],
  })
  expect(res.status).toBe(200)
  return (await res.json()) as CreatedOrder
}

function expectValidationRejectedKey(body: ValidationErrorBody, keyName: string) {
  expect(body.error).toBe('Validation failed')
  expect(Array.isArray(body.details)).toBe(true)
  expect(body.details!.some(detail => detail.message.includes(keyName))).toBe(true)
}

async function expectSendDenied(
  orderId: string,
  before: Awaited<ReturnType<typeof snapshotOrder>>,
  key: string,
  expected: { status: number; body: Record<string, unknown> },
  response: Response,
  tenantIdForKeyCheck?: string,
) {
  expect(response.status).toBe(expected.status)
  expect(await response.json()).toEqual(expected.body)
  expect(await snapshotOrder(orderId)).toEqual(before)
  expect(await idempotencyRow(key)).toBeNull()
  if (tenantIdForKeyCheck) expect(await idempotencyRow(key, tenantIdForKeyCheck)).toBeNull()
  expect(mockPublication).not.toHaveBeenCalled()
  expect(kitchenCreatedEvents()).toEqual([])
}

describe('kitchen station send guards (T032 / US2)', () => {
  let burger: Awaited<ReturnType<typeof seedItem>>
  let water: Awaited<ReturnType<typeof seedItem>>

  beforeAll(async () => {
    burger = await seedItem(f.a.tenantId, { name: 'Guard Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, f.a1.branchId, stations.grill, { itemId: burger.id })
    water = await seedItem(f.a.tenantId, { name: 'Guard Water', sellingPrice: '0.750', categoryId: stations.category })
  })

  it('allows owner, manager, cashier and chef to send all four order types (AC-020)', async () => {
    const roles = ['owner', 'manager', 'cashier', 'chef'] as const
    const orderTypes: readonly OrderType[] = ['dine_in', 'takeaway', 'delivery', 'drive_through']

    for (const role of roles) {
      for (const orderType of orderTypes) {
        const bill = await createBill(burger, { orderType, withTable: orderType === 'dine_in' })
        await setActor(f.cashier, {
          role,
          mode: 'company',
          isOwner: role === 'owner',
          loadPermissions: true,
        })
        jest.clearAllMocks()

        const key = crypto.randomUUID()
        const res = await sendOrder(bill.id, bill.updatedAt, key)
        expect(res.status).toBe(200)
        const payload = (await res.json()) as SendSuccess
        expect(payload.sentQuantity).toBe(1)
        expect(payload.batch).not.toBeNull()
        const saved = await kitchenRows(bill.id)
        expect(saved.batches).toHaveLength(1)
        expect(saved.allocations).toHaveLength(1)
        expect(kitchenCreatedEvents()).toHaveLength(1)
        expect(await idempotencyRow(key)).toMatchObject({ status: 'done', response_status: 200, branch_id: f.a1.branchId })
      }
    }

    await expectTenantBKitchenEmpty()
  })

  it('allows a scoped waiter to send dine_in and drive_through while refusing takeaway and delivery with 403 ORDER_TYPE_NOT_ALLOWED (AC-021)', async () => {
    const dineIn = await createBill(burger, { orderType: 'dine_in', withTable: true })
    const driveThrough = await createBill(burger, { orderType: 'drive_through' })
    const takeaway = await createBill(burger, { orderType: 'takeaway' })
    const delivery = await createBill(burger, { orderType: 'delivery' })

    await setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true })

    for (const allowed of [dineIn, driveThrough]) {
      jest.clearAllMocks()
      const res = await sendOrder(allowed.id, allowed.updatedAt)
      expect(res.status).toBe(200)
      const payload = (await res.json()) as SendSuccess
      expect(payload.sentQuantity).toBe(1)
      expect(payload.batch).not.toBeNull()
      const saved = await kitchenRows(allowed.id)
      expect(saved.batches).toHaveLength(1)
      expect(saved.allocations).toHaveLength(1)
      expect(kitchenCreatedEvents()).toHaveLength(1)
    }

    for (const denied of [takeaway, delivery]) {
      const before = await snapshotOrder(denied.id)
      const key = crypto.randomUUID()
      jest.clearAllMocks()
      const res = await sendOrder(denied.id, denied.updatedAt, key)
      await expectSendDenied(
        denied.id,
        before,
        key,
        { status: 403, body: { error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED } },
        res,
      )
    }

    await expectTenantBKitchenEmpty()
  })

  it('enforces stored order type, branch scope and custom-role waiter base role over client-supplied overrides (AC-021, AC-102)', async () => {
    const takeawayA1 = await createBill(burger, { branch: 'a1', orderType: 'takeaway' })
    const takeawayA2 = await createBill(burger, { branch: 'a2', orderType: 'takeaway' })
    const decoyTableId = await seedTable(f.a.tenantId, `Decoy ${crypto.randomUUID().slice(0, 8)}`)

    await setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true })

    // Client-supplied orderType/tableId on a stored takeaway order is rejected before mutation.
    const beforeA1 = await snapshotOrder(takeawayA1.id)
    const overrideKey = crypto.randomUUID()
    jest.clearAllMocks()
    const overrideRes = await sendOrderRaw(
      takeawayA1.id,
      { expectedUpdatedAt: takeawayA1.updatedAt, orderType: 'dine_in', tableId: decoyTableId },
      overrideKey,
    )
    expect(overrideRes.status).toBe(400)
    const overrideBody = (await overrideRes.json()) as ValidationErrorBody
    expectValidationRejectedKey(overrideBody, 'orderType')
    expectValidationRejectedKey(overrideBody, 'tableId')
    expect(await snapshotOrder(takeawayA1.id)).toEqual(beforeA1)
    expect(await idempotencyRow(overrideKey)).toBeNull()
    expect(mockPublication).not.toHaveBeenCalled()

    // Even with a clean payload, stored takeaway still denies the waiter.
    const cleanA1Key = crypto.randomUUID()
    jest.clearAllMocks()
    const cleanA1Res = await sendOrder(takeawayA1.id, takeawayA1.updatedAt, cleanA1Key)
    await expectSendDenied(
      takeawayA1.id,
      beforeA1,
      cleanA1Key,
      { status: 403, body: { error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED } },
      cleanA1Res,
    )

    // Client-supplied branchId cannot bypass DB-loaded branch scope on branch A2.
    const beforeA2 = await snapshotOrder(takeawayA2.id)
    const branchInjectKey = crypto.randomUUID()
    jest.clearAllMocks()
    const branchInjectRes = await sendOrderRaw(
      takeawayA2.id,
      { expectedUpdatedAt: takeawayA2.updatedAt, branchId: f.a1.branchId },
      branchInjectKey,
    )
    expect(branchInjectRes.status).toBe(400)
    expectValidationRejectedKey((await branchInjectRes.json()) as ValidationErrorBody, 'branchId')
    expect(await snapshotOrder(takeawayA2.id)).toEqual(beforeA2)
    expect(await idempotencyRow(branchInjectKey)).toBeNull()
    expect(mockPublication).not.toHaveBeenCalled()

    const outOfScopeKey = crypto.randomUUID()
    jest.clearAllMocks()
    const outOfScopeRes = await sendOrder(takeawayA2.id, takeawayA2.updatedAt, outOfScopeKey)
    await expectSendDenied(
      takeawayA2.id,
      beforeA2,
      outOfScopeKey,
      { status: 404, body: { error: 'Restaurant order not found' } },
      outOfScopeRes,
    )

    // Cross-tenant actor receives concealed 404 without mutating tenant A or creating idempotency state.
    await setActor(f.foreign, { tenantId: f.b.tenantId, role: 'owner', mode: 'company', isOwner: true, loadPermissions: true })
    const foreignKey = crypto.randomUUID()
    jest.clearAllMocks()
    const foreignRes = await sendOrder(takeawayA1.id, takeawayA1.updatedAt, foreignKey)
    await expectSendDenied(
      takeawayA1.id,
      beforeA1,
      foreignKey,
      { status: 404, body: { error: 'Restaurant order not found' } },
      foreignRes,
      f.b.tenantId,
    )

    // A custom role whose base_role is waiter stays bound by waiter order-type restrictions even when membership role is manager.
    const customRoleId = crypto.randomUUID()
    const slug = `waiter-floor-${customRoleId.slice(0, 8)}`
    await pg.query(
      `insert into custom_roles (id, tenant_id, name, slug, base_role)
       values ($1, $2, $3, $4, 'waiter')`,
      [customRoleId, f.a.tenantId, `Waiter Floor ${customRoleId.slice(0, 6)}`, slug],
    )
    try {
      invalidatePermissionCache(f.a.tenantId)
      await setActor(f.waiter, {
        role: 'manager',
        mode: 'scoped',
        isOwner: false,
        customRoleId,
        loadPermissions: true,
      })
      const customKey = crypto.randomUUID()
      jest.clearAllMocks()
      const customRes = await sendOrder(takeawayA1.id, takeawayA1.updatedAt, customKey)
      await expectSendDenied(
        takeawayA1.id,
        beforeA1,
        customKey,
        { status: 403, body: { error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED } },
        customRes,
      )
    } finally {
      await pg.query('delete from custom_roles where tenant_id = $1 and id = $2', [f.a.tenantId, customRoleId])
      invalidatePermissionCache(f.a.tenantId)
    }

    await expectTenantBKitchenEmpty()
  })

  it('refuses dine_in sends without a table with 400 Table required and rolls back cleanly (AC-102)', async () => {
    const bill = await createBill(burger, { orderType: 'dine_in', withTable: false })
    expect(bill.tableId).toBeNull()
    const before = await snapshotOrder(bill.id)

    for (const actor of [
      () => setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true }),
      () => setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true }),
    ]) {
      await actor()
      const key = crypto.randomUUID()
      jest.clearAllMocks()
      const res = await sendOrder(bill.id, bill.updatedAt, key)
      await expectSendDenied(
        bill.id,
        before,
        key,
        { status: 400, body: { error: 'Table required' } },
        res,
      )
    }

    await expectTenantBKitchenEmpty()
  })

  it('refuses stale expectedUpdatedAt with 409 CONFLICT before order-type or table checks and leaves the key unconsumed (AC-022)', async () => {
    const takeaway = await createBill(burger, { branch: 'a1', orderType: 'takeaway' })
    const staleTakeawayAt = takeaway.updatedAt
    const addTakeawayRes = await addOrderItem(takeaway.id, {
      itemId: water.id,
      quantity: 1,
      unitPrice: water.sellingPrice,
      expectedUpdatedAt: staleTakeawayAt,
    })
    expect(addTakeawayRes.status).toBe(200)
    const beforeTakeaway = await snapshotOrder(takeaway.id)

    // Waiter hits stale-version 409 before order-type 403.
    await setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true })
    const waiterStaleKey = crypto.randomUUID()
    jest.clearAllMocks()
    const waiterStaleRes = await sendOrder(takeaway.id, staleTakeawayAt, waiterStaleKey)
    await expectSendDenied(
      takeaway.id,
      beforeTakeaway,
      waiterStaleKey,
      { status: 409, body: { error: 'Order has changed', code: 'CONFLICT' } },
      waiterStaleRes,
    )

    // Stale-version 409 also precedes missing-table 400 on dine_in.
    const tableless = await createBill(burger, { branch: 'a1', orderType: 'dine_in', withTable: false })
    const staleTablelessAt = tableless.updatedAt
    const addTablelessRes = await addOrderItem(tableless.id, {
      itemId: water.id,
      quantity: 1,
      unitPrice: water.sellingPrice,
      expectedUpdatedAt: staleTablelessAt,
    })
    expect(addTablelessRes.status).toBe(200)
    const beforeTableless = await snapshotOrder(tableless.id)
    const tablelessStaleKey = crypto.randomUUID()
    jest.clearAllMocks()
    const tablelessStaleRes = await sendOrder(tableless.id, staleTablelessAt, tablelessStaleKey)
    await expectSendDenied(
      tableless.id,
      beforeTableless,
      tablelessStaleKey,
      { status: 409, body: { error: 'Order has changed', code: 'CONFLICT' } },
      tablelessStaleRes,
    )

    // On single-kitchen branch A2, a rolled-back 409 does not consume the Idempotency-Key.
    const a2Bill = await createBill(burger, { branch: 'a2', orderType: 'takeaway' })
    const staleA2At = a2Bill.updatedAt
    const addA2Res = await addOrderItem(a2Bill.id, {
      itemId: water.id,
      quantity: 1,
      unitPrice: water.sellingPrice,
      expectedUpdatedAt: staleA2At,
    })
    expect(addA2Res.status).toBe(200)
    const updatedA2 = (await addA2Res.json()) as CreatedOrder
    const beforeA2 = await snapshotOrder(a2Bill.id)
    const reusableKey = crypto.randomUUID()
    jest.clearAllMocks()
    const staleA2Res = await sendOrder(a2Bill.id, staleA2At, reusableKey)
    await expectSendDenied(
      a2Bill.id,
      beforeA2,
      reusableKey,
      { status: 409, body: { error: 'Order has changed', code: 'CONFLICT' } },
      staleA2Res,
    )

    jest.clearAllMocks()
    const retryFreshRes = await sendOrder(a2Bill.id, updatedA2.updatedAt, reusableKey)
    expect(retryFreshRes.status).toBe(200)
    expect(retryFreshRes.headers.get('Idempotent-Replay')).toBeNull()
    expect(await idempotencyRow(reusableKey)).toMatchObject({
      status: 'done',
      response_status: 200,
      branch_id: f.a2.branchId,
    })
    expect(kitchenCreatedEvents()).toHaveLength(1)
    await expectTenantBKitchenEmpty()
  })

  it('rejects injected destination fields with 400 under strict send validation without creating kitchen work (AC-102)', async () => {
    const bill = await createBill(burger, { branch: 'a1', orderType: 'takeaway' })
    const before = await snapshotOrder(bill.id)

    const injectedPayloads: Array<{ keyName: string; body: Record<string, unknown> }> = [
      { keyName: 'stationId', body: { expectedUpdatedAt: bill.updatedAt, stationId: stations.drinks } },
      { keyName: 'kitchenStationId', body: { expectedUpdatedAt: bill.updatedAt, kitchenStationId: stations.drinks } },
      { keyName: 'stationPortionId', body: { expectedUpdatedAt: bill.updatedAt, stationPortionId: crypto.randomUUID() } },
      { keyName: 'destination', body: { expectedUpdatedAt: bill.updatedAt, destination: stations.drinks } },
      { keyName: 'routingRevision', body: { expectedUpdatedAt: bill.updatedAt, routingRevision: 999 } },
    ]

    for (const candidate of injectedPayloads) {
      const key = crypto.randomUUID()
      jest.clearAllMocks()
      const res = await sendOrderRaw(bill.id, candidate.body, key)
      expect(res.status).toBe(400)
      expectValidationRejectedKey((await res.json()) as ValidationErrorBody, candidate.keyName)
      expect(await snapshotOrder(bill.id)).toEqual(before)
      expect(await idempotencyRow(key)).toBeNull()
      expect(mockPublication).not.toHaveBeenCalled()
    }

    const { POST: sendOrderRoute } = await import('@/app/api/restaurant-orders/[id]/send/route')
    const contractKey = crypto.randomUUID()
    jest.clearAllMocks()
    const contractRes = await sendOrderRoute(
      new NextRequest(`http://localhost/api/restaurant-orders/${bill.id}/send`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': contractKey,
          'X-PosPay-Error-Contract': '1',
        },
        body: JSON.stringify({ expectedUpdatedAt: bill.updatedAt, stationId: stations.drinks }),
      }),
      { params: Promise.resolve({ id: bill.id }) },
    )
    expect(contractRes.status).toBe(400)
    const contractBody = (await contractRes.json()) as ValidationErrorBody
    expect(contractBody.error).toBe('Validation failed')
    expect(contractBody.issue).toEqual({ code: 'VALIDATION_FAILED' })
    expect(contractBody.fieldIssues).toContainEqual({
      field: '',
      code: 'UNRECOGNIZED_KEYS',
      params: { keys: 'stationId' },
    })
    expect(await snapshotOrder(bill.id)).toEqual(before)
    expect(await idempotencyRow(contractKey)).toBeNull()
    expect(mockPublication).not.toHaveBeenCalled()

    await expectTenantBKitchenEmpty()
  })

  it('refuses reusing an idempotency key with a changed version or different order id with 422 while preserving stored rows (AC-103)', async () => {
    // Seed the accepted send on single-kitchen branch A2 so this idempotency guard test
    // does not depend on unshipped routed submitHeld behavior on branch A1.
    const orderA = await createBill(burger, { branch: 'a2', orderType: 'takeaway' })
    const orderB = await createBill(water, { branch: 'a2', orderType: 'takeaway' })
    const sharedKey = crypto.randomUUID()

    const firstRes = await sendOrder(orderA.id, orderA.updatedAt, sharedKey)
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as SendSuccess

    const addRes = await addOrderItem(orderA.id, {
      itemId: water.id,
      quantity: 1,
      unitPrice: water.sellingPrice,
      expectedUpdatedAt: firstBody.order.updatedAt,
    })
    expect(addRes.status).toBe(200)
    const mutatedOrderA = (await addRes.json()) as CreatedOrder
    expect(mutatedOrderA.updatedAt).not.toBe(orderA.updatedAt)

    const beforeA = await snapshotOrder(orderA.id)
    const beforeB = await snapshotOrder(orderB.id)
    const beforeKey = await idempotencyRow(sharedKey)
    expect(beforeKey).toMatchObject({
      status: 'done',
      response_status: 200,
      branch_id: f.a2.branchId,
      route_resources: { id: orderA.id },
    })

    const mismatchPayloads = [
      { id: orderA.id, expectedUpdatedAt: mutatedOrderA.updatedAt },
      { id: orderB.id, expectedUpdatedAt: orderB.updatedAt },
      { id: orderB.id, expectedUpdatedAt: orderA.updatedAt },
    ]

    for (const attempt of mismatchPayloads) {
      jest.clearAllMocks()
      const res = await sendOrder(attempt.id, attempt.expectedUpdatedAt, sharedKey)
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'Idempotency-Key reused with a different request' })
      expect(await snapshotOrder(orderA.id)).toEqual(beforeA)
      expect(await snapshotOrder(orderB.id)).toEqual(beforeB)
      expect(await idempotencyRow(sharedKey)).toEqual(beforeKey)
      expect(mockPublication).not.toHaveBeenCalled()
    }

    // Replaying the exact original request still returns the stored 200 response with zero new writes.
    jest.clearAllMocks()
    const replayRes = await sendOrder(orderA.id, orderA.updatedAt, sharedKey)
    expect(replayRes.status).toBe(200)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayRes.json()).toEqual(firstBody)
    expect(await snapshotOrder(orderA.id)).toEqual(beforeA)
    expect(await snapshotOrder(orderB.id)).toEqual(beforeB)
    expect(await idempotencyRow(sharedKey)).toEqual(beforeKey)
    expect(mockPublication).not.toHaveBeenCalled()

    await expectTenantBKitchenEmpty()
  })

  it('denies revoked takeRestaurantOrders with 403 and fails closed with 503 when permission overrides are unavailable', async () => {
    const dineIn = await createBill(burger, { branch: 'a1', orderType: 'dine_in', withTable: true })
    const before = await snapshotOrder(dineIn.id)

    await pg.query(
      `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
       values ($1, 'waiter', 'takeRestaurantOrders', false)`,
      [f.a.tenantId],
    )
    try {
      invalidatePermissionCache(f.a.tenantId)
      await setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true })

      const revokedKey = crypto.randomUUID()
      jest.clearAllMocks()
      const revokedRes = await sendOrder(dineIn.id, dineIn.updatedAt, revokedKey)
      await expectSendDenied(
        dineIn.id,
        before,
        revokedKey,
        { status: 403, body: { error: 'Insufficient permissions' } },
        revokedRes,
      )

      invalidatePermissionCache(f.a.tenantId)
      const unavailableKey = crypto.randomUUID()
      jest.clearAllMocks()
      const unavailableRes = await sendOrder(dineIn.id, dineIn.updatedAt, unavailableKey)
      await expectSendDenied(
        dineIn.id,
        before,
        unavailableKey,
        { status: 503, body: { error: 'Permissions are temporarily unavailable' } },
        unavailableRes,
      )
    } finally {
      await pg.query(
        `delete from role_permission_overrides
         where tenant_id = $1 and role = 'waiter' and permission_key = 'takeRestaurantOrders'`,
        [f.a.tenantId],
      )
      invalidatePermissionCache(f.a.tenantId)
    }

    await expectTenantBKitchenEmpty()
  })
})
