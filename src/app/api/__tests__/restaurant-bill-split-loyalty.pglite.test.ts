/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'

/**
 * Station 3.4 (loyalty returns): the points of a part of a split restaurant
 * bill that was paid ENTIRELY with points are restored in the proportion of
 * the GOODS that come back.
 *
 * The scenario of the reviewer: a part of 3.000 KWD (three items of 1.000)
 * paid entirely with 300 points, so the invoice of the part is 0.000 KWD. One
 * item of the three comes back.
 *
 * - the OLD behaviour restored nothing: the proportion of the points ran on
 *   the MONEY of the part, and a part that was paid entirely with points has
 *   no money, so the points that came back were 0;
 * - the CORRECT behaviour runs the proportion on the goods of the part: a
 *   third of the 300 points, so 100 points come back.
 */

const UNIT_PRICE = '1.000'

/**
 * A bill of three items of 1.000 KWD and a tea of 0.250 KWD, split in two
 * parts: the part of the three items (3.000 KWD) and the part of the tea.
 */
async function freshPointsScenario() {
  const { f, rows } = splitScenario()
  const tenantId = f.a.tenantId
  const warehouseId = f.a1.warehouseId

  const itemId = crypto.randomUUID()
  await rows(
    "insert into items(id,tenant_id,name,sku,selling_price,cost_price,track_stock) values($1,$2,'Unit','UNIT-1',1.000,0.025,true)",
    [itemId, tenantId],
  )
  await rows(
    'insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values($1,$2,$3,100.000)',
    [tenantId, warehouseId, itemId],
  )

  const orderId = crypto.randomUUID()
  const tableId = crypto.randomUUID()
  await rows('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)', [tableId, tenantId, orderId])
  await rows(
    `insert into restaurant_orders(id,tenant_id,branch_id,table_id,order_no,status,order_type,subtotal,total,updated_at)
     values($1,$2,$3,$4,$5,'open','dine_in',3.250,3.250,now())`,
    [orderId, tenantId, f.a1.branchId, tableId, orderId],
  )
  await rows("update restaurant_tables set status='occupied',current_order_id=$1 where id=$2", [orderId, tableId])

  // Three items of 1.000 KWD and the tea of the bill.
  const sources = [
    { ...f.t7.sources[0], id: crypto.randomUUID(), orderId, itemId, itemName: 'Unit', unitPrice: UNIT_PRICE, quantity: 1 },
    { ...f.t7.sources[0], id: crypto.randomUUID(), orderId, itemId, itemName: 'Unit', unitPrice: UNIT_PRICE, quantity: 1 },
    { ...f.t7.sources[0], id: crypto.randomUUID(), orderId, itemId, itemName: 'Unit', unitPrice: UNIT_PRICE, quantity: 1 },
    { ...f.t7.sources[2], id: crypto.randomUUID(), orderId, quantity: 1 },
  ]
  for (const source of sources) {
    await rows(
      `insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [source.id, tenantId, orderId, source.itemId, source.itemName, source.quantity, source.unitPrice],
    )
  }

  // The version of the order, read the way the app reads it.
  const [stamp] = await rows(
    `select to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as u from restaurant_orders where id=$1`,
    [orderId],
  )
  const order = {
    ...f.t7.order,
    id: orderId,
    orderNo: orderId,
    tableId,
    orderType: 'dine_in' as const,
    subtotal: '3.250',
    total: '3.250',
    updatedAt: new Date(String(stamp.u)),
  }
  const parts = [
    { partNo: 1, lines: sources.slice(0, 3).map((source) => ({ restaurantOrderItemId: source.id, quantity: '1' })) },
    { partNo: 2, lines: [{ restaurantOrderItemId: sources[3].id, quantity: '1' }] },
  ]
  return { ...splitScenario({ order, sources, parts }), itemId }
}

it('restores the points of the goods that come back from a part paid entirely with points', async () => {
  const { f, rows, sale, confirm, itemId } = await freshPointsScenario()

  // The part of the three items of 1.000 KWD.
  const { body } = await confirm(f.member.id)
  expect(body).toMatchObject({ subtotal: '3.000', total: '3.000' })

  // The part is paid entirely with 300 points: the invoice of the part is
  // 0.000 KWD and the 3.000 KWD of the part are the points.
  const response = await sale({
    ...body,
    confirmZero: true,
    paymentMethod: undefined,
    total: '0.000',
    amountPaid: '0.000',
    loyaltyPointsRedeemed: 300,
  })
  expect(response.status).toBe(200)
  const invoice = await response.json()
  expect(invoice).toMatchObject({ total: '0.000' })

  const lines = await rows(
    'select id from sale_items where sale_id=$1 and item_name=$2 order by id',
    [invoice.id, 'Unit'],
  )
  expect(lines).toHaveLength(3)
  const lineIds = lines.map((line) => String(line.id))

  const returnOf = (ids: string[]) => sale({
    customerId: f.member.id,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId: f.openings[0].id,
    isReturn: true,
    returnAgainst: invoice.id,
    subtotal: `-${ids.length}.000`,
    total: `-${ids.length}.000`,
    refundMethod: 'cash',
    refundAmount: '0.000',
    cartItems: ids.map((id) => ({
      itemId, name: 'Unit', originalSaleItemId: id, unitPrice: UNIT_PRICE, quantity: -1,
    })),
  })
  const restoredBy = async (saleId: string) => {
    const rowsOf = await rows(
      'select type,points from loyalty_transactions where sale_id=$1 and customer_id=$2',
      [saleId, f.member.id],
    )
    return rowsOf.find((row) => row.type === 'restore')?.points ?? 0
  }

  // One item of the three of the part comes back.
  const returned = await returnOf([lineIds[0]])
  expect(returned.status).toBe(200)
  const returnInvoice = await returned.json()

  // The part was paid entirely with points, so no money comes back.
  expect(returnInvoice).toMatchObject({ total: '0.000' })

  // The points that come back are the points the goods that came back were
  // paid with: a third of the 300 points of the part, and not nothing.
  const adjustments = await rows(
    'select type,points from loyalty_transactions where sale_id=$1 and customer_id=$2',
    [returnInvoice.id, f.member.id],
  )
  expect(adjustments).toContainEqual({ type: 'restore', points: 100 })

  // The other two items of the part come back: the points of a partial
  // return of a split part are never zeroed, and the two returns together
  // restore the whole of the 300 points the part was paid with.
  const rest = await returnOf([lineIds[1], lineIds[2]])
  expect(rest.status).toBe(200)
  const restInvoice = await rest.json()
  expect(restInvoice).toMatchObject({ total: '0.000' })
  expect(await restoredBy(restInvoice.id)).toBe(200)

  const [restored] = await rows(
    "select coalesce(sum(points),0) as total from loyalty_transactions where customer_id=$1 and type='restore'",
    [f.member.id],
  )
  expect(Number(restored.total)).toBe(300)
})
