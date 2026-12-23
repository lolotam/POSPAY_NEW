/** @jest-environment node */
import { NextRequest } from 'next/server'
import { ctx, purchasing, req, result, v1 } from '../test-support/purchasing'
import { POST as quote } from '@/app/api/supplier-quotations/route'
import { PUT as transition } from '@/app/api/supplier-quotations/[id]/route'
import { GET as compare } from '@/app/api/supplier-quotations/compare/route'
import { POST as convert } from '@/app/api/supplier-quotations/[id]/convert-to-po/route'
import { POST as requisition } from '@/app/api/purchase-requisitions/[id]/convert-to-po/route'
import { PUT as edit } from '@/app/api/purchase-orders/[id]/items/[itemId]/route'

test('US2 FR-030 AC-1–3 rank packages, retain accepted terms and convert legacy requests at factor one', () =>
  purchasing(async ({ a, w, foreign, doc, line, sql, confirm }) => {
    const [pack] = await sql(`with u as (insert into units_of_measure(tenant_id,code,name_en,name_ar)
      values ($1,'pack','Pack','Pack') returning id)
      insert into item_units(tenant_id,item_id,unit_id,conversion_factor,quantity_increment,allow_purchase,allow_sale,allow_consumption,is_base,is_default_purchase,is_default_sale,is_active,version)
      select $1,$2,id,12,1,true,true,false,false,false,false,true,1 from u returning id`, w.itemId)
    const [supplier] = await sql("insert into suppliers(tenant_id,name) values ($1,'Other') returning id")
    const create = (items: object[], supplierId: unknown = a.supplierId) => quote(v1({ supplierId, items }))
    const first = await result(create([line, { ...line, itemUnitId: w.baseMappingId, unitPrice: '0.30' }]), 201)
    const second = await result(create([{ ...line, itemUnitId: pack.id, quantity: '2', unitPrice: '2.88' }], supplier.id), 201)
    const { comparison: [row] } = await result(compare(new NextRequest('http://localhost/api?ids=' + first.id + ',' + second.id)))
    expect(row.bestQuotationId).toBe(second.id)
    expect(row.offers).toMatchObject([{ baseCost: '0.240', quantity: '2.000', unitPrice: '2.880', total: '5.760' },
      { baseCost: '0.250', unitPrice: '6.000' }, { baseCost: '0.300' }])
    await sql('update item_units set allow_purchase=false where tenant_id=$1 and id=$2', pack.id)
    await result(create([{ ...line, itemUnitId: pack.id }]), 400, 'UOM_CONTEXT_NOT_ALLOWED')
    await result(create([{ ...line, itemUnitId: foreign.cartonMappingId }]), 400)
    const q = await result(create([{ ...line, quantity: '3' }]), 201)
    for (const status of ['submitted', 'received']) await result(transition(req({ status }), ctx(q.id)))
    await sql('update item_units set conversion_factor=20, version=2 where tenant_id=$1 and id=$2', w.cartonMappingId)
    const { purchaseOrderId } = await result(convert(req({ warehouseId: doc.warehouseId }), ctx(q.id)), 201)
    expect((await confirm(purchaseOrderId)).items[0]).toMatchObject({ quantity: '3.000', baseQuantity: '72.000', total: '18.000' })
    const [pr] = await sql("insert into purchase_requisitions(tenant_id,requisition_no,status) values ($1,'R','approved') returning id")
    const [item] = await sql(`insert into purchase_requisition_items(tenant_id,requisition_id,item_id,item_name,quantity,estimated_unit_price)
      values ($1,$2,$3,'W',2,1) returning id`, pr.id, w.itemId)
    const { purchaseOrderId: id } = await result(requisition(req({ ...doc, itemIds: [item.id] }), ctx(String(pr.id))), 201)
    const [draft] = await sql('select id,item_unit_id from purchase_order_items where tenant_id=$1 and purchase_order_id=$2', id)
    expect(draft.item_unit_id).toBe(w.baseMappingId)
    await result(edit(req({ quantity: '3' }), { params: Promise.resolve({ id, itemId: String(draft.id) }) }))
    expect((await confirm(id)).items[0].baseQuantity).toBe('3.000')
    expect(await sql('select id from stock_movements where tenant_id=$1')).toEqual([])
  }), 240000)
