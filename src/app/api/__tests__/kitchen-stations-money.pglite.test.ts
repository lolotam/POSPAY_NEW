/** @jest-environment node */
import { f, pay, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { seedRestaurantFixture, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as sendOrder } from '../restaurant-orders/[id]/send/route'
import { GET as getOrder, PUT as updateOrder } from '../restaurant-orders/[id]/route'
import { PUT as updateKitchenItem } from '../kitchen-orders/[id]/items/[itemId]/route'
import { GET as getShift } from '../pos-opening-entries/[id]/route'

type Fixture = Awaited<ReturnType<typeof seedRestaurantFixture>>
type Branch = Fixture['a1']

interface OrderLineResponse {
  id: string
  itemId: string | null
  itemName: string
  quantity: number
  unitPrice: string
  notes: string | null
  modifiers: Array<{ id: string; name: string; price?: string }> | null
}

interface OrderResponse {
  id: string
  branchId: string
  orderNo: string
  orderType: 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'
  status: string
  subtotal: string
  discountAmount: string
  taxAmount: string
  tipAmount: string
  total: string
  deliveryFee: string | null
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceAmount: string | null
  updatedAt: string
  items: OrderLineResponse[]
}

interface KitchenBatchRow {
  id: string
  batch_no: number | null
  routing_version: number
  status: string
  left_screen_at: Date | null
}

interface KitchenPortionRow {
  id: string
  kitchen_order_id: string
  station_id: string
  station_name: string
  left_screen_at: Date | null
  departure_reason: string | null
}

interface KitchenAllocationRow {
  id: string
  kitchen_order_id: string
  restaurant_order_item_id: string
  station_portion_id: string | null
  submitted_quantity: number | null
  status: string
}

interface GlComparisonRow {
  voucher_type: string
  account_number: string
  debit: string
  credit: string
  line_kind: string | null
  party_type: string | null
}

interface SaleItemComparisonRow {
  item_key: string
  line_kind: string | null
  quantity: string
  unit_price: string
  discount: string
  tax_amount: string
  total: string
  service_eligible_base: string | null
}

interface StockMovementComparisonRow {
  item_key: string
  reference_type: string
  movement_type: string
  quantity: string
}

interface WarehouseStockComparisonRow {
  item_key: string
  current_stock: string
}

function defaultSession(userId: string, tenantId: string, tenantSlug: string) {
  return {
    user: {
      id: userId,
      tenantId,
      tenantSlug,
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  }
}

async function withSession<T>(
  userId: string,
  tenantId: string,
  tenantSlug: string,
  run: () => Promise<T>,
): Promise<T> {
  const previous = defaultSession(f.cashier, f.a.tenantId, 'kitchen-a')
  jest.mocked(authWithCompany).mockResolvedValue(
    defaultSession(userId, tenantId, tenantSlug) as unknown as Awaited<ReturnType<typeof authWithCompany>>,
  )
  try {
    return await run()
  } finally {
    jest.mocked(authWithCompany).mockResolvedValue(
      previous as unknown as Awaited<ReturnType<typeof authWithCompany>>,
    )
  }
}

async function seedItem(
  tenantId: string,
  input: {
    name: string
    sku: string
    sellingPrice: string
    costPrice?: string
    categoryId?: string | null
    trackStock?: boolean
    taxTemplateId?: string | null
  },
) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into items (
       id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, tax_template_id
     ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      tenantId,
      input.name,
      input.sku,
      input.categoryId ?? null,
      input.sellingPrice,
      input.costPrice ?? '0.500',
      input.trackStock ?? false,
      input.taxTemplateId ?? null,
    ],
  )
  return { id, name: input.name, sku: input.sku, sellingPrice: input.sellingPrice }
}

async function assignStation(
  tenantId: string,
  branchId: string,
  stationId: string,
  itemId: string,
) {
  await pg.query(
    `insert into kitchen_station_assignments (id, tenant_id, branch_id, station_id, item_id)
     values ($1, $2, $3, $4, $5)`,
    [crypto.randomUUID(), tenantId, branchId, stationId, itemId],
  )
}

