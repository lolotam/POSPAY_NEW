/** @jest-environment node */
import { usePool, purchasing, result, ctx, req, v1 } from '../test-support/purchasing'
import { GET as receipt, DELETE as cancelReceipt } from '@/app/api/purchase-receipts/[id]/route'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { createUomTenant, seedReferenceFixture, setStock, asAppUser } from '../test-support/fixtures'
import { POST as order } from '@/app/api/purchase-orders/route'
import { GET as reload, PUT as change } from '@/app/api/purchase-orders/[id]/route'
import { POST as addOrderItem } from '@/app/api/purchase-orders/[id]/items/route'
import { PUT as editOrderItem } from '@/app/api/purchase-orders/[id]/items/[itemId]/route'
import { POST as receive } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as bill } from '@/app/api/purchase-orders/[id]/create-invoice/route'
import { POST as purchase } from '@/app/api/purchases/route'
import { POST as quote } from '@/app/api/supplier-quotations/route'
import { authWithCompany } from '@/lib/auth'

const request = (body: object, key?: string) => new NextRequest('http://localhost/api', {
  method: 'POST', body: JSON.stringify({ uomContractVersion: 1, ...body }),
  headers: { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
})

function refusalCheck(pg: Awaited<ReturnType<typeof createMigratedPglite>>, tenantId: string) {
  const balances = () => asAppUser(pg, tenantId, async () => (await pg.query(`
    select (select jsonb_agg(p order by id) from purchase_order_items p where tenant_id=$1) as allowances,
      (select jsonb_agg(r order by id) from purchase_receipt_items r where tenant_id=$1) as receipts,
      (select jsonb_agg(b order by id) from purchase_items b where tenant_id=$1) as billed,
      (select jsonb_agg(balance order by id) from suppliers where tenant_id=$1) as balances,
      (select jsonb_agg(current_stock order by id) from warehouse_stock where tenant_id=$1) as stock,
      (select count(*) from serial_number_movements where tenant_id=$1) as serials`, [tenantId])).rows)
  return async (run: () => Promise<Response | undefined>, code: string) => {
    const before = await balances()
    expect((await result(run(), 400, code)).error).toMatch(/\S/)
    expect(await balances()).toEqual(before)
  }
}

test('carton receipt and billing conserve physical and financial balances under app_user', async () => {
  const role = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  const pg = await createMigratedPglite()
  const pool = pgliteAsPool(pg)
  usePool({ ...pool, query: async (sql: string, args?: unknown[]) => {
    const client = await pool.connect()
    try { return await client.query(sql, args) } finally { client.release() }
  } })
  try {
    const a = await createUomTenant(pg, 'carton-a')
    const b = await createUomTenant(pg, 'carton-b')
    const w = await seedReferenceFixture(pg, a, 'W')
    const foreign = await seedReferenceFixture(pg, b, 'W')
    const { tenantId, warehouseId, supplierId } = a
    await setStock(pg, tenantId, warehouseId, w.itemId, '0')
    jest.mocked(authWithCompany).mockResolvedValue({ user: {
      ...a, id: a.userId, name: 'Owner', email: 'owner@example.test', role: 'owner', accountId: null,
      mode: 'company', isOwner: true, isSuperAdmin: false, tenantName: a.slug, tenantSlug: a.slug,
      aiEnabled: false, businessType: 'retail',
    } })
    const carton = { itemUnitId: w.cartonMappingId, unitVersion: 1 }
    const line = { ...carton, itemId: w.itemId, itemName: 'W', quantity: '10', unitPrice: '6' }
    const doc = { warehouseId, supplierId, items: [line] }
    expect((await quote(request({ supplierId, items: [line] })))!.status).toBe(201)
    const refuse = refusalCheck(pg, tenantId)
    await refuse(() => order(request({ ...doc, items: [{ ...line, itemUnitId: foreign.cartonMappingId }] })), 'UOM_REFERENCE_INVALID')
    await refuse(() => purchase(request({ ...doc, items: [{ ...line, quantity: '1', unitPrice: '10', total: '10.008' }] })), 'UOM_TOTAL_MISMATCH')
    const { id } = await (await order(request(doc)))!.json()
    const ctx = { params: Promise.resolve({ id }) }
    for (const status of ['submitted', 'confirmed']) {
      expect((await change(request({ status }), ctx))!.status).toBe(200)
    }
    const itemId = (await pg.query<{ id: string }>('select id from purchase_order_items where tenant_id=$1 and purchase_order_id=$2', [tenantId, id])).rows[0].id
    await pg.query('update item_units set conversion_factor=20, version=2 where tenant_id=$1 and id=$2', [tenantId, w.cartonMappingId])
    const accept = (...counts: string[]) => receive(request({ updateStock: true,
      items: counts.map(receivedQuantity => ({ ...carton, itemId, receivedQuantity })),
    }), ctx)
    const loose = { itemId, itemUnitId: w.baseMappingId, unitVersion: 1, receivedQuantity: '12' }
    await refuse(() => bill(request({ receiveItems: [loose], total: '6', updateStock: true }, randomUUID()), ctx), 'UOM_TOTAL_MISMATCH')
    await refuse(() => receive(request({ items: [{ ...loose, receivedValue: '6' }] }), ctx), 'UOM_TOTAL_MISMATCH')
    await refuse(() => receive(request({ items: [{ ...loose, acceptedQuantity: '10', rejectedQuantity: '3' }] }), ctx), 'UOM_RECEIPT_MISMATCH')
    const first = await (await accept('4'))!.json()
    const claim = { purchaseReceiptItemId: first.receivedItems[0].id, baseQuantity: '96', total: '24' }
    const key = randomUUID()
    const invoice = (body: object, token?: string) => bill(request(body, token), ctx)
    await refuse(() => invoice({ items: [claim] }), 'UOM_SNAPSHOT_INVALID')
    await refuse(() => invoice({ items: [claim], updateStock: true }, randomUUID()), 'STOCK_ALREADY_UPDATED')
    const half = { ...claim, baseQuantity: '12', total: '3' }
    const split = randomUUID()
    const firstBill = await (await invoice({ items: [half] }, split))!.json()
    expect(firstBill.purchase.total).toBe('3.000')
    expect(await (await invoice({ items: [half] }, split))!.json()).toEqual(firstBill)
    const view = await (await reload(request({}), ctx))!.json()
    expect(view.items[0].receivableBaseQuantity).toBe('144.000')
    expect(view.items[0].receivableValue).toBe('36.000')
    expect(view.items[0].billableBaseQuantity).toBe('84.000')
    expect(view.items[0].billableValue).toBe('21.000')
    claim.baseQuantity = '84'
    await refuse(() => invoice({ items: [claim] }, randomUUID()), 'UOM_TOTAL_MISMATCH')
    claim.total = '21'
    const result = await (await invoice({ items: [claim] }, key))!.json()
    expect(result.purchase.total).toBe('21.000')
    expect(await (await invoice({ items: [claim] }, key))!.json()).toEqual(result)
    await refuse(() => invoice({ items: [claim], notes: 'changed' }, key), 'UOM_SNAPSHOT_INVALID')
    await refuse(() => invoice({ items: [claim] }, randomUUID()), 'UOM_INVOICE_OVER_QUANTITY')
    await refuse(() => accept('3', '4'), 'UOM_RECEIPT_OVER_QUANTITY')
    const second = await (await accept('3', '3'))!.json()
    expect(second.status).toBe('fully_received')
    const items = second.receivedItems.map(({ id }: { id: string }) => ({ purchaseReceiptItemId: id, baseQuantity: '72' }))
    await refuse(() => invoice({ items: [...items, items[0]] }, randomUUID()), 'UOM_INVOICE_OVER_QUANTITY')
    expect((await (await invoice({ items }, randomUUID()))!.json()).purchase.total).toBe('36.000')
    for (const tenant of [a, b]) await asAppUser(pg, tenant.tenantId, async () => {
      const { rows } = await pg.query('select current_stock, cost_price from warehouse_stock s join items i on i.id=s.item_id and i.tenant_id=s.tenant_id')
      expect(rows).toEqual([{ current_stock: tenant === a ? '240.000' : '48.000', cost_price: '0.250' }])
      expect((await pg.query('select total from purchases order by total')).rows).toEqual(
        tenant === a ? [{ total: '3.000' }, { total: '21.000' }, { total: '36.000' }] : [])
    })
  } finally {
    if (role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = role
    await pg.close()
  }
}, 240000)

test('US2 FR-024 AC-4–5 FR-026 AC-1–3 loose delivery, rejected value, overflow, mixed lines and serial eligibility', () =>
  purchasing(async ({ pg, a, b, w, po, line, sql }) => {
    const refuse = refusalCheck(pg, a.tenantId)
    const o = await po()
    const loose = { ...o.entry, itemUnitId: w.baseMappingId, receivedQuantity: '12' }
    await refuse(() => o.accept({ ...o.entry, conversionFactor: '20' }), 'UOM_FACTOR_MISMATCH')
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '999999999')
    await refuse(() => o.accept(loose), 'UOM_QTY_OVERFLOW')
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '0')
    expect((await result(o.accept(loose))).receivedItems[0].acceptedValue).toBe('3.000')
    await refuse(() => o.accept({ ...loose, receivedQuantity: '13' }), 'UOM_RECEIPT_OVER_QUANTITY')
    await refuse(() => o.accept({ ...loose, receivedValue: '6' }), 'UOM_TOTAL_MISMATCH')
    expect((await o.reload()).items[0].receivableValue).toBe('3.000')
    expect((await result(o.accept(loose))).receivedItems[0].acceptedValue).toBe('3.000')
    const mixed = await po({ ...line, quantity: '5' }, { itemName: 'Freight', quantity: '1', unitPrice: '2' })
    const fee = mixed.view.items.find((l: { itemId: string | null }) => !l.itemId)
    const delivery = await result(mixed.accept({ ...mixed.entry, receivedQuantity: '5', acceptedQuantity: '4' },
      { itemId: fee.id, receivedQuantity: '1' }))
    const [stock, freight] = delivery.receivedItems
    const saved = await result(receipt(req(), ctx(delivery.receiptId)))
    expect(saved.items).toContainEqual(expect.objectContaining({ baseQuantityReceived: '120.000', baseQuantityRejected: '24.000',
      baseQuantityAccepted: '96.000', receivedValue: '30.000', acceptedValue: '24.000' }))
    expect(freight.stockPosted).toBe(false)
    await refuse(() => mixed.bill([{ purchaseReceiptItemId: stock.id, baseQuantity: '97' }]), 'UOM_INVOICE_OVER_QUANTITY')
    expect((await result(mixed.bill([{ purchaseReceiptItemId: stock.id, baseQuantity: '96' },
      { purchaseReceiptItemId: freight.id, baseQuantity: '1' }]))).purchase.total).toBe('26.000')
    expect((await mixed.reload()).status).toBe('invoice_created')
    const s = await seedReferenceFixture(pg, a, 'S')
    const other = await seedReferenceFixture(pg, b, 'S')
    const [wrong] = await sql("insert into item_serial_numbers(tenant_id,item_id,warehouse_id,serial_number) values ($1,$2,$3,'W') returning id",
      w.itemId, a.warehouseId)
    const devices = await po({ ...line, itemId: s.itemId, itemUnitId: s.cartonMappingId, quantity: '2' })
    const entry = { ...devices.entry, itemUnitId: s.cartonMappingId }
    const ids = s.serialIds.slice(1)
    await refuse(() => devices.accept({ ...entry, serialIds: ids }), 'UOM_SERIAL_COUNT_MISMATCH')
    for (const id of [ids[0], other.serialIds[0], wrong.id]) {
      await refuse(() => devices.accept({ ...entry, serialIds: [...ids, id] }), 'UOM_SERIAL_INVALID')
    }
    const rejected = await result(devices.accept({ ...entry, rejectedQuantity: '1' }))
    await refuse(() => devices.bill([{ purchaseReceiptItemId: rejected.receivedItems[0].id, baseQuantity: '1' }]), 'UOM_INVOICE_OVER_QUANTITY')
    expect(await sql('select id from serial_number_movements where tenant_id=$1')).toHaveLength(0)
    const { receivedItems: [r] } = await result(devices.accept({ ...entry, serialIds: s.serialIds }))
    await result(devices.bill([{ purchaseReceiptItemId: r.id, baseQuantity: '12' }]))
    expect(await sql('select purchase_receipt_item_id from serial_number_movements where tenant_id=$1'))
      .toEqual(Array(12).fill({ purchase_receipt_item_id: r.id }))
  }), 240000)

