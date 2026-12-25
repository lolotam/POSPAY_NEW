/** @jest-environment node */
import { assignStation, createOrder, expectTenantBKitchenEmpty, f, kitchenRows, pg, seedItem, seedTable, sendOrder, setActor } from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { DELETE as deleteLineRoute, PUT as updateLineRoute } from '../restaurant-orders/[id]/items/[itemId]/route'
import { PUT as updateOrderRoute } from '../restaurant-orders/[id]/route'
import { GET as readTicketRoute } from '../kitchen-orders/[id]/route'

interface OrderLine {
  id: string
  itemId: string | null
  itemName?: string
  quantity: number
  unitPrice: string
  notes: string | null
  sentQuantity?: number
  unsentQuantity?: number
  voidedQuantity?: number
}

interface CreatedOrder {
  id: string
  branchId: string
  orderNo: string
  orderType: string
  total: string
  updatedAt: string
  items: OrderLine[]
}

interface OrderProjection extends CreatedOrder {
  status: string
  replacementId?: string
  originalId?: string
  withdrawalIds?: string[]
}

interface SendResult {
  order: CreatedOrder
  batch: { id: string; batchNo: number | null; routingVersion: number } | null
  sentQuantity: number
}

interface TicketWithdrawal {
  id: string
  kitchenOrderItemId: string
  kitchenOrderId: string
  quantity: number
  reason: string
  stationId?: string | null
  stationName?: string | null
  stationNameAr?: string | null
}

interface KitchenTicketResponse {
  id: string
  withdrawals?: TicketWithdrawal[]
  [key: string]: unknown
}

interface VoidRow {
  kitchen_order_item_id: string
  restaurant_order_item_id: string
  quantity: number
  unit_price: string
  value: string
  reason: string
}

interface ReadinessRow {
  ready_cycle: number
  ready_since: Date | null
}

const FORBIDDEN_BOARD_KEYS = new Set([
  'price',
  'unitPrice',
  'subtotal',
  'total',
  'discount',
  'discountAmount',
  'discountType',
  'discountValue',
  'discountReason',
  'tax',
  'taxAmount',
  'taxBreakdown',
  'tip',
  'tipAmount',
  'deliveryFee',
  'deliveryFeeCharged',
  'amount',
  'paidAmount',
  'cashTendered',
  'changeAmount',
  'value',
  'allocatedCost',
  'paymentMethod',
  'payments',
  'saleId',
  'invoiceNo',
  'customerId',
  'customerName',
  'email',
  'phone',
  'mobilePhone',
  'alternatePhone',
  'deliveryAddress',
  'deliveryPhone',
  'deliveryNotes',
  'driverPhone',
  'address',
  'printedBy',
  'handoffBy',
  'resolvedBy',
  'handoffDigest',
])

function collectForbiddenKeys(value: unknown, path = '$', found: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => collectForbiddenKeys(entry, `${path}[${index}]`, found))
    return found
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = `${path}.${key}`
      if (FORBIDDEN_BOARD_KEYS.has(key)) found.push(nextPath)
      collectForbiddenKeys(entry, nextPath, found)
    }
  }
  return found
}

function mustFind<T>(rows: readonly T[], predicate: (row: T) => boolean, label: string): T {
  const found = rows.find(predicate)
  if (found === undefined) throw new Error(`Missing expected row: ${label}`)
  return found
}

function randomHex64() {
  return (crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')).slice(0, 64)
}

function restaurantRequest(path: string, method: string, data: unknown, key: string = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/restaurant-orders' + path, {
    method,
    headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(data),
  })
}

function updateLine(id: string, itemId: string, data: Record<string, unknown>, key?: string) {
  return updateLineRoute(restaurantRequest(`/${id}/items/${itemId}`, 'PUT', data, key), {
    params: Promise.resolve({ id, itemId }),
  })
}

