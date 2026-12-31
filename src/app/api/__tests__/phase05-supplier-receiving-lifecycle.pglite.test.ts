/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { ctx, purchasing, req, result, v1 } from '@/lib/uom/test-support/purchasing'
import { GET as suppliers, POST as createSupplier } from '@/app/api/suppliers/route'
import { POST as quote } from '@/app/api/supplier-quotations/route'
import { PUT as changeQuote } from '@/app/api/supplier-quotations/[id]/route'
import { POST as convertQuote } from '@/app/api/supplier-quotations/[id]/convert-to-po/route'
import { POST as receiveOrder } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as billOrder } from '@/app/api/purchase-orders/[id]/create-invoice/route'
import { GET as report } from '@/app/api/reports/supplier-performance/route'

it('S024/S026/S027/S030 traces the chosen supplier through 3+2 receipt, billing and a report that excludes inactive documents', () =>
  purchasing(async ({ a, b, confirm, doc, line, login, pg, sql, w }) => {
    const name = 'Phase 05 consignment supplier'
    login(b)
    const foreign = await result(createSupplier(req({ name })))
    login(a)
    const supplier = await result(createSupplier(req({ name })))
    expect(supplier.id).not.toBe(foreign.id)
    const search = new NextRequest('http://localhost/api/suppliers?' + new URLSearchParams({ search: name }))
    const listing = await result(suppliers(search))
    expect(listing.data).toMatchObject([{ id: supplier.id, name }])
    expect(listing.data).toHaveLength(1)

    const unit = { itemUnitId: w.baseMappingId, unitVersion: 1 }
    const items = [{ ...line, ...unit, quantity: '5' }]
    const chosen = await result(quote(v1({ supplierId: supplier.id, items })), 201)
    const rejected = await result(quote(v1({ supplierId: a.supplierId, items })), 201)
    for (const id of [chosen.id, rejected.id]) {
      for (const status of ['submitted', 'received']) await result(changeQuote(req({ status }), ctx(id)))
    }
    await result(changeQuote(req({ status: 'rejected' }), ctx(rejected.id)))
    expect((await convertQuote(req({ warehouseId: doc.warehouseId }), ctx(rejected.id)))?.status).toBe(400)
    expect(await sql('select id from purchase_orders where tenant_id=$1')).toEqual([])

    const { purchaseOrderId } = await result(convertQuote(req({ warehouseId: doc.warehouseId }), ctx(chosen.id)), 201)
    const order = await confirm(purchaseOrderId)
    expect(order).toMatchObject({ supplierId: supplier.id, warehouseId: doc.warehouseId, total: '30.000' })
    expect(order.items).toMatchObject([{ itemId: w.itemId, quantity: '5.000' }])
    expect(order.items).toHaveLength(1)
    const accept = (receivedQuantity: string) => receiveOrder(v1({
      updateStock: true, items: [{ ...unit, itemId: order.items[0].id, receivedQuantity }],
    }), ctx(purchaseOrderId))
    const physical = () => sql('select current_stock from warehouse_stock where tenant_id=$1 and warehouse_id=$2 and item_id=$3', a.warehouseId, w.itemId)
    expect(await result(accept('3'))).toMatchObject({ status: 'partially_received' })
    expect(await physical()).toEqual([{ current_stock: '3.000' }])
    expect(await result(accept('2'))).toMatchObject({ status: 'fully_received' })
    expect((await accept('2'))?.status).toBe(400)
    expect(await physical()).toEqual([{ current_stock: '5.000' }])
    const receiptLines = await sql(`select l.id, l.base_quantity_accepted from purchase_receipt_items l
      join purchase_receipts r on r.tenant_id=l.tenant_id and r.id=l.receipt_id
      where l.tenant_id=$1 and r.purchase_order_id=$2 order by l.base_quantity_accepted`, purchaseOrderId)
    expect(receiptLines.map(l => l.base_quantity_accepted)).toEqual(['2.000', '3.000'])
    const invoice = await result(billOrder(v1({ items: receiptLines.map(l => ({
      purchaseReceiptItemId: l.id, baseQuantity: l.base_quantity_accepted,
    })) }, randomUUID()), ctx(purchaseOrderId)))
    expect(invoice.purchase).toMatchObject({ supplierId: supplier.id, purchaseOrderId, total: '30.000' })
    expect(await physical()).toEqual([{ current_stock: '5.000' }])

    await pg.query(`insert into purchase_orders (tenant_id, supplier_id, warehouse_id, branch_id, order_no, total, status)
      values ($1,$2,$3,$4,'EXCLUDED-DRAFT',123,'draft'),($1,$2,$3,$4,'EXCLUDED-CANCELLED',456,'cancelled')`,
    [a.tenantId, supplier.id, a.warehouseId, a.branchId])
    await pg.query(`insert into purchases (tenant_id, supplier_id, warehouse_id, branch_id, purchase_no, total, status)
      values ($1,$2,$3,$4,'EXCLUDED-DRAFT',123,'draft'),($1,$2,$3,$4,'EXCLUDED-CANCELLED',456,'cancelled')`,
    [a.tenantId, supplier.id, a.warehouseId, a.branchId])
    await pg.query(`insert into purchases (tenant_id, supplier_id, warehouse_id, branch_id, purchase_no, total, status)
      values ($1,$2,$3,$4,'CONTROL-ONLY',789,'pending')`, [b.tenantId, foreign.id, b.warehouseId, b.branchId])
    const endpoint = 'http://localhost/api/reports/supplier-performance'
    const active = await result(report(new NextRequest(endpoint)))
    expect(active).toHaveLength(1)
    expect(active).toMatchObject([{ id: supplier.id, totalOrderValue: '30.000', totalPurchased: '30.000', outstandingBalance: '30.000' }])
    expect(active.map((row: { totalOrders: unknown; totalInvoices: unknown }) => [Number(row.totalOrders), Number(row.totalInvoices)]))
      .toEqual([[1, 1]])
    expect(await result(report(new NextRequest(`${endpoint}?from=2000-01-01&to=2000-01-02`)))).toEqual([])
  }), 240_000)
