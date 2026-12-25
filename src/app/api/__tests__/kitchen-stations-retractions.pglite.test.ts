/** @jest-environment node */
import {
  assignStation,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenRows,
  mockPublication,
  pg,
  readOrder,
  seedItem,
  sendOrder,
  setActor,
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { seedLegacyBatch, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { GET as listRetractions } from '../kitchen-orders/retractions/route'
import { POST as acknowledgeRetraction } from '../kitchen-orders/retractions/[id]/acknowledge/route'
import { PUT as updateKitchenOrder } from '../kitchen-orders/[id]/route'
import {
  DELETE as deleteRestaurantOrderItem,
  PUT as updateRestaurantOrderItem,
} from '../restaurant-orders/[id]/items/[itemId]/route'

interface OrderLineSummary {
  id: string
  itemId: string | null
  notes: string | null
}

interface OrderSummary {
  id: string
  branchId: string
  updatedAt: string
  items: OrderLineSummary[]
}

interface SendOrderResult {
  order: OrderSummary
  batch: { id: string; routingVersion: number } | null
}

interface RetractionNotice {
  id: string
  branchId: string
  correctionId: string
  restaurantOrderId: string
  orderNo: string
  orderType: string
  kitchenOrderId: string
  batchNo: number | null
  restaurantOrderItemId: string
  kitchenOrderItemId: string
  itemName: string
  quantity: number
  modifiers: unknown[]
  notes: string | null
  reason: string
  voidedAt: string
  status: string
  tableName: string | null
  serverName: string | null
  routingVersion: number
  stationPortionId: string | null
  stationId: string | null
  stationName: string | null
  stationNameAr: string | null
}

interface AcknowledgeResult {
  id: string
  acknowledgedAt: string
  acknowledged: boolean
  stationId?: string
  stationPortionId?: string
}

const FORBIDDEN_NOTICE_KEYS = new Set([
  'unitPrice',
  'value',
  'voidedBy',
  'price',
  'total',
  'subtotal',
  'taxAmount',
  'discountAmount',
  'phone',
  'email',
  'address',
  'deliveryPhone',
  'deliveryAddress',
  'customerName',
])

function mustFind<T>(rows: readonly T[], predicate: (row: T) => boolean, label: string): T {
  const found = rows.find(predicate)
  if (found === undefined) throw new Error(`Missing expected row: ${label}`)
  return found
}

function collectForbiddenKeys(value: unknown, path = '$', found: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => collectForbiddenKeys(entry, `${path}[${index}]`, found))
    return found
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = `${path}.${key}`
      if (FORBIDDEN_NOTICE_KEYS.has(key)) found.push(nextPath)
      collectForbiddenKeys(entry, nextPath, found)
    }
  }
  return found
}

function expectNoticePrivacy(payload: unknown) {
  expect(collectForbiddenKeys(payload)).toEqual([])
  const serialized = JSON.stringify(payload)
  for (const key of FORBIDDEN_NOTICE_KEYS) {
    expect(serialized).not.toContain(`"${key}"`)
  }
}

function expectIsoTimestamp(value: unknown) {
  expect(typeof value).toBe('string')
  if (typeof value !== 'string') throw new Error('Expected ISO timestamp string')
  expect(Number.isNaN(Date.parse(value))).toBe(false)
}

