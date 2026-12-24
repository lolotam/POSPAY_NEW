/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { GET } from '../restaurant-orders/[id]/route'
import { buildSavedSplit } from '@/test-utils/restaurant-order-split'

async function refused(response:Response,status:number,body:object){
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject(body)
}

it('restaurant bill split returns',async()=>{
  const {f,rows,sale,detail,confirm}=splitScenario()
  const {body}=await confirm()
  const invoice=await (await sale(body)).json()
  const data=await (await detail(invoice.id)).json()
  const line=data.items.find((i:{itemName:string})=>i.itemName==='Burger')
  const refund={warehouseId:f.a1.warehouseId,posOpeningEntryId:f.openings[0].id,isReturn:true,
    returnAgainst:invoice.id,subtotal:'-3.000',total:'-3.000',refundMethod:'cash',refundAmount:'3.000',
    cartItems:[{itemId:line.itemId,name:line.itemName,originalSaleItemId:line.id,unitPrice:'3.000',quantity:-1}]}
  const share={...refund,subtotal:'-0.150',total:'-0.150',refundAmount:'0.150',
    cartItems:[{...refund.cartItems[0],quantity:undefined,quantityShare:{numerator:'1',denominator:'20'}}]}
  const before=await rows('select current_stock,reserved_stock from warehouse_stock where item_id=$1',[line.itemId])
  for(const change of [{quantity:1},{quantity:-1,quantityShare:share.cartItems[0].quantityShare},
    {quantityShare:{numerator:'-1',denominator:'20'}},{quantityShare:{numerator:'2',denominator:'40'}},
    {originalSaleItemId:crypto.randomUUID()}]){
    const result=await sale({...share,cartItems:[{...share.cartItems[0],...change}]})
    if ('originalSaleItemId' in change) await refused(result,400,{error:'SPLIT_RETURN_SOURCE'})
    else if (change.quantity!==undefined || change.quantityShare?.numerator==='-1')
      await refused(result,400,{issue:{code:'VALIDATION_FAILED'}})
    else await refused(result,400,{code:'SPLIT_RETURN_QUANTITY'})
  }
  expect(await rows('select current_stock,reserved_stock from warehouse_stock where item_id=$1',[line.itemId])).toEqual(before)
  expect(await rows('select id from refunds where original_sale_id=$1',[invoice.id])).toEqual([])
  for(let i=0;i<20;i++){
    const key=crypto.randomUUID()
    const response=await sale(share,key)
    expect(response.status).toBe(200)
    expect((await sale(share,key)).status).toBe(200)
  }
  await refused(await sale(refund),400,{code:'RETURN_ITEM_OVER_QUANTITY'})
  await refused(await sale(share),400,{code:'RETURN_ITEM_OVER_QUANTITY'})
  expect(await rows('select restaurant_bill_part_id,sum(total) amount from sales where is_return group by restaurant_bill_part_id'))
    .toEqual([{restaurant_bill_part_id:body.restaurantBillPartId,amount:'3.000'}])
  expect(await rows('select sum(amount) amount from refunds where original_sale_id=$1',[invoice.id])).toEqual([{amount:'3.000'}])
  expect(await rows(`select count(*)::int n,sum(p.amount) amount from payments p
    join sales s on s.id=p.sale_id and s.tenant_id=p.tenant_id and s.branch_id=p.branch_id
    where s.return_against=$1 and p.method='cash' and p.amount<0`,[invoice.id]))
    .toEqual([{n:20,amount:'-3.000'}])
  await expect(rows(`update payments set amount=1 where sale_id in
    (select id from sales where return_against=$1)`,[invoice.id])).rejects.toMatchObject({code:'23503'})
  expect(await rows('select sum(quantity) q,sum(restaurant_allocated_cost) cost from sale_items where original_sale_item_id=$1',[line.id]))
    .toEqual([{q:'-1.000',cost:'0.025'}])
},120000)