async function seedTable(tenantId: string, name: string) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into restaurant_tables (id, tenant_id, name) values ($1, $2, $3)`,
    [id, tenantId, name],
  )
  return id
}

async function seedModifier(
  tenantId: string,
  itemId: string,
  name: string,
  price: string,
) {
  const groupId = crypto.randomUUID()
  const modifierId = crypto.randomUUID()
  await pg.query(
    `insert into modifier_groups (id, tenant_id, name, is_active) values ($1, $2, $3, true)`,
    [groupId, tenantId, `${name} Group`],
  )
  await pg.query(
    `insert into modifiers (id, tenant_id, group_id, name, price, is_active) values ($1, $2, $3, $4, $5, true)`,
    [modifierId, tenantId, groupId, name, price],
  )
  await pg.query(
    `insert into modifier_group_items (tenant_id, modifier_group_id, item_id) values ($1, $2, $3)`,
    [tenantId, groupId, itemId],
  )
  return { id: modifierId, name, price }
}

async function kitchenSnapshot(orderId: string) {
  const batches = await pg.query<KitchenBatchRow>(
    `select id, batch_no, routing_version, status, left_screen_at
     from kitchen_orders where restaurant_order_id = $1 order by batch_no nulls last, id`,
    [orderId],
  )
  const portions = await pg.query<KitchenPortionRow>(
    `select id, kitchen_order_id, station_id, station_name, left_screen_at, departure_reason
     from kitchen_station_portions where restaurant_order_id = $1 order by station_name, id`,
    [orderId],
  )
  const allocations = await pg.query<KitchenAllocationRow>(
    `select koi.id, koi.kitchen_order_id, koi.restaurant_order_item_id,
       koi.station_portion_id, koi.submitted_quantity, koi.status
     from kitchen_order_items koi
     join kitchen_orders ko on ko.tenant_id = koi.tenant_id and ko.id = koi.kitchen_order_id
     where ko.restaurant_order_id = $1
     order by ko.batch_no nulls last, koi.id`,
    [orderId],
  )
  return {
    batches: batches.rows,
    portions: portions.rows,
    allocations: allocations.rows,
  }
}

async function closeOrder(orderId: string, expectedUpdatedAt: string) {
  const res = await updateOrder(
    request(`restaurant-orders/${orderId}`, 'PUT', {
      status: 'closed',
      expectedUpdatedAt,
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
  expect(res.status).toBe(200)
  const getRes = await getOrder(
    new NextRequest(`http://localhost/api/restaurant-orders/${orderId}`),
    { params: Promise.resolve({ id: orderId }) },
  )
  expect(getRes.status).toBe(200)
  return (await getRes.json()) as OrderResponse
}

async function sendToKitchen(orderId: string, expectedUpdatedAt: string) {
  const res = await sendOrder(
    request(`restaurant-orders/${orderId}/send`, 'POST', { expectedUpdatedAt }),
    { params: Promise.resolve({ id: orderId }) },
  )
  expect(res.status).toBe(200)
  return (await res.json()) as {
    order: OrderResponse
    batch: { id: string; batchNo: number | null; routingVersion: number } | null
    sentQuantity: number
  }
}

async function transitionKitchenItem(
  batchId: string,
  itemId: string,
  stationId: string,
  expectedStatus: string,
  status: string,
  expectedRemainingQuantity = 1,
) {
  const res = await updateKitchenItem(
    request(`kitchen-orders/${batchId}/items/${itemId}`, 'PUT', {
      expectedStatus,
      expectedRemainingQuantity,
      status,
      stationId,
    }),
    { params: Promise.resolve({ id: batchId, itemId }) },
  )
  expect(res.status).toBe(200)
  return res.json()
}

function cmpText(left: string | null, right: string | null) {
  const a = left ?? '\uffff'
  const b = right ?? '\uffff'
  return a < b ? -1 : a > b ? 1 : 0
}

function sortGlRows(rows: readonly GlComparisonRow[]) {
  return [...rows].sort((a, b) =>
    cmpText(a.voucher_type, b.voucher_type) ||
    cmpText(a.account_number, b.account_number) ||
    cmpText(a.line_kind, b.line_kind) ||
    cmpText(a.debit, b.debit) ||
    cmpText(a.credit, b.credit) ||
    cmpText(a.party_type, b.party_type),
  )
}

function sortSaleItems(rows: readonly SaleItemComparisonRow[]) {
  return [...rows].sort((a, b) =>
    cmpText(a.line_kind, b.line_kind) ||
    cmpText(a.item_key, b.item_key) ||
    cmpText(a.total, b.total),
  )
}

function sortStockMovements(rows: readonly StockMovementComparisonRow[]) {
  return [...rows].sort((a, b) =>
    cmpText(a.reference_type, b.reference_type) ||
    cmpText(a.item_key, b.item_key) ||
    cmpText(a.movement_type, b.movement_type) ||
    cmpText(a.quantity, b.quantity),
  )
}