function deleteLine(id: string, itemId: string, data: Record<string, unknown>, key?: string) {
  return deleteLineRoute(restaurantRequest(`/${id}/items/${itemId}`, 'DELETE', data, key), {
    params: Promise.resolve({ id, itemId }),
  })
}

function updateOrder(id: string, data: Record<string, unknown>, key?: string) {
  return updateOrderRoute(restaurantRequest(`/${id}`, 'PUT', data, key), {
    params: Promise.resolve({ id }),
  })
}

function getTicket(id: string) {
  return readTicketRoute(new NextRequest(`http://localhost/api/kitchen-orders/${id}`), {
    params: Promise.resolve({ id }),
  })
}

async function seedBranch(code: string) {
  const branch = await f.a.branch(code, false)
  const local = await seedStationBranch(pg, branch)
  const shift = await branch.open(f.cashier, `${code}-1`)
  const burger = await seedItem(f.a.tenantId, { name: `${code} Burger`, sellingPrice: '2.500' })
  await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
  const juice = await seedItem(f.a.tenantId, {
    name: `${code} Juice`,
    sellingPrice: '1.250',
    categoryId: local.category,
  })
  return { branch, local, shift, burger, juice }
}

async function createAndSend(input: Parameters<typeof createOrder>[0]) {
  const createRes = await createOrder(input)
  expect(createRes.status).toBe(200)
  const bill = (await createRes.json()) as CreatedOrder
  const sendRes = await sendOrder(bill.id, bill.updatedAt)
  expect(sendRes.status).toBe(200)
  const sent = (await sendRes.json()) as SendResult
  if (!sent.batch) throw new Error('Expected a kitchen batch')
  const saved = await kitchenRows(bill.id)
  return { bill, sent, batch: sent.batch, saved }
}

async function orderRow(orderId: string) {
  const result = await pg.query<{ status: string; total: string; updated_at: Date }>(
    `select status, total::text as total, updated_at
       from restaurant_orders
      where tenant_id = $1 and id = $2`,
    [f.a.tenantId, orderId],
  )
  const row = result.rows[0]
  if (!row) throw new Error(`Missing restaurant order ${orderId}`)
  return row
}

async function tableRow(tableId: string) {
  const result = await pg.query<{ status: string; current_order_id: string | null }>(
    `select status, current_order_id
       from restaurant_tables
      where tenant_id = $1 and id = $2`,
    [f.a.tenantId, tableId],
  )
  const row = result.rows[0]
  if (!row) throw new Error(`Missing restaurant table ${tableId}`)
  return row
}

async function voidsFor(orderId: string): Promise<VoidRow[]> {
  const result = await pg.query<VoidRow>(
    `select kitchen_order_item_id, restaurant_order_item_id, quantity,
            unit_price::text as unit_price, value::text as value, reason
       from restaurant_order_item_voids
      where tenant_id = $1 and restaurant_order_id = $2
      order by voided_at, id`,
    [f.a.tenantId, orderId],
  )
  return result.rows
}

