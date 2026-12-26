/** @jest-environment node */
import { assignStation, branchRoutingState, createOrder, f, kitchenRows, pg, readOrder, seedItem, sendOrder } from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { seedLegacyBatch, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { legacyGeneral } from '@/lib/pos/kitchen-routing'
import { legacyGeneralForOrder } from '@/lib/pos/restaurant-kitchen'
import { GET as getConfigRoute, PUT as putConfigRoute } from '@/app/api/branches/[id]/kitchen-stations/route'
import { GET as discoverStationsRoute } from '@/app/api/kitchen-orders/stations/route'
import { GET as listKitchenOrdersRoute } from '@/app/api/kitchen-orders/route'
import { PUT as updateKitchenItemRoute } from '@/app/api/kitchen-orders/[id]/items/[itemId]/route'
import { GET as listRetractionsRoute } from '@/app/api/kitchen-orders/retractions/route'
import { PUT as updateOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'

interface OrderItemView {
  id: string
  itemId: string | null
  quantity: number
  unitPrice: string
  sentQuantity: number
  unsentQuantity: number
  voidedQuantity: number
}

interface OrderView {
  id: string
  branchId: string
  subtotal: string
  discountAmount: string
  taxAmount: string
  total: string
  updatedAt: string
  items: OrderItemView[]
  kitchenOrders: Array<{
    id: string
    batchNo: number | null
    routingVersion: number
    portions: Array<{
      id: string
      stationId: string
      stationName: string
      stationNameAr: string
      routingRevision: number
      leftScreenAt: string | null
    }>
  }>
  stationProgress?: {
    stations: Array<{
      stationId: string | null
      stationName: string
      stationNameAr: string
    }>
  }
}

interface StationConfigStation {
  id: string
  name: string
  nameAr: string
  isGeneral: boolean
  isActive: boolean
  impact: number
  active: number
  notices: number
  deliveries: number
}

interface StationConfigCatalogueEntry {
  kind: 'category' | 'item'
  id: string
  name: string
  isActive: boolean
  stationId: string | null
  inactive: boolean
  effectiveId: string | null
  fallback: boolean
}

interface StationConfigView {
  branchId: string
  enabled: boolean
  revision: number
  generalId: string | null
  legacyActive: number
  page: number
  more: boolean
  stations: StationConfigStation[]
  assignments: Array<{ kind: 'category' | 'item'; id: string; stationId: string }>
  catalogue: StationConfigCatalogueEntry[]
}

interface BlockingEntry {
  stationId: string
  name: string
  nameAr: string
  active: number
  notices: number
  deliveries: number
}

interface KitchenTicketView {
  id: string
  restaurantOrderId: string
  branchId: string
  routingVersion: number
  batchNo: number | null
  status: string
  active: boolean
  items: Array<{
    id: string
    restaurantOrderItemId: string
    stationPortionId: string | null
    quantity: number
    status: string
  }>
  portions: Array<{
    id: string
    stationId: string
    stationName: string
    stationNameAr: string
    routingRevision: number
    leftScreenAt: string | null
  }>
}

interface RetractionNoticeView {
  id: string
  restaurantOrderId: string
  kitchenOrderId: string
  kitchenOrderItemId: string
  quantity: number
  stationId: string | null
  stationName: string | null
  stationNameAr: string | null
}

function getConfig(branchId: string, page = 0) {
  return getConfigRoute(
    new Request(`http://localhost/api/branches/${branchId}/kitchen-stations?page=${page}`),
    { params: Promise.resolve({ id: branchId }) },
  )
}

function putConfig(branchId: string, body: unknown, key: string = crypto.randomUUID()) {
  return putConfigRoute(
    new Request(`http://localhost/api/branches/${branchId}/kitchen-stations`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: branchId }) },
  )
}

function discoverStations(branchId: string) {
  return discoverStationsRoute(
    new Request(`http://localhost/api/kitchen-orders/stations?branchId=${branchId}`),
  )
}

function listKitchenOrders(query: string) {
  return listKitchenOrdersRoute(new NextRequest(`http://localhost/api/kitchen-orders${query}`))
}

function listRetractions(query: string) {
  return listRetractionsRoute(new NextRequest(`http://localhost/api/kitchen-orders/retractions${query}`))
}