test('Codex P1 #2 pure legacy pre-upgrade draft PO submits, confirms, and receives with null structured columns', () =>
  purchasing(async ({ doc, w, sql }) => {
    const [legacyOrder] = await sql(
      `insert into purchase_orders(tenant_id,branch_id,order_no,supplier_id,warehouse_id,status)
       select $1,branch_id,'legacy-draft',$2,id,'draft' from warehouses where tenant_id=$1 and id=$3 returning id`,
      doc.supplierId,
      doc.warehouseId,
    )
    const legacyOrderId = String(legacyOrder.id)
    const [legacyLine] = await sql(
      `insert into purchase_order_items(tenant_id,purchase_order_id,item_id,item_name,quantity,unit_price,total,item_unit_id,base_quantity,ordered_components,received_base_quantity)
       values ($1,$2,$3,'Legacy Item',2,1,2,null,null,null,null) returning id`,
      legacyOrderId,
      w.itemId,
    )
    const legacyLineId = String(legacyLine.id)

    const submitRes = await change(req({ status: 'submitted' }), ctx(legacyOrderId))
    if (!submitRes) throw new Error('Expected response')
    expect(submitRes.status).toBe(200)

    const confirmRes = await change(req({ status: 'confirmed' }), ctx(legacyOrderId))
    if (!confirmRes) throw new Error('Expected response')
    expect(confirmRes.status).toBe(200)

    expect(await sql(
      'select ordered_components, item_unit_id, base_quantity, received_base_quantity from purchase_order_items where tenant_id=$1 and id=$2',
      legacyLineId,
    )).toEqual([{ ordered_components: null, item_unit_id: null, base_quantity: null, received_base_quantity: '0.000' }])

    const receiveRes = await receive(
      req({ updateStock: true, items: [{ itemId: legacyLineId, receivedQuantity: 2 }] }),
      ctx(legacyOrderId),
    )
    if (!receiveRes) throw new Error('Expected response')
    expect(receiveRes.status).toBe(200)

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '2.000' }])
    expect(await sql('select status from purchase_orders where tenant_id=$1 and id=$2', legacyOrderId))
      .toEqual([{ status: 'fully_received' }])
  }), 240000)