async function readinessFor(branchId: string, orderId: string): Promise<ReadinessRow | null> {
  const result = await pg.query<ReadinessRow>(
    `select ready_cycle::int as ready_cycle, ready_since
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [f.a.tenantId, branchId, orderId],
  )
  return result.rows[0] ?? null
}

async function countRows(sql: string, params: unknown[]): Promise<number> {
  const result = await pg.query<{ count: number }>(sql, params)
  return result.rows[0]?.count ?? -1
}

async function markOrderPaid(
  tenantId: string,
  branchId: string,
  orderId: string,
  amount: string,
  customerName: string,
  saleNote: string,
) {
  const saleId = crypto.randomUUID()
  const invoiceNo = `INV-BRD-${saleId.slice(0, 8)}`
  await pg.query(
    `insert into sales (
       id, tenant_id, branch_id, invoice_no, restaurant_order_id, customer_name,
       subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
       status, is_return, notes, created_by
     ) values ($1, $2, $3, $4, $5, $6, $7, '0.000', '0.000', $7, $7, 'knet', 'completed', false, $8, $9)`,
    [saleId, tenantId, branchId, invoiceNo, orderId, customerName, amount, saleNote, f.cashier],
  )
  await pg.query(
    `update restaurant_orders set sale_id = $1 where tenant_id = $2 and id = $3`,
    [saleId, tenantId, orderId],
  )
  return { saleId, invoiceNo }
}

async function installPendingOfflineAction(
  orderId: string,
  branchId: string,
  shift: { id: string; warehouseId: string; posProfileId: string },
) {
  const activityResult = await pg.query<{ activity_id: string }>(
    'select activity_id from branches where tenant_id = $1 and id = $2',
    [f.a.tenantId, branchId],
  )
  const activityId = activityResult.rows[0]?.activity_id
  if (!activityId) throw new Error('Missing branch activity')
  const deviceId = crypto.randomUUID()
  const credentialId = crypto.randomUUID()
  const grantId = crypto.randomUUID()
  const actionId = crypto.randomUUID()
  await pg.query(
    `insert into pos_offline_devices
       (id, tenant_id, branch_id, activity_id, pos_profile_id, label, receipt_prefix,
        public_key, key_thumbprint, enrolled_by)
     values ($1, $2, $3, $4, $5, 'Kitchen Test Device', $6, '{}'::jsonb, $7, $8)`,
    [
      deviceId,
      f.a.tenantId,
      branchId,
      activityId,
      shift.posProfileId,
      crypto.randomUUID().slice(0, 8).toUpperCase(),
      randomHex64(),
      f.cashier,
    ],
  )
  await pg.query(
    `insert into pos_offline_credentials
       (id, tenant_id, branch_id, device_id, user_id, credential_id,
        public_key, algorithm, user_handle, rp_id, origin)
     values ($1, $2, $3, $4, $5, $6, decode('01', 'hex'), -7, 'handle', $7, $8)`,
    [
      credentialId,
      f.a.tenantId,
      branchId,
      deviceId,
      f.cashier,
      'credential-' + crypto.randomUUID(),
      'kitchen-test-' + crypto.randomUUID(),
      'http://localhost',
    ],
  )
  await pg.query(
    `insert into pos_offline_grants
       (id, tenant_id, branch_id, device_id, user_id, credential_id,
        credential_version, grant_version, signing_key_id, grant_digest,
        permissions, idle_minutes, expires_at)
     values ($1, $2, $3, $4, $5, $6, 1, 1, 'current', $7,
             '["line.add"]'::jsonb, 5, now() + interval '1 hour')`,
    [grantId, f.a.tenantId, branchId, deviceId, f.cashier, credentialId, 'd'.repeat(64)],
  )
  await pg.query(
    `insert into pos_offline_actions
       (id, tenant_id, branch_id, device_id, grant_id, user_id, pos_profile_id,
        pos_opening_entry_id, warehouse_id, client_order_id, restaurant_order_id,
        device_sequence, idempotency_key, operation, origin, command_digest,
        request_body, depends_on, snapshot_id, captured_at, state)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
             1, $12, 'line.add', 'online', $13, '{}'::jsonb, '[]'::jsonb, $14, now(), 'queued')`,
    [
      actionId,
      f.a.tenantId,
      branchId,
      deviceId,
      grantId,
      f.cashier,
      shift.posProfileId,
      shift.id,
      shift.warehouseId,
      crypto.randomUUID(),
      orderId,
      crypto.randomUUID(),
      randomHex64(),
      crypto.randomUUID(),
    ],
  )
  await pg.query(
    `update restaurant_orders
        set pending_offline_action_id = $1
      where tenant_id = $2 and id = $3`,
    [actionId, f.a.tenantId, orderId],
  )
  return actionId
}

describe('kitchen station cancellations and protected guards (T061)', () => {
  it('AC-054 lets a cashier reduce a sent line while billable quantity remains but refuses the final withdrawal and cancellation', async () => {
    const menu = await seedBranch('AC54')
    const tableId = await seedTable(f.a.tenantId, 'AC54 Table')
    const { bill, sent } = await createAndSend({
      orderType: 'dine_in',
      tableId,
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 2, unitPrice: '2.500' }],
    })
    expect(bill.total).toBe('5.000')
    expect(await tableRow(tableId)).toEqual({ status: 'occupied', current_order_id: bill.id })
    const lineId = bill.items[0].id

    await setActor(f.cashier, { role: 'cashier', mode: 'company', isOwner: false, loadPermissions: true })
    const partialRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 1,
      cancellationReason: 'Wrong order',
    })
    expect(partialRes.status).toBe(200)
    const partial = (await partialRes.json()) as OrderProjection
    expect(partial.total).toBe('2.500')
    expect(partial.items[0]).toMatchObject({ quantity: 1, sentQuantity: 1, voidedQuantity: 1 })

    const beforeOrder = await orderRow(bill.id)
    const beforeTable = await tableRow(tableId)
    const beforeKitchen = await kitchenRows(bill.id)
    const beforeVoids = await voidsFor(bill.id)
    expect(beforeVoids).toHaveLength(1)
    expect(beforeKitchen.portions).toHaveLength(1)
    expect(beforeKitchen.portions[0].left_screen_at).toBeNull()
    expect(beforeKitchen.allocations).toHaveLength(1)
    expect(beforeKitchen.allocations[0].status).toBe('pending')

    const assertUnchanged = async () => {
      expect(await orderRow(bill.id)).toEqual(beforeOrder)
      expect(await tableRow(tableId)).toEqual(beforeTable)
      expect(await kitchenRows(bill.id)).toEqual(beforeKitchen)
      expect(await voidsFor(bill.id)).toEqual(beforeVoids)
      const lineResult = await pg.query<{ quantity: number }>(
        'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
        [f.a.tenantId, lineId],
      )
      expect(lineResult.rows[0]?.quantity).toBe(1)
    }

    const deleteRes = await deleteLine(bill.id, lineId, {
      expectedUpdatedAt: partial.updatedAt,
      cancellationReason: 'Wrong order',
    })
    expect(deleteRes.status).toBe(403)
    expect(await deleteRes.json()).toMatchObject({
      code: 'INSUFFICIENT_PERMISSIONS',
      error: 'Only the station of the restaurant may cancel an order that was sent to the kitchen',
    })
    await assertUnchanged()

    const zeroRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: partial.updatedAt,
      quantity: 0,
      cancellationReason: 'Wrong order',
    })
    expect(zeroRes.status).toBe(403)
    expect(await zeroRes.json()).toMatchObject({ code: 'INSUFFICIENT_PERMISSIONS' })
    await assertUnchanged()

    const cancelRes = await updateOrder(bill.id, {
      status: 'cancelled',
      cancellationReason: 'Wrong order',
      expectedUpdatedAt: partial.updatedAt,
    })
    expect(cancelRes.status).toBe(403)
    expect(await cancelRes.json()).toMatchObject({
      code: 'INSUFFICIENT_PERMISSIONS',
      error: 'Only the station of the restaurant may cancel an order that was sent to the kitchen',
    })
    await assertUnchanged()
    await expectTenantBKitchenEmpty()
  })

  it('AC-055 refuses an out-of-scope cancellation, then lets an authorized manager cancel the mixed dine-in bill and release its table', async () => {
    const menu = await seedBranch('AC55')
    const tableId = await seedTable(f.a.tenantId, 'AC55 Table')
    const { bill, sent, batch, saved } = await createAndSend({
      orderType: 'dine_in',
      tableId,
      posOpeningEntryId: menu.shift.id,
      items: [
        { itemId: menu.burger.id, quantity: 2, unitPrice: '2.500' },
        { itemId: menu.juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    expect(bill.total).toBe('6.250')
    expect(await tableRow(tableId)).toEqual({ status: 'occupied', current_order_id: bill.id })
    const burgerLine = mustFind(bill.items, line => line.itemId === menu.burger.id, 'burger line')
    const juiceLine = mustFind(bill.items, line => line.itemId === menu.juice.id, 'juice line')
    const grillPortion = mustFind(saved.portions, p => p.station_id === menu.local.grill, 'grill portion')
    const drinksPortion = mustFind(saved.portions, p => p.station_id === menu.local.drinks, 'drinks portion')
    const grillAllocation = mustFind(saved.allocations, a => a.station_portion_id === grillPortion.id, 'grill allocation')
    const drinksAllocation = mustFind(
      saved.allocations,
      a => a.station_portion_id === drinksPortion.id,
      'drinks allocation',
    )
    expect(grillAllocation.restaurant_order_item_id).toBe(burgerLine.id)
    expect(drinksAllocation.restaurant_order_item_id).toBe(juiceLine.id)

    const otherBranch = await f.a.branch('OTH55', false)
    const scopedManagerId = await f.a.actor('scoped-cancel-55', otherBranch.branchId)
    await setActor(scopedManagerId, {
      role: 'manager',
      mode: 'scoped',
      isOwner: false,
      loadPermissions: true,
    })
    const beforeOrder = await orderRow(bill.id)
    const beforeTable = await tableRow(tableId)
    const beforeKitchen = await kitchenRows(bill.id)
    const outOfScopeRes = await updateOrder(bill.id, {
      status: 'cancelled',
      cancellationReason: 'Wrong order',
      expectedUpdatedAt: sent.order.updatedAt,
    })
    expect([403, 404]).toContain(outOfScopeRes.status)
    const outOfScopeBody = (await outOfScopeRes.json()) as { code?: string; reason?: string; error?: string }
    expect(outOfScopeBody.code).not.toBe('KITCHEN_STATION_NOT_FOUND')
    expect(outOfScopeBody.reason).not.toBe('KITCHEN_STATION_NOT_FOUND')
    expect(JSON.stringify(outOfScopeBody)).not.toContain('KITCHEN_STATION_NOT_FOUND')
    expect(await orderRow(bill.id)).toEqual(beforeOrder)
    expect(await tableRow(tableId)).toEqual(beforeTable)
    expect(await kitchenRows(bill.id)).toEqual(beforeKitchen)
    expect(await voidsFor(bill.id)).toEqual([])

    await setActor(f.cashier, { role: 'manager', mode: 'company', isOwner: false, loadPermissions: true })
    const cancelRes = await updateOrder(bill.id, {
      status: 'cancelled',
      cancellationReason: 'Wrong order',
      expectedUpdatedAt: sent.order.updatedAt,
    })
    expect(cancelRes.status).toBe(200)
    const cancelled = (await cancelRes.json()) as { status: string; cancellationReason: string | null }
    expect(cancelled).toMatchObject({ status: 'cancelled', cancellationReason: 'Wrong order' })

    const voidRows = await voidsFor(bill.id)
    expect(voidRows).toHaveLength(2)
    expect(mustFind(voidRows, row => row.kitchen_order_item_id === grillAllocation.id, 'grill void')).toMatchObject({
      restaurant_order_item_id: burgerLine.id,
      quantity: 2,
      unit_price: '2.500',
      value: '5.000',
      reason: 'Wrong order',
    })
    expect(mustFind(voidRows, row => row.kitchen_order_item_id === drinksAllocation.id, 'drinks void')).toMatchObject({
      restaurant_order_item_id: juiceLine.id,
      quantity: 1,
      unit_price: '1.250',
      value: '1.250',
      reason: 'Wrong order',
    })

    const afterRows = await kitchenRows(bill.id)
    expect(afterRows.batches).toHaveLength(1)
    expect(afterRows.batches[0].left_screen_at).not.toBeNull()
    const afterGrillPortion = mustFind(afterRows.portions, p => p.id === grillPortion.id, 'grill portion after cancel')
    const afterDrinksPortion = mustFind(afterRows.portions, p => p.id === drinksPortion.id, 'drinks portion after cancel')
    expect(afterGrillPortion.left_screen_at).not.toBeNull()
    expect(afterGrillPortion.departure_reason).toBe('withdrawn')
    expect(afterDrinksPortion.left_screen_at).not.toBeNull()
    expect(afterDrinksPortion.departure_reason).toBe('withdrawn')

    expect(await tableRow(tableId)).toEqual({ status: 'available', current_order_id: null })
    expect(await countRows(
      'select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(0)
    const readiness = await readinessFor(menu.branch.branchId, bill.id)
    expect(readiness === null || readiness.ready_since === null).toBe(true)
    if (readiness) expect(readiness.ready_cycle).toBe(0)

    const ticketRes = await getTicket(batch.id)
    expect(ticketRes.status).toBe(200)
    const ticket = (await ticketRes.json()) as KitchenTicketResponse
    expect(ticket.withdrawals).toHaveLength(2)
    expect(new Set((ticket.withdrawals ?? []).map(row => row.stationId)))
      .toEqual(new Set([menu.local.grill, menu.local.drinks]))
    expect(ticket.withdrawals ?? []).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kitchenOrderItemId: grillAllocation.id,
        stationId: menu.local.grill,
        stationName: 'Grill',
        stationNameAr: 'مشويات',
      }),
      expect.objectContaining({
        kitchenOrderItemId: drinksAllocation.id,
        stationId: menu.local.drinks,
        stationName: 'Drinks',
        stationNameAr: 'مشروبات',
      }),
    ]))
    expect(collectForbiddenKeys(ticket.withdrawals)).toEqual([])
    expect(collectForbiddenKeys(ticket)).toEqual([])
    await expectTenantBKitchenEmpty()
  })

  it('AC-058 and AC-111 refuse paid order edits and cancellation with zero withdrawal notices', async () => {
    const menu = await seedBranch('AC58P')
    const { bill, sent } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id
    await markOrderPaid(f.a.tenantId, menu.branch.branchId, bill.id, '2.500', 'Paid Guest', 'PAID-NOTE')

    const editRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 0,
      cancellationReason: 'Wrong order',
    })
    expect(editRes.status).toBe(409)
    expect(await editRes.json()).toMatchObject({ error: 'Order already invoiced' })

    const cancelRes = await updateOrder(bill.id, {
      status: 'cancelled',
      cancellationReason: 'Wrong order',
      expectedUpdatedAt: sent.order.updatedAt,
    })
    expect(cancelRes.status).toBe(409)
    expect(await cancelRes.json()).toMatchObject({ error: 'Already paid' })

    expect(await voidsFor(bill.id)).toEqual([])
    expect((await orderRow(bill.id)).status).toBe('open')
    const rows = await kitchenRows(bill.id)
    expect(rows.batches).toHaveLength(1)
    expect(rows.batches[0].left_screen_at).toBeNull()
    expect(rows.allocations.every(allocation => allocation.status === 'pending')).toBe(true)
    expect(rows.portions.every(portion => portion.left_screen_at === null && portion.departure_reason === null)).toBe(true)
    const lineResult = await pg.query<{ quantity: number }>(
      'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
      [f.a.tenantId, lineId],
    )
    expect(lineResult.rows[0]?.quantity).toBe(1)
    await expectTenantBKitchenEmpty()
  })

  it('AC-058 and AC-111 refuse edits and cancellation while a pending offline action protects the order', async () => {
    const menu = await seedBranch('AC58V')
    const { bill, sent } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id
    const actionId = await installPendingOfflineAction(bill.id, menu.branch.branchId, menu.shift)
    expect(actionId).toBeTruthy()
    const beforeKitchen = await kitchenRows(bill.id)

    const editRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 0,
      cancellationReason: 'Wrong order',
    })
    expect(editRes.status).toBe(409)
    const editBody = (await editRes.json()) as { error?: string; code?: string }
    expect(editBody.error ?? editBody.code).toBe('PAYMENT_VERIFICATION_PENDING')

    const cancelRes = await updateOrder(bill.id, {
      status: 'cancelled',
      cancellationReason: 'Wrong order',
      expectedUpdatedAt: sent.order.updatedAt,
    })
    expect(cancelRes.status).toBe(409)
    const cancelBody = (await cancelRes.json()) as { error?: string; code?: string }
    expect(cancelBody.error ?? cancelBody.code).toBe('PAYMENT_VERIFICATION_PENDING')

    expect(await voidsFor(bill.id)).toEqual([])
    expect(await kitchenRows(bill.id)).toEqual(beforeKitchen)
    expect((await orderRow(bill.id)).status).toBe('open')
    const lineResult = await pg.query<{ quantity: number }>(
      'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
      [f.a.tenantId, lineId],
    )
    expect(lineResult.rows[0]?.quantity).toBe(1)
    await expectTenantBKitchenEmpty()
  })

  it('AC-058 and AC-111 refuse edits and cancellation while a split allocation is active', async () => {
    const menu = await seedBranch('AC58S')
    const tableId = await seedTable(f.a.tenantId, 'AC58S Table')
    const { bill, sent } = await createAndSend({
      orderType: 'dine_in',
      tableId,
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id
    await pg.transaction(async (tx) => {
      await tx.query(
        `update restaurant_orders
            set split_mode = 'equal', split_currency = 'KWD', split_allocation_digest = $1
          where tenant_id = $2 and id = $3`,
        ['b'.repeat(64), f.a.tenantId, bill.id],
      )
      await tx.query(
        `insert into restaurant_bill_parts
           (tenant_id, branch_id, order_id, part_no, mode, subtotal, discount_amount, tax_amount,
            tax_breakdown, tip_amount, delivery_fee, total, created_by)
         values ($1, $2, $3, 1, 'equal', '2.500', '0.000', '0.000', '[]'::jsonb, '0.000', '0.000', '2.500', $4)`,
        [f.a.tenantId, menu.branch.branchId, bill.id, f.cashier],
      )
    })
    const beforeOrder = await orderRow(bill.id)

    const editRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 0,
      cancellationReason: 'Wrong order',
    })
    expect(editRes.status).toBe(409)
    expect(await editRes.json()).toEqual({ error: 'SPLIT_ALLOCATION_ACTIVE' })

    const cancelRes = await updateOrder(bill.id, {
      status: 'cancelled',
      cancellationReason: 'Wrong order',
      expectedUpdatedAt: sent.order.updatedAt,
    })
    expect(cancelRes.status).toBe(409)
    expect(await cancelRes.json()).toEqual({ error: 'SPLIT_ALLOCATION_ACTIVE' })

    expect(await voidsFor(bill.id)).toEqual([])
    expect(await orderRow(bill.id)).toEqual(beforeOrder)
    const rows = await kitchenRows(bill.id)
    expect(rows.batches).toHaveLength(1)
    expect(rows.batches[0].left_screen_at).toBeNull()
    expect(rows.allocations.every(allocation => allocation.status === 'pending')).toBe(true)
    expect(rows.portions.every(portion => portion.left_screen_at === null && portion.departure_reason === null)).toBe(true)
    expect(await tableRow(tableId)).toEqual({ status: 'occupied', current_order_id: bill.id })
    await expectTenantBKitchenEmpty()
  })

  it('AC-058 and AC-111 refuse routed line and header writes after shift close while the pre-existing B8 full-order cancellation contract still withdraws the order (AC-058, AC-111)', async () => {
    const menu = await seedBranch('AC58C')
    const { bill, sent } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id
    await pg.query(
      `update pos_opening_entries set status = 'closed' where tenant_id = $1 and id = $2`,
      [f.a.tenantId, menu.shift.id],
    )
    const beforeKitchen = await kitchenRows(bill.id)

    const editRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 0,
      cancellationReason: 'Wrong order',
    })
    expect(editRes.status).toBe(409)
    expect(await editRes.json()).toMatchObject({ error: 'Shift closed' })
    expect(await voidsFor(bill.id)).toEqual([])
    expect(await kitchenRows(bill.id)).toEqual(beforeKitchen)
    expect((await orderRow(bill.id)).status).toBe('open')

    const deleteRes = await deleteLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      cancellationReason: 'Wrong order',
    })
    expect(deleteRes.status).toBe(409)
    expect(await deleteRes.json()).toMatchObject({ error: 'Shift closed' })
    expect(await voidsFor(bill.id)).toEqual([])
    expect(await kitchenRows(bill.id)).toEqual(beforeKitchen)
    expect((await orderRow(bill.id)).status).toBe('open')

    const headerRes = await updateOrder(bill.id, {
      expectedUpdatedAt: sent.order.updatedAt,
      tipAmount: '0.250',
    })
    expect(headerRes.status).toBe(409)
    expect(await headerRes.json()).toMatchObject({ code: 'SHIFT_NOT_OPEN', reason: 'SHIFT_NOT_OPEN' })
    expect(await voidsFor(bill.id)).toEqual([])
    expect(await kitchenRows(bill.id)).toEqual(beforeKitchen)
    const afterHeader = await orderRow(bill.id)
    expect(afterHeader.status).toBe('open')
    expect(afterHeader.total).toBe('2.500')

    // Pre-existing B8 contract (commit 06bdc20ac): a full-order cancellation
    // takes the bill out of the open table bills even after shift close,
    // matching AC-111 "as applicable", and records its void with no shift.
    const cancelRes = await updateOrder(bill.id, {
      status: 'cancelled',
      cancellationReason: 'Wrong order',
      expectedUpdatedAt: sent.order.updatedAt,
    })
    expect(cancelRes.status).toBe(200)
    const cancelled = (await cancelRes.json()) as { status: string; cancellationReason: string | null }
    expect(cancelled).toMatchObject({ status: 'cancelled', cancellationReason: 'Wrong order' })
    const voidRows = await pg.query<{ pos_opening_entry_id: string | null; quantity: number }>(
      `select pos_opening_entry_id, quantity
         from restaurant_order_item_voids
        where tenant_id = $1 and restaurant_order_id = $2`,
      [f.a.tenantId, bill.id],
    )
    expect(voidRows.rows).toHaveLength(1)
    expect(voidRows.rows[0]).toMatchObject({ pos_opening_entry_id: null, quantity: 1 })
    const afterCancel = await kitchenRows(bill.id)
    expect(afterCancel.batches).toHaveLength(1)
    expect(afterCancel.batches[0].left_screen_at).not.toBeNull()
    expect(afterCancel.portions).toHaveLength(1)
    expect(afterCancel.portions[0].departure_reason).toBe('withdrawn')
    expect(afterCancel.portions[0].left_screen_at).not.toBeNull()
    expect((await orderRow(bill.id)).status).toBe('cancelled')
    await expectTenantBKitchenEmpty()
  })

  it('updates the header of an open routed order without a station freeze refusal', async () => {
    const menu = await seedBranch('AC58H')
    const { bill, sent, batch } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    const headerRes = await updateOrder(bill.id, {
      expectedUpdatedAt: sent.order.updatedAt,
      tipAmount: '0.250',
    })
    expect(headerRes.status).toBe(200)
    const updated = (await headerRes.json()) as { status: string; tipAmount: string; total: string; updatedAt: string }
    expect(updated).toMatchObject({ status: 'open', tipAmount: '0.250', total: '2.750' })
    const rows = await kitchenRows(bill.id)
    expect(rows.batches).toHaveLength(1)
    expect(rows.batches[0]).toMatchObject({ id: batch.id, status: 'pending', left_screen_at: null })
    expect(rows.allocations.every(allocation => allocation.status === 'pending')).toBe(true)
    expect(rows.portions.every(portion => portion.left_screen_at === null)).toBe(true)
    await expectTenantBKitchenEmpty()
  })
})
