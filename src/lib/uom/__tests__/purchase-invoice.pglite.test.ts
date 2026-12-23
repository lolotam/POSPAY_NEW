/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { purchasing, req, result, v1, ctx } from '../test-support/purchasing'
import { seedReferenceFixture, asAppUser } from '../test-support/fixtures'
import { POST as purchase } from '@/app/api/purchases/route'
import { GET as read, PUT as submit, DELETE as removePurchase } from '@/app/api/purchases/[id]/route'
import { POST as returnPurchase } from '@/app/api/purchases/[id]/return/route'
import { DELETE as remove, PUT as edit } from '@/app/api/purchases/[id]/items/[itemId]/route'
import { POST as append } from '@/app/api/purchases/[id]/items/route'
import { POST as receive } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as order } from '@/app/api/purchase-orders/route'
import { POST as invoice } from '@/app/api/purchase-orders/[id]/create-invoice/route'
import { GET as history } from '@/app/api/items/[id]/cost-history/route'
import { GET as costs } from '@/app/api/items/[id]/supplier-costs/route'
import { GET as supplierCosts } from '@/app/api/suppliers/[id]/item-costs/route'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

test('US2 FR-019 AC-1 FR-031 AC-1 post direct quantities once at the commercial price, including serialised cartons', () =>
  purchasing(async ({ a, b, w, doc, line, sql, pg }) => {
    const buy = (item: object) => purchase(v1({ ...doc, items: [item] }))
    const post = (id: string, itemSerials = {}) => submit(req({ status: 'pending', itemSerials }), ctx(id))
    await result(buy({ ...line, quantity: '0.5' }), 400, 'UOM_QTY_INCREMENT')
    await sql('update item_units set quantity_increment=0.5 where tenant_id=$1 and id=$2', w.cartonMappingId)
    for (const quantity of ['2', '0.5']) {
      const { id } = await result(buy({ ...line, quantity, unitVersion: 2 }))
      expect((await result(post(id))).total).toBe(quantity === '2' ? '12.000' : '3.000')
      await result(post(id), 400)
    }
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1')).toEqual([{ current_stock: '60.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1')).toEqual([{ balance: '15.000' }])
    expect((await result(costs(req(), ctx(w.itemId))))[0]).toMatchObject({ lastCostPrice: '0.250', totalPurchasedQty: '60.000' })
    expect((await result(history(req(), ctx(w.itemId)))).data).toContainEqual(expect.objectContaining({
      conversionFactor: '24.000000000', commercialQuantity: '2.000', commercialUnitPrice: '6.000', purchasePrice: '0.250', commercialValue: '12.000',
    }))
    const s = await seedReferenceFixture(pg, a, 'S')
    const { id } = await result(buy({ ...line, itemId: s.itemId, itemUnitId: s.cartonMappingId }))
    await result(post(id, { [s.itemId]: 'D01-D11' }), 400, 'UOM_SERIAL_COUNT_MISMATCH')
    await result(post(id, { [s.itemId]: 'D01-D12' }))
    expect(await sql('select id from serial_number_movements where tenant_id=$1 and purchase_item_id is not null')).toHaveLength(12)
    await asAppUser(pg, b.tenantId, async () => {
      expect((await pg.query('select id from purchases where tenant_id=$1', [b.tenantId])).rows).toEqual([])
    })
  }), 240000)

