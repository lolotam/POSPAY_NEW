/** @jest-environment node */
import { assignStation, createOrder, expectTenantBKitchenEmpty, f, kitchenRows, pg, seedItem, sendOrder } from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { PUT as updateLineRoute } from '../restaurant-orders/[id]/items/[itemId]/route'
import { PUT as updateKitchenItemRoute } from '../kitchen-orders/[id]/items/[itemId]/route'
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
  itemName: string
  quantity: number
  reason: string
  voidedAt: string
  stationPortionId?: string | null
  stationId?: string | null
  stationName?: string | null
  stationNameAr?: string | null
}

interface KitchenTicketResponse {
  id: string
  items?: Array<Record<string, unknown>>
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
  coverage_digest: string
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

function updateKitchenItem(ticketId: string, itemId: string, data: Record<string, unknown>) {
  const request = new NextRequest(`http://localhost/api/kitchen-orders/${ticketId}/items/${itemId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(data),
  })
  return updateKitchenItemRoute(request, { params: Promise.resolve({ id: ticketId, itemId }) })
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

async function voidsForStation(orderId: string, stationId: string): Promise<Array<{ id: string }>> {
  const result = await pg.query<{ id: string }>(
    `select v.id
       from restaurant_order_item_voids v
       join kitchen_order_items koi
         on koi.tenant_id = v.tenant_id and koi.id = v.kitchen_order_item_id
       join kitchen_station_portions p
         on p.tenant_id = koi.tenant_id and p.kitchen_order_id = koi.kitchen_order_id
        and p.id = koi.station_portion_id
      where v.tenant_id = $1 and v.restaurant_order_id = $2 and p.station_id = $3`,
    [f.a.tenantId, orderId, stationId],
  )
  return result.rows
}

async function readinessFor(branchId: string, orderId: string): Promise<ReadinessRow | null> {
  const result = await pg.query<ReadinessRow>(
    `select ready_cycle::int as ready_cycle, ready_since, coverage_digest
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [f.a.tenantId, branchId, orderId],
  )
  return result.rows[0] ?? null
}

describe('kitchen station corrections and withdrawals (T060)', () => {
  it('AC-047 consumes unsent quantity before withdrawing sent Grill work', async () => {
    const menu = await seedBranch('AC47')
    const { bill, sent, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 2, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id

    const raisedRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 3,
    })
    expect(raisedRes.status).toBe(200)
    const raised = (await raisedRes.json()) as OrderProjection
    expect(raised.total).toBe('7.500')
    expect(raised.items[0]).toMatchObject({ quantity: 3, sentQuantity: 2, unsentQuantity: 1 })

    const reducedRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: raised.updatedAt,
      quantity: 2,
    })
    expect(reducedRes.status).toBe(200)
    const reduced = (await reducedRes.json()) as OrderProjection
    expect(reduced.total).toBe('5.000')
    expect(reduced.items[0]).toMatchObject({ quantity: 2, sentQuantity: 2, unsentQuantity: 0, voidedQuantity: 0 })
    expect(await voidsFor(bill.id)).toEqual([])

    const rows = await kitchenRows(bill.id)
    const grillPortion = mustFind(saved.portions, p => p.station_id === menu.local.grill, 'grill portion')
    const grillAllocation = mustFind(rows.allocations, a => a.station_portion_id === grillPortion.id, 'grill allocation')
    expect(mustFind(rows.portions, p => p.id === grillPortion.id, 'grill portion after reduction').left_screen_at).toBeNull()
    expect(grillAllocation.status).toBe('pending')
    expect(grillAllocation.submitted_quantity).toBe(2)

    const ticketRes = await getTicket(batch.id)
    expect(ticketRes.status).toBe(200)
    const ticket = (await ticketRes.json()) as KitchenTicketResponse
    expect(ticket.items).toHaveLength(1)
    expect(ticket.items?.[0]).toMatchObject({
      id: grillAllocation.id,
      quantity: 2,
      remainingQuantity: 2,
      voidedQuantity: 0,
      status: 'pending',
    })
    await expectTenantBKitchenEmpty()
  })

  it('AC-048 withdraws a partial sent line, replays idempotently, and rejects key reuse with another body', async () => {
    const menu = await seedBranch('AC48')
    const { bill, sent } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 2, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id
    const key = crypto.randomUUID()
    const body = { expectedUpdatedAt: sent.order.updatedAt, quantity: 1, cancellationReason: 'Wrong order' }

    const firstRes = await updateLine(bill.id, lineId, body, key)
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as OrderProjection
    expect(firstBody.total).toBe('2.500')
    expect(firstBody.items[0]).toMatchObject({ quantity: 1, sentQuantity: 1, unsentQuantity: 0, voidedQuantity: 1 })

    const voidRows = await voidsFor(bill.id)
    expect(voidRows).toHaveLength(1)
    expect(voidRows[0]).toMatchObject({
      kitchen_order_item_id: expect.any(String),
      restaurant_order_item_id: lineId,
      quantity: 1,
      unit_price: '2.500',
      value: '2.500',
      reason: 'Wrong order',
    })
    const totals = await pg.query<{ total: string }>(
      'select total::text as total from restaurant_orders where tenant_id = $1 and id = $2',
      [f.a.tenantId, bill.id],
    )
    expect(totals.rows[0]?.total).toBe('2.500')

    const replayRes = await updateLine(bill.id, lineId, body, key)
    expect(replayRes.status).toBe(200)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayRes.json()).toEqual(firstBody)

    const conflictRes = await updateLine(bill.id, lineId, { ...body, quantity: 0 }, key)
    expect(conflictRes.status).toBe(422)
    expect(await conflictRes.json()).toMatchObject({ error: 'Idempotency-Key reused with a different request' })
    expect(await voidsFor(bill.id)).toHaveLength(1)
    await expectTenantBKitchenEmpty()
  })

  it('AC-049 refuses missing or disallowed withdrawal reasons without touching the bill or kitchen', async () => {
    const menu = await seedBranch('AC49')
    const { bill, sent } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 2, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id
    const beforeOrder = await pg.query<{ status: string; total: string; updated_at: Date }>(
      'select status, total::text as total, updated_at from restaurant_orders where tenant_id = $1 and id = $2',
      [f.a.tenantId, bill.id],
    )
    const beforeLine = await pg.query<{ quantity: number }>(
      'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
      [f.a.tenantId, lineId],
    )
    const beforeKitchen = await kitchenRows(bill.id)

    const missingRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 1,
    })
    expect(missingRes.status).toBe(400)
    expect(await missingRes.json()).toMatchObject({ error: 'Withdrawal reason required' })

    const invalidRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 1,
      cancellationReason: 'Not an allowed reason',
    })
    expect(invalidRes.status).toBe(400)
    expect(await invalidRes.json()).toMatchObject({ error: 'Invalid withdrawal reason' })

    expect(await voidsFor(bill.id)).toEqual([])
    expect(await kitchenRows(bill.id)).toEqual(beforeKitchen)
    expect((await pg.query(
      'select status, total::text as total, updated_at from restaurant_orders where tenant_id = $1 and id = $2',
      [f.a.tenantId, bill.id],
    )).rows).toEqual(beforeOrder.rows)
    expect((await pg.query(
      'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
      [f.a.tenantId, lineId],
    )).rows).toEqual(beforeLine.rows)
    await expectTenantBKitchenEmpty()
  })

  it('AC-050 and AC-051 withdraw the old Grill instruction and route the replacement only to Hot Kitchen', async () => {
    const menu = await seedBranch('AC50')
    const { bill, sent, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' }],
    })
    const originalLineId = bill.items[0].id
    const grillPortion = mustFind(saved.portions, p => p.station_id === menu.local.grill, 'grill portion')
    const grillAllocation = mustFind(saved.allocations, a => a.station_portion_id === grillPortion.id, 'grill allocation')

    const hotKitchenId = crypto.randomUUID()
    await pg.query(
      `insert into kitchen_stations (id, tenant_id, branch_id, name, name_ar)
       values ($1, $2, $3, 'Hot Kitchen', 'مطبخ ساخن')`,
      [hotKitchenId, f.a.tenantId, menu.branch.branchId],
    )
    await pg.query(
      `update kitchen_station_assignments
       set station_id = $1, updated_at = now()
       where tenant_id = $2 and branch_id = $3 and item_id = $4`,
      [hotKitchenId, f.a.tenantId, menu.branch.branchId, menu.burger.id],
    )

    const replaceRes = await updateLine(bill.id, originalLineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      affectedQuantity: 1,
      affectedSentQuantity: 1,
      notes: 'no cheese',
      cancellationReason: 'Wrong order',
    })
    expect(replaceRes.status).toBe(200)
    const replaced = (await replaceRes.json()) as OrderProjection
    expect(replaced.total).toBe('2.500')
    expect(replaced.originalId).toBe(originalLineId)
    expect(replaced.withdrawalIds).toHaveLength(1)
    const replacementId = replaced.replacementId
    if (!replacementId) throw new Error('Expected a replacement line')
    expect(replaced.items).toHaveLength(1)
    expect(replaced.items[0]).toMatchObject({
      id: replacementId,
      quantity: 1,
      notes: 'no cheese',
      sentQuantity: 0,
      unsentQuantity: 1,
    })
    const originalLine = await pg.query<{ quantity: number }>(
      'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
      [f.a.tenantId, originalLineId],
    )
    expect(originalLine.rows[0]?.quantity).toBe(0)

    const afterReplace = await kitchenRows(bill.id)
    expect(afterReplace.batches).toHaveLength(1)
    expect(afterReplace.batches[0]).toMatchObject({ id: batch.id, status: 'cancelled' })
    expect(afterReplace.batches[0].left_screen_at).not.toBeNull()
    const replacedGrillPortion = mustFind(afterReplace.portions, p => p.id === grillPortion.id, 'grill portion after replace')
    expect(replacedGrillPortion.left_screen_at).not.toBeNull()
    expect(replacedGrillPortion.departure_reason).toBe('withdrawn')
    expect(mustFind(afterReplace.allocations, a => a.id === grillAllocation.id, 'grill allocation after replace').status)
      .toBe('cancelled')

    const oldVoids = await voidsFor(bill.id)
    expect(oldVoids).toHaveLength(1)
    expect(oldVoids[0]).toMatchObject({
      kitchen_order_item_id: grillAllocation.id,
      restaurant_order_item_id: originalLineId,
      quantity: 1,
      unit_price: '2.500',
      value: '2.500',
      reason: 'Wrong order',
    })
    const oldTicketRes = await getTicket(batch.id)
    expect(oldTicketRes.status).toBe(200)
    const oldTicket = (await oldTicketRes.json()) as KitchenTicketResponse
    expect(oldTicket.withdrawals).toHaveLength(1)
    expect(oldTicket.withdrawals?.[0]).toMatchObject({
      kitchenOrderItemId: grillAllocation.id,
      stationId: menu.local.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
    })

    const resendRes = await sendOrder(bill.id, replaced.updatedAt)
    expect(resendRes.status).toBe(200)
    const resent = (await resendRes.json()) as SendResult
    const secondBatch = resent.batch
    if (!secondBatch) throw new Error('Expected a second kitchen batch')
    expect(secondBatch.batchNo).toBe(2)
    expect(resent.sentQuantity).toBe(1)

    const finalRows = await kitchenRows(bill.id)
    expect(finalRows.batches).toHaveLength(2)
    expect(finalRows.allocations).toHaveLength(2)
    const hotPortions = finalRows.portions.filter(p => p.kitchen_order_id === secondBatch.id)
    expect(hotPortions).toHaveLength(1)
    expect(hotPortions[0]).toMatchObject({
      station_id: hotKitchenId,
      station_name: 'Hot Kitchen',
      station_name_ar: 'مطبخ ساخن',
    })
    expect(hotPortions[0].left_screen_at).toBeNull()
    const hotAllocations = finalRows.allocations.filter(a => a.kitchen_order_id === secondBatch.id)
    expect(hotAllocations).toHaveLength(1)
    expect(hotAllocations[0]).toMatchObject({
      restaurant_order_item_id: replacementId,
      station_portion_id: hotPortions[0].id,
      submitted_quantity: 1,
      status: 'pending',
    })
    expect(await voidsForStation(bill.id, hotKitchenId)).toEqual([])
    expect(await voidsForStation(bill.id, menu.local.grill)).toHaveLength(1)
    const newTicketRes = await getTicket(secondBatch.id)
    expect(newTicketRes.status).toBe(200)
    const newTicket = (await newTicketRes.json()) as KitchenTicketResponse
    expect(newTicket.withdrawals).toEqual([])
    await expectTenantBKitchenEmpty()
  })

  it('AC-052 consumes the newest batch allocation first across stations and keeps each withdrawal notice scoped', async () => {
    const menu = await seedBranch('AC52')
    const { bill, sent, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [{ itemId: menu.burger.id, quantity: 2, unitPrice: '2.500' }],
    })
    const lineId = bill.items[0].id
    const raisedRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 4,
    })
    expect(raisedRes.status).toBe(200)
    const raised = (await raisedRes.json()) as OrderProjection
    expect(raised.total).toBe('10.000')
    expect(raised.items[0]).toMatchObject({ quantity: 4, sentQuantity: 2, unsentQuantity: 2 })

    const hotKitchenId = crypto.randomUUID()
    await pg.query(
      `insert into kitchen_stations (id, tenant_id, branch_id, name, name_ar)
       values ($1, $2, $3, 'Hot Kitchen', 'مطبخ ساخن')`,
      [hotKitchenId, f.a.tenantId, menu.branch.branchId],
    )
    await pg.query(
      `update kitchen_station_assignments
       set station_id = $1, updated_at = now()
       where tenant_id = $2 and branch_id = $3 and item_id = $4`,
      [hotKitchenId, f.a.tenantId, menu.branch.branchId, menu.burger.id],
    )

    const secondSendRes = await sendOrder(bill.id, raised.updatedAt)
    expect(secondSendRes.status).toBe(200)
    const secondSend = (await secondSendRes.json()) as SendResult
    const secondBatch = secondSend.batch
    if (!secondBatch) throw new Error('Expected a second kitchen batch')
    expect(secondBatch.batchNo).toBe(2)
    expect(secondSend.sentQuantity).toBe(2)

    const afterSecondSend = await kitchenRows(bill.id)
    expect(afterSecondSend.batches).toHaveLength(2)
    const grillPortion = mustFind(saved.portions, p => p.station_id === menu.local.grill, 'grill portion')
    const hotPortion = mustFind(
      afterSecondSend.portions,
      p => p.kitchen_order_id === secondBatch.id && p.station_id === hotKitchenId,
      'hot kitchen portion',
    )
    const grillAllocation = mustFind(
      afterSecondSend.allocations,
      a => a.station_portion_id === grillPortion.id,
      'grill allocation',
    )
    const hotAllocation = mustFind(
      afterSecondSend.allocations,
      a => a.station_portion_id === hotPortion.id,
      'hot kitchen allocation',
    )
    expect(grillAllocation.submitted_quantity).toBe(2)
    expect(hotAllocation.submitted_quantity).toBe(2)
    expect(mustFind(afterSecondSend.batches, b => b.id === batch.id, 'first batch').routing_version).toBe(1)

    const reduceRes = await updateLine(bill.id, lineId, {
      expectedUpdatedAt: secondSend.order.updatedAt,
      quantity: 1,
      cancellationReason: 'Wrong order',
    })
    expect(reduceRes.status).toBe(200)
    const reduced = (await reduceRes.json()) as OrderProjection
    expect(reduced.total).toBe('2.500')
    expect(reduced.items[0]).toMatchObject({ quantity: 1, sentQuantity: 1, voidedQuantity: 3, unsentQuantity: 0 })

    const voidRows = await voidsFor(bill.id)
    expect(voidRows).toHaveLength(2)
    const hotVoid = mustFind(voidRows, row => row.kitchen_order_item_id === hotAllocation.id, 'hot kitchen void')
    expect(hotVoid).toMatchObject({ quantity: 2, unit_price: '2.500', value: '5.000', reason: 'Wrong order' })
    const grillVoid = mustFind(voidRows, row => row.kitchen_order_item_id === grillAllocation.id, 'grill void')
    expect(grillVoid).toMatchObject({ quantity: 1, unit_price: '2.500', value: '2.500', reason: 'Wrong order' })

    const finalRows = await kitchenRows(bill.id)
    const finalHotBatch = mustFind(finalRows.batches, b => b.id === secondBatch.id, 'hot batch')
    const finalGrillBatch = mustFind(finalRows.batches, b => b.id === batch.id, 'grill batch')
    expect(finalHotBatch.status).toBe('cancelled')
    expect(finalHotBatch.left_screen_at).not.toBeNull()
    expect(finalGrillBatch.status).toBe('pending')
    expect(finalGrillBatch.left_screen_at).toBeNull()
    const finalHotPortion = mustFind(finalRows.portions, p => p.id === hotPortion.id, 'final hot portion')
    expect(finalHotPortion.left_screen_at).not.toBeNull()
    expect(finalHotPortion.departure_reason).toBe('withdrawn')
    const finalGrillPortion = mustFind(finalRows.portions, p => p.id === grillPortion.id, 'final grill portion')
    expect(finalGrillPortion.left_screen_at).toBeNull()
    expect(finalGrillPortion.departure_reason).toBeNull()
    expect(mustFind(finalRows.allocations, a => a.id === hotAllocation.id, 'final hot allocation').status).toBe('cancelled')
    expect(mustFind(finalRows.allocations, a => a.id === grillAllocation.id, 'final grill allocation').status).toBe('pending')

    const hotTicketRes = await getTicket(secondBatch.id)
    expect(hotTicketRes.status).toBe(200)
    const hotTicket = (await hotTicketRes.json()) as KitchenTicketResponse
    expect(hotTicket.withdrawals).toHaveLength(1)
    expect(hotTicket.withdrawals?.[0]).toMatchObject({
      kitchenOrderItemId: hotAllocation.id,
      quantity: 2,
      stationId: hotKitchenId,
    })
    expect(hotTicket.withdrawals?.some(row => row.kitchenOrderItemId === grillAllocation.id)).toBe(false)
    const grillTicketRes = await getTicket(batch.id)
    expect(grillTicketRes.status).toBe(200)
    const grillTicket = (await grillTicketRes.json()) as KitchenTicketResponse
    expect(grillTicket.withdrawals).toHaveLength(1)
    expect(grillTicket.withdrawals?.[0]).toMatchObject({
      kitchenOrderItemId: grillAllocation.id,
      quantity: 1,
      stationId: menu.local.grill,
    })
    expect(grillTicket.withdrawals?.some(row => row.kitchenOrderItemId === hotAllocation.id)).toBe(false)
    await expectTenantBKitchenEmpty()
  })

  it('AC-053 preserves served Drinks history while exposing immutable withdrawal station fields without prices', async () => {
    const menu = await seedBranch('AC53')
    const { bill, sent, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [
        { itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' },
        { itemId: menu.juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
      ],
    })
    expect(bill.total).toBe('3.750')
    const juiceLine = mustFind(bill.items, line => line.itemId === menu.juice.id, 'juice line')
    const grillPortion = mustFind(saved.portions, p => p.station_id === menu.local.grill, 'grill portion')
    const drinksPortion = mustFind(saved.portions, p => p.station_id === menu.local.drinks, 'drinks portion')
    const grillAllocation = mustFind(saved.allocations, a => a.station_portion_id === grillPortion.id, 'grill allocation')
    const drinksAllocation = mustFind(
      saved.allocations,
      a => a.station_portion_id === drinksPortion.id,
      'drinks allocation',
    )

    const initialReadiness = await readinessFor(menu.branch.branchId, bill.id)
    expect(initialReadiness).not.toBeNull()
    expect(initialReadiness?.ready_since).toBeNull()
    expect(initialReadiness?.ready_cycle).toBe(0)

    const step = async (expectedStatus: string, status: string) => {
      const res = await updateKitchenItem(batch.id, drinksAllocation.id, {
        expectedStatus,
        expectedRemainingQuantity: 1,
        status,
        stationId: menu.local.drinks,
      })
      expect(res.status).toBe(200)
      return (await res.json()) as { item: { status: string }; ticket: { status: string }; active: boolean }
    }
    expect((await step('pending', 'preparing')).item.status).toBe('preparing')
    expect((await step('preparing', 'ready')).item.status).toBe('ready')
    expect((await step('ready', 'served')).item.status).toBe('served')

    const servedRows = await kitchenRows(bill.id)
    const servedDrinks = mustFind(servedRows.portions, p => p.id === drinksPortion.id, 'served drinks portion')
    expect(servedDrinks.left_screen_at).not.toBeNull()
    expect(servedDrinks.departure_reason).toBe('served')
    const servedLeftScreenAt = servedDrinks.left_screen_at as Date
    expect(mustFind(servedRows.allocations, a => a.id === drinksAllocation.id, 'served drinks allocation').status)
      .toBe('served')
    const servedReadiness = await readinessFor(menu.branch.branchId, bill.id)
    expect(servedReadiness === null || servedReadiness.ready_since === null).toBe(true)

    const withdrawRes = await updateLine(bill.id, juiceLine.id, {
      expectedUpdatedAt: sent.order.updatedAt,
      quantity: 0,
      cancellationReason: 'Wrong order',
    })
    expect(withdrawRes.status).toBe(200)
    const withdrawn = (await withdrawRes.json()) as OrderProjection
    expect(withdrawn.total).toBe('2.500')
    expect(withdrawn.withdrawalIds).toHaveLength(1)

    const afterRows = await kitchenRows(bill.id)
    expect(mustFind(afterRows.allocations, a => a.id === drinksAllocation.id, 'drinks allocation after withdrawal').status)
      .toBe('served')
    const afterDrinks = mustFind(afterRows.portions, p => p.id === drinksPortion.id, 'drinks portion after withdrawal')
    expect(afterDrinks.departure_reason).toBe('served')
    expect(afterDrinks.left_screen_at).not.toBeNull()
    expect(afterDrinks.left_screen_at?.getTime()).toBe(servedLeftScreenAt.getTime())
    const afterGrill = mustFind(afterRows.portions, p => p.id === grillPortion.id, 'grill portion after withdrawal')
    expect(afterGrill.left_screen_at).toBeNull()
    expect(afterGrill.departure_reason).toBeNull()
    expect(mustFind(afterRows.allocations, a => a.id === grillAllocation.id, 'grill allocation after withdrawal').status)
      .toBe('pending')
    const afterBatch = mustFind(afterRows.batches, b => b.id === batch.id, 'batch after withdrawal')
    expect(afterBatch.status).toBe('pending')
    expect(afterBatch.left_screen_at).toBeNull()

    const voidRows = await voidsFor(bill.id)
    expect(voidRows).toHaveLength(1)
    expect(voidRows[0]).toMatchObject({
      kitchen_order_item_id: drinksAllocation.id,
      restaurant_order_item_id: juiceLine.id,
      quantity: 1,
      unit_price: '1.250',
      value: '1.250',
      reason: 'Wrong order',
    })
    expect(await voidsForStation(bill.id, menu.local.drinks)).toHaveLength(1)
    expect(await voidsForStation(bill.id, menu.local.grill)).toEqual([])

    const afterReadiness = await readinessFor(menu.branch.branchId, bill.id)
    expect(afterReadiness).not.toBeNull()
    expect(afterReadiness?.ready_since).toBeNull()
    expect(afterReadiness?.ready_cycle).toBe(0)
    expect(afterReadiness?.coverage_digest).toMatch(/^[0-9a-f]{64}$/)

    const ticketRes = await getTicket(batch.id)
    expect(ticketRes.status).toBe(200)
    const ticket = (await ticketRes.json()) as KitchenTicketResponse
    expect(ticket.withdrawals).toHaveLength(1)
    const withdrawal = ticket.withdrawals?.[0]
    if (!withdrawal) throw new Error('Expected a withdrawal notice')
    expect(withdrawal).toMatchObject({
      kitchenOrderItemId: drinksAllocation.id,
      kitchenOrderId: batch.id,
      itemName: menu.juice.name,
      quantity: 1,
      reason: 'Wrong order',
      stationPortionId: drinksPortion.id,
      stationId: menu.local.drinks,
      stationName: 'Drinks',
      stationNameAr: 'مشروبات',
    })
    expect(Object.keys(withdrawal).sort()).toEqual([
      'id',
      'itemName',
      'kitchenOrderId',
      'kitchenOrderItemId',
      'quantity',
      'reason',
      'stationId',
      'stationName',
      'stationNameAr',
      'stationPortionId',
      'voidedAt',
    ])
    expect(collectForbiddenKeys(withdrawal)).toEqual([])
    expect(collectForbiddenKeys(ticket)).toEqual([])
    await expectTenantBKitchenEmpty()
  })
})
