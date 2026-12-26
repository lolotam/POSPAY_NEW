/** @jest-environment node */
import { f, mockPublication, pg, pay, PUT, request } from '@/lib/db/test-support/kitchen-settlement'
import { POST as postSale } from '@/app/api/sales/route'
import { POST as splitOrder } from '@/app/api/restaurant-orders/[id]/split/route'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const DROP_PORTION_TRIGGER_SQL = `
  DROP TRIGGER IF EXISTS ks_settle_rb_fail_portion ON kitchen_station_portions;
  DROP FUNCTION IF EXISTS ks_settle_rb_fail_portion();
  DROP SEQUENCE IF EXISTS ks_settle_rb_attempt_seq;
`

function assertUuid(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new Error(`Expected UUID literal for trigger scope, got: ${value}`)
  }
  return value
}

async function installPortionInsertFailure(tenantId: string, branchId: string, orderId: string) {
  const safeTenant = assertUuid(tenantId)
  const safeBranch = assertUuid(branchId)
  const safeOrder = assertUuid(orderId)
  await pg.exec(DROP_PORTION_TRIGGER_SQL)
  await pg.exec(`
    CREATE SEQUENCE ks_settle_rb_attempt_seq;
    GRANT USAGE, SELECT ON SEQUENCE ks_settle_rb_attempt_seq TO app_user;
    CREATE FUNCTION ks_settle_rb_fail_portion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.tenant_id = '${safeTenant}'::uuid
        AND NEW.branch_id = '${safeBranch}'::uuid
        AND NEW.restaurant_order_id = '${safeOrder}'::uuid
      THEN
        PERFORM nextval('ks_settle_rb_attempt_seq');
        RAISE EXCEPTION 'injected kitchen station portion write failure';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER ks_settle_rb_fail_portion
      BEFORE INSERT ON kitchen_station_portions
      FOR EACH ROW EXECUTE FUNCTION ks_settle_rb_fail_portion();
  `)
}

async function readFailureAttempts(): Promise<number> {
  const result = await pg.query<{ last_value: string; is_called: boolean }>(
    'SELECT last_value::text AS last_value, is_called FROM ks_settle_rb_attempt_seq',
  )
  return result.rows[0]?.is_called ? Number(result.rows[0].last_value) : 0
}