test('Codex P1 #2 mixed legacy and structured draft PO submission refuses with UOM_SNAPSHOT_INVALID', () =>
  purchasing(async ({ doc, line, w, sql }) => {
    const createRes = await order(request({ ...doc, items: [line] }))
    if (!createRes) throw new Error('Expected response')
    expect(createRes.status).toBe(200)
    const created = await createRes.json() as { id: string }

    await sql(
      `insert into purchase_order_items(tenant_id,purchase_order_id,item_id,item_name,quantity,unit_price,total,item_unit_id,base_quantity,ordered_components,received_base_quantity)
       values ($1,$2,$3,'Legacy Mixed Line',1,1,1,null,null,null,null)`,
      created.id,
      w.itemId,
    )

    await result(change(req({ status: 'submitted' }), ctx(created.id)), 400, 'UOM_SNAPSHOT_INVALID')
    expect(await sql('select status from purchase_orders where tenant_id=$1 and id=$2', created.id))
      .toEqual([{ status: 'draft' }])
  }), 240000)

test('Codex P1 #5 DELETE /api/purchase-receipts/[id] reverses carton base stock, cost history, and PO received_base_quantity and allows re-receiving', () =>
  purchasing(async ({ po, line, w, sql }) => {
    const o = await po({ ...line, quantity: '2' })
    const received = await result(o.accept({ ...o.entry, receivedQuantity: '2' })) as {
      receiptId: string
      receivedItems: Array<{ id: string }>
    }
    const receiptId = received.receiptId
    const receivedLine = received.receivedItems[0]

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])
    expect(await sql(
      'select received_base_quantity from purchase_order_items where tenant_id=$1 and id=$2',
      o.entry.itemId,
    )).toEqual([{ received_base_quantity: '48.000' }])
    expect(await sql('select status from purchase_orders where tenant_id=$1 and id=$2', o.id))
      .toEqual([{ status: 'fully_received' }])

    const cancelRes = await cancelReceipt(req({ cancellationReason: 'codex-p1-receipt-cancel' }), ctx(receiptId))
    if (!cancelRes) throw new Error('Expected response')
    expect(cancelRes.status).toBe(200)

    expect(await sql('select status from purchase_receipts where tenant_id=$1 and id=$2', receiptId))
      .toEqual([{ status: 'cancelled' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql(
      "select type, quantity, purchase_receipt_item_id from stock_movements where tenant_id=$1 and reference_type='purchase_receipt_cancel' and reference_id=$2 and type='out'",
      receiptId,
    )).toEqual([{ type: 'out', quantity: '48.000', purchase_receipt_item_id: receivedLine.id }])
    expect(await sql(
      "select source, purchase_receipt_item_id, quantity, purchase_price, commercial_value from item_cost_history where tenant_id=$1 and source='purchase_cancellation' and reference_id=$2",
      receiptId,
    )).toEqual([{
      source: 'purchase_cancellation',
      purchase_receipt_item_id: receivedLine.id,
      quantity: '48.000',
      purchase_price: '0.250',
      commercial_value: '12.000',
    }])
    expect(await sql('select cost_price from items where tenant_id=$1 and id=$2', w.itemId))
      .toEqual([{ cost_price: '0.000' }])
    expect(await sql(
      'select received_base_quantity, received_quantity from purchase_order_items where tenant_id=$1 and id=$2',
      o.entry.itemId,
    )).toEqual([{ received_base_quantity: '0.000', received_quantity: '0.000' }])
    expect(await sql('select status from purchase_orders where tenant_id=$1 and id=$2', o.id))
      .toEqual([{ status: 'confirmed' }])

    const reReceiveRes = await o.accept({ ...o.entry, receivedQuantity: '2' })
    if (!reReceiveRes) throw new Error('Expected response')
    expect(reReceiveRes.status).toBe(200)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])
    expect(await sql(
      'select received_base_quantity from purchase_order_items where tenant_id=$1 and id=$2',
      o.entry.itemId,
    )).toEqual([{ received_base_quantity: '48.000' }])
    expect(await sql('select status from purchase_orders where tenant_id=$1 and id=$2', o.id))
      .toEqual([{ status: 'fully_received' }])
  }), 240000)