test('US2 FR-028 AC-7 FR-062 AC-5 delayed replay, staged rollback, alternate packaging and independent source caps', () =>
  purchasing(async ({ a, sql, po, line, w, login, b, pg }) => {
    const o = await po({ ...line, unitPrice: '10' })
    const loose = { ...o.entry, itemUnitId: w.baseMappingId }
    const key = randomUUID()
    const combined = (total: string) => invoice(v1({ receiveItems: [loose], updateStock: true, total }, key), ctx(o.id))
    await result(combined('10.008'), 400, 'UOM_TOTAL_MISMATCH')
    expect(await sql('select id from purchase_receipts where tenant_id=$1')).toHaveLength(0)
    const first = await result(combined('0.417'))
    expect((await o.reload()).items[0]).toMatchObject({ receivedQuantity: null, receivedBaseQuantity: '1.000' })
    const { receivedItems: [r] } = await result(o.accept({ ...loose, receivedQuantity: '23' }))
    expect(r).toMatchObject({ receivedValue: '9.583', unitPrice: '0.417' })
    const claim = { purchaseReceiptItemId: r.id, baseQuantity: '23' }
    await result(o.bill([claim], 'bad'), 400, 'UOM_SNAPSHOT_INVALID')
    await result(o.bill([{ ...claim, baseQuantity: '24' }]), 400, 'UOM_INVOICE_OVER_QUANTITY')
    const last = await result(o.bill([claim]))
    const view = await result(read(req(), ctx(last.purchase.id)))
    expect(view.items[0]).toMatchObject({ unitPrice: '0.417', total: '9.583', baseQuantity: '23.000' })
    expect(await sql('select balance from suppliers where tenant_id=$1')).toEqual([{ balance: '10.000' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1')).toEqual([{ current_stock: '24.000' }])
    expect(await sql('select id from gl_entries where tenant_id=$1')).toEqual([])
    await sql(`insert into idempotency_keys(tenant_id,scope,key,user_id,request_hash,status,response_status,response_body,created_at)
      values ($1,'purchase-order.invoice',$2,$3,repeat('a',64),'done',200,'{}',now()-interval '8 days')`, key, a.userId)
    // Cache cleanup runs as maintenance. app_user has no DELETE grant here.
    expect((await pg.query("delete from idempotency_keys where tenant_id=$1 and created_at<now()-interval '7 days' returning key",
      [a.tenantId])).rows).toHaveLength(1)
    jest.mocked(logAndBroadcast).mockClear()
    expect(await result(combined('0.417'))).toEqual(first)
    await result(combined('1'), 400, 'UOM_SNAPSHOT_INVALID')
    await sql('update users set is_active=false where tenant_id=$1 and id=$2', a.userId)
    login()
    expect([403, 404]).toContain((await combined('0.417'))!.status)
    login(b)
    expect([400, 403, 404]).toContain((await combined('0.417'))!.status)
    expect(logAndBroadcast).not.toHaveBeenCalled()
    expect(await sql('select id from purchases where tenant_id=$1')).toHaveLength(2)
  }), 240000)

test('US2 FR-026 AC-4 linked drafts reserve exact shares, edit under the PO lock and submit saved inclusive tax and discounts', () =>
  purchasing(async ({ poWithTerms, doc, line, w, sql }) => {
    const [template] = await sql("insert into tax_templates(tenant_id,name) values ($1,'VAT') returning id")
    await sql(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
      values ($1,$2,'A',3.16,true),($1,$2,'B',2.10,true)`, template.id)
    await sql('update items set tax_template_id=$2 where tenant_id=$1 and id=$3', template.id, w.itemId)
    const o = await poWithTerms('0.080', { ...line, itemUnitId: w.baseMappingId, quantity: '3', unitPrice: '0.400',
      lineDiscount: '0.120' })
    await result(o.accept({ ...o.entry, itemUnitId: w.baseMappingId, receivedQuantity: '3',
      acceptedAssertion: { ...o.view.items[0].orderedComponents, eligibleCost: '1.000' } }), 400, 'UOM_TOTAL_MISMATCH')
    const { receivedItems: [r] } = await result(o.accept({ ...o.entry, itemUnitId: w.baseMappingId, receivedQuantity: '3' }))
    expect(r.acceptedComponents).toMatchObject({ netSubtotal: '0.950', total: '1.000', eligibleCost: '0.950',
      discounts: { line: '0.120', document: '0.080' } })
    await sql('update tax_template_items set rate=10 where tenant_id=$1')
    const claim = { purchaseReceiptItemId: r.id, baseQuantity: '2' }
    const draft = { ...doc, purchaseOrderId: o.id, items: [claim] }
    const key = randomUUID()
    const saved = await result(purchase(v1(draft, key)))
    expect(saved.status).toBe('draft')
    expect(await result(purchase(v1(draft, key)))).toEqual(saved)
    await result(o.bill([claim]), 400, 'UOM_INVOICE_OVER_QUANTITY')
    const { id } = saved
    const [item] = (await result(read(req(), ctx(id)))).items
    const change = (body: object) => edit(v1({ ...claim, baseQuantity: '1', ...body }),
      { params: Promise.resolve({ id, itemId: item.id }) })
    await result(change({ components: { ...item.allocatedComponents, total: '0.333' } }), 400, 'UOM_TOTAL_MISMATCH')
    await result(change({}))
    await result(append(v1({ ...claim, baseQuantity: '3' }), ctx(id)), 400, 'UOM_INVOICE_OVER_QUANTITY')
    await result(submit(req({ status: 'pending' }), ctx(id)))
    await result(o.bill([claim]))
    const values = await sql(`select allocated_components as v from purchase_items where tenant_id=$1 order by total`)
    for (const [i, row] of values.entries()) {
      const net = ['0.317', '0.633'][i]
      expect(row.v).toMatchObject({ netSubtotal: net, eligibleCost: net,
        discounts: { line: ['0.040', '0.080'][i], document: ['0.027', '0.053'][i] },
        taxComponents: expect.arrayContaining(['A', 'B'].map((name, j) => expect.objectContaining({
          name, inclusive: true, amount: [['0.010', '0.007'], ['0.020', '0.013']][i][j],
        }))) })
    }
    expect(values).toHaveLength(2)
    expect(await sql('select balance from suppliers where tenant_id=$1')).toEqual([{ balance: '1.000' }])
  }), 240000)

test('US2 FR-028 AC-4–7 fresh keys consume only unbilled accepted sources', () =>
  purchasing(async ({ po, line, sql }) => {
    const o = await po({ ...line, quantity: '10' })
    const claim = (purchaseReceiptItemId: string, baseQuantity: string) => ({ purchaseReceiptItemId, baseQuantity })
    const { receivedItems: [a] } = await result(o.accept({ ...o.entry, receivedQuantity: '4' }))
    expect((await result(o.bill([claim(a.id, '96')]))).purchase.total).toBe('24.000')
    expect((await o.reload()).status).toBe('partially_received')
    await result(o.bill([claim(a.id, '1')]), 400, 'UOM_INVOICE_OVER_QUANTITY')
    const { receivedItems: [b] } = await result(o.accept({ ...o.entry, receivedQuantity: '6' }))
    await result(o.bill([claim(b.id, '72'), claim(b.id, '73')]), 400, 'UOM_INVOICE_OVER_QUANTITY')
    const key = randomUUID()
    const items = [claim(b.id, '144')]
    const saved = await result(o.bill(items, key))
    expect(saved.purchase.total).toBe('36.000')
    expect((await o.reload()).status).toBe('invoice_created')
    expect(await sql('select balance from suppliers where tenant_id=$1')).toEqual([{ balance: '60.000' }])
    // Model the released allocation. T106 owns the actual cancellation and compensation.
    await sql("update purchases set status='cancelled' where tenant_id=$1 and id=$2", saved.purchase.id)
    expect(await result(o.bill(items, key))).toEqual(saved)
    await result(o.bill([claim(b.id, '1')], key), 400, 'UOM_SNAPSHOT_INVALID')
    expect((await o.reload()).items[0].billableValue).toBe('36.000')
    expect((await result(o.bill(items))).purchase.id).not.toBe(saved.purchase.id)
    expect(await sql("select sum(total) as total from purchases where tenant_id=$1 and status!='cancelled'")).toEqual([{ total: '60.000' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1')).toEqual([{ current_stock: '240.000' }])
    await sql(`insert into purchases(tenant_id,purchase_no,purchase_order_id,branch_id,supplier_id,warehouse_id)
      select $1,'legacy',id,branch_id,supplier_id,warehouse_id from purchase_orders where tenant_id=$1 and id=$2`, o.id)
    await result(o.bill(items), 400, 'UOM_SNAPSHOT_INVALID')
  }), 240000)

test('legacy receipt dialogs consume whole outstanding sources once and submit a linked draft', () =>
  purchasing(async ({ po, line, doc, sql, foreign }) => {
    const [old] = await sql(`insert into purchase_orders(tenant_id,branch_id,order_no,supplier_id,warehouse_id,status)
      select $1,branch_id,'old',$2,id,'confirmed' from warehouses where tenant_id=$1 and id=$3 returning id`,
      doc.supplierId, doc.warehouseId)
    const [oldItem] = await sql(`insert into purchase_order_items(tenant_id,purchase_order_id,item_id,item_name,quantity,unit_price,total)
      values ($1,$2,$3,'Old',2,1,2) returning id`, old.id, line.itemId)
    await sql(`insert into purchases(tenant_id,branch_id,purchase_no,supplier_id,warehouse_id,purchase_order_id)
      select $1,branch_id,'old',supplier_id,warehouse_id,id from purchase_orders where tenant_id=$1 and id=$2`, old.id)
    await result(receive(req({ items: [{ itemId: oldItem.id, receivedQuantity: 1 }] }), ctx(String(old.id))))
    await result(invoice(req({}), ctx(String(old.id))), 400, 'UOM_SNAPSHOT_INVALID')
    const o = await po({ ...line, quantity: '10' })
    const itemId = o.entry.itemId
    const legacy = { supplierBillDate: null, supplierInvoiceNo: null, notes: null }
    const entry = { itemId, receivedQuantity: 4, itemUnitId: foreign.cartonMappingId }
    await result(receive(req({ items: [entry] }), ctx(o.id)), 400, 'UOM_REFERENCE_INVALID')
    await result(invoice(req({ receiveItems: [entry] }), ctx(o.id)), 400, 'UOM_REFERENCE_INVALID')
    await result(receive(req({ ...legacy, items: [{ itemId, receivedQuantity: 4 }] }), ctx(o.id)))
    const all = await result(invoice(req({ ...legacy, receivedQuantities: { [itemId]: '6' } }), ctx(o.id)))
    expect(all.purchase.total).toBe('60.000')
    expect((await o.reload()).status).toBe('invoice_created')
    const full = await po()
    await result(full.accept())
    expect((await result(invoice(req({ receivedQuantities: {} }), ctx(full.id)))).purchase.total).toBe('6.000')
    const last = await po()
    await result(last.accept())
    const draft = () => purchase(req({ ...doc, ...legacy, purchaseOrderId: last.id,
      items: [{ itemId: line.itemId, itemName: line.itemName, quantity: 1, unitPrice: 6, tax: 0 }] }))
    const { id } = await result(draft())
    await result(draft(), 400, 'UOM_INVOICE_OVER_QUANTITY')
    expect((await result(submit(req({ status: 'pending' }), ctx(id)))).total).toBe('6.000')
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1')).toEqual([{ current_stock: '48.000' }])
  }), 240000)

test('invoice-only serial posting locks the supplied identities and writes both sources', () =>
  purchasing(async ({ po, line, a, pg, sql }) => {
    const s = await seedReferenceFixture(pg, a, 'S')
    const o = await po({ ...line, itemId: s.itemId, itemUnitId: s.cartonMappingId })
    const { receivedItems: [r] } = await result(receive(v1({ items: [{ ...o.entry, itemUnitId: s.cartonMappingId }] }), ctx(o.id)))
    const claim = { purchaseReceiptItemId: r.id, baseQuantity: '12', serialIds: s.serialIds }
    await result(o.bill([claim]), 400, 'UOM_SERIAL_INVALID')
    const post = (serialIds: string[]) => invoice(v1({ items: [{ ...claim, serialIds }], updateStock: true }, randomUUID()), ctx(o.id))
    await result(post(s.serialIds.slice(1)), 400, 'UOM_SERIAL_COUNT_MISMATCH')
    await result(post(s.serialIds))
    expect(await sql('select id from serial_number_movements where tenant_id=$1 and purchase_receipt_item_id=$2 and purchase_item_id is not null', r.id)).toHaveLength(12)
  }), 240000)

test('legacy blanks, decimal refusals, scoped edits and draft locks', () =>
  purchasing(async ({ doc, line, w, foreign, queries, sql }) => {
    await result(order(req({ ...doc, notes: null, expectedDeliveryDate: null })))
    const { id } = await result(purchase(req({ ...doc, notes: null, supplierBillDate: null, supplierInvoiceNo: null })))
    const fee = { itemId: null, itemName: 'Fee', quantity: '1', unitPrice: '2' }
    const add = (row: object) => append(req(row), ctx(id))
    await result(add({ ...fee, quantity: '-2' }), 400, 'UOM_QTY_INVALID')
    await result(add({ ...fee, itemUnitId: null }), 400, 'UOM_REFERENCE_INVALID')
    await result(add({ ...fee, unitPrice: 'abc' }), 400, 'UOM_PRICE_INVALID')
    await result(purchase(v1({ ...doc, items: [{ ...line, tax: '-1' }] })), 400, 'UOM_PRICE_INVALID')
    for (const extra of [{ uomContractVersion: null }, { stockPosted: false }]) {
      await result(purchase(v1({ ...doc, items: [{ ...line, ...extra }] })), 400, 'UOM_SNAPSHOT_INVALID')
    }
    await result(add(fee))
    const [saved] = await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', id)
    const params = Promise.resolve({ id, itemId: String(saved.id) })
    await result(edit(req({ quantity: '2', unitPrice: '99999999999' }), { params }), 400, 'UOM_PRICE_INVALID')
    queries.length = 0
    await result(remove(req(), { params }))
    const locked = queries.findIndex(q => q.sql.includes('from purchases ') && q.sql.includes('for update'))
    expect(locked).toBeGreaterThanOrEqual(0)
    expect(queries.findIndex(q => q.sql.includes('delete from purchase_items'))).toBeGreaterThan(locked)
    queries.length = 0
    await result(add({ ...fee, itemId: w.itemId }))
    const lineLock = queries.findIndex(q => q.sql.includes('from purchase_items ') && q.sql.includes('for update'))
    expect(lineLock).toBeGreaterThanOrEqual(0)
    expect(queries.findIndex(q => q.sql.includes('from items ') && q.sql.includes('for update'))).toBeGreaterThan(lineLock)
    const [stock] = await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', id)
    const change = (body: object) => edit(req(body), { params: Promise.resolve({ id, itemId: String(stock.id) }) })
    await result(change({ itemUnitId: foreign.cartonMappingId }), 400, 'UOM_REFERENCE_INVALID')
    await sql('update item_units set version=version+1 where tenant_id=$1 and id=$2', w.baseMappingId)
    expect((await result(change({ quantity: '2' }))).unitVersion).toBe(2)
  }), 240000)

test('mixed taxes stay exact per line and per component, with grouped weighted cost', () =>
  purchasing(async ({ po, doc, line, sql, w, a, login }) => {
    const [t] = await sql("insert into tax_templates(tenant_id,name) values ($1,'VAT') returning id")
    await sql("insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate) values ($1,$2,'VAT',5)", t.id)
    await sql('update items set tax_template_id=$2,cost_price=0.20 where tenant_id=$1 and id=$3', t.id, w.itemId)
    await sql('update warehouse_stock set current_stock=48 where tenant_id=$1 and item_id=$2', w.itemId)
    const items = [line, line, { itemName: 'Freight', quantity: '1', unitPrice: '1', tax: '0.125' }]
    const expected = { total: '13.725', taxAmount: '0.725', taxBreakdown: expect.arrayContaining([
      expect.objectContaining({ taxName: 'VAT', amount: '0.600' }),
      expect.objectContaining({ taxName: 'Flat tax', amount: '0.125' }),
    ]) }
    const o = await po(...items)
    expect(o.view.total).toBe(expected.total)
    expect((await sql('select tax_breakdown from purchase_orders where tenant_id=$1 and id=$2', o.id))[0].tax_breakdown)
      .toEqual(expected.taxBreakdown)
    const buy = () => purchase(v1({ ...doc, items }))
    const priced = await result(buy())
    expect(priced).toMatchObject(expected)
    const { id } = priced
    expect(await result(submit(req({ status: 'pending' }), ctx(id)))).toMatchObject(expected)
    expect(await sql('select cost_price from items where tenant_id=$1 and id=$2', w.itemId)).toEqual([{ cost_price: '0.225' }])
    await sql("update users set role='cashier' where tenant_id=$1 and id=$2", a.userId)
    login(a, 'cashier')
    await result(buy(), 403, 'UOM_PERMISSION_DENIED')
  }), 240000)

test('B2/12 commercialLines preserve historical commercial terms and source identity after live mapping changes', () =>
  purchasing(async ({ a, b, w, po, sql, login, pg }) => {
    const o = await po({ itemId: w.itemId, itemName: 'W', itemUnitId: w.cartonMappingId, unitVersion: 1, unitPrice: '6', quantity: '2' })
    const { receivedItems: [r] } = await result(o.accept({ ...o.entry, receivedQuantity: '2' }))
    const billed = await result(o.bill([{ purchaseReceiptItemId: r.id, baseQuantity: '48' }]))
    await sql('update item_units set conversion_factor=20,selling_price=7,version=version+1 where tenant_id=$1 and id=$2', w.cartonMappingId)
    await sql('update items set cost_price=0.9,selling_price=1.5 where tenant_id=$1 and id=$2', w.itemId)
    expect(await sql('select conversion_factor::text as factor,selling_price::text as price,version from item_units where tenant_id=$1 and id=$2', w.cartonMappingId))
      .toEqual([{ factor: '20.000000000', price: '7.000', version: 2 }])
    expect(await sql('select cost_price::text as cost,selling_price::text as price from items where tenant_id=$1 and id=$2', w.itemId))
      .toEqual([{ cost: '0.900', price: '1.500' }])
    const expectedLine = {
      purchaseId: billed.purchase.id,
      supplierId: a.supplierId,
      itemId: w.itemId,
      quantity: '2.000',
      unitPrice: '6.000',
      total: '12.000',
      unitCode: 'carton',
      baseQuantity: '48.000',
      conversionFactor: '24.000000000',
      purchaseOrderItemId: o.entry.itemId,
      purchaseReceiptItemId: r.id,
      orderedUnitPrice: '6.000',
      orderedUnit: 'carton',
    }
    const expectedRow = {
      supplierId: a.supplierId,
      itemId: w.itemId,
      lastPurchaseId: billed.purchase.id,
      lastCostPrice: '0.250',
      totalPurchasedQty: '48.000',
      commercialLines: [expectedLine],
    }
    const byItem = await result(costs(req(), ctx(w.itemId)))
    const bySupplier = await result(supplierCosts(req(), ctx(a.supplierId)))
    expect(byItem).toHaveLength(1)
    expect(bySupplier.data).toHaveLength(1)
    expect(byItem[0]).toMatchObject(expectedRow)
    expect(bySupplier.data[0]).toMatchObject(expectedRow)
    login(b)
    expect(await result(costs(req(), ctx(w.itemId)))).toEqual([])
    expect(await result(supplierCosts(req(), ctx(a.supplierId)))).toMatchObject({ data: [], pagination: { total: 0 } })
    await asAppUser(pg, b.tenantId, async () => {
      expect((await pg.query('select id from item_supplier_costs where tenant_id=$1 and item_id=$2', [a.tenantId, w.itemId])).rows).toEqual([])
      expect((await pg.query('select id from purchase_items where tenant_id=$1 and purchase_id=$2', [a.tenantId, billed.purchase.id])).rows).toEqual([])
    })
  }), 240000)

test('Codex P1 #1 direct carton purchase cancellation from zero stock reverses base stock, cost history, and supplier stats', () =>
  purchasing(async ({ doc, line, w, sql }) => {
    const created = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '2' }] })))
    const submitted = await result(submit(req({ status: 'pending' }), ctx(created.id)))
    expect(submitted.total).toBe('12.000')
    const view = await result(read(req(), ctx(created.id)))
    const purchaseLine = view.items[0] as { id: string }
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])
    expect(await sql(
      "select source, purchase_item_id from item_cost_history where tenant_id=$1 and reference_id=$2 and source='purchase'",
      created.id,
    )).toEqual([{ source: 'purchase', purchase_item_id: purchaseLine.id }])

    const cancelRes = await submit(req({ status: 'cancelled', cancellationReason: 'codex-p1-cancel' }), ctx(created.id))
    if (!cancelRes) throw new Error('Expected response')
    expect(cancelRes.status).toBe(200)

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql(
      "select type, quantity, purchase_item_id from stock_movements where tenant_id=$1 and reference_type='purchase' and reference_id=$2 and type='out'",
      created.id,
    )).toEqual([{ type: 'out', quantity: '48.000', purchase_item_id: purchaseLine.id }])
    expect(await sql(
      "select source, purchase_item_id, quantity, purchase_price, commercial_value from item_cost_history where tenant_id=$1 and reference_id=$2 and source='purchase_cancellation'",
      created.id,
    )).toEqual([{
      source: 'purchase_cancellation',
      purchase_item_id: purchaseLine.id,
      quantity: '48.000',
      purchase_price: '0.250',
      commercial_value: '12.000',
    }])
    expect(await sql('select cost_price from items where tenant_id=$1 and id=$2', w.itemId))
      .toEqual([{ cost_price: '0.000' }])
    expect(await sql(
      'select total_purchased_qty from item_supplier_costs where tenant_id=$1 and item_id=$2 and supplier_id=$3',
      w.itemId,
      doc.supplierId,
    )).toEqual([{ total_purchased_qty: '0.000' }])
  }), 240000)

test('Codex P1 #1 direct carton purchase cancellation with pre-existing stock restores rounded weighted-average cost', () =>
  purchasing(async ({ doc, line, w, sql }) => {
    await sql('update warehouse_stock set current_stock=$2 where tenant_id=$1 and item_id=$3', '10.000', w.itemId)
    await sql('update items set cost_price=$2 where tenant_id=$1 and id=$3', '0.400', w.itemId)

    const created = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '2' }] })))
    await result(submit(req({ status: 'pending' }), ctx(created.id)))
    // Weighted average: (10000 * 400 + 12000 * 1000) / 58000 = 275.862... -> 0.276
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '58.000' }])
    expect(await sql('select cost_price from items where tenant_id=$1 and id=$2', w.itemId))
      .toEqual([{ cost_price: '0.276' }])

    const cancelRes = await submit(req({ status: 'cancelled', cancellationReason: 'codex-p1-weighted-cancel' }), ctx(created.id))
    if (!cancelRes) throw new Error('Expected response')
    expect(cancelRes.status).toBe(200)

    // Inverse weighted average in reversePurchaseStock: (58000 * 276 - 12000 * 1000) / 10000 = 400.8 -> 0.401
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '10.000' }])
    expect(await sql('select cost_price from items where tenant_id=$1 and id=$2', w.itemId))
      .toEqual([{ cost_price: '0.401' }])
  }), 240000)

test('Codex P1 #1 direct carton purchase cancellation refuses when stock has been consumed', () =>
  purchasing(async ({ doc, line, w, sql }) => {
    const created = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '2' }] })))
    await result(submit(req({ status: 'pending' }), ctx(created.id)))
    await sql('update warehouse_stock set current_stock=$2 where tenant_id=$1 and item_id=$3', '10.000', w.itemId)

    await result(submit(req({ status: 'cancelled', cancellationReason: 'codex-p1-consumed' }), ctx(created.id)), 400, 'INSUFFICIENT_STOCK')

    expect(await sql('select status from purchases where tenant_id=$1 and id=$2', created.id))
      .toEqual([{ status: 'pending' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '10.000' }])
    expect(await sql(
      "select id from stock_movements where tenant_id=$1 and reference_type='purchase' and reference_id=$2 and type='out'",
      created.id,
    )).toEqual([])
  }), 240000)

test('Codex P1 #1 receipt-backed structured PO invoice cancellation preserves stock and receipt and restores billable allowance', () =>
  purchasing(async ({ po, line, w, sql }) => {
    const o = await po({ ...line, quantity: '2' })
    const { receivedItems: [receivedLine] } = await result(o.accept({ ...o.entry, receivedQuantity: '2' }))
    const billed = await result(o.bill([{ purchaseReceiptItemId: receivedLine.id, baseQuantity: '48' }]))
    expect((await o.reload()).status).toBe('invoice_created')

    const stockBefore = await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId)
    const poItemBefore = await sql(
      'select received_quantity, received_base_quantity from purchase_order_items where tenant_id=$1 and id=$2',
      o.entry.itemId,
    )

    const cancelRes = await submit(req({ status: 'cancelled', cancellationReason: 'codex-p1-po-invoice-cancel' }), ctx(billed.purchase.id))
    if (!cancelRes) throw new Error('Expected response')
    expect(cancelRes.status).toBe(200)

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual(stockBefore)
    expect(await sql(
      'select received_quantity, received_base_quantity from purchase_order_items where tenant_id=$1 and id=$2',
      o.entry.itemId,
    )).toEqual(poItemBefore)

    const reloaded = await o.reload()
    expect(reloaded.status).toBe('fully_received')
    expect(reloaded.items[0]).toMatchObject({ billableBaseQuantity: '48.000', billableValue: '12.000' })

    const rebilled = await result(o.bill([{ purchaseReceiptItemId: receivedLine.id, baseQuantity: '48' }]))
    expect(rebilled.purchase.id).not.toBe(billed.purchase.id)
    expect((await o.reload()).status).toBe('invoice_created')
  }), 240000)

test('Codex P2 #3 DELETE /api/purchases/[id] refuses submitted and PO-linked drafts and deletes standalone unposted drafts', () =>
  purchasing(async ({ doc, line, w, po, sql }) => {
    // 1. Submitted direct purchase with item_cost_history.purchase_item_id FK row
    const direct = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '2' }] })))
    await result(submit(req({ status: 'pending' }), ctx(direct.id)))
    const directView = await result(read(req(), ctx(direct.id)))
    const directLineId = (directView.items[0] as { id: string }).id
    const costBefore = await sql(
      'select id, purchase_item_id from item_cost_history where tenant_id=$1 and purchase_item_id=$2',
      directLineId,
    )
    expect(costBefore).toHaveLength(1)

    const deleteSubmittedRes = await removePurchase(req(), ctx(direct.id))
    if (!deleteSubmittedRes) throw new Error('Expected response')
    expect(deleteSubmittedRes.status).toBe(400)
    expect(await sql('select id, status from purchases where tenant_id=$1 and id=$2', direct.id))
      .toEqual([{ id: direct.id, status: 'pending' }])
    expect(await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', direct.id))
      .toEqual([{ id: directLineId }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])
    expect(await sql(
      'select id, purchase_item_id from item_cost_history where tenant_id=$1 and purchase_item_id=$2',
      directLineId,
    )).toEqual(costBefore)

    // 2. PO-linked draft purchase
    const o = await po({ ...line, quantity: '1' })
    const { receivedItems: [receivedLine] } = await result(o.accept({ ...o.entry, receivedQuantity: '1' }))
    const poDraft = await result(purchase(v1({
      ...doc,
      purchaseOrderId: o.id,
      items: [{ purchaseReceiptItemId: receivedLine.id, baseQuantity: '24' }],
    }, randomUUID())))
    expect(poDraft.status).toBe('draft')

    const deletePoDraftRes = await removePurchase(req(), ctx(poDraft.id))
    if (!deletePoDraftRes) throw new Error('Expected response')
    expect(deletePoDraftRes.status).toBe(400)
    expect(await sql('select id, status, purchase_order_id from purchases where tenant_id=$1 and id=$2', poDraft.id))
      .toEqual([{ id: poDraft.id, status: 'draft', purchase_order_id: o.id }])
    expect(await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', poDraft.id))
      .toHaveLength(1)

    // 3. Clean standalone unposted draft purchase
    const standalone = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '2' }] })))
    expect(standalone.status).toBe('draft')
    expect(await sql('select paid_amount from purchases where tenant_id=$1 and id=$2', standalone.id))
      .toEqual([{ paid_amount: '0.000' }])

    const deleteStandaloneRes = await removePurchase(req(), ctx(standalone.id))
    if (!deleteStandaloneRes) throw new Error('Expected response')
    expect(deleteStandaloneRes.status).toBe(200)
    expect(await sql('select id from purchases where tenant_id=$1 and id=$2', standalone.id)).toEqual([])
    expect(await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', standalone.id)).toEqual([])
  }), 240000)

test('Codex P1 #4 supplier return on carton purchase deducts base quantity and persists historical UOM snapshot', () =>
  purchasing(async ({ doc, line, w, sql }) => {
    const created = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '2' }] })))
    const submitted = await result(submit(req({ status: 'pending' }), ctx(created.id)))
    expect(submitted.total).toBe('12.000')
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '12.000' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])

    const view = await result(read(req(), ctx(created.id)))
    const purchaseLine = view.items[0] as { id: string }

    const ret1 = await result(
      returnPurchase(
        req({ items: [{ purchaseItemId: purchaseLine.id, returnQuantity: 1 }], returnReason: 'defective' }),
        ctx(created.id),
      ),
      201,
    ) as { id: string }

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])

    const returnLines = await sql(
      'select id, quantity, base_quantity, conversion_factor, original_purchase_item_id, stock_posted from purchase_items where tenant_id=$1 and purchase_id=$2',
      ret1.id,
    )
    expect(returnLines).toHaveLength(1)
    const returnLineId = String(returnLines[0].id)
    expect(returnLines[0]).toMatchObject({
      quantity: '-1.000',
      base_quantity: '-24.000',
      conversion_factor: '24.000000000',
      original_purchase_item_id: purchaseLine.id,
      stock_posted: true,
    })

    expect(await sql(
      "select type, quantity, purchase_item_id from stock_movements where tenant_id=$1 and reference_id=$2 and type='out'",
      ret1.id,
    )).toEqual([{ type: 'out', quantity: '24.000', purchase_item_id: returnLineId }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '6.000' }])

    await result(
      returnPurchase(
        req({ items: [{ purchaseItemId: purchaseLine.id, returnQuantity: 1 }], returnReason: 'defective' }),
        ctx(created.id),
      ),
      201,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '0.000' }])

    await result(
      returnPurchase(
        req({ items: [{ purchaseItemId: purchaseLine.id, returnQuantity: 1 }], returnReason: 'defective' }),
        ctx(created.id),
      ),
      400,
    )
  }), 240000)

test('Codex P1 #4 supplier return refuses consumed stock and serialised carton items without partial writes', () =>
  purchasing(async ({ a, doc, line, w, sql, pg }) => {
    // Part 1: consumed stock
    const created = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '2' }] })))
    await result(submit(req({ status: 'pending' }), ctx(created.id)))
    const view = await result(read(req(), ctx(created.id)))
    const purchaseLine = view.items[0] as { id: string }
    await sql('update warehouse_stock set current_stock=$2 where tenant_id=$1 and item_id=$3', '10.000', w.itemId)

    await result(
      returnPurchase(
        req({ items: [{ purchaseItemId: purchaseLine.id, returnQuantity: 1 }], returnReason: 'defective' }),
        ctx(created.id),
      ),
      400,
      'INSUFFICIENT_STOCK',
    )
    expect(await sql('select id from purchases where tenant_id=$1 and is_return=true')).toEqual([])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '10.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '12.000' }])

    // Part 2: serialised carton item
    const s = await seedReferenceFixture(pg, a, 'S')
    const serialPurchase = await result(purchase(v1({
      ...doc,
      items: [{ ...line, itemId: s.itemId, itemUnitId: s.cartonMappingId, quantity: '1' }],
    })))
    await result(submit(req({ status: 'pending', itemSerials: { [s.itemId]: 'R01-R12' } }), ctx(serialPurchase.id)))
    const serialView = await result(read(req(), ctx(serialPurchase.id)))
    const sLine = serialView.items[0] as { id: string }

    await result(
      returnPurchase(
        req({ items: [{ purchaseItemId: sLine.id, returnQuantity: 1 }], returnReason: 'defective' }),
        ctx(serialPurchase.id),
      ),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await sql(
      'select id from purchases where tenant_id=$1 and is_return=true and return_against=$2',
      serialPurchase.id,
    )).toEqual([])
  }), 240000)

test('Codex P2 #2 PUT /api/purchases/[id]/items/[itemId] adapts legacy PO-linked draft edits and refuses repricing, over-claim, and UOM metadata', () =>
  purchasing(async ({ po, line, doc, w, sql }) => {
    const o = await po({ ...line, quantity: '2', unitPrice: '6' })
    await result(o.accept({ ...o.entry, receivedQuantity: '2' }))
    const { id } = await result(purchase(req({
      ...doc,
      purchaseOrderId: o.id,
      items: [{ itemId: line.itemId, itemName: line.itemName, quantity: 2, unitPrice: 6, tax: 0 }],
    })))
    const [saved] = await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', id)
    const itemRowId = String(saved.id)
    const params = Promise.resolve({ id, itemId: itemRowId })

    const edited = await result(edit(req({ quantity: 1, unitPrice: 6, tax: 0 }), { params }))
    expect(edited).toMatchObject({ quantity: '1.000', baseQuantity: '24.000', total: '6.000' })
    expect(await sql('select total from purchases where tenant_id=$1 and id=$2', id))
      .toEqual([{ total: '6.000' }])

    await result(edit(req({ quantity: 1, unitPrice: 5, tax: 0 }), { params }), 400, 'UOM_TOTAL_MISMATCH')
    await result(edit(req({ quantity: 3, unitPrice: 6, tax: 0 }), { params }), 400, 'UOM_INVOICE_OVER_QUANTITY')
    await result(edit(req({ quantity: 1, itemUnitId: w.baseMappingId }), { params }), 400, 'UOM_SNAPSHOT_INVALID')

    expect((await result(submit(req({ status: 'pending' }), ctx(id)))).total).toBe('6.000')
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '6.000' }])
  }), 240000)