async function snapshotAll(tenantId: string, orderId: string) {
  const [
    salesRows,
    saleItemRows,
    paymentRows,
    stockMovementRows,
    warehouseStockRows,
    loyaltyRows,
    glRows,
    kitchenOrderRows,
    portionRows,
    kitchenItemRows,
    restaurantOrderRows,
    idempotencyRows,
    counterRows,
  ] = await Promise.all([
    pg.query<Record<string, unknown>>(
      'SELECT * FROM sales WHERE tenant_id = $1 ORDER BY id',
      [tenantId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM sale_items WHERE tenant_id = $1 ORDER BY id',
      [tenantId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM payments WHERE tenant_id = $1 ORDER BY id',
      [tenantId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM stock_movements WHERE tenant_id = $1 ORDER BY id',
      [tenantId],
    ),
    pg.query<{
      item_id: string
      warehouse_id: string
      current_stock: string
      reserved_stock: string
    }>(
      'SELECT item_id, warehouse_id, current_stock::text AS current_stock, reserved_stock::text AS reserved_stock FROM warehouse_stock WHERE tenant_id = $1 ORDER BY warehouse_id, item_id',
      [tenantId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM loyalty_transactions WHERE tenant_id = $1 ORDER BY id',
      [tenantId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM gl_entries WHERE tenant_id = $1 ORDER BY id',
      [tenantId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM kitchen_orders WHERE tenant_id = $1 AND restaurant_order_id = $2 ORDER BY id',
      [tenantId, orderId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT * FROM kitchen_station_portions WHERE tenant_id = $1 AND restaurant_order_id = $2 ORDER BY id',
      [tenantId, orderId],
    ),
    pg.query<Record<string, unknown>>(
      `SELECT koi.*
       FROM kitchen_order_items koi
       JOIN kitchen_orders ko
         ON ko.tenant_id = koi.tenant_id AND ko.id = koi.kitchen_order_id
       WHERE koi.tenant_id = $1 AND ko.restaurant_order_id = $2
       ORDER BY koi.id`,
      [tenantId, orderId],
    ),
    pg.query<{
      id: string
      status: string
      sale_id: string | null
      split_automatic_batch_id: string | null
      split_allocation_digest: string | null
      subtotal: string
      total: string
      updated_at: string
    }>(
      `SELECT id, status, sale_id, split_automatic_batch_id, split_allocation_digest,
              subtotal::text AS subtotal, total::text AS total, updated_at::text AS updated_at
       FROM restaurant_orders
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, orderId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT tenant_id, scope, key, status, response_status, resource_id FROM idempotency_keys WHERE tenant_id = $1 ORDER BY scope, key',
      [tenantId],
    ),
    pg.query<Record<string, unknown>>(
      'SELECT series, last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 ORDER BY series',
      [tenantId],
    ),
  ])

  return {
    sales: salesRows.rows,
    sale_items: saleItemRows.rows,
    payments: paymentRows.rows,
    stock_movements: stockMovementRows.rows,
    warehouse_stock: warehouseStockRows.rows,
    loyalty_transactions: loyaltyRows.rows,
    gl_entries: glRows.rows,
    kitchen_orders: kitchenOrderRows.rows,
    kitchen_station_portions: portionRows.rows,
    kitchen_order_items: kitchenItemRows.rows,
    restaurant_orders: restaurantOrderRows.rows,
    idempotency_keys: idempotencyRows.rows,
    document_counters: counterRows.rows,
  }
}

function keyedRequest(path: string, method: string, body: object, key: string) {
  const req = request(path, method, body)
  req.headers.set('Idempotency-Key', key)
  return req
}

describe('kitchen stations settlement rollback (T078 / AC-075 / FR-075)', () => {
  let stations: Awaited<ReturnType<typeof seedStationBranch>>
  let burgerId: string
  let juiceId: string
  let loyaltyCustomerId: string

  beforeAll(async () => {
    stations = await seedStationBranch(pg, f.a1)
    await ledger({ pg, a: f.a }, true, 'KWD')

    const [loyaltyProgram] = (await pg.query<{ id: string }>(
      `INSERT INTO loyalty_programs (tenant_id, name, min_redemption_points, conversion_factor, status)
       VALUES ($1, 'Settlement Rewards', 100, '0.0100', 'active')
       RETURNING id`,
      [f.a.tenantId],
    )).rows
    expect(loyaltyProgram.id).toBeTruthy()
    await pg.query(
      `INSERT INTO loyalty_tiers (tenant_id, tier, name, min_points, earn_rate, redeem_rate, is_active)
       VALUES ($1, 'bronze', 'Bronze', 0, '1', '1.00', true)`,
      [f.a.tenantId],
    )
    loyaltyCustomerId = crypto.randomUUID()
    await pg.query(
      `INSERT INTO customers (id, tenant_id, name, loyalty_points, loyalty_tier)
       VALUES ($1, $2, 'Rollback Guest', 100, 'bronze')`,
      [loyaltyCustomerId, f.a.tenantId],
    )

    burgerId = crypto.randomUUID()
    juiceId = crypto.randomUUID()
    await pg.query(
      `INSERT INTO items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
       VALUES
         ($1, $3, 'Station Burger', 'KS78-B', NULL, '2.500', '0.600', true),
         ($2, $3, 'Station Juice', 'KS78-J', $4, '1.250', '0.250', true)`,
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
         ($1, $2, $3, '20.000', '0.000'),
         ($1, $2, $4, '20.000', '0.000')`,
      [f.a.tenantId, f.a1.warehouseId, burgerId, juiceId],
    )
  })

  afterEach(async () => {
    await pg.exec(DROP_PORTION_TRIGGER_SQL)
  })

  async function seedRoutedOrder(options: {
    orderType?: 'takeaway' | 'dine_in'
    status?: 'open' | 'closed'
    withCustomer?: boolean
  } = {}) {
    const orderType = options.orderType ?? 'takeaway'
    const status = options.status ?? 'closed'
    const orderId = crypto.randomUUID()
    const burgerLineId = crypto.randomUUID()
    const juiceLineId = crypto.randomUUID()
    const tableId = orderType === 'dine_in' ? crypto.randomUUID() : null

    if (tableId) {
      await pg.query(
        `INSERT INTO restaurant_tables (id, tenant_id, name, status, current_order_id)
         VALUES ($1, $2, $3, 'occupied', NULL)`,
        [tableId, f.a.tenantId, 'T78-' + orderId.slice(0, 8)],
      )
    }

    const inserted = await pg.query<{ updated_at: string }>(
      `INSERT INTO restaurant_orders
         (id, tenant_id, branch_id, table_id, customer_id, order_no, order_type, status, subtotal, total, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '6.250', '6.250', $9)
       RETURNING to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at`,
      [
        orderId,
        f.a.tenantId,
        f.a1.branchId,
        tableId,
        options.withCustomer ? loyaltyCustomerId : null,
        'RO78-' + orderId.slice(0, 8),
        orderType,
        status,
        f.cashier,
      ],
    )
    if (tableId) {
      await pg.query(
        'UPDATE restaurant_tables SET current_order_id = $1 WHERE tenant_id = $2 AND id = $3',
        [orderId, f.a.tenantId, tableId],
      )
    }

    await pg.query(
      `INSERT INTO restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES
         ($1, $3, $4, $5, 'Station Burger', 2, '2.500'),
         ($2, $3, $4, $6, 'Station Juice', 1, '1.250')`,
      [burgerLineId, juiceLineId, f.a.tenantId, orderId, burgerId, juiceId],
    )

    return {
      orderId,
      tableId,
      orderType,
      updatedAt: inserted.rows[0].updated_at,
      burgerLineId,
      juiceLineId,
    }
  }

  function ordinarySaleBody(order: Awaited<ReturnType<typeof seedRoutedOrder>>, includeCustomer = false) {
    return {
      restaurantOrderId: order.orderId,
      orderType: order.orderType,
      expectedUpdatedAt: order.updatedAt,
      ...(includeCustomer ? { customerId: loyaltyCustomerId } : {}),
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      cartItems: [
        {
          restaurantOrderItemId: order.burgerLineId,
          itemId: burgerId,
          name: 'Station Burger',
          quantity: 2,
          unitPrice: '2.500',
          total: '5.000',
          modifiers: [],
          discount: '0.000',
          taxAmount: '0.000',
        },
        {
          restaurantOrderItemId: order.juiceLineId,
          itemId: juiceId,
          name: 'Station Juice',
          quantity: 1,
          unitPrice: '1.250',
          total: '1.250',
          modifiers: [],
          discount: '0.000',
          taxAmount: '0.000',
        },
      ],
      subtotal: '6.250',
      discount: '0.000',
      tax: '0.000',
      tipAmount: '0.000',
      total: '6.250',
      payments: [{ method: 'cash', amount: '6.250' }],
    }
  }

  it('rolls back all financial, stock, loyalty, GL, idempotency and kitchen writes on ordinary KWD 6.250 destination failure, then commits on same-key retry', async () => {
    const order = await seedRoutedOrder({ withCustomer: true })
    const key = crypto.randomUUID()
    const before = await snapshotAll(f.a.tenantId, order.orderId)
    mockPublication.mockClear()

    await installPortionInsertFailure(f.a.tenantId, f.a1.branchId, order.orderId)
    const failedRes = await postSale(keyedRequest('sales', 'POST', ordinarySaleBody(order, true), key))
    expect(failedRes.status).toBeGreaterThanOrEqual(400)
    expect(await readFailureAttempts()).toBeGreaterThanOrEqual(1)
    expect(await snapshotAll(f.a.tenantId, order.orderId)).toEqual(before)
    expect(mockPublication).not.toHaveBeenCalled()

    await pg.exec(DROP_PORTION_TRIGGER_SQL)
    const retryRes = await postSale(keyedRequest('sales', 'POST', ordinarySaleBody(order, true), key))
    expect(retryRes.status).toBe(200)
    const saleBody = await retryRes.json() as { id: string }

    const after = await snapshotAll(f.a.tenantId, order.orderId)
    expect(after.sales.length).toBe(before.sales.length + 1)
    expect(after.sale_items.length).toBe(before.sale_items.length + 2)
    expect(after.payments.length).toBe(before.payments.length + 1)
    expect(after.stock_movements.length).toBeGreaterThan(before.stock_movements.length)
    expect(after.gl_entries.length).toBeGreaterThan(before.gl_entries.length)
    expect(after.kitchen_orders).toHaveLength(1)
    expect(after.kitchen_orders[0]).toMatchObject({
      restaurant_order_id: order.orderId,
      routing_version: 1,
    })
    expect(after.kitchen_station_portions).toHaveLength(2)
    expect(after.kitchen_station_portions.map((row) => row.station_id).sort())
      .toEqual([stations.grill, stations.drinks].sort())
    expect(after.kitchen_order_items).toHaveLength(2)
    expect(after.restaurant_orders[0]).toMatchObject({
      id: order.orderId,
      sale_id: saleBody.id,
    })

    const burgerStock = after.warehouse_stock.find((row) => row.item_id === burgerId)
    const juiceStock = after.warehouse_stock.find((row) => row.item_id === juiceId)
    const burgerBefore = before.warehouse_stock.find((row) => row.item_id === burgerId)
    const juiceBefore = before.warehouse_stock.find((row) => row.item_id === juiceId)
    expect(Number(burgerStock?.current_stock)).toBeCloseTo(Number(burgerBefore?.current_stock) - 2, 3)
    expect(Number(juiceStock?.current_stock)).toBeCloseTo(Number(juiceBefore?.current_stock) - 1, 3)
  })

  it('refuses ordinary settlement with 409 KITCHEN_ROUTING_FAILED and rolls back completely when a local item references an out-of-tenant category', async () => {
    const order = await seedRoutedOrder()
    const foreignCategoryId = crypto.randomUUID()
    const foreignCategoryName = 'Tenant B Private Category'
    await pg.query(
      `INSERT INTO categories (id, tenant_id, name, is_active)
       VALUES ($1, $2, $3, true)`,
      [foreignCategoryId, f.b.tenantId, foreignCategoryName],
    )

    // Plain single-column items_category_id_categories_id_fk from 0000 allows
    // a Tenant A item to carry a Tenant B category_id; validateTaxReferences
    // accepts the local item and settleKitchen -> loadRoutingContext rejects it.
    const localItemId = crypto.randomUUID()
    const localSku = 'A-FOREIGN-CAT-' + localItemId.slice(0, 8)
    await pg.query(
      `INSERT INTO items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
       VALUES ($1, $2, 'Legacy Cat Ref Item', $3, $4, '1.500', '0.300', false)`,
      [localItemId, f.a.tenantId, localSku, foreignCategoryId],
    )

    const legacyLineId = crypto.randomUUID()
    await pg.query(
      `INSERT INTO restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, $4, 'Legacy Ref', 1, '1.500')`,
      [legacyLineId, f.a.tenantId, order.orderId, localItemId],
    )
    const bumped = await pg.query<{ updated_at: string }>(
      `UPDATE restaurant_orders
       SET subtotal = '7.750', total = '7.750'
       WHERE tenant_id = $1 AND id = $2
       RETURNING to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at`,
      [f.a.tenantId, order.orderId],
    )
    const updatedOrder = { ...order, updatedAt: bumped.rows[0].updated_at }
    const body = {
      ...ordinarySaleBody(updatedOrder),
      cartItems: [
        ...ordinarySaleBody(updatedOrder).cartItems,
        {
          restaurantOrderItemId: legacyLineId,
          itemId: localItemId,
          name: 'Legacy Ref',
          quantity: 1,
          unitPrice: '1.500',
          total: '1.500',
          modifiers: [],
          discount: '0.000',
          taxAmount: '0.000',
        },
      ],
      subtotal: '7.750',
      total: '7.750',
      payments: [{ method: 'cash', amount: '7.750' }],
    }

    const before = await snapshotAll(f.a.tenantId, order.orderId)
    mockPublication.mockClear()

    const res = await pay(body)
    expect(res.status).toBe(409)
    const payload = await res.json() as Record<string, unknown>
    expect(payload).toMatchObject({ code: 'KITCHEN_ROUTING_FAILED' })
    const serialized = JSON.stringify(payload)
    expect(serialized).not.toContain(f.b.tenantId)
    expect(serialized).not.toContain(foreignCategoryId)
    expect(serialized).not.toContain(foreignCategoryName)

    expect(await snapshotAll(f.a.tenantId, order.orderId)).toEqual(before)
    expect(mockPublication).not.toHaveBeenCalled()
  })

  it('rolls back split first-part checkout on destination write failure and commits cleanly after dropping the trigger', async () => {
    const order = await seedRoutedOrder({ orderType: 'dine_in', status: 'open' })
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
          subtotal: string
          total: string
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

    const firstPart = confirmed.split.parts[0]
    const partBody = {
      restaurantOrderId: order.orderId,
      restaurantBillPartId: firstPart.id,
      expectedUpdatedAt: confirmed.updatedAt,
      allocationDigest: confirmed.split.allocationDigest,
      orderType: 'dine_in',
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      paymentMethod: 'cash',
      subtotal: firstPart.subtotal,
      total: firstPart.total,
      amountPaid: firstPart.total,
      cartItems: firstPart.lines.map((line) => ({
        restaurantOrderItemId: line.restaurantOrderItemId,
        restaurantBillPartLineId: line.id,
        itemId: line.restaurantOrderItemId === order.burgerLineId ? burgerId : juiceId,
        name: line.restaurantOrderItemId === order.burgerLineId ? 'Station Burger' : 'Station Juice',
        unitPrice: line.restaurantOrderItemId === order.burgerLineId ? '2.500' : '1.250',
        total: line.grossAmount,
        quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
      })),
    }

    const key = crypto.randomUUID()
    const before = await snapshotAll(f.a.tenantId, order.orderId)
    mockPublication.mockClear()

    await installPortionInsertFailure(f.a.tenantId, f.a1.branchId, order.orderId)
    const failedRes = await postSale(keyedRequest('sales', 'POST', partBody, key))
    expect(failedRes.status).toBeGreaterThanOrEqual(400)
    expect(await readFailureAttempts()).toBeGreaterThanOrEqual(1)
    expect(await snapshotAll(f.a.tenantId, order.orderId)).toEqual(before)
    expect(mockPublication).not.toHaveBeenCalled()

    await pg.exec(DROP_PORTION_TRIGGER_SQL)
    const retryRes = await postSale(keyedRequest('sales', 'POST', partBody, key))
    expect(retryRes.status).toBe(200)
    const issued = await retryRes.json() as { id: string; automaticBatchId?: string }

    const after = await snapshotAll(f.a.tenantId, order.orderId)
    expect(after.sales.length).toBe(before.sales.length + 1)
    expect(after.kitchen_orders).toHaveLength(1)
    expect(after.kitchen_orders[0]).toMatchObject({
      id: issued.automaticBatchId,
      restaurant_order_id: order.orderId,
      routing_version: 1,
    })
    expect(after.kitchen_station_portions).toHaveLength(2)
    expect(after.restaurant_orders[0]).toMatchObject({
      id: order.orderId,
      split_automatic_batch_id: issued.automaticBatchId,
      status: 'closed',
    })
  })

  it('rolls back Orders completion (PUT /api/restaurant-orders/[id]) on destination write failure and commits cleanly after dropping the trigger', async () => {
    const order = await seedRoutedOrder({ status: 'closed', withCustomer: true })
    const key = crypto.randomUUID()
    const before = await snapshotAll(f.a.tenantId, order.orderId)
    mockPublication.mockClear()

    await installPortionInsertFailure(f.a.tenantId, f.a1.branchId, order.orderId)
    const failedRes = await PUT(
      keyedRequest(
        'restaurant-orders/' + order.orderId,
        'PUT',
        {
          status: 'completed',
          expectedUpdatedAt: order.updatedAt,
          payments: [{ method: 'cash', amount: '6.250' }],
        },
        key,
      ),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(failedRes.status).toBeGreaterThanOrEqual(400)
    expect(await readFailureAttempts()).toBeGreaterThanOrEqual(1)
    expect(await snapshotAll(f.a.tenantId, order.orderId)).toEqual(before)
    expect(mockPublication).not.toHaveBeenCalled()

    await pg.exec(DROP_PORTION_TRIGGER_SQL)
    const retryRes = await PUT(
      keyedRequest(
        'restaurant-orders/' + order.orderId,
        'PUT',
        {
          status: 'completed',
          expectedUpdatedAt: order.updatedAt,
          payments: [{ method: 'cash', amount: '6.250' }],
        },
        key,
      ),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(retryRes.status).toBe(200)

    const after = await snapshotAll(f.a.tenantId, order.orderId)
    expect(after.sales.length).toBe(before.sales.length + 1)
    expect(after.kitchen_orders).toHaveLength(1)
    expect(after.kitchen_orders[0]).toMatchObject({
      restaurant_order_id: order.orderId,
      routing_version: 1,
    })
    expect(after.kitchen_station_portions).toHaveLength(2)
    expect(after.restaurant_orders[0]).toMatchObject({
      id: order.orderId,
      status: 'completed',
    })
    expect(after.restaurant_orders[0]?.sale_id).toBeTruthy()
  })
})
