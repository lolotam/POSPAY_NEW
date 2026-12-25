/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { storedOrderVersion } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { POST as sendOrderRoute } from '../restaurant-orders/[id]/send/route'
import { POST as addOrderItemRoute } from '../restaurant-orders/[id]/items/route'

interface SplitPartLineResponse {
  id: string
  restaurantOrderItemId: string
  grossAmount: string
  quantityNumerator: string
  quantityDenominator: string
}

interface SplitPartResponse {
  id: string
  partNo: number
  subtotal: string
  total: string
  lines: SplitPartLineResponse[]
}

interface SplitSaveResponse {
  updatedAt: string
  split: {
    mode: string
    currency: string
    allocationDigest: string
    parts: SplitPartResponse[]
  }
}

interface SourceLine {
  id: string
  orderId: string
  itemId: string
  itemName: string
  unitPrice: string
  quantity: number
}

function jsonPost(url: string, body: object, key: string = crypto.randomUUID()) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

async function setupRoutedSplitOrder(
  code: string,
  initialItems: ReadonlyArray<{ slot: 'grill' | 'drinks'; name: string; price: string; quantity?: number }>,
) {
  const ctx = splitScenario()
  const { db, f, rows } = ctx
  const tenantId = f.a.tenantId
  const branch = await f.a.branch(code, false)
  const shift = await branch.open(f.cashier, `${code}-1`)

  // Seed stations directly via Drizzle/SQL (GUARD_034).
  const scope = { tenantId, branchId: branch.branchId }
  const [general, grill, drinks] = await db.insert(schema.kitchenStations).values([
    { ...scope, name: 'General', nameAr: 'عام', isGeneral: true },
    { ...scope, name: 'Grill', nameAr: 'مشويات' },
    { ...scope, name: 'Drinks', nameAr: 'مشروبات' },
  ]).returning()
  const [drinksCategory] = await db.insert(schema.categories).values({
    tenantId,
    name: `Drinks ${code}`,
  }).returning()
  await db.insert(schema.kitchenStationAssignments).values({
    ...scope,
    stationId: drinks.id,
    categoryId: drinksCategory.id,
  })
  await rows(
    `update branches set kitchen_stations_enabled = true, kitchen_station_revision = 1
     where tenant_id = $1 and id = $2`,
    [tenantId, branch.branchId],
  )

  const seededSources: SourceLine[] = []
  const tableId = crypto.randomUUID()
  const orderId = crypto.randomUUID()
  await rows(
    `insert into restaurant_tables (id, tenant_id, name) values ($1, $2, $3)`,
    [tableId, tenantId, `T-${code}`],
  )

  let subtotalCents = 0
  for (const [index, entry] of initialItems.entries()) {
    const qty = entry.quantity ?? 1
    const itemId = crypto.randomUUID()
    await rows(
      `insert into items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
       values ($1, $2, $3, $4, $5, $6, '0.200', false)`,
      [
        itemId,
        tenantId,
        entry.name,
        `${code}-${index}`,
        entry.slot === 'drinks' ? drinksCategory.id : null,
        entry.price,
      ],
    )
    if (entry.slot === 'grill') {
      await db.insert(schema.kitchenStationAssignments).values({
        ...scope,
        stationId: grill.id,
        itemId,
      })
    }
    subtotalCents += Math.round(Number(entry.price) * 1000) * qty
    seededSources.push({
      id: crypto.randomUUID(),
      orderId,
      itemId,
      itemName: entry.name,
      unitPrice: entry.price,
      quantity: qty,
    })
  }
  const orderTotal = (subtotalCents / 1000).toFixed(3)

  await rows(
    `insert into restaurant_orders (
       id, tenant_id, branch_id, table_id, order_no, status, order_type, subtotal, total, updated_at
     ) values ($1, $2, $3, $4, $5, 'open', 'dine_in', $6, $6, now())`,
    [orderId, tenantId, branch.branchId, tableId, `SPL-${code}`, orderTotal],
  )
  await rows(
    `update restaurant_tables set status = 'occupied', current_order_id = $1 where tenant_id = $2 and id = $3`,
    [orderId, tenantId, tableId],
  )
  for (const line of seededSources) {
    await rows(
      `insert into restaurant_order_items (
         id, tenant_id, order_id, item_id, item_name, quantity, unit_price
       ) values ($1, $2, $3, $4, $5, $6, $7)`,
      [line.id, tenantId, orderId, line.itemId, line.itemName, line.quantity, line.unitPrice],
    )
  }

  const [orderRow] = await db.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, orderId))
  orderRow.updatedAt = await storedOrderVersion(
    // Stored timestamp read via rows helper keeps exact UTC version formatting.
    {
      query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await rows(sql, params)) as T[] }),
    } as unknown as Parameters<typeof storedOrderVersion>[0],
    orderId,
  )

  const api = splitScenario({
    order: orderRow,
    sources: seededSources as unknown as typeof f.t7.sources,
    parts: [],
  })

  function buildPartBody(
    part: SplitPartResponse,
    expectedUpdatedAt: string,
    allocationDigest: string,
    allSources: readonly SourceLine[] = seededSources,
  ) {
    return {
      restaurantOrderId: orderId,
      restaurantBillPartId: part.id,
      expectedUpdatedAt,
      allocationDigest,
      orderType: 'dine_in' as const,
      warehouseId: branch.warehouseId,
      posOpeningEntryId: shift.id,
      paymentMethod: 'cash' as const,
      subtotal: part.subtotal,
      total: part.total,
      amountPaid: part.total,
      cartItems: part.lines.map(line => {
        const source = allSources.find(s => s.id === line.restaurantOrderItemId)!
        return {
          restaurantOrderItemId: source.id,
          itemId: source.itemId,
          name: source.itemName,
          unitPrice: source.unitPrice,
          restaurantBillPartLineId: line.id,
          total: line.grossAmount,
          quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
        }
      }),
    }
  }

  async function seedExtraItem(slot: 'grill' | 'drinks', name: string, price: string) {
    const itemId = crypto.randomUUID()
    await rows(
      `insert into items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
       values ($1, $2, $3, $4, $5, $6, '0.200', false)`,
      [
        itemId,
        tenantId,
        name,
        `${code}-X-${itemId.slice(0, 6)}`,
        slot === 'drinks' ? drinksCategory.id : null,
        price,
      ],
    )
    if (slot === 'grill') {
      await db.insert(schema.kitchenStationAssignments).values({
        ...scope,
        stationId: grill.id,
        itemId,
      })
    }
    return { itemId, name, price }
  }

  async function sendOrder(expectedUpdatedAt: string) {
    const res = await sendOrderRoute(
      jsonPost(`http://localhost/api/restaurant-orders/${orderId}/send`, { expectedUpdatedAt }),
      { params: Promise.resolve({ id: orderId }) },
    )
    expect(res.status).toBe(200)
    return (await res.json()) as {
      order: { updatedAt: string }
      batch: { id: string; batchNo: number | null; routingVersion: number } | null
    }
  }

  async function addItem(
    expectedUpdatedAt: string,
    item: { itemId: string; name: string; price: string },
    quantity = 1,
  ) {
    const res = await addOrderItemRoute(
      jsonPost(`http://localhost/api/restaurant-orders/${orderId}/items`, {
        expectedUpdatedAt,
        itemId: item.itemId,
        itemName: item.name,
        quantity,
        unitPrice: item.price,
      }),
      { params: Promise.resolve({ id: orderId }) },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      updatedAt: string
      items: Array<{ id: string; itemId: string; itemName: string; unitPrice: string; quantity: number }>
    }
    const added = body.items.find(line => line.itemId === item.itemId)!
    const source: SourceLine = {
      id: added.id,
      orderId,
      itemId: added.itemId,
      itemName: added.itemName,
      unitPrice: added.unitPrice,
      quantity: added.quantity,
    }
    seededSources.push(source)
    return { updatedAt: body.updatedAt, source }
  }

  return {
    ...api,
    branch,
    shift,
    tableId,
    orderId,
    initialUpdatedAt: orderRow.updatedAt.toISOString(),
    stations: { general: general.id, grill: grill.id, drinks: drinks.id },
    sources: seededSources,
    buildPartBody,
    seedExtraItem,
    sendOrder,
    addItem,
  }
}