function updateKitchenItem(id: string, itemId: string, body: unknown, key: string = crypto.randomUUID()) {
  return updateKitchenItemRoute(
    new NextRequest(`http://localhost/api/kitchen-orders/${id}/items/${itemId}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id, itemId }) },
  )
}

function updateOrderItem(id: string, itemId: string, body: unknown, key: string = crypto.randomUUID()) {
  return updateOrderItemRoute(
    new NextRequest(`http://localhost/api/restaurant-orders/${id}/items/${itemId}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id, itemId }) },
  )
}

async function createIsolatedStationBranch(code: string) {
  const branch = await f.a.branch(code, false)
  const shift = await branch.open(f.cashier, `${code}-1`)
  const st = await seedStationBranch(pg, branch)
  return { branch, shift, st }
}

async function createAndSendTakeaway(
  shiftId: string,
  items: Array<{ itemId: string; quantity: number; unitPrice: string; notes?: string }>,
) {
  const createRes = await createOrder({
    orderType: 'takeaway',
    posOpeningEntryId: shiftId,
    items,
  })
  expect(createRes.status).toBe(200)
  const created = (await createRes.json()) as OrderView
  const sendRes = await sendOrder(created.id, created.updatedAt)
  expect(sendRes.status).toBe(200)
  const sent = (await sendRes.json()) as {
    order: OrderView
    batch: { id: string; batchNo: number | null; routingVersion: number } | null
  }
  expect(sent.batch).not.toBeNull()
  return { order: sent.order, batch: sent.batch! }
}

async function seedDepartedUncertainDeliveryPortion(
  branchId: string,
  stationId: string,
  stationName: string,
  stationNameAr: string,
  routingRevision = 1,
) {
  const orderId = crypto.randomUUID()
  const batchId = crypto.randomUUID()
  const portionId = crypto.randomUUID()
  await pg.query(
    `insert into restaurant_orders (id, tenant_id, branch_id, order_no, order_type, total, subtotal)
     values ($1, $2, $3, $4, 'takeaway', '1.000', '1.000')`,
    [orderId, f.a.tenantId, branchId, `OFF-${orderId.slice(0, 8)}`],
  )
  // Satisfies ko_offline_state for routing_version = 1; ksp_delivery_summary flips offline_delivery_required = true.
  await pg.query(
    `insert into kitchen_orders (id, tenant_id, restaurant_order_id, batch_no, routing_version, offline_submitted_at, offline_delivery_required)
     values ($1, $2, $3, 1, 1, now(), false)`,
    [batchId, f.a.tenantId, orderId],
  )
  // Satisfies ksp_receipt, ksp_resolution, ksp_dispatch (dispatched_at NULL), and ksp_departure.
  await pg.query(
    `insert into kitchen_station_portions (
       id, tenant_id, branch_id, restaurant_order_id, kitchen_order_id, station_id,
       station_name, station_name_ar, routing_revision, routing_source_version,
       left_screen_at, departure_reason,
       handoff_state, handoff_revision, handoff_at, handoff_by, handoff_digest,
       delivery_required, dispatched_at, dispatch_source
     ) values (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, 1,
       now(), 'dismissed',
       'uncertain', 1, now(), $10, $11,
       true, null, null
     )`,
    [
      portionId,
      f.a.tenantId,
      branchId,
      orderId,
      batchId,
      stationId,
      stationName,
      stationNameAr,
      routingRevision,
      f.cashier,
      'b'.repeat(64),
    ],
  )
  return { orderId, batchId, portionId }
}

async function resolveUncertainDeliveryPortion(portionId: string) {
  // Satisfies ksp_preserve (handoff_revision 1 -> 2, old state 'uncertain', dispatched_at NULL) and ksp_receipt.
  await pg.query(
    `update kitchen_station_portions
     set handoff_state = 'handed',
         handoff_revision = 2,
         handoff_at = now(),
         handoff_by = $1,
         handoff_digest = $2,
         delivery_required = false,
         updated_at = now()
     where tenant_id = $3 and id = $4`,
    [f.cashier, 'c'.repeat(64), f.a.tenantId, portionId],
  )
}

async function findCatalogueEntry(
  branchId: string,
  kind: 'category' | 'item',
  id: string,
): Promise<{ config: StationConfigView; entry: StationConfigCatalogueEntry }> {
  for (let page = 0; page < 20; page += 1) {
    const res = await getConfig(branchId, page)
    expect(res.status).toBe(200)
    const config = (await res.json()) as StationConfigView
    const entry = config.catalogue.find(row => row.kind === kind && row.id === id)
    if (entry) return { config, entry }
    if (!config.more) break
  }
  throw new Error(`Missing catalogue entry ${kind}:${id} on branch ${branchId}`)
}

describe('kitchen stations lifecycle & continuity (T069 / US6)', () => {
  it('keeps GUARD_034 intact on a disabled branch with zero revision bump and zero audit rows', async () => {
    const disabled = await f.a.branch('LCG34', false)
    const res = await putConfig(disabled.branchId, { expectedRevision: 0, enabled: true })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'KITCHEN_STATION_ACTIVATION_DISABLED' })

    const state = await branchRoutingState(f.a.tenantId, disabled.branchId)
    expect(state).toEqual({ kitchen_stations_enabled: false, kitchen_station_revision: 0 })

    const audit = await pg.query<{ count: number }>(
      `select count(*)::int as count from activity_logs
       where tenant_id = $1 and entity_id = $2 and entity_type = 'kitchen_stations'`,
      [f.a.tenantId, disabled.branchId],
    )
    expect(audit.rows[0].count).toBe(0)
  })

  it('returns matching X-Kitchen-Station-Revision on GET, initial PUT, and idempotent PUT replays even after later revisions', async () => {
    const { branch, st } = await createIsolatedStationBranch('LCREV')

    const getRes = await getConfig(branch.branchId)
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get('X-Kitchen-Station-Revision')).toBe('1')
    const initialCfg = (await getRes.json()) as StationConfigView
    expect(initialCfg.revision).toBe(1)

    const replayKey = crypto.randomUUID()
    const initialPayload = {
      expectedRevision: 1,
      stations: [{ op: 'rename', id: st.grill, name: 'Charcoal Grill', nameAr: 'شواية فحم' }],
    }

    const firstPutRes = await putConfig(branch.branchId, initialPayload, replayKey)
    expect(firstPutRes.status).toBe(200)
    expect(firstPutRes.headers.get('Idempotent-Replay')).toBeNull()
    expect(firstPutRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')
    const firstPutBody = (await firstPutRes.json()) as StationConfigView
    expect(firstPutBody.revision).toBe(2)

    const immediateReplayRes = await putConfig(branch.branchId, initialPayload, replayKey)
    expect(immediateReplayRes.status).toBe(200)
    expect(immediateReplayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(immediateReplayRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')
    const immediateReplayBody = (await immediateReplayRes.json()) as StationConfigView
    expect(immediateReplayBody.revision).toBe(2)

    const nextPutRes = await putConfig(
      branch.branchId,
      {
        expectedRevision: 2,
        stations: [{ op: 'rename', id: st.drinks, name: 'Beverages', nameAr: 'مشروبات باردة' }],
      },
      crypto.randomUUID(),
    )
    expect(nextPutRes.status).toBe(200)
    expect(nextPutRes.headers.get('Idempotent-Replay')).toBeNull()
    expect(nextPutRes.headers.get('X-Kitchen-Station-Revision')).toBe('3')
    const nextPutBody = (await nextPutRes.json()) as StationConfigView
    expect(nextPutBody.revision).toBe(3)

    const lateReplayRes = await putConfig(branch.branchId, initialPayload, replayKey)
    expect(lateReplayRes.status).toBe(200)
    expect(lateReplayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(lateReplayRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')
    const lateReplayBody = (await lateReplayRes.json()) as StationConfigView
    expect(lateReplayBody.revision).toBe(2)
  })

  it('applies item reassignment prospectively across submitted batches (AC-059)', async () => {
    const { branch, shift, st } = await createIsolatedStationBranch('LC59')
    const burger = await seedItem(f.a.tenantId, { name: 'Lifecycle Burger 59', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, st.grill, { itemId: burger.id })

    const first = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    const rows1 = await kitchenRows(first.order.id)
    expect(rows1.portions).toHaveLength(1)
    expect(rows1.portions[0]).toMatchObject({
      station_id: st.grill,
      station_name: 'Grill',
      station_name_ar: 'مشويات',
      routing_revision: 1,
    })

    const cfgRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'create', name: 'Hot Kitchen', nameAr: 'المطبخ الساخن' }],
    })
    expect(cfgRes.status).toBe(200)
    expect(cfgRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')
    const createdCfg = (await cfgRes.json()) as StationConfigView
    const hotKitchen = createdCfg.stations.find(row => row.name === 'Hot Kitchen')
    expect(hotKitchen).toBeDefined()

    const assignRes = await putConfig(branch.branchId, {
      expectedRevision: 2,
      assignments: [{ op: 'set', kind: 'item', id: burger.id, stationId: hotKitchen!.id }],
    })
    expect(assignRes.status).toBe(200)
    expect(assignRes.headers.get('X-Kitchen-Station-Revision')).toBe('3')

    const second = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    const rows1After = await kitchenRows(first.order.id)
    const rows2 = await kitchenRows(second.order.id)
    expect(rows1After.portions[0]).toMatchObject({
      station_id: st.grill,
      station_name: 'Grill',
      station_name_ar: 'مشويات',
      routing_revision: 1,
    })
    expect(rows2.portions[0]).toMatchObject({
      station_id: hotKitchen!.id,
      station_name: 'Hot Kitchen',
      station_name_ar: 'المطبخ الساخن',
      routing_revision: 3,
    })
  })

  it('routes unsent KWD 2.500 burger to reassigned Drinks station without repricing (AC-060)', async () => {
    const { branch, shift, st } = await createIsolatedStationBranch('LC60')
    const burger = await seedItem(f.a.tenantId, { name: 'KWD Burger 60', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, st.grill, { itemId: burger.id })

    const createRes = await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [{ itemId: burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    expect(createRes.status).toBe(200)
    const unsentOrder = (await createRes.json()) as OrderView
    expect(unsentOrder.total).toBe('2.500')
    expect(unsentOrder.items[0].unitPrice).toBe('2.500')

    const reassignRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      assignments: [{ op: 'set', kind: 'item', id: burger.id, stationId: st.drinks }],
    })
    expect(reassignRes.status).toBe(200)
    expect(reassignRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')

    const sendRes = await sendOrder(unsentOrder.id, unsentOrder.updatedAt)
    expect(sendRes.status).toBe(200)

    const saved = await kitchenRows(unsentOrder.id)
    expect(saved.portions).toHaveLength(1)
    expect(saved.portions[0]).toMatchObject({
      station_id: st.drinks,
      station_name: 'Drinks',
      station_name_ar: 'مشروبات',
      routing_revision: 2,
    })

    const readRes = await readOrder(unsentOrder.id)
    expect(readRes.status).toBe(200)
    const afterOrder = (await readRes.json()) as OrderView
    expect(afterOrder.subtotal).toBe('2.500')
    expect(afterOrder.total).toBe('2.500')
    expect(afterOrder.items[0].unitPrice).toBe('2.500')
  })

  it('blocks deactivation for active prep, unacknowledged notices, and unresolved deliveries while excluding cancelled orders (AC-061)', async () => {
    const { branch, shift, st } = await createIsolatedStationBranch('LC61')
    const burger = await seedItem(f.a.tenantId, { name: 'Blocker Burger 61', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, st.grill, { itemId: burger.id })

    // (a) Active preparation blocks deactivation.
    const activeWork = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    const activeRows = await kitchenRows(activeWork.order.id)

    // (d) Cancelled parent order with active-looking portion must NOT block deactivation.
    const cancelledWork = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    await pg.query(
      `update restaurant_orders set status = 'cancelled', cancelled_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, cancelledWork.order.id],
    )
    const cancelledRows = await kitchenRows(cancelledWork.order.id)
    expect(cancelledRows.portions[0].left_screen_at).toBeNull()

    const blockedActiveRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'deactivate', id: st.grill }],
    })
    expect(blockedActiveRes.status).toBe(409)
    expect(await blockedActiveRes.json()).toMatchObject({
      code: 'KITCHEN_STATION_BUSY',
      revision: 1,
      blocking: [{
        stationId: st.grill,
        name: 'Grill',
        nameAr: 'مشويات',
        active: 1,
        notices: 0,
        deliveries: 0,
      }] satisfies BlockingEntry[],
    })

    // Clear (a) by departing its portion.
    await pg.query(
      `update kitchen_station_portions
       set left_screen_at = now(), departure_reason = 'served', updated_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, activeRows.portions[0].id],
    )

    // (b) Departed portion with unacknowledged withdrawal notice blocks deactivation.
    const noticeOrder = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    const withdrawRes = await updateOrderItem(noticeOrder.order.id, noticeOrder.order.items[0].id, {
      expectedUpdatedAt: noticeOrder.order.updatedAt,
      quantity: 0,
      cancellationReason: 'Customer request',
    })
    expect(withdrawRes.status).toBe(200)
    const noticeRows = await kitchenRows(noticeOrder.order.id)
    expect(noticeRows.portions[0].left_screen_at).not.toBeNull()

    const blockedNoticeRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'deactivate', id: st.grill }],
    })
    expect(blockedNoticeRes.status).toBe(409)
    expect(await blockedNoticeRes.json()).toMatchObject({
      code: 'KITCHEN_STATION_BUSY',
      revision: 1,
      blocking: [{
        stationId: st.grill,
        name: 'Grill',
        nameAr: 'مشويات',
        active: 0,
        notices: 1,
        deliveries: 0,
      }] satisfies BlockingEntry[],
    })

    // Clear (b) by acknowledging the withdrawal notice.
    await pg.query(
      `update restaurant_order_item_voids
       set acknowledged_at = now(), acknowledged_by = $1
       where tenant_id = $2 and restaurant_order_id = $3 and acknowledged_at is null`,
      [f.cashier, f.a.tenantId, noticeOrder.order.id],
    )

    // (c) Departed portion with unresolved offline delivery blocks deactivation.
    const offline = await seedDepartedUncertainDeliveryPortion(
      branch.branchId,
      st.grill,
      'Grill',
      'مشويات',
      1,
    )
    const blockedDeliveryRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'deactivate', id: st.grill }],
    })
    expect(blockedDeliveryRes.status).toBe(409)
    expect(await blockedDeliveryRes.json()).toMatchObject({
      code: 'KITCHEN_STATION_BUSY',
      revision: 1,
      blocking: [{
        stationId: st.grill,
        name: 'Grill',
        nameAr: 'مشويات',
        active: 0,
        notices: 0,
        deliveries: 1,
      }] satisfies BlockingEntry[],
    })

    // Cancelled parent order with delivery_required = true still blocks deactivation via deliveries.
    await pg.query(
      `update restaurant_orders set status = 'cancelled', cancelled_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, offline.orderId],
    )
    const blockedCancelledDeliveryRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'deactivate', id: st.grill }],
    })
    expect(blockedCancelledDeliveryRes.status).toBe(409)
    expect(await blockedCancelledDeliveryRes.json()).toMatchObject({
      code: 'KITCHEN_STATION_BUSY',
      revision: 1,
      blocking: [{
        stationId: st.grill,
        name: 'Grill',
        nameAr: 'مشويات',
        active: 0,
        notices: 0,
        deliveries: 1,
      }] satisfies BlockingEntry[],
    })

    // Clear (c); cancelled order (d) remains with left_screen_at IS NULL and must not block.
    await resolveUncertainDeliveryPortion(offline.portionId)

    const deactivateRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'deactivate', id: st.grill }],
    })
    expect(deactivateRes.status).toBe(200)
    expect(deactivateRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')
    const savedCfg = (await deactivateRes.json()) as StationConfigView
    expect(savedCfg.revision).toBe(2)
    expect(savedCfg.stations.find(row => row.id === st.grill)?.isActive).toBe(false)
  })

  it('reports deactivation impact, inactive assignment preview, and falls back to category or General (AC-062)', async () => {
    const { branch, shift, st } = await createIsolatedStationBranch('LC62')
    const catItem = await seedItem(f.a.tenantId, {
      name: 'AAA Category Fallback 62',
      sellingPrice: '2.000',
      categoryId: st.category,
    })
    const generalItem = await seedItem(f.a.tenantId, {
      name: 'AAA General Fallback 62',
      sellingPrice: '1.500',
      categoryId: null,
    })
    await assignStation(f.a.tenantId, branch.branchId, st.grill, { itemId: catItem.id })
    await assignStation(f.a.tenantId, branch.branchId, st.grill, { itemId: generalItem.id })

    const beforeRes = await getConfig(branch.branchId)
    expect(beforeRes.status).toBe(200)
    const beforeCfg = (await beforeRes.json()) as StationConfigView
    // 1 seeded item from seedStationBranch + 2 items added here = 3
    expect(beforeCfg.stations.find(row => row.id === st.grill)?.impact).toBe(3)

    const deactivateRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'deactivate', id: st.grill }],
    })
    expect(deactivateRes.status).toBe(200)
    expect(deactivateRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')

    const catPreview = await findCatalogueEntry(branch.branchId, 'item', catItem.id)
    expect(catPreview.entry).toMatchObject({
      stationId: st.grill,
      inactive: true,
      effectiveId: st.drinks,
      fallback: false,
    })

    const generalPreview = await findCatalogueEntry(branch.branchId, 'item', generalItem.id)
    expect(generalPreview.entry).toMatchObject({
      stationId: st.grill,
      inactive: true,
      effectiveId: st.general,
      fallback: true,
    })

    const catSent = await createAndSendTakeaway(shift.id, [
      { itemId: catItem.id, quantity: 1, unitPrice: '2.000' },
    ])
    const catRows = await kitchenRows(catSent.order.id)
    expect(catRows.portions).toHaveLength(1)
    expect(catRows.portions[0]).toMatchObject({
      station_id: st.drinks,
      station_name: 'Drinks',
      routing_revision: 2,
    })

    const generalSent = await createAndSendTakeaway(shift.id, [
      { itemId: generalItem.id, quantity: 1, unitPrice: '1.500' },
    ])
    const generalRows = await kitchenRows(generalSent.order.id)
    expect(generalRows.portions).toHaveLength(1)
    expect(generalRows.portions[0]).toMatchObject({
      station_id: st.general,
      station_name: 'General',
      routing_revision: 2,
    })
  })

  it('preserves submitted labels on existing tickets, projections, and notices after renaming stations (AC-063)', async () => {
    const { branch, shift, st } = await createIsolatedStationBranch('LC63')
    const burger = await seedItem(f.a.tenantId, { name: 'Rename Burger 63', sellingPrice: '3.000' })
    await assignStation(f.a.tenantId, branch.branchId, st.grill, { itemId: burger.id })

    const first = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 2, unitPrice: '3.000' },
    ])
    const withdrawRes = await updateOrderItem(first.order.id, first.order.items[0].id, {
      expectedUpdatedAt: first.order.updatedAt,
      quantity: 1,
      cancellationReason: 'Customer request',
    })
    expect(withdrawRes.status).toBe(200)

    const renameRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [
        { op: 'rename', id: st.grill, name: 'Hot Kitchen', nameAr: 'المطبخ الساخن' },
        { op: 'rename', id: st.general, name: 'Main Kitchen', nameAr: 'المطبخ الرئيسي' },
      ],
    })
    expect(renameRes.status).toBe(200)
    expect(renameRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')

    const boardRes = await listKitchenOrders(`?branchId=${branch.branchId}&stationId=${st.grill}`)
    expect(boardRes.status).toBe(200)
    const tickets = (await boardRes.json()) as KitchenTicketView[]
    const batch1Ticket = tickets.find(row => row.id === first.batch.id)
    expect(batch1Ticket).toBeDefined()
    expect(batch1Ticket!.portions[0]).toMatchObject({
      stationId: st.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
    })

    const orderRes = await readOrder(first.order.id)
    expect(orderRes.status).toBe(200)
    const orderView = (await orderRes.json()) as OrderView
    expect(orderView.kitchenOrders[0].portions[0]).toMatchObject({
      stationId: st.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
    })
    expect(orderView.stationProgress?.stations).toContainEqual(
      expect.objectContaining({
        stationId: st.grill,
        stationName: 'Grill',
        stationNameAr: 'مشويات',
      }),
    )

    const retractionsRes = await listRetractions(`?branchId=${branch.branchId}&stationId=${st.grill}`)
    expect(retractionsRes.status).toBe(200)
    const notices = (await retractionsRes.json()) as RetractionNoticeView[]
    const notice = notices.find(row => row.restaurantOrderId === first.order.id)
    expect(notice).toMatchObject({
      stationId: st.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
      quantity: 1,
    })

    const discoverRes = await discoverStations(branch.branchId)
    expect(discoverRes.status).toBe(200)
    const discovered = (await discoverRes.json()) as {
      enabled: boolean
      revision: number
      stations: Array<{ id: string; name: string; nameAr: string }>
    }
    expect(discovered.revision).toBe(2)
    expect(discovered.stations).toContainEqual({
      id: st.grill,
      name: 'Hot Kitchen',
      nameAr: 'المطبخ الساخن',
    })
    expect(discovered.stations).toContainEqual({
      id: st.general,
      name: 'Main Kitchen',
      nameAr: 'المطبخ الرئيسي',
    })

    const second = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '3.000' },
    ])
    const rows2 = await kitchenRows(second.order.id)
    expect(rows2.portions[0]).toMatchObject({
      station_id: st.grill,
      station_name: 'Hot Kitchen',
      station_name_ar: 'المطبخ الساخن',
      routing_revision: 2,
    })
  })

  it('omits a deactivated station from discovery and refuses preparation against it (AC-064)', async () => {
    const { branch, shift, st } = await createIsolatedStationBranch('LC64')
    const drink = await seedItem(f.a.tenantId, {
      name: 'Cold Drink 64',
      sellingPrice: '1.250',
      categoryId: st.category,
    })

    const deactivateRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'deactivate', id: st.grill }],
    })
    expect(deactivateRes.status).toBe(200)

    const discoverRes = await discoverStations(branch.branchId)
    expect(discoverRes.status).toBe(200)
    const discovered = (await discoverRes.json()) as {
      enabled: boolean
      revision: number
      stations: Array<{ id: string; name: string; nameAr: string }>
    }
    expect(discovered.stations.some(row => row.id === st.grill)).toBe(false)
    expect(discovered.stations.some(row => row.id === st.drinks)).toBe(true)

    const drinksOrder = await createAndSendTakeaway(shift.id, [
      { itemId: drink.id, quantity: 1, unitPrice: '1.250' },
    ])
    const drinksRows = await kitchenRows(drinksOrder.order.id)
    const prepRes = await updateKitchenItem(drinksOrder.batch.id, drinksRows.allocations[0].id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: st.grill,
    })
    expect(prepRes.status).toBe(409)
    expect(await prepRes.json()).toMatchObject({ code: 'KITCHEN_STATION_INACTIVE' })
  })

  it('surfaces an active legacy routing_version 0 batch on General without creating portions (AC-065)', async () => {
    const branch = await f.a.branch('LC65', false)
    const legacyBatchId = await seedLegacyBatch(pg, branch, f.cashier, 1)
    const st = await seedStationBranch(pg, branch)

    const boardRes = await listKitchenOrders(`?branchId=${branch.branchId}&stationId=${st.general}`)
    expect(boardRes.status).toBe(200)
    const tickets = (await boardRes.json()) as KitchenTicketView[]
    const matched = tickets.filter(row => row.id === legacyBatchId)
    expect(matched).toHaveLength(1)
    expect(matched[0]).toMatchObject({
      id: legacyBatchId,
      routingVersion: 0,
      status: 'pending',
      active: true,
    })
    expect(matched[0].items).toHaveLength(1)
    expect(matched[0].items[0]).toMatchObject({ quantity: 1, status: 'pending' })

    const rows = await kitchenRows(branch.order.id)
    expect(rows.portions).toEqual([])

    // Separate order 1: historical completed pre-batching legacy order/batch (must not count as legacyActive).
    // Satisfies ko_offline_state (routing_version = 0, offline columns NULL, offline_delivery_required = false),
    // ko_number (batch_no NULL), and koi_quantities / koi_membership (submitted_quantity NULL, station_portion_id NULL).
    const histOrderId = crypto.randomUUID()
    const histLineId = crypto.randomUUID()
    const histBatchId = crypto.randomUUID()
    await pg.query(
      `insert into restaurant_orders (id, tenant_id, branch_id, order_no, order_type, status, total, subtotal)
       values ($1, $2, $3, $4, 'dine_in', 'completed', '1.250', '1.250')`,
      [histOrderId, f.a.tenantId, branch.branchId, `LC65-H-${histOrderId.slice(0, 8)}`],
    )
    await pg.query(
      `insert into restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1, $2, $3, $4, $5, 1, '1.250')`,
      [histLineId, f.a.tenantId, histOrderId, branch.line.itemId, branch.line.itemName],
    )
    await pg.query(
      `insert into kitchen_orders (id, tenant_id, restaurant_order_id, batch_no, routing_version, left_screen_at, status)
       values ($1, $2, $3, null, 0, null, 'pending')`,
      [histBatchId, f.a.tenantId, histOrderId],
    )
    await pg.query(
      `insert into kitchen_order_items (tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, legacy_baseline_quantity)
       values ($1, $2, $3, null, null)`,
      [f.a.tenantId, histBatchId, histLineId],
    )

    // Separate order 2: off-screen 'uncertain' offline legacy batch (must not count as legacyActive).
    // Satisfies ko_offline_state for routing_version = 0 (offline_submitted_at, offline_handoff = 'uncertain',
    // offline_handoff_revision > 0, 64-hex lowercase digest, offline_handoff_at, offline_handoff_by, and
    // offline_delivery_required = true) plus ko_offline_actor FK to users(tenant_id, id).
    const offOrderId = crypto.randomUUID()
    const offLineId = crypto.randomUUID()
    const offBatchId = crypto.randomUUID()
    await pg.query(
      `insert into restaurant_orders (id, tenant_id, branch_id, order_no, order_type, status, total, subtotal)
       values ($1, $2, $3, $4, 'takeaway', 'open', '1.250', '1.250')`,
      [offOrderId, f.a.tenantId, branch.branchId, `LC65-O-${offOrderId.slice(0, 8)}`],
    )
    await pg.query(
      `insert into restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1, $2, $3, $4, $5, 1, '1.250')`,
      [offLineId, f.a.tenantId, offOrderId, branch.line.itemId, branch.line.itemName],
    )
    await pg.query(
      `insert into kitchen_orders (
         id, tenant_id, restaurant_order_id, batch_no, routing_version, left_screen_at, status,
         offline_submitted_at, offline_handoff, offline_handoff_revision,
         offline_handoff_at, offline_handoff_by, offline_handoff_digest, offline_delivery_required
       ) values (
         $1, $2, $3, 1, 0, null, 'pending',
         now(), 'uncertain', 1,
         now(), $4, $5, true
       )`,
      [offBatchId, f.a.tenantId, offOrderId, f.cashier, 'd'.repeat(64)],
    )
    await pg.query(
      `insert into kitchen_order_items (tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity)
       values ($1, $2, $3, 1)`,
      [f.a.tenantId, offBatchId, offLineId],
    )

    const cfgRes = await getConfig(branch.branchId)
    expect(cfgRes.status).toBe(200)
    const cfg = (await cfgRes.json()) as StationConfigView
    expect(cfg.legacyActive).toBe(1)

    const session = await authWithCompany()
    if (!session) throw new Error('Missing test session')
    const legacyEntries = await withTenant(session, db =>
      legacyGeneralForOrder(db, f.a.tenantId, COMPANY_SCOPE, branch.order.id),
    )
    expect(legacyEntries).toHaveLength(1)
    expect(legacyEntries[0]).toMatchObject({
      stationId: st.general,
      batchId: legacyBatchId,
      printId: legacyBatchId,
      automatic: false,
      active: true,
      stationName: 'General',
      stationNameAr: 'عام',
    })

    const renameGeneralRes = await putConfig(branch.branchId, {
      expectedRevision: 1,
      stations: [{ op: 'rename', id: st.general, name: 'Main Kitchen', nameAr: 'المطبخ الرئيسي' }],
    })
    expect(renameGeneralRes.status).toBe(200)

    const renamedLegacyEntries = await withTenant(session, db =>
      legacyGeneralForOrder(db, f.a.tenantId, COMPANY_SCOPE, branch.order.id),
    )
    expect(renamedLegacyEntries).toHaveLength(1)
    expect(renamedLegacyEntries[0]).toMatchObject({
      stationId: st.general,
      batchId: legacyBatchId,
      stationName: 'Main Kitchen',
      stationNameAr: 'المطبخ الرئيسي',
    })

    const headerFixture = {
      id: legacyBatchId,
      routingVersion: 0,
      printedAt: null,
      offlineDeliveryRequired: false,
      offlineHandoff: null,
      offlineHandoffRevision: null,
      offlineHandoffAt: null,
      offlineSubmittedAt: null,
    }
    const blankLabel = legacyGeneral(headerFixture, st.general, true, [], { name: '   ', nameAr: '' })
    expect(blankLabel).toHaveLength(1)
    expect(blankLabel[0]).toMatchObject({
      stationName: 'General',
      stationNameAr: 'عام',
    })
    const trimmedLabel = legacyGeneral(headerFixture, st.general, true, [], { name: ' Custom ', nameAr: ' مخصص ' })
    expect(trimmedLabel).toHaveLength(1)
    expect(trimmedLabel[0]).toMatchObject({
      stationName: 'Custom',
      stationNameAr: 'مخصص',
    })
  })

  it('refuses disabling routing while routed work blocks it, then disables with active legacy batch and routes subsequent sends to v0 (AC-066)', async () => {
    const branch = await f.a.branch('LC66', false)
    const shift = await branch.open(f.cashier, 'LC66-1')
    await seedLegacyBatch(pg, branch, f.cashier, 1)
    const st = await seedStationBranch(pg, branch)
    const burger = await seedItem(f.a.tenantId, { name: 'Disable Burger 66', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, st.grill, { itemId: burger.id })

    // Active routed preparation blocks disabling.
    const activeWork = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    const activeRows = await kitchenRows(activeWork.order.id)
    const busyActiveRes = await putConfig(branch.branchId, { expectedRevision: 1, enabled: false })
    expect(busyActiveRes.status).toBe(409)
    expect(await busyActiveRes.json()).toMatchObject({
      code: 'KITCHEN_STATION_BUSY',
      revision: 1,
      blocking: [{
        stationId: st.grill,
        name: 'Grill',
        nameAr: 'مشويات',
        active: 1,
        notices: 0,
        deliveries: 0,
      }] satisfies BlockingEntry[],
    })

    await pg.query(
      `update kitchen_station_portions
       set left_screen_at = now(), departure_reason = 'served', updated_at = now()
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, activeRows.portions[0].id],
    )

    // Unacknowledged notice blocks disabling.
    const noticeOrder = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    const withdrawRes = await updateOrderItem(noticeOrder.order.id, noticeOrder.order.items[0].id, {
      expectedUpdatedAt: noticeOrder.order.updatedAt,
      quantity: 0,
      cancellationReason: 'Customer request',
    })
    expect(withdrawRes.status).toBe(200)
    const busyNoticeRes = await putConfig(branch.branchId, { expectedRevision: 1, enabled: false })
    expect(busyNoticeRes.status).toBe(409)
    expect(await busyNoticeRes.json()).toMatchObject({
      code: 'KITCHEN_STATION_BUSY',
      blocking: [{ stationId: st.grill, active: 0, notices: 1, deliveries: 0 }],
    })
    await pg.query(
      `update restaurant_order_item_voids
       set acknowledged_at = now(), acknowledged_by = $1
       where tenant_id = $2 and restaurant_order_id = $3 and acknowledged_at is null`,
      [f.cashier, f.a.tenantId, noticeOrder.order.id],
    )

    // Unresolved delivery blocks disabling.
    const offline = await seedDepartedUncertainDeliveryPortion(
      branch.branchId,
      st.grill,
      'Grill',
      'مشويات',
      1,
    )
    const busyDeliveryRes = await putConfig(branch.branchId, { expectedRevision: 1, enabled: false })
    expect(busyDeliveryRes.status).toBe(409)
    expect(await busyDeliveryRes.json()).toMatchObject({
      code: 'KITCHEN_STATION_BUSY',
      blocking: [{ stationId: st.grill, active: 0, notices: 0, deliveries: 1 }],
    })
    await resolveUncertainDeliveryPortion(offline.portionId)

    // Legacy v0 batch is still active, yet disabling succeeds once all routed blockers clear.
    const cfgBeforeDisableRes = await getConfig(branch.branchId)
    expect(cfgBeforeDisableRes.status).toBe(200)
    expect(((await cfgBeforeDisableRes.json()) as StationConfigView).legacyActive).toBeGreaterThanOrEqual(1)

    const disableRes = await putConfig(branch.branchId, { expectedRevision: 1, enabled: false })
    expect(disableRes.status).toBe(200)
    expect(disableRes.headers.get('X-Kitchen-Station-Revision')).toBe('2')
    const disabledCfg = (await disableRes.json()) as StationConfigView
    expect(disabledCfg).toMatchObject({
      enabled: false,
      revision: 2,
      generalId: st.general,
    })

    // Historical routed portions remain intact.
    const preserved = await kitchenRows(activeWork.order.id)
    expect(preserved.portions).toHaveLength(1)
    expect(preserved.portions[0].station_id).toBe(st.grill)

    // Subsequent send creates a routing_version = 0 batch with zero portions.
    const postDisableOrder = await createAndSendTakeaway(shift.id, [
      { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
    ])
    expect(postDisableOrder.batch.routingVersion).toBe(0)
    const postRows = await kitchenRows(postDisableOrder.order.id)
    expect(postRows.batches).toHaveLength(1)
    expect(postRows.batches[0].routing_version).toBe(0)
    expect(postRows.portions).toEqual([])
  })
})