function sortWarehouseStock(rows: readonly WarehouseStockComparisonRow[]) {
  return [...rows].sort((a, b) => cmpText(a.item_key, b.item_key))
}

async function expectTenantBUntouched() {
  expect((await pg.query('select id from sales where tenant_id = $1', [f.b.tenantId])).rows).toEqual([])
  expect((await pg.query('select id from kitchen_orders where tenant_id = $1', [f.b.tenantId])).rows).toEqual([])
  expect((await pg.query('select id from kitchen_station_portions where tenant_id = $1', [f.b.tenantId])).rows).toEqual([])
  expect((await pg.query('select id from gl_entries where tenant_id = $1', [f.b.tenantId])).rows).toEqual([])
  expect((await pg.query('select total from restaurant_orders where tenant_id = $1', [f.b.tenantId])).rows)
    .toEqual([{ total: '1.250' }])
}

describe('kitchen stations money parity (T075 / US7)', () => {
  it('AC-067: keeps cash total, change, retained drawer cash and GL neutral between single-kitchen and routed branches', async () => {
    const tag = crypto.randomUUID().slice(0, 6)

    async function runCashScenario(branchCode: string, routed: boolean) {
      const branch: Branch = await f.a.branch(branchCode, false)
      const stations = routed ? await seedStationBranch(pg, branch) : null
      const shift = await branch.open(f.cashier, `${branchCode}-1`)
      const grillItem = await seedItem(f.a.tenantId, {
        name: 'Cash Grill',
        sku: `${branchCode}-GRL`,
        sellingPrice: '5.000',
        trackStock: false,
      })
      const drinkItem = await seedItem(f.a.tenantId, {
        name: 'Cash Drink',
        sku: `${branchCode}-DRK`,
        sellingPrice: '1.250',
        categoryId: stations?.category ?? null,
        trackStock: false,
      })
      if (stations) {
        await assignStation(f.a.tenantId, branch.branchId, stations.grill, grillItem.id)
      }
      const tableId = await seedTable(f.a.tenantId, `T-${branchCode}`)

      const createRes = await createOrder(
        request('restaurant-orders', 'POST', {
          tableId,
          orderType: 'dine_in',
          posOpeningEntryId: shift.id,
          items: [
            { itemId: grillItem.id, itemName: grillItem.name, quantity: 1, unitPrice: '5.000' },
            { itemId: drinkItem.id, itemName: drinkItem.name, quantity: 1, unitPrice: '1.250' },
          ],
        }),
      )
      expect(createRes.status).toBe(200)
      const bill = (await createRes.json()) as OrderResponse
      const closed = await closeOrder(bill.id, bill.updatedAt)

      const saleRes = await pay({
        restaurantOrderId: bill.id,
        orderType: 'dine_in',
        expectedUpdatedAt: closed.updatedAt,
        warehouseId: branch.warehouseId,
        posOpeningEntryId: shift.id,
        cartItems: closed.items.map(line => ({
          restaurantOrderItemId: line.id,
          itemId: line.itemId,
          name: line.itemName,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          total: line.unitPrice,
          modifiers: [],
          discount: '0.000',
          taxAmount: '0.000',
        })),
        subtotal: '6.250',
        discount: '0.000',
        tax: '0.000',
        tipAmount: '0.000',
        total: '6.250',
        payments: [{ method: 'cash', amount: '10.000' }],
      })
      expect(saleRes.status).toBe(200)
      const saleJson = (await saleRes.json()) as { id: string }

      const { rows: [saleRow] } = await pg.query<{
        subtotal: string
        discount_amount: string
        tax_amount: string
        tip_amount: string
        total: string
        paid_amount: string
        cash_tendered: string
        change_amount: string
        status: string
      }>(
        `select subtotal, discount_amount, tax_amount, tip_amount, total, paid_amount,
           cash_tendered, change_amount, status
         from sales where tenant_id = $1 and id = $2`,
        [f.a.tenantId, saleJson.id],
      )
      const { rows: paymentRows } = await pg.query<{
        method: string
        amount: string
        applied_amount: string | null
      }>(
        `select method, amount, applied_amount from payments
         where tenant_id = $1 and sale_id = $2`,
        [f.a.tenantId, saleJson.id],
      )
      const shiftRes = await getShift(
        new NextRequest(`http://localhost/api/pos-opening-entries/${shift.id}`),
        { params: Promise.resolve({ id: shift.id }) },
      )
      expect(shiftRes.status).toBe(200)
      const shiftJson = (await shiftRes.json()) as {
        paymentMethodBreakdown: {
          openingBalances: Record<string, number>
          salesByMethod: Record<string, { sales: number; returns: number; netSales: number; transactionCount: number }>
          expectedAmounts: Record<string, number>
        }
      }
      const glRows = await pg.query(
        `select id from gl_entries where tenant_id = $1 and voucher_id = $2`,
        [f.a.tenantId, saleJson.id],
      )
      const kitchen = await kitchenSnapshot(bill.id)

      return { saleRow, paymentRows, shiftJson, glRows: glRows.rows, kitchen, stations }
    }

    const single = await runCashScenario(`MS${tag}`, false)
    const routed = await runCashScenario(`MR${tag}`, true)

    const expectedSale = {
      subtotal: '6.250',
      discount_amount: '0.000',
      tax_amount: '0.000',
      tip_amount: '0.000',
      total: '6.250',
      paid_amount: '6.250',
      cash_tendered: '10.000',
      change_amount: '3.750',
      status: 'completed',
    }
    expect(single.saleRow).toEqual(expectedSale)
    expect(routed.saleRow).toEqual(expectedSale)
    expect(single.paymentRows).toEqual([{ method: 'cash', amount: '10.000', applied_amount: '6.250' }])
    expect(routed.paymentRows).toEqual([{ method: 'cash', amount: '10.000', applied_amount: '6.250' }])
    expect(single.shiftJson.paymentMethodBreakdown.salesByMethod.cash).toMatchObject({
      netSales: 6.25,
      transactionCount: 1,
    })
    expect(routed.shiftJson.paymentMethodBreakdown.salesByMethod.cash).toMatchObject({
      netSales: 6.25,
      transactionCount: 1,
    })
    expect(single.shiftJson.paymentMethodBreakdown.expectedAmounts.cash).toBe(106.25)
    expect(routed.shiftJson.paymentMethodBreakdown.expectedAmounts.cash).toBe(106.25)
    expect(single.glRows).toEqual([])
    expect(routed.glRows).toEqual([])

    expect(single.kitchen.batches).toHaveLength(1)
    expect(single.kitchen.batches[0].routing_version).toBe(0)
    expect(single.kitchen.portions).toEqual([])

    expect(routed.kitchen.batches).toHaveLength(1)
    expect(routed.kitchen.batches[0].routing_version).toBe(1)
    expect(routed.kitchen.batches[0].left_screen_at).toBeNull()
    expect(routed.kitchen.portions.map(p => p.station_name)).toEqual(['Drinks', 'Grill'])
    expect(routed.kitchen.portions.every(p => p.left_screen_at === null)).toBe(true)

    await expectTenantBUntouched()
  })

  it('AC-068: matches every financial, stock, recipe, loyalty and GL line across 3 stations vs single-kitchen', async () => {
    const tag = crypto.randomUUID().slice(0, 8)

    async function runFullComponentScenario(label: 'single' | 'routed') {
      const slugSuffix = `-ac068-${label}-${tag}`
      const iso = await seedRestaurantFixture(pg, slugSuffix)
      const tenantId = iso.a.tenantId
      const branch = iso.a1
      const shiftId = iso.openings[0].id
      const stations = label === 'routed' ? await seedStationBranch(pg, branch) : null

      // 10% service charge policy.
      await pg.query(
        `update tenants
         set service_charge_enabled = true, service_charge_rate_bps = 1000,
             service_charge_revision = 1, service_charge_updated_at = now()
         where id = $1`,
        [tenantId],
      )

      // GL ledger + 5% exclusive tax account.
      const isoLedger = await ledger({ pg, a: iso.a }, true, 'KWD')
      const taxAccountId = crypto.randomUUID()
      await pg.query(
        `insert into chart_of_accounts (
           id, tenant_id, name, account_number, root_type, account_type, currency
         ) values ($1, $2, 'VAT Payable', '2110', 'liability', 'tax', 'KWD')`,
        [taxAccountId, tenantId],
      )
      await pg.query(
        `update accounting_settings set default_tax_account_id = $1 where id = $2 and tenant_id = $3`,
        [taxAccountId, isoLedger.settingsId, tenantId],
      )
      const taxTemplateId = crypto.randomUUID()
      await pg.query(
        `insert into tax_templates (id, tenant_id, name, is_active) values ($1, $2, 'VAT 5%', true)`,
        [taxTemplateId, tenantId],
      )
      await pg.query(
        `insert into tax_template_items (
           id, tenant_id, tax_template_id, tax_name, rate, account_id, included_in_price
         ) values ($1, $2, $3, 'VAT', '5.00', $4, false)`,
        [crypto.randomUUID(), tenantId, taxTemplateId, taxAccountId],
      )

      // Loyalty program + bronze tier + customer.
      await pg.query(
        `insert into loyalty_programs (
           id, tenant_id, name, collection_factor, conversion_factor, min_redemption_points, status
         ) values ($1, $2, 'Parity Rewards', '1.0000', '0.0100', 100, 'active')`,
        [crypto.randomUUID(), tenantId],
      )
      await pg.query(
        `insert into loyalty_tiers (
           id, tenant_id, name, tier, min_points, earn_rate, redeem_rate, is_active
         ) values ($1, $2, 'Bronze', 'bronze', 0, '1.00', '1.00', true)`,
        [crypto.randomUUID(), tenantId],
      )
      const customerId = crypto.randomUUID()
      await pg.query(
        `insert into customers (id, tenant_id, name, loyalty_points, loyalty_tier)
         values ($1, $2, 'Parity Guest', 0, 'bronze')`,
        [customerId, tenantId],
      )

      // 3 items across Grill (with modifier + recipe), Drinks (direct stock), General (direct stock).
      const grillRaw = await seedItem(tenantId, {
        name: 'Grill Raw',
        sku: 'PARITY-RAW',
        sellingPrice: '0.000',
        costPrice: '0.500',
        trackStock: true,
      })
      const grillItem = await seedItem(tenantId, {
        name: 'Grill Platter',
        sku: 'PARITY-GRILL',
        sellingPrice: '4.000',
        costPrice: '1.000',
        trackStock: false,
        taxTemplateId,
      })
      const extraCheese = await seedModifier(tenantId, grillItem.id, 'Extra Cheese', '1.000')
      const drinkItem = await seedItem(tenantId, {
        name: 'Fresh Mint',
        sku: 'PARITY-DRINK',
        sellingPrice: '3.000',
        costPrice: '0.400',
        categoryId: stations?.category ?? null,
        trackStock: true,
        taxTemplateId,
      })
      const generalItem = await seedItem(tenantId, {
        name: 'House Bread',
        sku: 'PARITY-GENERAL',
        sellingPrice: '2.000',
        costPrice: '0.200',
        trackStock: true,
        taxTemplateId,
      })
      if (stations) {
        await assignStation(tenantId, branch.branchId, stations.grill, grillItem.id)
      }

      for (const stockItem of [grillRaw, drinkItem, generalItem]) {
        await pg.query(
          `insert into warehouse_stock (tenant_id, warehouse_id, item_id, current_stock)
           values ($1, $2, $3, '50.000')`,
          [tenantId, branch.warehouseId, stockItem.id],
        )
      }
      const recipeId = crypto.randomUUID()
      await pg.query(
        `insert into recipes (id, tenant_id, item_id, name, is_active)
         values ($1, $2, $3, 'Grill Platter Recipe', true)`,
        [recipeId, tenantId, grillItem.id],
      )
      await pg.query(
        `insert into recipe_ingredients (id, tenant_id, recipe_id, ingredient_item_id, quantity)
         values ($1, $2, $3, $4, '2.0000')`,
        [crypto.randomUUID(), tenantId, recipeId, grillRaw.id],
      )

      const tableId = await seedTable(tenantId, `T-AC068-${label}`)
      return withSession(iso.cashier, tenantId, `kitchen-a${slugSuffix}`, async () => {
        const createRes = await createOrder(
          request('restaurant-orders', 'POST', {
            tableId,
            customerId,
            orderType: 'dine_in',
            posOpeningEntryId: shiftId,
            discountType: 'fixed',
            discountValue: '2.000',
            discountReason: 'Parity discount',
            tipAmount: '0.500',
            items: [
              {
                itemId: grillItem.id,
                itemName: grillItem.name,
                quantity: 1,
                unitPrice: '5.000',
                modifiers: [{ id: extraCheese.id }],
              },
              {
                itemId: drinkItem.id,
                itemName: drinkItem.name,
                quantity: 1,
                unitPrice: '3.000',
              },
              {
                itemId: generalItem.id,
                itemName: generalItem.name,
                quantity: 1,
                unitPrice: '2.000',
              },
            ],
          }),
        )
        expect(createRes.status).toBe(200)
        const bill = (await createRes.json()) as OrderResponse
        expect(bill).toMatchObject({
          subtotal: '10.000',
          discountAmount: '2.000',
          taxAmount: '0.400',
          serviceBase: '8.000',
          serviceAmount: '0.800',
          tipAmount: '0.500',
          total: '9.700',
        })
        const closed = await closeOrder(bill.id, bill.updatedAt)

        const expectedLineTaxByItem = new Map<string, string>([
          [grillItem.id, '0.200'],
          [drinkItem.id, '0.120'],
          [generalItem.id, '0.080'],
        ])
        const saleRes = await pay({
          restaurantOrderId: bill.id,
          orderType: 'dine_in',
          customerId,
          expectedUpdatedAt: closed.updatedAt,
          warehouseId: branch.warehouseId,
          posOpeningEntryId: shiftId,
          cartItems: closed.items.map(line => ({
            restaurantOrderItemId: line.id,
            itemId: line.itemId,
            name: line.itemName,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            total: line.unitPrice,
            modifiers: (line.modifiers ?? []).map(mod => ({ id: mod.id })),
            discount: '0.000',
            taxAmount: expectedLineTaxByItem.get(line.itemId ?? '') ?? '0.000',
          })),
          subtotal: '10.000',
          discount: '2.000',
          discountType: 'fixed',
          discountReason: 'Parity discount',
          tax: '0.400',
          serviceAmount: '0.800',
          serviceBase: '8.000',
          serviceRateBps: 1000,
          servicePolicyRevision: '1',
          tipAmount: '0.500',
          total: '9.700',
          payments: [{ method: 'cash', amount: '9.700' }],
        })
        expect(saleRes.status).toBe(200)
        const saleJson = (await saleRes.json()) as { id: string; restaurantOrderUpdatedAt: string }

        const linkedCompleteRes = await updateOrder(
          request(`restaurant-orders/${bill.id}`, 'PUT', {
            status: 'completed',
            skipSaleCreation: true,
            saleId: saleJson.id,
            expectedUpdatedAt: saleJson.restaurantOrderUpdatedAt,
          }),
          { params: Promise.resolve({ id: bill.id }) },
        )
        expect(linkedCompleteRes.status).toBe(200)

        const { rows: [sale] } = await pg.query(
          `select subtotal, discount_amount, tax_amount, service_policy_revision, service_rate_bps,
             service_base, service_amount, tip_amount, total, paid_amount, cash_tendered,
             change_amount, status
           from sales where tenant_id = $1 and id = $2`,
          [tenantId, saleJson.id],
        )
        const { rows: saleItems } = await pg.query<SaleItemComparisonRow>(
          `select coalesce(i.sku, si.item_name) as item_key, si.line_kind, si.quantity,
             si.unit_price, si.discount, si.tax_amount, si.total, si.service_eligible_base
           from sale_items si
           left join items i on i.tenant_id = si.tenant_id and i.id = si.item_id
           where si.tenant_id = $1 and si.sale_id = $2`,
          [tenantId, saleJson.id],
        )
        const { rows: payments } = await pg.query(
          `select method, amount, applied_amount from payments
           where tenant_id = $1 and sale_id = $2 order by method, amount`,
          [tenantId, saleJson.id],
        )
        const { rows: stockMovements } = await pg.query<StockMovementComparisonRow>(
          `select i.sku as item_key, sm.reference_type, sm.type as movement_type, sm.quantity
           from stock_movements sm
           join items i on i.tenant_id = sm.tenant_id and i.id = sm.item_id
           where sm.tenant_id = $1
             and ((sm.reference_type = 'sale' and sm.reference_id = $2)
               or (sm.reference_type = 'restaurant_order' and sm.reference_id = $3))`,
          [tenantId, saleJson.id, bill.id],
        )
        const { rows: stockLevels } = await pg.query<WarehouseStockComparisonRow>(
          `select i.sku as item_key, ws.current_stock
           from warehouse_stock ws
           join items i on i.tenant_id = ws.tenant_id and i.id = ws.item_id
           where ws.tenant_id = $1 and ws.warehouse_id = $2`,
          [tenantId, branch.warehouseId],
        )
        const { rows: loyalty } = await pg.query<{ type: string; points: number; balance_after: number }>(
          `select type, points, balance_after from loyalty_transactions
           where tenant_id = $1 and sale_id = $2 order by type, id`,
          [tenantId, saleJson.id],
        )
        const { rows: gl } = await pg.query<GlComparisonRow>(
          `select g.voucher_type, c.account_number, g.debit, g.credit, g.line_kind, g.party_type
           from gl_entries g
           join chart_of_accounts c on c.tenant_id = g.tenant_id and c.id = g.account_id
           where g.tenant_id = $1 and g.voucher_id = $2`,
          [tenantId, saleJson.id],
        )
        const { rows: [glBalance] } = await pg.query<{
          debit: string
          credit: string
          balanced: boolean
          positive: boolean
        }>(
          `select coalesce(sum(debit), 0::numeric)::numeric(18,3)::text as debit,
             coalesce(sum(credit), 0::numeric)::numeric(18,3)::text as credit,
             coalesce(sum(debit), 0::numeric) = coalesce(sum(credit), 0::numeric) as balanced,
             coalesce(sum(debit), 0::numeric) > 0::numeric as positive
           from gl_entries where tenant_id = $1 and voucher_id = $2`,
          [tenantId, saleJson.id],
        )
        const kitchen = await kitchenSnapshot(bill.id)

        return {
          sale,
          saleItems: sortSaleItems(saleItems),
          payments,
          stockMovements: sortStockMovements(stockMovements),
          stockLevels: sortWarehouseStock(stockLevels),
          loyalty,
          gl: sortGlRows(gl),
          glBalance,
          kitchen,
        }
      })
    }

    const single = await runFullComponentScenario('single')
    const routed = await runFullComponentScenario('routed')

    expect(routed.sale).toEqual({
      subtotal: '10.000',
      discount_amount: '2.000',
      tax_amount: '0.400',
      service_policy_revision: 1,
      service_rate_bps: 1000,
      service_base: '8.000',
      service_amount: '0.800',
      tip_amount: '0.500',
      total: '9.700',
      paid_amount: '9.700',
      cash_tendered: '9.700',
      change_amount: '0.000',
      status: 'completed',
    })
    expect(routed.sale).toEqual(single.sale)
    expect(routed.saleItems).toEqual(single.saleItems)
    expect(routed.payments).toEqual(single.payments)
    expect(routed.stockMovements).toContainEqual({
      item_key: 'PARITY-RAW',
      reference_type: 'restaurant_order',
      movement_type: 'out',
      quantity: '2.000',
    })
    expect(routed.stockMovements).toEqual(single.stockMovements)
    expect(routed.stockLevels).toEqual([
      { item_key: 'PARITY-DRINK', current_stock: '49.000' },
      { item_key: 'PARITY-GENERAL', current_stock: '49.000' },
      { item_key: 'PARITY-RAW', current_stock: '48.000' },
    ])
    expect(routed.stockLevels).toEqual(single.stockLevels)
    expect(routed.loyalty).toEqual([{ type: 'earn', points: 9, balance_after: 9 }])
    expect(routed.loyalty).toEqual(single.loyalty)
    expect(routed.glBalance).toMatchObject({ balanced: true, positive: true })
    expect(routed.glBalance).toEqual(single.glBalance)
    expect(routed.gl).toEqual(single.gl)

    expect(single.kitchen.batches).toHaveLength(1)
    expect(single.kitchen.batches[0].routing_version).toBe(0)
    expect(single.kitchen.portions).toEqual([])
    expect(routed.kitchen.batches).toHaveLength(1)
    expect(routed.kitchen.batches[0].routing_version).toBe(1)
    expect(routed.kitchen.portions.map(p => p.station_name)).toEqual(['Drinks', 'General', 'Grill'])

    // Shared test tenants stay clean of accounting_settings and gl_entries.
    expect((await pg.query('select id from accounting_settings where tenant_id = $1', [f.a.tenantId])).rows)
      .toEqual([])
    expect((await pg.query('select id from gl_entries where tenant_id = $1', [f.a.tenantId])).rows)
      .toEqual([])
    await expectTenantBUntouched()
  }, 180000)

  it('AC-069: charges delivery fee once across staggered station finishes with zero KDS financial writes', async () => {
    const tag = crypto.randomUUID().slice(0, 6)
    const branchCode = `DV${tag}`
    const branch = await f.a.branch(branchCode, false)
    const stations = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, `${branchCode}-1`)
    const grillItem = await seedItem(f.a.tenantId, {
      name: 'Delivery Grill',
      sku: `${branchCode}-GRL`,
      sellingPrice: '5.000',
      trackStock: false,
    })
    const drinkItem = await seedItem(f.a.tenantId, {
      name: 'Delivery Drink',
      sku: `${branchCode}-DRK`,
      sellingPrice: '1.250',
      categoryId: stations.category,
      trackStock: false,
    })
    await assignStation(f.a.tenantId, branch.branchId, stations.grill, grillItem.id)

    const createRes = await createOrder(
      request('restaurant-orders', 'POST', {
        orderType: 'delivery',
        posOpeningEntryId: shift.id,
        deliveryFee: '0.750',
        deliveryAddress: 'Salmiya Block 4',
        items: [
          { itemId: grillItem.id, itemName: grillItem.name, quantity: 1, unitPrice: '5.000' },
          { itemId: drinkItem.id, itemName: drinkItem.name, quantity: 1, unitPrice: '1.250' },
        ],
      }),
    )
    expect(createRes.status).toBe(200)
    const bill = (await createRes.json()) as OrderResponse
    expect(bill).toMatchObject({
      orderType: 'delivery',
      subtotal: '6.250',
      deliveryFee: '0.750',
      total: '6.250',
    })

    const sent = await sendToKitchen(bill.id, bill.updatedAt)
    expect(sent.batch?.routingVersion).toBe(1)
    const batchId = sent.batch!.id
    const beforeKds = await kitchenSnapshot(bill.id)
    const grillPortion = beforeKds.portions.find(p => p.station_id === stations.grill)!
    const drinksPortion = beforeKds.portions.find(p => p.station_id === stations.drinks)!
    const grillAlloc = beforeKds.allocations.find(a => a.station_portion_id === grillPortion.id)!
    const drinkAlloc = beforeKds.allocations.find(a => a.station_portion_id === drinksPortion.id)!

    // Finish Grill while Drinks remains pending.
    await transitionKitchenItem(batchId, grillAlloc.id, stations.grill, 'pending', 'preparing')
    await transitionKitchenItem(batchId, grillAlloc.id, stations.grill, 'preparing', 'ready')
    await transitionKitchenItem(batchId, grillAlloc.id, stations.grill, 'ready', 'served')

    const afterKds = await kitchenSnapshot(bill.id)
    expect(afterKds.portions.find(p => p.id === grillPortion.id)?.departure_reason).toBe('served')
    expect(afterKds.portions.find(p => p.id === drinksPortion.id)?.left_screen_at).toBeNull()
    expect(afterKds.allocations.find(a => a.id === drinkAlloc.id)?.status).toBe('pending')

    // Zero invoices, payments, stock movements, or GL entries produced by KDS transitions.
    expect((await pg.query(
      'select id from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).rows).toEqual([])
    expect((await pg.query(
      `select p.id from payments p
       join sales s on s.tenant_id = p.tenant_id and s.id = p.sale_id
       where p.tenant_id = $1 and s.restaurant_order_id = $2`,
      [f.a.tenantId, bill.id],
    )).rows).toEqual([])
    expect((await pg.query(
      `select id from stock_movements where tenant_id = $1 and reference_id = $2`,
      [f.a.tenantId, bill.id],
    )).rows).toEqual([])
    expect((await pg.query(
      'select id from gl_entries where tenant_id = $1',
      [f.a.tenantId],
    )).rows).toEqual([])

    const latestOrderRes = await pg.query<{ updated_at: Date }>(
      `select updated_at AT TIME ZONE 'UTC' as updated_at from restaurant_orders where id = $1`,
      [bill.id],
    )
    const saleRes = await pay({
      restaurantOrderId: bill.id,
      orderType: 'delivery',
      expectedUpdatedAt: latestOrderRes.rows[0].updated_at.toISOString(),
      warehouseId: branch.warehouseId,
      posOpeningEntryId: shift.id,
      cartItems: bill.items.map(line => ({
        restaurantOrderItemId: line.id,
        itemId: line.itemId,
        name: line.itemName,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        total: line.unitPrice,
        modifiers: [],
        discount: '0.000',
        taxAmount: '0.000',
      })),
      subtotal: '6.250',
      discount: '0.000',
      tax: '0.000',
      tipAmount: '0.000',
      total: '7.000',
      payments: [{ method: 'cash', amount: '7.000' }],
    })
    expect(saleRes.status).toBe(200)
    const saleJson = (await saleRes.json()) as { id: string }

    const { rows: [sale] } = await pg.query<{
      subtotal: string
      delivery_fee_charged: string | null
      total: string
      paid_amount: string
    }>(
      `select subtotal, delivery_fee_charged, total, paid_amount
       from sales where tenant_id = $1 and id = $2`,
      [f.a.tenantId, saleJson.id],
    )
    expect(sale).toEqual({
      subtotal: '6.250',
      delivery_fee_charged: '0.750',
      total: '7.000',
      paid_amount: '7.000',
    })
    expect((await pg.query(
      'select id from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).rows).toHaveLength(1)

    await expectTenantBUntouched()
  })
})