describe('kitchen stations split-bill compatibility (T077 / US7)', () => {
  it('AC-110: leaves zero kitchen batches, portions, voids or departures across unpaid split creation, replace and undo', async () => {
    const tag = crypto.randomUUID().slice(0, 6)
    const s = await setupRoutedSplitOrder(`SU${tag}`, [
      { slot: 'grill', name: 'Unsent Grill', price: '5.000' },
      { slot: 'drinks', name: 'Unsent Drink', price: '1.250' },
    ])

    // 1. Confirm 2-part equal split (KWD 6.250 -> 3.125 + 3.125).
    const preview2Res = await s.split({
      action: 'preview',
      mode: 'equal',
      partCount: 2,
      expectedUpdatedAt: s.initialUpdatedAt,
    })
    expect(preview2Res.status).toBe(200)
    const preview2 = (await preview2Res.json()) as { previewDigest: string }

    const confirm2Res = await s.split({
      action: 'confirm',
      mode: 'equal',
      partCount: 2,
      expectedUpdatedAt: s.initialUpdatedAt,
      previewDigest: preview2.previewDigest,
    })
    expect(confirm2Res.status).toBe(200)
    const saved2 = (await confirm2Res.json()) as SplitSaveResponse
    expect(saved2.split.parts.map(p => p.total)).toEqual(['3.125', '3.125'])

    // 2. Replace unpaid split to 3 parts.
    const preview3Res = await s.split({
      action: 'preview',
      operation: 'replace',
      mode: 'equal',
      partCount: 3,
      expectedUpdatedAt: saved2.updatedAt,
    })
    expect(preview3Res.status).toBe(200)
    const preview3 = (await preview3Res.json()) as { previewDigest: string }

    const replace3Res = await s.split({
      action: 'replace',
      mode: 'equal',
      partCount: 3,
      expectedUpdatedAt: saved2.updatedAt,
      previewDigest: preview3.previewDigest,
    })
    expect(replace3Res.status).toBe(200)
    const saved3 = (await replace3Res.json()) as SplitSaveResponse
    expect(saved3.split.parts).toHaveLength(3)

    // 3. Undo unpaid split.
    const undoRes = await s.split({
      action: 'undo',
      expectedUpdatedAt: saved3.updatedAt,
    })
    expect(undoRes.status).toBe(200)

    expect(await s.rows('select id from kitchen_orders where restaurant_order_id = $1', [s.orderId])).toEqual([])
    expect(await s.rows('select id from kitchen_station_portions where restaurant_order_id = $1', [s.orderId]))
      .toEqual([])
    expect(await s.rows('select id from restaurant_order_item_voids where restaurant_order_id = $1', [s.orderId]))
      .toEqual([])
    expect(await s.rows(
      'select split_mode, split_automatic_batch_id from restaurant_orders where id = $1',
      [s.orderId],
    )).toEqual([{ split_mode: null, split_automatic_batch_id: null }])
  }, 120000)

  it('AC-070, AC-071 & AC-110: submits unsent items once on Part 1, preserves automatic batch, and departs earlier Batch 1 only on Part 3', async () => {
    const tag = crypto.randomUUID().slice(0, 6)
    const s = await setupRoutedSplitOrder(`S3${tag}`, [
      { slot: 'grill', name: 'Batch1 Grill', price: '5.000' },
    ])

    // Send earlier Batch 1 (Grill).
    const sent1 = await s.sendOrder(s.initialUpdatedAt)
    expect(sent1.batch?.batchNo).toBe(1)
    expect(sent1.batch?.routingVersion).toBe(1)
    const batch1Id = sent1.batch!.id

    // Add unsent Drinks (1.250) + unsent Grill (2.750) -> total 9.000 (3 equal parts of 3.000).
    const extraDrink = await s.seedExtraItem('drinks', 'Unsent Split Drink', '1.250')
    const extraGrill = await s.seedExtraItem('grill', 'Unsent Split Grill', '2.750')
    const withDrink = await s.addItem(sent1.order.updatedAt, extraDrink, 1)
    const withBoth = await s.addItem(withDrink.updatedAt, extraGrill, 1)

    const previewRes = await s.split({
      action: 'preview',
      mode: 'equal',
      partCount: 3,
      expectedUpdatedAt: withBoth.updatedAt,
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as { previewDigest: string }

    const confirmRes = await s.split({
      action: 'confirm',
      mode: 'equal',
      partCount: 3,
      expectedUpdatedAt: withBoth.updatedAt,
      previewDigest: preview.previewDigest,
    })
    expect(confirmRes.status).toBe(200)
    const saved = (await confirmRes.json()) as SplitSaveResponse
    expect(saved.split.parts.map(p => p.total)).toEqual(['3.000', '3.000', '3.000'])

    // Part 1 (first): submits ALL remaining original unsent quantities ONCE in Batch 2, keeps Batch 1 live.
    const part1Res = await s.sale(
      s.buildPartBody(saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest),
    )
    expect(part1Res.status).toBe(200)
    const part1Json = (await part1Res.json()) as { id: string; updatedAt: string; automaticBatchId: string | null }
    expect(part1Json.automaticBatchId).toBeTruthy()
    const autoBatchId = part1Json.automaticBatchId!
    expect(autoBatchId).not.toBe(batch1Id)

    const afterPart1Batches = await s.rows(
      `select id, batch_no, routing_version, left_screen_at is null as live
       from kitchen_orders where restaurant_order_id = $1 order by batch_no`,
      [s.orderId],
    )
    expect(afterPart1Batches).toEqual([
      { id: batch1Id, batch_no: 1, routing_version: 1, live: true },
      { id: autoBatchId, batch_no: 2, routing_version: 1, live: true },
    ])
    const [orderAfterPart1] = await s.rows(
      'select split_automatic_batch_id from restaurant_orders where id = $1',
      [s.orderId],
    )
    expect(orderAfterPart1.split_automatic_batch_id).toBe(autoBatchId)

    const autoPortions = await s.rows(
      `select station_id, left_screen_at is null as live
       from kitchen_station_portions where kitchen_order_id = $1 order by station_name`,
      [autoBatchId],
    )
    expect(autoPortions).toEqual([
      { station_id: s.stations.drinks, live: true },
      { station_id: s.stations.grill, live: true },
    ])
    const autoAllocs = await s.rows(
      `select restaurant_order_item_id, submitted_quantity
       from kitchen_order_items where kitchen_order_id = $1 order by restaurant_order_item_id`,
      [autoBatchId],
    )
    expect(autoAllocs).toEqual(
      [
        { restaurant_order_item_id: withDrink.source.id, submitted_quantity: 1 },
        { restaurant_order_item_id: withBoth.source.id, submitted_quantity: 1 },
      ].sort((a, b) => a.restaurant_order_item_id.localeCompare(b.restaurant_order_item_id)),
    )

    // Part 2 (intermediate): zero new batches, Batch 1 STILL live.
    const part2Res = await s.sale(
      s.buildPartBody(saved.split.parts[1], part1Json.updatedAt, saved.split.allocationDigest),
    )
    expect(part2Res.status).toBe(200)
    const part2Json = (await part2Res.json()) as { id: string; updatedAt: string }

    expect(await s.rows(
      `select id, left_screen_at is null as live
       from kitchen_orders where restaurant_order_id = $1 order by batch_no`,
      [s.orderId],
    )).toEqual([
      { id: batch1Id, live: true },
      { id: autoBatchId, live: true },
    ])

    // Part 3 (final): exact combined invoice total, Batch 1 departs ('settled'), Batch 2 stays live!
    const part3Res = await s.sale(
      s.buildPartBody(saved.split.parts[2], part2Json.updatedAt, saved.split.allocationDigest),
    )
    expect(part3Res.status).toBe(200)

    const [totals] = await s.rows(
      `select count(*)::int as count, sum(total)::numeric(12,3)::text as total
       from sales where restaurant_order_id = $1`,
      [s.orderId],
    )
    expect(totals).toEqual({ count: 3, total: '9.000' })

    const finalBatches = await s.rows(
      `select id, batch_no, routing_version, left_screen_at is null as live
       from kitchen_orders where restaurant_order_id = $1 order by batch_no`,
      [s.orderId],
    )
    expect(finalBatches).toEqual([
      { id: batch1Id, batch_no: 1, routing_version: 1, live: false },
      { id: autoBatchId, batch_no: 2, routing_version: 1, live: true },
    ])
    const b1Portions = await s.rows(
      `select station_id, departure_reason, left_screen_at is not null as departed
       from kitchen_station_portions where kitchen_order_id = $1`,
      [batch1Id],
    )
    expect(b1Portions).toEqual([
      { station_id: s.stations.grill, departure_reason: 'settled', departed: true },
    ])
    const b1Allocs = await s.rows(
      'select status from kitchen_order_items where kitchen_order_id = $1',
      [batch1Id],
    )
    expect(b1Allocs).toEqual([{ status: 'cancelled' }])

    const finalAutoPortions = await s.rows(
      `select station_id, departure_reason, left_screen_at is null as live
       from kitchen_station_portions where kitchen_order_id = $1 order by station_name`,
      [autoBatchId],
    )
    expect(finalAutoPortions).toEqual([
      { station_id: s.stations.drinks, departure_reason: null, live: true },
      { station_id: s.stations.grill, departure_reason: null, live: true },
    ])
  }, 120000)

  it('AC-070 & AC-071: splits KWD 6.250 equally into 3.125 + 3.125 with one routed batch on Part 1 and zero duplicate on Part 2', async () => {
    const tag = crypto.randomUUID().slice(0, 6)
    const s = await setupRoutedSplitOrder(`S2${tag}`, [
      { slot: 'grill', name: 'Equal Grill', price: '5.000' },
      { slot: 'drinks', name: 'Equal Drink', price: '1.250' },
    ])

    const previewRes = await s.split({
      action: 'preview',
      mode: 'equal',
      partCount: 2,
      expectedUpdatedAt: s.initialUpdatedAt,
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as { previewDigest: string }

    const confirmRes = await s.split({
      action: 'confirm',
      mode: 'equal',
      partCount: 2,
      expectedUpdatedAt: s.initialUpdatedAt,
      previewDigest: preview.previewDigest,
    })
    expect(confirmRes.status).toBe(200)
    const saved = (await confirmRes.json()) as SplitSaveResponse
    expect(saved.split.parts.map(p => p.total)).toEqual(['3.125', '3.125'])

    const part1Res = await s.sale(
      s.buildPartBody(saved.split.parts[0], saved.updatedAt, saved.split.allocationDigest),
    )
    expect(part1Res.status).toBe(200)
    const part1Json = (await part1Res.json()) as { id: string; updatedAt: string; automaticBatchId: string | null }
    expect(part1Json.automaticBatchId).toBeTruthy()
    const batchId = part1Json.automaticBatchId!

    const part2Res = await s.sale(
      s.buildPartBody(saved.split.parts[1], part1Json.updatedAt, saved.split.allocationDigest),
    )
    expect(part2Res.status).toBe(200)

    const [totals] = await s.rows(
      `select count(*)::int as count, sum(total)::numeric(12,3)::text as total
       from sales where restaurant_order_id = $1`,
      [s.orderId],
    )
    expect(totals).toEqual({ count: 2, total: '6.250' })

    expect(await s.rows(
      `select id, batch_no, routing_version, left_screen_at is null as live
       from kitchen_orders where restaurant_order_id = $1`,
      [s.orderId],
    )).toEqual([{ id: batchId, batch_no: 1, routing_version: 1, live: true }])

    expect(await s.rows(
      `select station_id, left_screen_at is null as live
       from kitchen_station_portions where kitchen_order_id = $1 order by station_name`,
      [batchId],
    )).toEqual([
      { station_id: s.stations.drinks, live: true },
      { station_id: s.stations.grill, live: true },
    ])
  }, 120000)
})