function jsonRequestWithKey(url: string, method: string, body: unknown, key: string = crypto.randomUUID()) {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

function getRetractions(params: Record<string, string> = {}) {
  const search = new URLSearchParams(params).toString()
  return listRetractions(
    new NextRequest(`http://localhost/api/kitchen-orders/retractions${search ? `?${search}` : ''}`),
  )
}

function acknowledgeNotice(
  noticeId: string,
  body: Record<string, unknown>,
  key: string = crypto.randomUUID(),
) {
  const request = jsonRequestWithKey(
    `http://localhost/api/kitchen-orders/retractions/${noticeId}/acknowledge`,
    'POST',
    body,
    key,
  )
  return acknowledgeRetraction(request, { params: Promise.resolve({ id: noticeId }) })
}

function putTicket(ticketId: string, body: Record<string, unknown>, key: string = crypto.randomUUID()) {
  const request = jsonRequestWithKey(
    `http://localhost/api/kitchen-orders/${ticketId}`,
    'PUT',
    body,
    key,
  )
  return updateKitchenOrder(request, { params: Promise.resolve({ id: ticketId }) })
}

async function withdrawLine(
  orderId: string,
  itemId: string,
  method: 'DELETE' | 'PUT',
  expectedUpdatedAt: string,
) {
  const body = method === 'DELETE'
    ? { expectedUpdatedAt, cancellationReason: 'Wrong order' }
    : { expectedUpdatedAt, quantity: 0, cancellationReason: 'Wrong order' }
  const request = jsonRequestWithKey(
    `http://localhost/api/restaurant-orders/${orderId}/items/${itemId}`,
    method,
    body,
  )
  const context = { params: Promise.resolve({ id: orderId, itemId }) }
  const res = method === 'DELETE'
    ? await deleteRestaurantOrderItem(request, context)
    : await updateRestaurantOrderItem(request, context)
  expect(res.status).toBe(200)
  return (await res.json()) as OrderSummary
}

async function seedMixedSentOrder(code: string) {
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
  const createRes = await createOrder({
    orderType: 'takeaway',
    posOpeningEntryId: shift.id,
    items: [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' },
      { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
    ],
  })
  expect(createRes.status).toBe(200)
  const created = (await createRes.json()) as OrderSummary
  const sendRes = await sendOrder(created.id, created.updatedAt)
  expect(sendRes.status).toBe(200)
  const sent = (await sendRes.json()) as SendOrderResult
  const batch = sent.batch
  if (!batch) throw new Error(`Expected routed kitchen batch for ${code}`)
  expect(batch.routingVersion).toBe(1)
  const saved = await kitchenRows(created.id)
  const burgerLine = mustFind(sent.order.items, item => item.itemId === burger.id, `${code} burger line`)
  const juiceLine = mustFind(sent.order.items, item => item.itemId === juice.id, `${code} juice line`)
  const grillPortion = mustFind(saved.portions, row => row.station_id === local.grill, `${code} grill portion`)
  const drinksPortion = mustFind(saved.portions, row => row.station_id === local.drinks, `${code} drinks portion`)
  return { branch, local, batch, created, sent, burgerLine, juiceLine, grillPortion, drinksPortion }
}

async function seedLegacyNotice(code: string) {
  const branch = await f.a.branch(code, false)
  const local = await seedStationBranch(pg, branch)
  await branch.open(f.cashier, `${code}-1`)
  const batchId = await seedLegacyBatch(pg, branch, f.cashier, 1)
  const orderRes = await readOrder(branch.order.id)
  expect(orderRes.status).toBe(200)
  const orderState = (await orderRes.json()) as OrderSummary
  await withdrawLine(branch.order.id, branch.line.id, 'DELETE', orderState.updatedAt)
  return { branch, local, batchId }
}

describe('kitchen station retractions and acknowledgements (T062 / US5)', () => {
  it('scopes retraction notices by station and branch, rotates X-Kitchen-Scope, and enforces validation and permissions (AC-056, OD-4)', async () => {
    const order = await seedMixedSentOrder('R56')
    const {
      branch,
      local,
      batch,
      created,
      sent,
      burgerLine,
      juiceLine,
      grillPortion,
      drinksPortion,
    } = order

    const afterBurger = await withdrawLine(created.id, burgerLine.id, 'DELETE', sent.order.updatedAt)
    await withdrawLine(created.id, juiceLine.id, 'PUT', afterBurger.updatedAt)
    const voidRows = await pg.query<{ id: string }>(
      'select id from restaurant_order_item_voids where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, created.id],
    )
    expect(voidRows.rows).toHaveLength(2)

    const grillRes = await getRetractions({ branchId: branch.branchId, stationId: local.grill })
    expect(grillRes.status).toBe(200)
    const grillNotices = (await grillRes.json()) as RetractionNotice[]
    expect(grillNotices).toHaveLength(1)
    expect(grillNotices[0]).toMatchObject({
      branchId: branch.branchId,
      restaurantOrderId: created.id,
      kitchenOrderId: batch.id,
      restaurantOrderItemId: burgerLine.id,
      orderType: 'takeaway',
      itemName: 'R56 Burger',
      quantity: 1,
      notes: 'no onion',
      reason: 'Wrong order',
      routingVersion: 1,
      stationId: local.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
      stationPortionId: grillPortion.id,
    })
    expectNoticePrivacy(grillNotices)
    const grillScope = grillRes.headers.get('X-Kitchen-Scope')
    expect(grillScope).toBeTruthy()

    const drinksRes = await getRetractions({ branchId: branch.branchId, stationId: local.drinks })
    expect(drinksRes.status).toBe(200)
    const drinksNotices = (await drinksRes.json()) as RetractionNotice[]
    expect(drinksNotices).toHaveLength(1)
    expect(drinksNotices[0]).toMatchObject({
      branchId: branch.branchId,
      restaurantOrderId: created.id,
      kitchenOrderId: batch.id,
      restaurantOrderItemId: juiceLine.id,
      itemName: 'R56 Juice',
      quantity: 1,
      notes: 'no ice',
      reason: 'Wrong order',
      routingVersion: 1,
      stationId: local.drinks,
      stationName: 'Drinks',
      stationNameAr: 'مشروبات',
      stationPortionId: drinksPortion.id,
    })
    expectNoticePrivacy(drinksNotices)
    const drinksScope = drinksRes.headers.get('X-Kitchen-Scope')
    expect(drinksScope).toBeTruthy()
    expect(drinksScope).not.toBe(grillScope)

    const allRes = await getRetractions({ branchId: branch.branchId })
    expect(allRes.status).toBe(200)
    const allNotices = (await allRes.json()) as RetractionNotice[]
    expect(allNotices).toHaveLength(2)
    expect(new Set(allNotices.map(row => row.id))).toEqual(
      new Set([grillNotices[0].id, drinksNotices[0].id]),
    )
    expectNoticePrivacy(allNotices)
    const allScope = allRes.headers.get('X-Kitchen-Scope')
    expect(allScope).toBeTruthy()
    expect(allScope).not.toBe(grillScope)
    expect(allScope).not.toBe(drinksScope)

    const quietBranch = await f.a.branch('R56B', false)
    const quietBranchRes = await getRetractions({ branchId: quietBranch.branchId })
    expect(quietBranchRes.status).toBe(200)
    expect(await quietBranchRes.json()).toEqual([])
    const quietBranchScope = quietBranchRes.headers.get('X-Kitchen-Scope')
    expect(quietBranchScope).toBeTruthy()
    expect(quietBranchScope).not.toBe(allScope)

    await setActor(f.colleague, { role: 'manager', mode: 'company', isOwner: false, loadPermissions: true })
    const colleagueRes = await getRetractions({ branchId: branch.branchId, stationId: local.grill })
    expect(colleagueRes.status).toBe(200)
    expect(await colleagueRes.json()).toMatchObject([{ id: grillNotices[0].id }])
    const colleagueScope = colleagueRes.headers.get('X-Kitchen-Scope')
    expect(colleagueScope).toBeTruthy()
    expect(colleagueScope).not.toBe(grillScope)

    await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true, loadPermissions: true })
    const ownerA1Res = await getRetractions({ branchId: f.a1.branchId, stationId: stations.grill })
    expect(ownerA1Res.status).toBe(200)
    const ownerA1Scope = ownerA1Res.headers.get('X-Kitchen-Scope')
    expect(ownerA1Scope).toBeTruthy()
    await setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true })
    const waiterA1Res = await getRetractions({ branchId: f.a1.branchId, stationId: stations.grill })
    expect(waiterA1Res.status).toBe(200)
    const waiterA1Scope = waiterA1Res.headers.get('X-Kitchen-Scope')
    expect(waiterA1Scope).toBeTruthy()
    expect(waiterA1Scope).not.toBe(ownerA1Scope)
    const waiterForeignRes = await getRetractions({ branchId: branch.branchId })
    expect(waiterForeignRes.status).toBe(404)
    expect(await waiterForeignRes.json()).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })

    await setActor(f.cashier)

    const invalidQueries: Array<Record<string, string>> = [
      { foo: 'bar' },
      { branchId: branch.branchId, foo: 'bar' },
      { stationId: local.grill },
    ]
    for (const query of invalidQueries) {
      const res = await getRetractions(query)
      expect(res.status).toBe(400)
    }

    const foreignBranch = await f.b.branch('R56F', false)
    const foreignStations = await seedStationBranch(pg, foreignBranch)
    const concealedQueries: Array<Record<string, string>> = [
      { branchId: foreignBranch.branchId, stationId: foreignStations.grill },
      { branchId: crypto.randomUUID() },
      { branchId: branch.branchId, stationId: crypto.randomUUID() },
      { branchId: branch.branchId, stationId: foreignStations.grill },
      { branchId: f.a2.branchId, stationId: stations.grill },
    ]
    for (const query of concealedQueries) {
      const res = await getRetractions(query)
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })
    }

    await setActor(f.cashier, { role: 'cashier', mode: 'company', isOwner: false, loadPermissions: true })
    const deniedGet = await getRetractions({ branchId: branch.branchId, stationId: local.grill })
    expect(deniedGet.status).toBe(403)
    expect(await deniedGet.json()).toMatchObject({ error: 'Insufficient permissions' })
    const deniedAck = await acknowledgeNotice(grillNotices[0].id, { stationId: local.grill })
    expect(deniedAck.status).toBe(403)
    expect(await deniedAck.json()).toMatchObject({ error: 'Insufficient permissions' })

    await setActor(f.cashier)

    const ackRes = await acknowledgeNotice(grillNotices[0].id, { stationId: local.grill })
    expect(ackRes.status).toBe(200)
    const ackBody = (await ackRes.json()) as AcknowledgeResult
    expect(ackBody).toMatchObject({
      id: grillNotices[0].id,
      acknowledged: true,
      stationId: local.grill,
      stationPortionId: grillPortion.id,
    })
    expectIsoTimestamp(ackBody.acknowledgedAt)

    const grillAfter = await getRetractions({ branchId: branch.branchId, stationId: local.grill })
    expect(grillAfter.status).toBe(200)
    expect(await grillAfter.json()).toEqual([])
    const drinksAfter = await getRetractions({ branchId: branch.branchId, stationId: local.drinks })
    expect(drinksAfter.status).toBe(200)
    expect(await drinksAfter.json()).toMatchObject([{ id: drinksNotices[0].id, stationId: local.drinks }])
    const allAfter = await getRetractions({ branchId: branch.branchId })
    expect(allAfter.status).toBe(200)
    expect(await allAfter.json()).toMatchObject([{ id: drinksNotices[0].id }])

    await expectTenantBKitchenEmpty()
  })

  it('replays idempotent acknowledgements, preserves the first actor, and emits no duplicate broadcast (AC-057)', async () => {
    const order = await seedMixedSentOrder('R57')
    const { branch, local, created, sent, burgerLine, grillPortion } = order
    await withdrawLine(created.id, burgerLine.id, 'DELETE', sent.order.updatedAt)

    await setActor(f.cashier)
    const noticeRes = await getRetractions({ branchId: branch.branchId, stationId: local.grill })
    expect(noticeRes.status).toBe(200)
    const notices = (await noticeRes.json()) as RetractionNotice[]
    expect(notices).toHaveLength(1)
    expectNoticePrivacy(notices)
    const notice = notices[0]

    mockPublication.mockClear()
    const key = crypto.randomUUID()
    const firstRes = await acknowledgeNotice(notice.id, { stationId: local.grill }, key)
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as AcknowledgeResult
    expect(firstBody).toMatchObject({
      id: notice.id,
      acknowledged: true,
      stationId: local.grill,
      stationPortionId: grillPortion.id,
    })
    expectIsoTimestamp(firstBody.acknowledgedAt)

    const firstRow = await pg.query<{ acknowledged_by: string | null; acknowledged_at: Date | null }>(
      'select acknowledged_by, acknowledged_at from restaurant_order_item_voids where tenant_id = $1 and id = $2',
      [f.a.tenantId, notice.id],
    )
    expect(firstRow.rows[0]?.acknowledged_by).toBe(f.cashier)
    expect(firstRow.rows[0]?.acknowledged_at).not.toBeNull()

    const replayRes = await acknowledgeNotice(notice.id, { stationId: local.grill }, key)
    expect(replayRes.status).toBe(200)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayRes.json()).toEqual(firstBody)

    const stationMismatch = await acknowledgeNotice(notice.id, { stationId: local.drinks }, key)
    expect(stationMismatch.status).toBe(422)
    expect(await stationMismatch.json()).toMatchObject({
      error: 'Idempotency-Key reused with a different request',
    })
    const scopeMismatch = await acknowledgeNotice(notice.id, { allStations: true }, key)
    expect(scopeMismatch.status).toBe(422)
    expect(await scopeMismatch.json()).toMatchObject({
      error: 'Idempotency-Key reused with a different request',
    })

    mockPublication.mockClear()
    await setActor(f.colleague, { role: 'manager', mode: 'company', isOwner: false, loadPermissions: true })
    const secondRes = await acknowledgeNotice(notice.id, { stationId: local.grill }, crypto.randomUUID())
    expect(secondRes.status).toBe(200)
    expect(await secondRes.json()).toEqual(firstBody)
    expect(mockPublication).not.toHaveBeenCalled()
    expect(mockPublication.mock.calls.filter(call => call[1] === 'kitchen-order')).toHaveLength(0)

    const afterRow = await pg.query<{ acknowledged_by: string | null; acknowledged_at: Date | null }>(
      'select acknowledged_by, acknowledged_at from restaurant_order_item_voids where tenant_id = $1 and id = $2',
      [f.a.tenantId, notice.id],
    )
    expect(afterRow.rows[0]?.acknowledged_by).toBe(f.cashier)
    expect(afterRow.rows[0]?.acknowledged_at).toEqual(firstRow.rows[0]?.acknowledged_at)

    await expectTenantBKitchenEmpty()
  })

  it('uses the original station snapshot for renamed and deactivated departed stations and enforces scope guards (AC-063, AC-109)', async () => {
    const order = await seedMixedSentOrder('R63')
    const { branch, local, batch, created, juiceLine, drinksPortion } = order

    await setActor(f.cashier)
    const readyRes = await putTicket(batch.id, { action: 'all_ready', stationId: local.drinks })
    expect(readyRes.status).toBe(200)
    const servedRes = await putTicket(batch.id, { action: 'mark_served', stationId: local.drinks })
    expect(servedRes.status).toBe(200)

    const afterServe = await kitchenRows(created.id)
    const servedPortion = mustFind(
      afterServe.portions,
      row => row.id === drinksPortion.id,
      'served drinks portion',
    )
    expect(servedPortion.departure_reason).toBe('served')
    expect(servedPortion.left_screen_at).not.toBeNull()
    const servedLeftAt = servedPortion.left_screen_at
    if (!(servedLeftAt instanceof Date)) throw new Error('Expected served drinks left_screen_at')
    const originalStationName = servedPortion.station_name
    const originalStationNameAr = servedPortion.station_name_ar
    expect(originalStationName).toBe('Drinks')
    expect(originalStationNameAr).toBe('مشروبات')
    const servedAllocation = mustFind(
      afterServe.allocations,
      row => row.station_portion_id === drinksPortion.id && row.restaurant_order_item_id === juiceLine.id,
      'served drinks allocation',
    )
    expect(servedAllocation.status).toBe('served')

    await pg.query(
      `update kitchen_stations set name = 'Renamed Drinks', name_ar = 'مشروبات معدلة', is_active = false
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, local.drinks],
    )

    const orderRes = await readOrder(created.id)
    expect(orderRes.status).toBe(200)
    const orderState = (await orderRes.json()) as OrderSummary
    await withdrawLine(created.id, juiceLine.id, 'DELETE', orderState.updatedAt)

    const afterWithdraw = await kitchenRows(created.id)
    const departedDrinks = mustFind(
      afterWithdraw.portions,
      row => row.id === drinksPortion.id,
      'departed drinks portion',
    )
    expect(departedDrinks.departure_reason).toBe('served')
    expect(departedDrinks.left_screen_at?.getTime()).toBe(servedLeftAt.getTime())
    expect(departedDrinks.station_name).toBe(originalStationName)
    expect(departedDrinks.station_name_ar).toBe(originalStationNameAr)
    const allocationAfterWithdraw = mustFind(
      afterWithdraw.allocations,
      row => row.id === servedAllocation.id,
      'served drinks allocation after withdrawal',
    )
    expect(allocationAfterWithdraw.status).toBe('served')

    const noticeRes = await getRetractions({ branchId: branch.branchId, stationId: local.drinks })
    expect(noticeRes.status).toBe(200)
    const notices = (await noticeRes.json()) as RetractionNotice[]
    expect(notices).toHaveLength(1)
    const notice = notices[0]
    expect(notice).toMatchObject({
      branchId: branch.branchId,
      restaurantOrderId: created.id,
      kitchenOrderId: batch.id,
      restaurantOrderItemId: juiceLine.id,
      itemName: 'R63 Juice',
      quantity: 1,
      notes: 'no ice',
      reason: 'Wrong order',
      routingVersion: 1,
      stationId: local.drinks,
      stationName: originalStationName,
      stationNameAr: originalStationNameAr,
      stationPortionId: drinksPortion.id,
    })
    expect(notice.stationName).not.toBe('Renamed Drinks')
    expect(notice.stationNameAr).not.toBe('مشروبات معدلة')
    expectNoticePrivacy(notices)

    await setActor(f.cashier)
    const wrongStation = await acknowledgeNotice(notice.id, { stationId: local.grill })
    expect(wrongStation.status).toBe(409)
    expect(await wrongStation.json()).toMatchObject({ code: 'KITCHEN_STATION_MISMATCH' })

    const omittedScope = await acknowledgeNotice(notice.id, {})
    expect(omittedScope.status).toBe(409)
    expect(await omittedScope.json()).toMatchObject({ code: 'KITCHEN_STATION_MISMATCH' })

    const conflicting = await acknowledgeNotice(notice.id, {
      stationId: local.drinks,
      allStations: true,
    })
    expect(conflicting.status).toBe(400)
    expect(await conflicting.json()).toMatchObject({ error: 'Validation failed' })

    const blankStation = await acknowledgeNotice(notice.id, { stationId: '', allStations: true })
    expect(blankStation.status).toBe(400)
    expect(await blankStation.json()).toMatchObject({ error: 'Validation failed' })

    const nullStation = await acknowledgeNotice(notice.id, { stationId: null })
    expect(nullStation.status).toBe(400)
    expect(await nullStation.json()).toMatchObject({ error: 'Validation failed' })

    const foreignBranch = await f.b.branch('R63F', false)
    const foreignStations = await seedStationBranch(pg, foreignBranch)
    const foreignRes = await acknowledgeNotice(notice.id, { stationId: foreignStations.grill })
    expect(foreignRes.status).toBe(404)
    expect(await foreignRes.json()).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })

    const unknownNotice = await acknowledgeNotice(crypto.randomUUID(), { stationId: local.drinks })
    expect(unknownNotice.status).toBe(404)
    expect(await unknownNotice.json()).toMatchObject({ error: 'Withdrawal not found' })

    const stillUnacked = await getRetractions({ branchId: branch.branchId, stationId: local.drinks })
    expect(stillUnacked.status).toBe(200)
    expect(await stillUnacked.json()).toMatchObject([{ id: notice.id }])

    const ackRes = await acknowledgeNotice(notice.id, { stationId: local.drinks })
    expect(ackRes.status).toBe(200)
    const ackBody = (await ackRes.json()) as AcknowledgeResult
    expect(ackBody).toMatchObject({
      id: notice.id,
      acknowledged: true,
      stationId: local.drinks,
      stationPortionId: drinksPortion.id,
    })
    expectIsoTimestamp(ackBody.acknowledgedAt)

    const stationRow = await pg.query<{ name: string; name_ar: string; is_active: boolean }>(
      'select name, name_ar, is_active from kitchen_stations where tenant_id = $1 and id = $2',
      [f.a.tenantId, local.drinks],
    )
    expect(stationRow.rows[0]).toEqual({
      name: 'Renamed Drinks',
      name_ar: 'مشروبات معدلة',
      is_active: false,
    })
    const ackRow = await pg.query<{ acknowledged_by: string | null }>(
      'select acknowledged_by from restaurant_order_item_voids where tenant_id = $1 and id = $2',
      [f.a.tenantId, notice.id],
    )
    expect(ackRow.rows[0]?.acknowledged_by).toBe(f.cashier)

    const finalRows = await kitchenRows(created.id)
    const finalPortion = mustFind(
      finalRows.portions,
      row => row.id === drinksPortion.id,
      'final drinks portion',
    )
    expect(finalPortion.departure_reason).toBe('served')
    expect(finalPortion.left_screen_at?.getTime()).toBe(servedLeftAt.getTime())
    const finalAllocation = mustFind(
      finalRows.allocations,
      row => row.id === servedAllocation.id,
      'final drinks allocation',
    )
    expect(finalAllocation.status).toBe('served')
    const acknowledged = await getRetractions({ branchId: branch.branchId, stationId: local.drinks })
    expect(acknowledged.status).toBe(200)
    expect(await acknowledged.json()).toEqual([])

    const extra = await seedMixedSentOrder('R63S')
    await withdrawLine(extra.created.id, extra.burgerLine.id, 'DELETE', extra.sent.order.updatedAt)
    const extraNoticesRes = await getRetractions({
      branchId: extra.branch.branchId,
      stationId: extra.local.grill,
    })
    expect(extraNoticesRes.status).toBe(200)
    const extraNotices = (await extraNoticesRes.json()) as RetractionNotice[]
    expect(extraNotices).toHaveLength(1)
    const allStationsRes = await acknowledgeNotice(extraNotices[0].id, { allStations: true })
    expect(allStationsRes.status).toBe(200)
    const allStationsBody = (await allStationsRes.json()) as AcknowledgeResult
    expect(allStationsBody).toMatchObject({
      id: extraNotices[0].id,
      acknowledged: true,
      stationId: extra.local.grill,
      stationPortionId: extra.grillPortion.id,
    })
    expectIsoTimestamp(allStationsBody.acknowledgedAt)
    const extraAfter = await getRetractions({ branchId: extra.branch.branchId })
    expect(extraAfter.status).toBe(200)
    expect(await extraAfter.json()).toEqual([])

    await expectTenantBKitchenEmpty()
  })

  it('keeps legacy routingVersion 0 retraction notices visible on General and acknowledges them through valid scopes (AC-065)', async () => {
    const first = await seedLegacyNotice('LG1')
    const second = await seedLegacyNotice('LG2')
    const third = await seedLegacyNotice('LG3')
    await setActor(f.cashier)

    const unfilteredRes = await getRetractions()
    expect(unfilteredRes.status).toBe(200)
    const unfiltered = (await unfilteredRes.json()) as RetractionNotice[]
    expectNoticePrivacy(unfiltered)
    const firstNotice = mustFind(
      unfiltered,
      row => row.restaurantOrderId === first.branch.order.id,
      'first legacy notice',
    )
    const secondNotice = mustFind(
      unfiltered,
      row => row.restaurantOrderId === second.branch.order.id,
      'second legacy notice',
    )
    const thirdNotice = mustFind(
      unfiltered,
      row => row.restaurantOrderId === third.branch.order.id,
      'third legacy notice',
    )
    for (const [entry, notice] of [
      [first, firstNotice],
      [second, secondNotice],
      [third, thirdNotice],
    ] as const) {
      expect(notice).toMatchObject({
        branchId: entry.branch.branchId,
        kitchenOrderId: entry.batchId,
        routingVersion: 0,
        stationId: null,
        stationPortionId: null,
        itemName: 'Hummus',
        quantity: 1,
        reason: 'Wrong order',
      })
    }

    const generalRes = await getRetractions({
      branchId: first.branch.branchId,
      stationId: first.local.general,
    })
    expect(generalRes.status).toBe(200)
    const generalNotices = (await generalRes.json()) as RetractionNotice[]
    expect(generalNotices).toHaveLength(1)
    expect(generalNotices[0]).toMatchObject({
      id: firstNotice.id,
      restaurantOrderId: first.branch.order.id,
      routingVersion: 0,
      stationId: null,
      stationPortionId: null,
    })
    expectNoticePrivacy(generalNotices)

    const refused = await acknowledgeNotice(firstNotice.id, { stationId: first.local.grill })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'KITCHEN_STATION_MISMATCH' })

    const firstAckRes = await acknowledgeNotice(firstNotice.id, {})
    expect(firstAckRes.status).toBe(200)
    const firstAck = (await firstAckRes.json()) as AcknowledgeResult
    expect(firstAck).toMatchObject({ id: firstNotice.id, acknowledged: true })
    expectIsoTimestamp(firstAck.acknowledgedAt)
    expect('stationId' in firstAck).toBe(false)
    expect('stationPortionId' in firstAck).toBe(false)

    const afterFirstRes = await getRetractions()
    expect(afterFirstRes.status).toBe(200)
    const afterFirst = (await afterFirstRes.json()) as RetractionNotice[]
    expect(afterFirst.some(row => row.id === firstNotice.id)).toBe(false)
    expect(afterFirst.some(row => row.id === secondNotice.id)).toBe(true)
    expect(afterFirst.some(row => row.id === thirdNotice.id)).toBe(true)

    const generalReplayKey = crypto.randomUUID()
    const secondAckRes = await acknowledgeNotice(secondNotice.id, {
      stationId: second.local.general,
    }, generalReplayKey)
    expect(secondAckRes.status).toBe(200)
    const secondAck = (await secondAckRes.json()) as AcknowledgeResult
    expect(secondAck).toMatchObject({ id: secondNotice.id, acknowledged: true })
    expectIsoTimestamp(secondAck.acknowledgedAt)
    expect('stationId' in secondAck).toBe(false)

    const enabledReplayRes = await acknowledgeNotice(secondNotice.id, {
      stationId: second.local.general,
    }, generalReplayKey)
    expect(enabledReplayRes.status).toBe(200)
    expect(enabledReplayRes.headers.get('idempotent-replay')).toBe('true')
    expect(await enabledReplayRes.json()).toEqual(secondAck)

    const enabledDifferentScope = await acknowledgeNotice(secondNotice.id, {}, generalReplayKey)
    expect(enabledDifferentScope.status).toBe(422)
    expect(await enabledDifferentScope.json()).toMatchObject({
      error: 'Idempotency-Key reused with a different request',
    })

    await pg.query(
      'update branches set kitchen_stations_enabled = false where tenant_id = $1 and id = $2',
      [f.a.tenantId, second.branch.branchId],
    )

    const disabledReplayRes = await acknowledgeNotice(secondNotice.id, {
      stationId: second.local.general,
    }, generalReplayKey)
    expect(disabledReplayRes.status).toBe(409)
    expect(await disabledReplayRes.json()).toMatchObject({ code: 'KITCHEN_STATION_MISMATCH' })

    const disabledDifferentScope = await acknowledgeNotice(secondNotice.id, {}, generalReplayKey)
    expect(disabledDifferentScope.status).toBe(422)
    expect(await disabledDifferentScope.json()).toMatchObject({
      error: 'Idempotency-Key reused with a different request',
    })

    const disabledFreshScope = await acknowledgeNotice(secondNotice.id, {
      stationId: second.local.general,
    }, crypto.randomUUID())
    expect(disabledFreshScope.status).toBe(409)
    expect(await disabledFreshScope.json()).toMatchObject({ code: 'KITCHEN_STATION_MISMATCH' })

    const generalWithoutStation = await acknowledgeNotice(secondNotice.id, {}, crypto.randomUUID())
    expect(generalWithoutStation.status).toBe(200)
    const generalWithoutStationBody = (await generalWithoutStation.json()) as AcknowledgeResult
    expect(generalWithoutStationBody).toMatchObject({
      id: secondNotice.id,
      acknowledged: true,
      acknowledgedAt: secondAck.acknowledgedAt,
    })
    expectIsoTimestamp(generalWithoutStationBody.acknowledgedAt)

    const thirdAckRes = await acknowledgeNotice(thirdNotice.id, { allStations: true })
    expect(thirdAckRes.status).toBe(200)
    const thirdAck = (await thirdAckRes.json()) as AcknowledgeResult
    expect(thirdAck).toMatchObject({ id: thirdNotice.id, acknowledged: true })
    expectIsoTimestamp(thirdAck.acknowledgedAt)

    const finalRes = await getRetractions()
    expect(finalRes.status).toBe(200)
    const finalNotices = (await finalRes.json()) as RetractionNotice[]
    expect(
      finalNotices.filter(row =>
        [firstNotice.id, secondNotice.id, thirdNotice.id].includes(row.id),
      ),
    ).toEqual([])

    await expectTenantBKitchenEmpty()
  })
})
