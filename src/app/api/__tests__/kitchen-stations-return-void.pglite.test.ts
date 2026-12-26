/** @jest-environment node */
import { f, pg, pay, PUT, request } from '@/lib/db/test-support/kitchen-settlement'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { ROLE_PERMISSIONS } from '@/lib/auth/roles'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { POST as sendOrder } from '@/app/api/restaurant-orders/[id]/send/route'
import { POST as addOrderItem } from '@/app/api/restaurant-orders/[id]/items/route'
import { POST as splitOrder } from '@/app/api/restaurant-orders/[id]/split/route'
import { GET as listKitchenOrders } from '@/app/api/kitchen-orders/route'
import { PUT as updateKitchenOrder } from '@/app/api/kitchen-orders/[id]/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'

async function snapshotKitchen(orderId: string) {
  const [batches, portions, allocations, voids, orderMeta] = await Promise.all([
    pg.query<Record<string, unknown>>(
      'SELECT * FROM kitchen_orders WHERE tenant_id = $1 AND restaurant_order_id = $2 ORDER BY id',
      [f.a.tenantId, orderId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM kitchen_station_portions WHERE tenant_id = $1 AND restaurant_order_id = $2 ORDER BY id',
      [f.a.tenantId, orderId],
    ),
    pg.query<Record<string, unknown>>(
      `SELECT koi.*
       FROM kitchen_order_items koi
       JOIN kitchen_orders ko
         ON ko.tenant_id = koi.tenant_id AND ko.id = koi.kitchen_order_id
       WHERE koi.tenant_id = $1 AND ko.restaurant_order_id = $2
       ORDER BY koi.id`,
      [f.a.tenantId, orderId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM restaurant_order_item_voids WHERE tenant_id = $1 AND restaurant_order_id = $2 ORDER BY id',
      [f.a.tenantId, orderId],
    ),
    pg.query<{
      status: string
      sale_id: string | null
      split_automatic_batch_id: string | null
      split_allocation_digest: string | null
    }>(
      `SELECT status, sale_id, split_automatic_batch_id, split_allocation_digest
       FROM restaurant_orders
       WHERE tenant_id = $1 AND id = $2`,
      [f.a.tenantId, orderId],
    ),
  ])
  return {
    batches: batches.rows,
    portions: portions.rows,
    allocations: allocations.rows,
    voids: voids.rows,
    order: orderMeta.rows[0] ?? null,
  }
}

async function orderVersion(orderId: string): Promise<string> {
  const result = await pg.query<{ updated_at: string }>(
    `SELECT to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
     FROM restaurant_orders
     WHERE tenant_id = $1 AND id = $2`,
    [f.a.tenantId, orderId],
  )
  return result.rows[0].updated_at
}

function ownerSession() {
  return {
    user: {
      id: f.cashier,
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  }
}

describe('kitchen stations returns, invoice voids and chef authorization (T079 / AC-076–AC-079 / FR-080–FR-082)', () => {
  let stations: Awaited<ReturnType<typeof seedStationBranch>>
  let burgerId: string
  let juiceId: string
  let chefId: string

  beforeAll(async () => {
    stations = await seedStationBranch(pg, f.a1)
    await ledger({ pg, a: f.a }, true, 'KWD')

    burgerId = crypto.randomUUID()
    juiceId = crypto.randomUUID()
    await pg.query(
      `INSERT INTO items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
       VALUES
         ($1, $3, 'Return Burger', 'KS79-B', NULL, '2.500', '0.600', true),
         ($2, $3, 'Return Juice', 'KS79-J', $4, '1.250', '0.250', true)`,
      [burgerId, juiceId, f.a.tenantId, stations.category],
    )
    await pg.query(
      `INSERT INTO kitchen_station_assignments (tenant_id, branch_id, station_id, item_id, category_id)
       VALUES ($1, $2, $3, $4, NULL)`,
      [f.a.tenantId, f.a1.branchId, stations.grill, burgerId],
    )
    await pg.query(
      `INSERT INTO warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock)
       VALUES
         ($1, $2, $3, '40.000', '0.000'),
         ($1, $2, $4, '40.000', '0.000')`,
      [f.a.tenantId, f.a1.warehouseId, burgerId, juiceId],
    )

    chefId = crypto.randomUUID()
    await pg.query(
      `INSERT INTO users (id, tenant_id, full_name, email, password_hash, role, access_mode, is_active)
       VALUES ($1, $2, 'Kitchen Chef', $3, 'fixture', 'chef', 'scoped', true)`,
      [chefId, f.a.tenantId, `chef-${chefId.slice(0, 8)}@kitchen-a.test`],
    )
    await pg.query(
      `INSERT INTO user_scopes (tenant_id, user_id, branch_id)
       VALUES ($1, $2, $3)`,
      [f.a.tenantId, chefId, f.a1.branchId],
    )
  })

  async function seedMixedOrder(options: {
    orderType?: 'takeaway' | 'dine_in' | 'delivery'
    status?: 'open' | 'closed'
    deliveryFee?: string
    onlyBurger?: boolean
  } = {}) {
    const orderType = options.orderType ?? 'takeaway'
    const status = options.status ?? 'closed'
    const orderId = crypto.randomUUID()
    const burgerLineId = crypto.randomUUID()
    const juiceLineId = options.onlyBurger ? null : crypto.randomUUID()
    const tableId = orderType === 'dine_in' ? crypto.randomUUID() : null
    const subtotal = options.onlyBurger ? '5.000' : '6.250'
    const deliveryFee = options.deliveryFee ?? '0.000'

    if (tableId) {
      await pg.query(
        `INSERT INTO restaurant_tables (id, tenant_id, name, status)
         VALUES ($1, $2, $3, 'occupied')`,
        [tableId, f.a.tenantId, 'T79-' + orderId.slice(0, 8)],
      )
    }

    const inserted = await pg.query<{ updated_at: string }>(
      `INSERT INTO restaurant_orders
         (id, tenant_id, branch_id, table_id, order_no, order_type, status, subtotal, total, delivery_fee, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10)
       RETURNING to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at`,
      [
        orderId,
        f.a.tenantId,
        f.a1.branchId,
        tableId,
        'RO79-' + orderId.slice(0, 8),
        orderType,
        status,
        subtotal,
        deliveryFee,
        f.cashier,
      ],
    )

    if (tableId) {
      await pg.query(
        'UPDATE restaurant_tables SET current_order_id = $1 WHERE tenant_id = $2 AND id = $3',
        [orderId, f.a.tenantId, tableId],
      )
    }

    if (orderType === 'delivery') {
      await pg.query(
        `UPDATE restaurant_orders
         SET delivery_policy_state = 'manual', delivery_decision_revision = 1, delivery_accepted_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [f.a.tenantId, orderId],
      )
    }

    await pg.query(
      `INSERT INTO restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, $4, 'Return Burger', 2, '2.500')`,
      [burgerLineId, f.a.tenantId, orderId, burgerId],
    )
    if (juiceLineId) {
      await pg.query(
        `INSERT INTO restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
         VALUES ($1, $2, $3, $4, 'Return Juice', 1, '1.250')`,
        [juiceLineId, f.a.tenantId, orderId, juiceId],
      )
    }

    return {
      orderId,
      tableId,
      orderType,
      burgerLineId,
      juiceLineId,
      updatedAt: orderType === 'delivery' ? await orderVersion(orderId) : inserted.rows[0].updated_at,
    }
  }

  function fullSaleBody(
    order: { orderId: string; orderType: string; burgerLineId: string; juiceLineId: string | null },
    expectedUpdatedAt: string,
  ) {
    const cartItems = [
      {
        restaurantOrderItemId: order.burgerLineId,
        itemId: burgerId,
        name: 'Return Burger',
        quantity: 2,
        unitPrice: '2.500',
        total: '5.000',
        modifiers: [],
        discount: '0.000',
        taxAmount: '0.000',
      },
      ...(order.juiceLineId
        ? [{
            restaurantOrderItemId: order.juiceLineId,
            itemId: juiceId,
            name: 'Return Juice',
            quantity: 1,
            unitPrice: '1.250',
            total: '1.250',
            modifiers: [],
            discount: '0.000',
            taxAmount: '0.000',
          }]
        : []),
    ]
    return {
      restaurantOrderId: order.orderId,
      orderType: order.orderType,
      expectedUpdatedAt,
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      cartItems,
      subtotal: '6.250',
      discount: '0.000',
      tax: '0.000',
      tipAmount: '0.000',
      total: '6.250',
      payments: [{ method: 'cash', amount: '6.250' }],
    }
  }

  it('AC-076 processes a KWD 1.250 partial return without remakes or kitchen retractions and enforces tender refund limits', async () => {
    const order = await seedMixedOrder()
    const saleRes = await pay(fullSaleBody(order, order.updatedAt))
    expect(saleRes.status).toBe(200)
    const sale = await saleRes.json() as { id: string }

    const saleLines = await pg.query<{ id: string; item_id: string; item_name: string; unit_price: string }>(
      `SELECT id, item_id, item_name, unit_price::text AS unit_price
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY item_id`,
      [f.a.tenantId, sale.id],
    )
    const juiceSaleLine = saleLines.rows.find((row) => row.item_id === juiceId)!
    const burgerSaleLine = saleLines.rows.find((row) => row.item_id === burgerId)!

    const kitchenBefore = await snapshotKitchen(order.orderId)
    expect(kitchenBefore.batches).toHaveLength(1)
    expect(kitchenBefore.portions).toHaveLength(2)

    const juiceStockBefore = (await pg.query<{ current_stock: string }>(
      `SELECT current_stock::text AS current_stock
       FROM warehouse_stock
       WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [f.a.tenantId, f.a1.warehouseId, juiceId],
    )).rows[0].current_stock

    const returnRes = await pay({
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      isReturn: true,
      returnAgainst: sale.id,
      refundMethod: 'cash',
      refundAmount: '1.250',
      subtotal: '-1.250',
      total: '-1.250',
      cartItems: [{
        itemId: juiceId,
        name: juiceSaleLine.item_name,
        originalSaleItemId: juiceSaleLine.id,
        unitPrice: '1.250',
        quantity: -1,
      }],
    })
    expect(returnRes.status).toBe(200)
    const returned = await returnRes.json() as { id: string; total: string }
    expect(returned.total).toBe('1.250')

    const refunds = await pg.query<{ method: string; amount: string }>(
      `SELECT method, amount::text AS amount
       FROM refunds
       WHERE tenant_id = $1 AND original_sale_id = $2`,
      [f.a.tenantId, sale.id],
    )
    expect(refunds.rows).toEqual([{ method: 'cash', amount: '1.250' }])

    const returnGl = await pg.query(
      `SELECT id FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'refund' AND voucher_id = $2`,
      [f.a.tenantId, returned.id],
    )
    expect(returnGl.rows.length).toBeGreaterThan(0)

    const juiceStockAfter = (await pg.query<{ current_stock: string }>(
      `SELECT current_stock::text AS current_stock
       FROM warehouse_stock
       WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [f.a.tenantId, f.a1.warehouseId, juiceId],
    )).rows[0].current_stock
    expect(Number(juiceStockAfter)).toBeCloseTo(Number(juiceStockBefore) + 1, 3)

    const kitchenAfter = await snapshotKitchen(order.orderId)
    expect(kitchenAfter.batches).toEqual(kitchenBefore.batches)
    expect(kitchenAfter.portions).toEqual(kitchenBefore.portions)
    expect(kitchenAfter.allocations).toEqual(kitchenBefore.allocations)
    expect(kitchenAfter.voids).toEqual([])

    // Over-refunding via an uncollected card tender violates tender limits.
    const overTenderRes = await pay({
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      isReturn: true,
      returnAgainst: sale.id,
      refundMethod: 'card',
      refundAmount: '2.500',
      refundTenders: [{ method: 'card', amount: '2.500' }],
      subtotal: '-2.500',
      total: '-2.500',
      cartItems: [{
        itemId: burgerId,
        name: burgerSaleLine.item_name,
        originalSaleItemId: burgerSaleLine.id,
        unitPrice: '2.500',
        quantity: -1,
      }],
    })
    expect(overTenderRes.status).toBe(400)
    expect(await pg.query('SELECT id FROM sales WHERE tenant_id = $1 AND return_against = $2', [f.a.tenantId, sale.id]))
      .toHaveProperty('rows', [{ id: returned.id }])
  })

  it('AC-077 preserves served and dismissed portions without resending or resurrecting work across invoice void and re-collection', async () => {
    const order = await seedMixedOrder({ orderType: 'dine_in', status: 'open', onlyBurger: true })

    // Batch 1: send Burger to Grill, then prepare and mark served.
    const sendRes = await sendOrder(
      request('restaurant-orders/' + order.orderId + '/send', 'POST', { expectedUpdatedAt: order.updatedAt }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(sendRes.status).toBe(200)
    const sent = await sendRes.json() as { order: { updatedAt: string }; batch: { id: string } }
    const batch1Id = sent.batch.id

    const readyRes = await updateKitchenOrder(
      request('kitchen-orders/' + batch1Id, 'PUT', { action: 'all_ready', stationId: stations.grill }),
      { params: Promise.resolve({ id: batch1Id }) },
    )
    expect(readyRes.status).toBe(200)

    const servedRes = await updateKitchenOrder(
      request('kitchen-orders/' + batch1Id, 'PUT', { action: 'mark_served', stationId: stations.grill }),
      { params: Promise.resolve({ id: batch1Id }) },
    )
    expect(servedRes.status).toBe(200)

    // Add Juice (unsent), then settle KWD 6.250 so Batch 2 (Drinks) is created automatically.
    const addRes = await addOrderItem(
      request('restaurant-orders/' + order.orderId + '/items', 'POST', {
        expectedUpdatedAt: sent.order.updatedAt,
        itemId: juiceId,
        quantity: 1,
        unitPrice: '1.250',
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(addRes.status).toBe(200)
    const added = await addRes.json() as {
      updatedAt: string
      items: Array<{ id: string; itemId: string }>
    }
    const juiceLineId = added.items.find((item) => item.itemId === juiceId)!.id

    const firstSaleRes = await pay(
      fullSaleBody({ ...order, juiceLineId }, added.updatedAt),
    )
    expect(firstSaleRes.status).toBe(200)
    const firstSale = await firstSaleRes.json() as { id: string; restaurantOrderUpdatedAt?: string }

    const linkedCompleteRes = await PUT(
      request('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'completed',
        skipSaleCreation: true,
        saleId: firstSale.id,
        expectedUpdatedAt: firstSale.restaurantOrderUpdatedAt ?? await orderVersion(order.orderId),
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(linkedCompleteRes.status).toBe(200)

    const batchesAfterSettle = await pg.query<{ id: string; batch_no: number }>(
      `SELECT id, batch_no::int AS batch_no
       FROM kitchen_orders
       WHERE tenant_id = $1 AND restaurant_order_id = $2
       ORDER BY batch_no`,
      [f.a.tenantId, order.orderId],
    )
    expect(batchesAfterSettle.rows).toHaveLength(2)
    const batch2Id = batchesAfterSettle.rows[1].id

    // Dismiss automatic Batch 2 Drinks portion via bump on the paid routed ticket.
    const dismissRes = await updateKitchenOrder(
      request('kitchen-orders/' + batch2Id, 'PUT', { action: 'bump', stationId: stations.drinks }),
      { params: Promise.resolve({ id: batch2Id }) },
    )
    expect(dismissRes.status).toBe(200)

    const portionsBeforeVoid = await pg.query<{
      id: string
      kitchen_order_id: string
      station_id: string
      left_screen_at: Date | null
      departure_reason: string | null
    }>(
      `SELECT id, kitchen_order_id, station_id, left_screen_at, departure_reason
       FROM kitchen_station_portions
       WHERE tenant_id = $1 AND restaurant_order_id = $2
       ORDER BY kitchen_order_id, station_id`,
      [f.a.tenantId, order.orderId],
    )
    expect(portionsBeforeVoid.rows).toHaveLength(2)
    const grillPortionBefore = portionsBeforeVoid.rows.find((row) => row.kitchen_order_id === batch1Id)!
    const drinksPortionBefore = portionsBeforeVoid.rows.find((row) => row.kitchen_order_id === batch2Id)!
    expect(grillPortionBefore.left_screen_at).not.toBeNull()
    expect(grillPortionBefore.departure_reason).toBe('served')
    expect(drinksPortionBefore.left_screen_at).not.toBeNull()
    expect(drinksPortionBefore.departure_reason).toBe('dismissed')

    const expectedDeparture = new Map(
      portionsBeforeVoid.rows.map((row) => [
        row.id,
        {
          leftScreenAtMs: row.left_screen_at ? row.left_screen_at.getTime() : null,
          departureReason: row.departure_reason,
        },
      ]),
    )
    const kitchenBeforeVoid = await snapshotKitchen(order.orderId)

    // Void the invoice: order reopens to 'closed', sale_id becomes NULL, kitchen rows stay untouched.
    const voidRes = await voidSale(
      request('sales/' + firstSale.id, 'PUT', { voidReason: 'Re-collect after void' }),
      { params: Promise.resolve({ id: firstSale.id }) },
    )
    expect(voidRes.status).toBe(200)

    const kitchenAfterVoid = await snapshotKitchen(order.orderId)
    expect(kitchenAfterVoid.order).toMatchObject({ status: 'closed', sale_id: null })
    expect(kitchenAfterVoid.batches).toEqual(kitchenBeforeVoid.batches)
    expect(kitchenAfterVoid.portions).toEqual(kitchenBeforeVoid.portions)
    expect(kitchenAfterVoid.allocations).toEqual(kitchenBeforeVoid.allocations)

    // Re-collect the restored KWD 6.250 obligation: no resend and no resurrection.
    const reopenedVersion = await orderVersion(order.orderId)
    const recollectRes = await pay(
      fullSaleBody({ ...order, juiceLineId }, reopenedVersion),
    )
    expect(recollectRes.status).toBe(200)
    const recollected = await recollectRes.json() as { id: string }
    expect(recollected.id).not.toBe(firstSale.id)

    const kitchenAfterRecollect = await snapshotKitchen(order.orderId)
    expect(kitchenAfterRecollect.batches).toHaveLength(2)
    expect(kitchenAfterRecollect.portions).toHaveLength(2)
    expect(kitchenAfterRecollect.batches).toEqual(kitchenBeforeVoid.batches)
    expect(kitchenAfterRecollect.allocations).toEqual(kitchenBeforeVoid.allocations)

    const portionsAfterRecollect = await pg.query<{
      id: string
      left_screen_at: Date | null
      departure_reason: string | null
    }>(
      `SELECT id, left_screen_at, departure_reason
       FROM kitchen_station_portions
       WHERE tenant_id = $1 AND restaurant_order_id = $2`,
      [f.a.tenantId, order.orderId],
    )
    for (const portion of portionsAfterRecollect.rows) {
      expect(expectedDeparture.get(portion.id)).toEqual({
        leftScreenAtMs: portion.left_screen_at ? portion.left_screen_at.getTime() : null,
        departureReason: portion.departure_reason,
      })
    }

    const activeBoardRes = await listKitchenOrders(
      new NextRequest('http://localhost/api/kitchen-orders?activeOnly=true&branchId=' + f.a1.branchId),
    )
    expect(activeBoardRes.status).toBe(200)
    const activeBoard = await activeBoardRes.json() as Array<{ restaurantOrderId: string }>
    expect(activeBoard.filter((ticket) => ticket.restaurantOrderId === order.orderId)).toEqual([])
  })

  it('AC-078 replaces a voided split delivery part while leaving routed kitchen allocations and splitAutomaticBatchId untouched', async () => {
    const order = await seedMixedOrder({ orderType: 'delivery', status: 'open', deliveryFee: '0.750' })
    const params = Promise.resolve({ id: order.orderId })
    const draft = { expectedUpdatedAt: order.updatedAt, mode: 'equal', partCount: 2 }

    const previewRes = await splitOrder(
      request('restaurant-orders/' + order.orderId + '/split', 'POST', { ...draft, action: 'preview' }),
      { params },
    )
    expect(previewRes.status).toBe(200)
    const preview = await previewRes.json() as { previewDigest: string }

    const confirmRes = await splitOrder(
      request('restaurant-orders/' + order.orderId + '/split', 'POST', {
        ...draft,
        action: 'confirm',
        previewDigest: preview.previewDigest,
      }),
      { params },
    )
    expect(confirmRes.status).toBe(200)
    const confirmed = await confirmRes.json() as {
      updatedAt: string
      split: {
        allocationDigest: string
        parts: Array<{
          id: string
          partNo: number
          subtotal: string
          total: string
          deliveryFee: string
          lines: Array<{
            id: string
            restaurantOrderItemId: string
            grossAmount: string
            quantityNumerator: string
            quantityDenominator: string
          }>
        }>
      }
    }

    const [part1, part2] = confirmed.split.parts
    expect([part1.total, part1.deliveryFee]).toEqual(['3.500', '0.375'])
    expect([part2.total, part2.deliveryFee]).toEqual(['3.500', '0.375'])

    function buildPartPayload(
      part: {
        id: string
        subtotal: string
        total: string
        lines: Array<{
          id: string
          restaurantOrderItemId: string
          grossAmount: string
          quantityNumerator: string
          quantityDenominator: string
        }>
      },
      expectedUpdatedAt: string,
      allocationDigest: string,
    ) {
      return {
        restaurantOrderId: order.orderId,
        restaurantBillPartId: part.id,
        expectedUpdatedAt,
        allocationDigest,
        orderType: 'delivery',
        warehouseId: f.a1.warehouseId,
        posOpeningEntryId: f.openings[0].id,
        paymentMethod: 'cash',
        subtotal: part.subtotal,
        total: part.total,
        amountPaid: part.total,
        cartItems: part.lines.map((line) => ({
          restaurantOrderItemId: line.restaurantOrderItemId,
          restaurantBillPartLineId: line.id,
          itemId: line.restaurantOrderItemId === order.burgerLineId ? burgerId : juiceId,
          name: line.restaurantOrderItemId === order.burgerLineId ? 'Return Burger' : 'Return Juice',
          unitPrice: line.restaurantOrderItemId === order.burgerLineId ? '2.500' : '1.250',
          total: line.grossAmount,
          quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
        })),
      }
    }

    const part1Res = await pay(buildPartPayload(part1, confirmed.updatedAt, confirmed.split.allocationDigest))
    expect(part1Res.status).toBe(200)
    const part1Sale = await part1Res.json() as { id: string; updatedAt: string; automaticBatchId?: string }
    expect(part1Sale.automaticBatchId).toBeTruthy()

    const part2Res = await pay(buildPartPayload(part2, part1Sale.updatedAt, confirmed.split.allocationDigest))
    expect(part2Res.status).toBe(200)

    const beforeVoid = await snapshotKitchen(order.orderId)
    expect(beforeVoid.order).toMatchObject({
      status: 'completed',
      split_automatic_batch_id: part1Sale.automaticBatchId,
    })
    expect(beforeVoid.batches).toHaveLength(1)
    expect(beforeVoid.portions).toHaveLength(2)

    // Void Part 1 delivery invoice -> creates replacement Part 3 ('remaining').
    const voidRes = await voidSale(
      request('sales/' + part1Sale.id, 'PUT', { voidReason: 'Delivery split payment voided' }),
      { params: Promise.resolve({ id: part1Sale.id }) },
    )
    expect(voidRes.status).toBe(200)

    const afterVoid = await snapshotKitchen(order.orderId)
    expect(afterVoid.order?.status).toBe('closed')
    expect(afterVoid.order?.split_automatic_batch_id).toBe(part1Sale.automaticBatchId)
    expect(afterVoid.order?.split_allocation_digest).not.toBe(beforeVoid.order?.split_allocation_digest)
    expect(afterVoid.batches).toEqual(beforeVoid.batches)
    expect(afterVoid.portions).toEqual(beforeVoid.portions)
    expect(afterVoid.allocations).toEqual(beforeVoid.allocations)

    const partRows = await pg.query<{
      id: string
      part_no: number
      mode: string
      subtotal: string
      total: string
      delivery_fee: string
    }>(
      `SELECT id, part_no::int AS part_no, mode, subtotal::text AS subtotal,
              total::text AS total, delivery_fee::text AS delivery_fee
       FROM restaurant_bill_parts
       WHERE tenant_id = $1 AND order_id = $2
       ORDER BY part_no`,
      [f.a.tenantId, order.orderId],
    )
    expect(partRows.rows).toHaveLength(3)
    const part3 = partRows.rows[2]
    expect(part3).toMatchObject({
      mode: 'remaining',
      total: '3.500',
      delivery_fee: '0.375',
    })

    const part3Lines = await pg.query<{
      id: string
      restaurant_order_item_id: string
      gross_amount: string
      quantity_numerator: string
      quantity_denominator: string
    }>(
      `SELECT id, restaurant_order_item_id, gross_amount::text AS gross_amount,
              quantity_numerator::text AS quantity_numerator, quantity_denominator::text AS quantity_denominator
       FROM restaurant_bill_part_lines
       WHERE tenant_id = $1 AND part_id = $2
       ORDER BY id`,
      [f.a.tenantId, part3.id],
    )

    const part3Res = await pay(
      buildPartPayload(
        {
          id: part3.id,
          subtotal: part3.subtotal,
          total: part3.total,
          lines: part3Lines.rows.map((line) => ({
            id: line.id,
            restaurantOrderItemId: line.restaurant_order_item_id,
            grossAmount: line.gross_amount,
            quantityNumerator: line.quantity_numerator,
            quantityDenominator: line.quantity_denominator,
          })),
        },
        await orderVersion(order.orderId),
        String(afterVoid.order?.split_allocation_digest),
      ),
    )
    expect(part3Res.status).toBe(200)

    const afterReplacement = await snapshotKitchen(order.orderId)
    expect(afterReplacement.order?.status).toBe('completed')
    expect(afterReplacement.order?.split_automatic_batch_id).toBe(part1Sale.automaticBatchId)

    const stripUpdatedAt = (rows: Array<Record<string, unknown>>) => rows.map((row) => {
      const copy = { ...row }
      delete copy.updated_at
      return copy
    })
    const epochMs = (value: unknown) => new Date(value as string | Date).getTime()

    expect(stripUpdatedAt(afterReplacement.batches)).toEqual(stripUpdatedAt(beforeVoid.batches))
    expect(stripUpdatedAt(afterReplacement.portions)).toEqual(stripUpdatedAt(beforeVoid.portions))
    expect(afterReplacement.allocations).toEqual(beforeVoid.allocations)

    expect(afterReplacement.batches).toHaveLength(beforeVoid.batches.length)
    for (let i = 0; i < afterReplacement.batches.length; i++) {
      expect(epochMs(afterReplacement.batches[i].updated_at))
        .toBeGreaterThan(epochMs(beforeVoid.batches[i].updated_at))
    }
    expect(afterReplacement.portions).toHaveLength(beforeVoid.portions.length)
    for (let i = 0; i < afterReplacement.portions.length; i++) {
      expect(epochMs(afterReplacement.portions[i].updated_at))
        .toBeGreaterThan(epochMs(beforeVoid.portions[i].updated_at))
    }

    const liveTotal = await pg.query<{ total: string; fee: string }>(
      `SELECT sum(total)::text AS total, sum(delivery_fee_charged)::text AS fee
       FROM sales
       WHERE tenant_id = $1 AND restaurant_order_id = $2 AND status <> 'void' AND is_return = false`,
      [f.a.tenantId, order.orderId],
    )
    expect(liveTotal.rows).toEqual([{ total: '7.000', fee: '0.750' }])
  })

  it('AC-079 denies a chef with kitchen-only permissions on sale creation, returns, and invoice voids', async () => {
    // Verify role permission table matches chef having kitchen-only access.
    expect(ROLE_PERMISSIONS.manageRestaurantOrders).toContain('chef')
    expect(ROLE_PERMISSIONS.createSales).not.toContain('chef')
    expect(ROLE_PERMISSIONS.processReturns).not.toContain('chef')
    expect(ROLE_PERMISSIONS.voidSales).not.toContain('chef')
    expect(ROLE_PERMISSIONS.manageSales).not.toContain('chef')

    const order = await seedMixedOrder()
    const saleRes = await pay(fullSaleBody(order, order.updatedAt))
    expect(saleRes.status).toBe(200)
    const sale = await saleRes.json() as { id: string }

    const saleItem = (await pg.query<{ id: string }>(
      `SELECT id FROM sale_items WHERE tenant_id = $1 AND sale_id = $2 AND item_id = $3 LIMIT 1`,
      [f.a.tenantId, sale.id, juiceId],
    )).rows[0]

    const beforeSales = await pg.query('SELECT id, status FROM sales WHERE tenant_id = $1 ORDER BY id', [f.a.tenantId])
    const beforeRefunds = await pg.query('SELECT id FROM refunds WHERE tenant_id = $1 ORDER BY id', [f.a.tenantId])
    const beforeKitchen = await snapshotKitchen(order.orderId)

    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: chefId,
        tenantId: f.a.tenantId,
        tenantSlug: 'kitchen-a',
        role: 'chef',
        mode: 'scoped',
        isOwner: false,
        businessType: 'restaurant',
      },
    })

    try {
      const createRes = await pay({
        warehouseId: f.a1.warehouseId,
        posOpeningEntryId: f.openings[0].id,
        cartItems: [{
          itemId: juiceId,
          name: 'Return Juice',
          quantity: 1,
          unitPrice: '1.250',
          total: '1.250',
        }],
        subtotal: '1.250',
        discount: '0.000',
        tax: '0.000',
        total: '1.250',
        payments: [{ method: 'cash', amount: '1.250' }],
      })
      expect(createRes.status).toBe(403)

      const returnRes = await pay({
        warehouseId: f.a1.warehouseId,
        posOpeningEntryId: f.openings[0].id,
        isReturn: true,
        returnAgainst: sale.id,
        refundMethod: 'cash',
        refundAmount: '1.250',
        subtotal: '-1.250',
        total: '-1.250',
        cartItems: [{
          itemId: juiceId,
          name: 'Return Juice',
          originalSaleItemId: saleItem.id,
          unitPrice: '1.250',
          quantity: -1,
        }],
      })
      expect(returnRes.status).toBe(403)

      const voidRes = await voidSale(
        request('sales/' + sale.id, 'PUT', { voidReason: 'Chef should be forbidden' }),
        { params: Promise.resolve({ id: sale.id }) },
      )
      expect(voidRes.status).toBe(403)
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
    }

    expect(await pg.query('SELECT id, status FROM sales WHERE tenant_id = $1 ORDER BY id', [f.a.tenantId]))
      .toEqual(beforeSales)
    expect(await pg.query('SELECT id FROM refunds WHERE tenant_id = $1 ORDER BY id', [f.a.tenantId]))
      .toEqual(beforeRefunds)
    expect(await snapshotKitchen(order.orderId)).toEqual(beforeKitchen)
  })
})
