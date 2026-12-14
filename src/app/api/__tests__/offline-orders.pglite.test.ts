/** @jest-environment node */
import { NextResponse } from 'next/server'
import {setup,enroll,pair,origin} from '@/lib/db/test-support/offline-fixture'
import {authenticated} from '@/lib/pos/offline/device'
import {requireBranchAccess} from '@/lib/branches/scope'
import {writeOrder} from '@/lib/pos/offline/orders'

it('persists original identities, held changes and exact versions only in the opening of the actor',async()=>{
 const f=await setup()
 try{
  const {deviceId}=await enroll(f,pair())
  const op=f.openings[0]
  const scope={deviceId,tenantId:f.a.tenantId,openingId:op.id,branchId:op.branchId,warehouseId:op.warehouseId,posProfileId:op.posProfileId,clientOrderId:crypto.randomUUID()}
  const send=(operation:string,body:object,extra:object={})=>authenticated(new Request(origin,{headers:{host:'kitchen-a.test'}}),requireBranchAccess,async c=>
     NextResponse.json(await writeOrder(c,{...scope,...extra,operation,body})))
  const line={id:crypto.randomUUID(),itemId:f.a1.line.itemId,quantity:2,unitPrice:'1.250',notes:'hot'}
  const create={orderType:'takeaway',items:[line]}
  expect((await send('order.create',create,{openingId:f.openings[3].id})).ok).toBe(false)
  expect((await send('order.create',{...create,items:[{...line,itemId:f.b1.line.itemId}]})).ok).toBe(false)
  const created=await (await send('order.create',create)).json()
  expect(created).toMatchObject({clientOrderId:scope.clientOrderId,originDeviceId:deviceId,items:[{id:line.id,quantity:2,notes:'hot'}]})
  const update=(operation:string,body:object,baseVersion=created.updatedAt)=>send(operation,body,{restaurantOrderId:created.id,baseVersion})
  const header=await (await update('order.update',{orderType:'delivery',deliveryAddress:'Street'})).json()
  expect(header.orderType).toBe('delivery')
  expect((await update('line.remove',{id:line.id})).status).toBe(409)
  const added=await (await update('line.add',{...line,id:crypto.randomUUID()},header.updatedAt)).json()
  expect(added.items).toHaveLength(2)
  const changed=await (await update('line.update',{id:line.id,quantity:1},added.updatedAt)).json()
  expect(changed.items.find((i:{id:string})=>i.id===line.id).quantity).toBe(1)
  expect((await update('line.remove',{id:f.b1.line.id},changed.updatedAt)).ok).toBe(false)
  expect((await update('line.remove',{id:line.id},changed.updatedAt)).ok).toBe(true)
  expect((await f.pg.query('select quantity from restaurant_order_items where tenant_id=$1 and id=$2',[f.b.tenantId,f.b1.line.id])).rows).toEqual([{quantity:1}])
 }finally{await f.pg.close()}
},120000)
