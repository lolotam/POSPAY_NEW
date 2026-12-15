import {type commandsFor,submit} from './offline-commands'
import {NextRequest} from 'next/server'
import {origin} from './offline-fixture'
import {POST} from '@/app/api/sales/route'
import {PUT} from '@/app/api/restaurant-orders/[id]/route'
import type {Command} from '@/lib/pos/offline/queue'
jest.mock('@/lib/db/storage-quota',()=>({requireQuota:jest.fn(async()=>null),invalidateStorageCache:jest.fn()}))
jest.mock('@/lib/ai/anomaly-detector',()=>({checkSaleAnomalies:jest.fn(),checkRefundAnomalies:jest.fn(),checkDuplicateTransaction:jest.fn()}))
jest.mock('@/lib/ai/calculation-auditor',()=>({auditSaleCalculation:jest.fn()}))
jest.mock('@/lib/audit/realtime-hooks',()=>({auditSaleIntegrity:jest.fn()}))
jest.mock('@/lib/notifications/auto-trigger',()=>({triggerNotification:jest.fn()}))
export function paymentRequest(path:string,body:object,key:string,method='POST'){
 return new NextRequest(origin+path,{method,headers:{host:new URL(origin).host,origin,'content-type':'application/json','Idempotency-Key':key},
   body:JSON.stringify(body)})
}
export function attempt(cmd:Command){
 const id=cmd.restaurantOrderId!
 return cmd.operation==='order.complete'?PUT(paymentRequest('/api/restaurant-orders/'+id,{prepared:cmd},cmd.idempotencyKey,'PUT'),{params:Promise.resolve({id})}):
   POST(paymentRequest('/api/sales',{prepared:cmd},cmd.idempotencyKey))
}
export async function cashBill(f:Awaited<ReturnType<typeof commandsFor>>,index=1){
 const parent=f.make(index)
 const db=f.pg
 const query=(sql:string,values:unknown[])=>'exec' in db?db.query(sql,values):db.query(sql,values)
 await query('update items set track_stock=false where tenant_id=$1 and id=$2',[f.a.tenantId,f.line.itemId])
 const order=await (await submit(parent)).json()
 const item=order.items[0]
 const request={restaurantOrderId:order.id,expectedUpdatedAt:order.updatedAt,orderType:'takeaway',warehouseId:f.scope.warehouseId,posOpeningEntryId:f.scope.openingId,
   cartItems:[{restaurantOrderItemId:item.id,itemId:item.itemId,name:item.itemName,quantity:2,unitPrice:f.line.unitPrice,total:'2.500',modifiers:[],discount:'0.000',taxAmount:'0.000'}],
   total:'2.500',subtotal:'2.500',discount:'0.000',tax:'0.000',tipAmount:'0.000',payments:[{method:'cash',amount:'3.000'}]}
 const {receipt_prefix:prefix}=(await query('select receipt_prefix from pos_offline_devices where tenant_id=$1 and id=$2',[f.scope.tenantId,f.deviceId])).rows[0] as {receipt_prefix:string}
 const body={request,currency:'KWD',amount:'2.500',cashRetained:'2.500',cashTendered:'3.000',change:'0.500',status:'received',
   offlineReceiptNo:'OFF-'+prefix+'-'+String(index).padStart(8,'0'),checkoutId:crypto.randomUUID(),startedAt:Date.now(),method:'POST',endpoint:'/api/sales'}
 const common={clientOrderId:parent.clientOrderId,restaurantOrderId:order.id,baseVersion:order.updatedAt,dependsOn:[parent.actionId]}
 const pay=f.make(index+1,{...common,origin:'online',operation:'sale.create',body})
 return {order,body,common,pay,request,complete:(id:string,version:string)=>f.make(index+2,{...common,operation:'order.complete',
   baseVersion:version,dependsOn:[pay.actionId],body:{saleId:id,status:'completed',skipSaleCreation:true,expectedUpdatedAt:version}})}
}