it('returns the zero tick without releasing a reserved serial or allowing a second refund',async()=>{
  const {f,rows,confirm,sale,singleProduct}=await freshSplitScenario()
  await singleProduct(f.serialized)
  const {body}=await confirm(undefined,3)
  const invoice=await (await sale(body)).json()
  const [line]=await rows('select id,quantity from sale_items where sale_id=$1',[invoice.id])
  expect(line.quantity).toBe('0.000')
  const refund={warehouseId:f.a1.warehouseId,posOpeningEntryId:f.openings[0].id,isReturn:true,
    returnAgainst:invoice.id,subtotal:'-'+body.total,total:'-'+body.total,refundAmount:body.total,refundMethod:'cash',
    cartItems:[{itemId:f.serialized.id,name:f.serialized.name,unitPrice:'1.000',originalSaleItemId:line.id,
      quantityShare:{numerator:'1',denominator:'3'}}]}
  const invalid=await sale({...refund,cartItems:[{...refund.cartItems[0],serialNumberIds:[f.serial.id]}]})
  await refused(invalid,400,{code:'SPLIT_RETURN_SERIAL'})
  expect((await sale(refund)).status).toBe(200)
  await refused(await sale(refund),400,{code:'RETURN_ITEM_OVER_QUANTITY'})
  expect(await rows('select status from item_serial_numbers where id=$1',[f.serial.id])).toEqual([{status:'reserved'}])
  expect(await rows('select current_stock,reserved_stock from warehouse_stock where item_id=$1',[f.serialized.id]))
    .toEqual([{current_stock:'1.000',reserved_stock:'1.000'}])
},120000)

it('separates store credit and later cash, rejects a closed drawer and refunds exactly once',async()=>{
  const {f,rows,sale,collect,confirm}=await freshSplitScenario()
  const {body}=await confirm(f.unlimited.id)
  const invoice=await (await sale({...body,paymentMethod:'credit',amountPaid:'0.000'})).json()
  const [line]=await rows('select id,item_id from sale_items where sale_id=$1 and item_name=$2',[invoice.id,'Burger'])
  const refund={warehouseId:f.a1.warehouseId,posOpeningEntryId:f.openings[0].id,isReturn:true,customerId:f.unlimited.id,
    returnAgainst:invoice.id,subtotal:'-3.000',total:'-3.000',refundMethod:'cash',refundAmount:'3.000',
    cartItems:[{itemId:line.item_id,name:'Burger',originalSaleItemId:line.id,unitPrice:'3.000',quantityShare:{numerator:'1',denominator:'1'}}]}
  await refused(await sale(refund),400,{code:'REFUND_SPLIT_UNKNOWN_METHOD'})
  expect((await collect(invoice.id,'3.250')).status).toBe(200)
  await rows("update pos_opening_entries set status='closed' where id=$1",[f.openings[0].id])
  try{
    await refused(await sale(refund),409,{reason:'SHIFT_NOT_OPEN'})
    // Without an explicit opening the cashier's other open shift is in A2.
    await refused(await sale({...refund,posOpeningEntryId:undefined}),409,{reason:'WAREHOUSE_MISMATCH'})
  }finally{await rows("update pos_opening_entries set status='open' where id=$1",[f.openings[0].id])}
  expect(await rows('select id from refunds where original_sale_id=$1',[invoice.id])).toEqual([])
  expect((await sale({...refund,refundMethod:'credit'})).status).toBe(200)
  expect(await rows('select method,amount from refunds where original_sale_id=$1',[invoice.id]))
    .toEqual([{method:'credit',amount:'3.000'}])
},120000)


