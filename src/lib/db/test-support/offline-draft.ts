import {commands} from './offline-commands'
import {call,login,prove} from './offline-fixture'
import {POST} from '@/app/api/pos/offline/delivery-drafts/confirm/route'
import {DELIVERY_WEEKDAYS} from '@/lib/pos/delivery/types'

export async function draftRegister(){
 const f=await commands('3.000')
 const {tenantId,branchId,deviceId,posProfileId,openingId,warehouseId}=f.scope
 login(f.cashier,tenantId,'owner',{businessType:'restaurant'})
 const areaId=crypto.randomUUID()
 const query=async(sql:string,values:unknown[]=[]) => (await f.pg.query<Record<string,unknown>>(sql,values)).rows
 await query("update branches set timezone='Asia/Kuwait' where id=$1",[branchId])
 await query('update items set track_stock=false where id=$1',[f.line.itemId])
 async function policy(active=true,day:object={mode:'all_day'}){
   const hours=JSON.stringify(Object.fromEntries(DELIVERY_WEEKDAYS.map(d=>[d,day])))
   await query(`insert into restaurant_delivery_policies(tenant_id,branch_id,is_active,revision,weekly_hours,updated_by,activated_at)
     values ($1,$2,$3,1,$4,$5,now()) on conflict (tenant_id,branch_id) do update
     set is_active=excluded.is_active,weekly_hours=excluded.weekly_hours,revision=restaurant_delivery_policies.revision+1`,
     [tenantId,branchId,active,hours,f.cashier])
   await query(`insert into restaurant_delivery_areas(id,tenant_id,branch_id,name_ar,name_en,normalized_name_ar,normalized_name_en,fee)
     values($1,$2,$3,'شرق','East','شرق','east',0.750) on conflict do nothing`,[areaId,tenantId,branchId])
 }
 function draft(){
   return {clientOrderId:crypto.randomUUID(),localRevision:1,deviceId,posProfileId,branchId,posOpeningEntryId:openingId,
     warehouseId,destination:{address:'Block 1',phone:'12345678',areaId},policyMode:'governed',policyRevision:1,
     feeProvenance:'governed',provisionalFee:'0.750',provisionalTotal:'6.750',
     items:[{itemId:f.line.itemId,quantity:2,unitPrice:'3.000'}]}
 }
 async function send<T extends {clientOrderId:ReturnType<typeof crypto.randomUUID>}>(input:T,key=input.clientOrderId){
   const proof=await prove(f.key,{deviceId,purpose:'sync'})
   return call(POST,{...proof,grantId:f.grantId,grant:f.token,currency:'KWD',draft:input},{},key)
 }
 return {...f,query,policy,draft,send}
}
