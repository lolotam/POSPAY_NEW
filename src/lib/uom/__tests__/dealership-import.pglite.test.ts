/** @jest-environment node */
import { ctx, purchasing, req, result } from '../test-support/purchasing'
import { POST as create } from '@/app/api/vehicle-imports/route'
import { PUT as update } from '@/app/api/vehicle-imports/[id]/route'
import { POST as calculate } from '@/app/api/vehicle-imports/[id]/calculate-tax/route'

test('US2 FR-024 AC-2 foreign CIF never changes company currency or the accepted carton', () =>
  purchasing(async ({ po, a, b, pg, w, sql }) => {
    const order = await po()
    const body = { purchaseOrderId: order.id, cifCurrency: 'USD', fobValue: '100', exchangeRate: '0.310' }
    const { id } = await result(create(req(body)), 201)
    await sql('update item_units set conversion_factor=20, version=2 where tenant_id=$1 and id=$2', w.cartonMappingId)
    await result(update(req({ ...body, freightCost: '5' }), ctx(id)))
    await result(calculate(req({ insuranceCost: '1' }), ctx(id)))
    await result(create(req({ ...body, cifCurrency: 'XYZ' })), 400)
    const [other] = (await pg.query<{ id: string }>(`insert into purchase_orders(tenant_id,branch_id,order_no,supplier_id,warehouse_id)
      values ($1,$2,'F',$3,$4) returning id`, [b.tenantId, b.branchId, b.supplierId, b.warehouseId])).rows
    await result(update(req({ purchaseOrderId: other.id }), ctx(id)), 400)
    expect(await sql('select cif_currency,purchase_order_id from vehicle_imports where tenant_id=$1'))
      .toEqual([{ cif_currency: 'USD', purchase_order_id: order.id }])
    const { receivedItems: [r] } = await result(order.accept())
    const claim = [{ purchaseReceiptItemId: r.id, baseQuantity: '24' }]
    expect((await result(order.bill(claim))).purchase).toMatchObject({ tenantId: a.tenantId, total: '6.000' })
    await result(order.bill(claim), 400, 'UOM_INVOICE_OVER_QUANTITY')
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1')).toEqual([{ current_stock: '24.000' }])
    expect(await sql("select allocated_components->>'currency' as c from purchase_items where tenant_id=$1")).toEqual([{ c: 'KWD' }])
  }), 240000)