it('uses the invoice tax share and refuses a cash refund larger than the new drawer',async()=>{
  const {f,t7,rows,confirm,sale}=await freshSplitScenario()
  const source=t7.sources[0]
  const template=crypto.randomUUID()
  await rows("insert into tax_templates(id,tenant_id,name) values($1,$2,'T7 exclusive')",[template,f.a.tenantId])
  await rows(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,account_id)
    values($1,$2,'A',5,$3),($1,$2,'B',5,$3)`,[f.a.tenantId,template,f.accounts.accounts.income])
  await rows('update items set tax_template_id=$1 where id=$2',[template,source.itemId])
  await rows('update restaurant_orders set tax_amount=0.300,total=5.550 where id=$1',[t7.order.id])
  const {body}=await confirm()
  expect(await rows(`select jsonb_array_length(tax_breakdown) as components,
    (tax_breakdown->0->>'amount')::numeric(14,3) as amount from restaurant_bill_parts where id=$1`,
    [body.restaurantBillPartId])).toEqual([{components:1,amount:'0.300'}])
  const id = t7.order.id
  const response = await GET(new NextRequest(`http://localhost/api/restaurant-orders/${id}`), {
    params: Promise.resolve({ id }),
  })
  expect(response.status).toBe(200)
  const { split } = await response.json()
  const expectedSplit = buildSavedSplit([{
    id: body.restaurantBillPartId,
    partNo: 1,
    subtotal: '3.250',
    discountAmount: '0.000',
    taxAmount: '0.300',
    tipAmount: '0.000',
    serviceAmount: null,
    chargedFee: undefined,
    total: '3.550',
    taxBreakdown: [{ taxName: expect.stringMatching(/^[AB]$/), rate: 5,
      accountId: f.accounts.accounts.income, includedInPrice: false, amount: '0.300' }],
    lines: body.cartItems.map(line => {
      const taxAmount = line.restaurantOrderItemId === source.id ? '0.300' : '0.000'
      return {
        id: line.restaurantBillPartLineId,
        restaurantOrderItemId: line.restaurantOrderItemId,
        quantityNumerator: '1', quantityDenominator: '1', postingQuantity: '1.000',
        grossAmount: line.total, discountAmount: '0.000', taxAmount,
        total: taxAmount === '0.300' ? '3.300' : '0.250',
        serviceEligibleBase: null,
      }
    }).sort((a, b) => a.id.localeCompare(b.id)),
  }], { allocationDigest: body.allocationDigest })
  const [part] = split.parts
  expect({ ...split, parts: [{ ...part, chargedFee: part.chargedFee }] }).toStrictEqual(expectedSplit)
  const invoice=await (await sale({...body,tax:'0.300'})).json()
  expect(invoice.total).toBe('3.550')
  const [line]=await rows('select id from sale_items where sale_id=$1 and item_id=$2',[invoice.id,source.itemId])
  await rows("update pos_opening_entries set status='closed' where id=$1",[f.openings[0].id])
  const newer=await f.a1.open(f.cashier,'REFUND-EMPTY')
  await rows('update pos_opening_balances set opening_amount=0 where opening_entry_id=$1',[newer.id])
  const refund={warehouseId:f.a1.warehouseId,posOpeningEntryId:newer.id,isReturn:true,returnAgainst:invoice.id,
    subtotal:'-3.000',tax:'0.300',total:'-3.300',refundMethod:'cash',refundAmount:'3.300',
    cartItems:[{itemId:source.itemId,name:source.itemName,originalSaleItemId:line.id,unitPrice:'3.000',
      quantityShare:{numerator:'1',denominator:'1'}}]}
  await refused(await sale(refund),400,{code:'REFUND_CASH_EXCEEDS_DRAWER'})
  expect(await rows('select id from refunds where original_sale_id=$1',[invoice.id])).toEqual([])
  await rows('update pos_opening_balances set opening_amount=3.300 where opening_entry_id=$1',[newer.id])
  const accepted=await sale(refund)
  expect(accepted.status).toBe(200)
  expect(await rows('select tax_amount,total from sales where return_against=$1',[invoice.id]))
    .toEqual([{tax_amount:'0.300',total:'3.300'}])
},120000)
