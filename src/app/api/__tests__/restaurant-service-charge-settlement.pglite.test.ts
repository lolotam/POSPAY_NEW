/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as postSale } from '../sales/route'
import { GET as getSale } from '../sales/[id]/route'

beforeEach(async () => {
  await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2',
    [f.a.tenantId, f.a1.line.itemId])
  await pg.query(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=1250,
      service_charge_revision=1, service_charge_updated_at=now() where id=$1`, [f.a.tenantId],
  )
})

function saleRequest(body: object, key = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': key,
      'X-PosPay-Error-Contract': '1',
    },
    body: JSON.stringify(body),
  })
}

async function createDineInBill() {
  const tableId = crypto.randomUUID()
  await pg.query("insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)",
    [tableId, f.a.tenantId, tableId])
  const response = await createOrder(request('restaurant-orders', 'POST', {
    tableId, orderType: 'dine_in', posOpeningEntryId: f.openings[0].id,
    items: [{ itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: 1, unitPrice: '1.250' }],
  }))
  expect(response.status).toBe(200)
  const bill = await response.json()
  const item = bill.items[0]
  const body = {
    restaurantOrderId: bill.id,
    orderType: 'dine_in',
    expectedUpdatedAt: bill.updatedAt,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId: f.openings[0].id,
    cartItems: [{
      restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName,
      quantity: 1, unitPrice: '1.250', total: '1.250', modifiers: [],
      discount: '0.000', taxAmount: '0.000',
    }],
    subtotal: '1.250', discount: '0.000', tax: '0.000', tipAmount: '0.000',
    total: '1.406',
    serviceAmount: '0.156', serviceBase: '1.250', serviceRateBps: 1250,
    servicePolicyRevision: '1',
    payments: [{ method: 'cash', amount: '1.500' }],
  }
  return { bill, item, body }
}

async function salesOf(orderId: string) {
  const { rows } = await pg.query<{ id: string }>(
    'select id from sales where tenant_id=$1 and restaurant_order_id=$2', [f.a.tenantId, orderId],
  )
  return rows.map(row => row.id)
}

describe('service charge settlement', () => {
  it('persists the accepted service header, goods lines and one service line', async () => {
    const { bill, body } = await createDineInBill()
    const response = await postSale(saleRequest(body))
    expect(response.status).toBe(200)
    const { id } = await response.json()
    const { rows: [sale] } = await pg.query<{
      total: string; change_amount: string; service_policy_revision: number;
      service_rate_bps: number; service_base: string; service_amount: string;
    }>(`select total, change_amount, service_policy_revision, service_rate_bps,
         service_base, service_amount from sales where id=$1`, [id])
    expect(sale).toEqual({
      total: '1.406', change_amount: '0.094', service_policy_revision: 1,
      service_rate_bps: 1250, service_base: '1.250', service_amount: '0.156',
    })
    const lines = await pg.query<{ line_kind: string | null; item_id: string | null; item_name: string; total: string; service_eligible_base: string | null }>(
      `select line_kind, item_id, item_name, total, service_eligible_base
       from sale_items where sale_id=$1 order by line_kind nulls last`, [id],
    )
    expect(lines.rows).toHaveLength(2)
    expect(lines.rows.find(row => row.line_kind === 'service_charge')).toMatchObject({
      line_kind: 'service_charge', item_id: null, item_name: 'Service charge',
      total: '0.156', service_eligible_base: null,
    })
    expect(lines.rows.find(row => row.line_kind === 'goods')).toMatchObject({
      line_kind: 'goods', item_id: f.a1.line.itemId, total: '1.250', service_eligible_base: '1.250',
    })
    const detail = await getSale(new NextRequest('http://localhost/api/sales/' + id),
      { params: Promise.resolve({ id }) })
    expect(detail.status).toBe(200)
    expect(await detail.json()).toMatchObject({ total: '1.406', serviceAmount: '0.156' })
    expect((await salesOf(bill.id))).toEqual([id])
  })

  it('replays an idempotent retry without writing a second service line', async () => {
    const { body } = await createDineInBill()
    const key = crypto.randomUUID()
    const first = await postSale(saleRequest(body, key))
    expect(first.status).toBe(200)
    const { id } = await first.json()
    const retry = await postSale(saleRequest(body, key))
    expect(retry.status).toBe(200)
    expect((await retry.json()).id).toBe(id)
    const count = await pg.query<{ count: string }>(
      "select count(*)::text as count from sale_items where sale_id=$1 and line_kind='service_charge'", [id],
    )
    expect(count.rows[0].count).toBe('1')
  })

  it('refuses a forged or mismatched service amount before writing anything', async () => {
    const { bill, body } = await createDineInBill()
    const forged = await postSale(saleRequest({ ...body, serviceAmount: '0.200' }))
    expect(forged.status).toBe(409)
    expect(await forged.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    const baseForged = await postSale(saleRequest({ ...body, serviceBase: '9.999' }))
    expect(baseForged.status).toBe(409)
    expect(await baseForged.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    const rateForged = await postSale(saleRequest({ ...body, serviceRateBps: 1000 }))
    expect(rateForged.status).toBe(409)
    const revisionForged = await postSale(saleRequest({ ...body, servicePolicyRevision: '2' }))
    expect(revisionForged.status).toBe(409)
    const removedForged = await postSale(saleRequest({ ...body, serviceRemovalId: crypto.randomUUID() }))
    expect(removedForged.status).toBe(409)
    const withoutServiceTotal = await postSale(saleRequest({
      ...body, total: '1.250', payments: [{ method: 'cash', amount: '1.250' }],
      serviceAmount: undefined, serviceBase: undefined, serviceRateBps: undefined, servicePolicyRevision: undefined,
    }))
    expect(withoutServiceTotal.status).toBe(409)
    expect(await withoutServiceTotal.json()).toMatchObject({ code: 'SERVICE_CHARGE_MISMATCH' })
    expect(await salesOf(bill.id)).toEqual([])
    const stillOpen = await pg.query<{ sale_id: string | null }>(
      'select sale_id from restaurant_orders where id=$1', [bill.id],
    )
    expect(stillOpen.rows).toEqual([{ sale_id: null }])
  })

  it('refuses a positive service amount on an unrelated takeaway order', async () => {
    const { bill } = await import('@/lib/db/test-support/kitchen-settlement')
    const body = await bill()
    const response = await postSale(saleRequest({ ...body, serviceAmount: '0.156' }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
    expect(await salesOf(body.restaurantOrderId)).toEqual([])
  })

  it('keeps the service out of inventory and product quantities', async () => {
    const { body } = await createDineInBill()
    const stockBefore = await pg.query<{ current_stock: string }>(
      `select coalesce(sum(current_stock),0)::text as current_stock from warehouse_stock
       where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
      [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId],
    )
    const response = await postSale(saleRequest(body))
    expect(response.status).toBe(200)
    const { id } = await response.json()
    const productLines = await pg.query<{ item_id: string | null; quantity: string }>(
      'select item_id, quantity from sale_items where sale_id=$1', [id],
    )
    expect(productLines.rows.filter(row => row.item_id !== null)).toEqual([
      { item_id: f.a1.line.itemId, quantity: '1.000' },
    ])
    expect(productLines.rows.filter(row => row.item_id === null)).toHaveLength(1)
    const stockAfter = await pg.query<{ current_stock: string }>(
      `select coalesce(sum(current_stock),0)::text as current_stock from warehouse_stock
       where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
      [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId],
    )
    expect(stockAfter.rows[0].current_stock).toBe(stockBefore.rows[0].current_stock)
  })
})