test('Codex P1 #5 DELETE /api/purchase-receipts/[id] refuses when linked to an active invoice', () =>
  purchasing(async ({ po, line, w, sql }) => {
    const o1 = await po({ ...line, quantity: '2' })
    const received1 = await result(o1.accept({ ...o1.entry, receivedQuantity: '2' })) as {
      receiptId: string
      receivedItems: Array<{ id: string }>
    }
    const receiptId1 = received1.receiptId
    const r1 = received1.receivedItems[0]
    await result(o1.bill([{ purchaseReceiptItemId: r1.id, baseQuantity: '48' }]))
    expect((await o1.reload()).status).toBe('invoice_created')

    const blockedRes = await cancelReceipt(req({ cancellationReason: 'blocked-by-invoice' }), ctx(receiptId1))
    if (!blockedRes) throw new Error('Expected response')
    expect(blockedRes.status).toBe(400)

    expect(await sql('select status from purchase_receipts where tenant_id=$1 and id=$2', receiptId1))
      .toEqual([{ status: 'completed' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])
    expect(await sql('select status from purchase_orders where tenant_id=$1 and id=$2', o1.id))
      .toEqual([{ status: 'invoice_created' }])
  }), 240000)

test('Codex P1 #5 DELETE /api/purchase-receipts/[id] refuses when stock is consumed', () =>
  purchasing(async ({ po, line, w, sql }) => {
    const o2 = await po({ ...line, quantity: '2' })
    const received2 = await result(o2.accept({ ...o2.entry, receivedQuantity: '2' })) as {
      receiptId: string
      receivedItems: Array<{ id: string }>
    }
    const receiptId2 = received2.receiptId
    await sql('update warehouse_stock set current_stock=$2 where tenant_id=$1 and item_id=$3', '10.000', w.itemId)

    await result(
      cancelReceipt(req({ cancellationReason: 'consumed' }), ctx(receiptId2)),
      400,
      'INSUFFICIENT_STOCK',
    )

    expect(await sql('select status from purchase_receipts where tenant_id=$1 and id=$2', receiptId2))
      .toEqual([{ status: 'completed' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '10.000' }])
    expect(await sql(
      'select received_base_quantity from purchase_order_items where tenant_id=$1 and id=$2',
      o2.entry.itemId,
    )).toEqual([{ received_base_quantity: '48.000' }])
  }), 240000)

test('PRRT_kwDOWEI51s7ICrZx partial edit and legacy add on multi-line pre-upgrade draft PO stays pure legacy, refuses v1 mixing, and submits/receives cleanly', () =>
  purchasing(async ({ doc, w, foreign, sql }) => {
    const [legacyOrder] = await sql(
      `insert into purchase_orders(tenant_id,branch_id,order_no,supplier_id,warehouse_id,status)
       select $1,branch_id,'legacy-multi-draft',$2,id,'draft' from warehouses where tenant_id=$1 and id=$3 returning id`,
      doc.supplierId,
      doc.warehouseId,
    )
    const legacyOrderId = String(legacyOrder.id)
    const [line1] = await sql(
      `insert into purchase_order_items(tenant_id,purchase_order_id,item_id,item_name,quantity,unit_price,total,item_unit_id,base_quantity,ordered_components,received_base_quantity)
       values ($1,$2,$3,'Legacy Line 1',2,1,2,null,null,null,null) returning id`,
      legacyOrderId,
      w.itemId,
    )
    const [line2] = await sql(
      `insert into purchase_order_items(tenant_id,purchase_order_id,item_id,item_name,quantity,unit_price,total,item_unit_id,base_quantity,ordered_components,received_base_quantity)
       values ($1,$2,$3,'Legacy Line 2',3,1,3,null,null,null,null) returning id`,
      legacyOrderId,
      w.itemId,
    )
    const line1Id = String(line1.id)
    const line2Id = String(line2.id)

    const editRes = await editOrderItem(
      req({ quantity: 4 }),
      { params: Promise.resolve({ id: legacyOrderId, itemId: line1Id }) },
    )
    if (!editRes) throw new Error('Expected response')
    expect(editRes.status).toBe(200)
    expect(await sql(
      'select quantity, item_unit_id, base_quantity, ordered_components from purchase_order_items where tenant_id=$1 and id=$2',
      line1Id,
    )).toEqual([{ quantity: '4.000', item_unit_id: null, base_quantity: null, ordered_components: null }])

    const addRes = await addOrderItem(
      req({ itemId: w.itemId, itemName: 'Legacy Added', quantity: 1, unitPrice: 1 }),
      ctx(legacyOrderId),
    )
    if (!addRes) throw new Error('Expected response')
    expect(addRes.status).toBe(200)
    const linesAfterAdd = await sql(
      'select id, quantity, item_unit_id, base_quantity, ordered_components from purchase_order_items where tenant_id=$1 and purchase_order_id=$2 order by id',
      legacyOrderId,
    )
    expect(linesAfterAdd).toHaveLength(3)
    for (const row of linesAfterAdd) {
      expect({
        item_unit_id: row.item_unit_id,
        base_quantity: row.base_quantity,
        ordered_components: row.ordered_components,
      }).toEqual({ item_unit_id: null, base_quantity: null, ordered_components: null })
    }
    const addedLine = linesAfterAdd.find((row) => String(row.id) !== line1Id && String(row.id) !== line2Id)
    if (!addedLine) throw new Error('Expected added legacy line')
    const line3Id = String(addedLine.id)

    await result(
      addOrderItem(
        v1({ itemId: w.itemId, itemName: 'Mixed V1', itemUnitId: w.cartonMappingId, quantity: '1', unitPrice: '6' }),
        ctx(legacyOrderId),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    await result(
      editOrderItem(
        req({ quantity: 3, itemUnitId: w.cartonMappingId }),
        { params: Promise.resolve({ id: legacyOrderId, itemId: line2Id }) },
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    await result(
      editOrderItem(
        req({ quantity: 3, itemUnitId: foreign.cartonMappingId }),
        { params: Promise.resolve({ id: legacyOrderId, itemId: line2Id }) },
      ),
      400,
      'UOM_REFERENCE_INVALID',
    )

    const linesAfterRefusals = await sql(
      'select id, quantity, item_unit_id, base_quantity, ordered_components from purchase_order_items where tenant_id=$1 and purchase_order_id=$2 order by id',
      legacyOrderId,
    )
    expect(linesAfterRefusals).toEqual(linesAfterAdd)

    const submitRes = await change(req({ status: 'submitted' }), ctx(legacyOrderId))
    if (!submitRes) throw new Error('Expected response')
    expect(submitRes.status).toBe(200)

    const confirmRes = await change(req({ status: 'confirmed' }), ctx(legacyOrderId))
    if (!confirmRes) throw new Error('Expected response')
    expect(confirmRes.status).toBe(200)

    const receiveRes = await receive(
      req({
        updateStock: true,
        items: [
          { itemId: line1Id, receivedQuantity: 4 },
          { itemId: line2Id, receivedQuantity: 3 },
          { itemId: line3Id, receivedQuantity: 1 },
        ],
      }),
      ctx(legacyOrderId),
    )
    if (!receiveRes) throw new Error('Expected response')
    expect(receiveRes.status).toBe(200)

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '8.000' }])
    expect(await sql('select status from purchase_orders where tenant_id=$1 and id=$2', legacyOrderId))
      .toEqual([{ status: 'fully_received' }])
  }), 240000)
