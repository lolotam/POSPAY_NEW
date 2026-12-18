'use client'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import {useState} from 'react'
import {RegisterChoice} from './RegisterChoice'
import {Input} from '@ui-sdk/react/input'
import {addMoney,mulMoney,sumMoney} from '@/lib/money'
import {billDiscount} from '@/lib/pos/offline/cash'
import {OfflinePayment} from './OfflinePayment'
import {OfflineTicket} from './OfflineTicket'
import type {DisplayBatch} from '@/lib/pos/offline/documents'
import re from '../../../messages/en/restaurant.json'
import ra from '../../../messages/ar/restaurant.json'
import {submitPortions,disposition,type LocalBill,type LocalBatch} from '@/lib/pos/offline/queue'
import {RESTAURANT_ORDER_TYPES,type RestaurantOrderType} from '@/lib/pos/restaurant-order-type-policy'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

type Product={id:string,name:string,price:string}
export interface RegisterMenu {
 timeZone?:string
 customers?:{id:string,name:string,taxExempt?:boolean|null}[]
 allowDiscountChange?:boolean,maxDiscountPercent?:string
 taxes?:import('@/lib/pos/offline/cash').CashRules['taxes'],allowTip?:boolean,kitchen?:boolean,currency:string,menu:Product[],links:(Product & {itemId:string})[],tables:{id:string,name:string,status:string}[],bills:LocalBill[],
 // The order types the person may take, as the server decided them when the
 // register was prepared. A type outside this list is closed: the register
 // works without a connection, so it cannot ask the server again.
 allowedOrderTypes?:readonly RestaurantOrderType[]
}
export type SaveBill=(bill:LocalBill,operation:string,body:object)=>Promise<LocalBill>
// Enrich only the presentation copy. Keep saved batches intact for handoff and replay.
function displayTicket(batch:LocalBatch,bill:LocalBill,data:RegisterMenu,locale:string):DisplayBatch{
 return {...batch,
   tableName:batch.tableName??(batch.orderType==='dine_in'?data.tables.find(t=>t.id===bill.tableId)?.name:undefined),
   items:batch.items.map(item=>{
     const line=bill.items.find(row=>row.id===item.restaurantOrderItemId)
     const product=line&&data.menu.find(row=>row.id===line.itemId)
     const itemRef=line&&item.itemName===line.itemId?line.itemId:undefined
     return {...item,itemRef,itemName:itemRef?product?.name??(offlineLabels(locale).t('item')+' '+shortRef(itemRef)):item.itemName,
       modifiers:item.modifiers.map(m=>({...m,name:m.name??data.links.find(link=>link.id===m.id)?.name}))}
   })}
}
const control='min-h-[44px] min-w-[44px] rounded border border-pp-border px-3 py-2'
export function OfflineBills({data,locale,save,states,register,liveBills}:{liveBills?:LocalBill[],register?:import('@/lib/pos/offline/local').Unlocked,states?:import('@/lib/pos/offline/sync').Presentations,data:RegisterMenu,locale:string,save:SaveBill}){
 const t=(locale==='ar'?ar:en).offlineBills
 const [bills,setBills]=useState(data.bills)
 const [current,select]=useState<string>()
 const [type,setType]=useState<LocalBill['orderType']>('dine_in')
 const [customerId,setCustomerId]=useState<string>()
 const [table,setTable]=useState<string>()
 const [note,setNote]=useState('')
 const [selected,choose]=useState<string[]>([])
 const [busy,work]=useState(false)
 const [failed,fail]=useState(false)
 // The bills of a type the person may not take are not listed: the register
 // works without a connection, so it cannot ask the server again. The server
 // already left them out of the snapshot; this is the second line of defence.
 const allowed=data.allowedOrderTypes
 const visibleBills=allowed?bills.filter(b=>allowed.includes(b.orderType)):bills
 const selectedBill=visibleBills.find(b=>b.clientOrderId===current)
 // A sale confirmation persists a newer tail with its linked completion.
 // Report subsequent kitchen handoffs against that version.
 const latest=liveBills?.find(b=>b.clientOrderId===current)
 const bill=latest&&selectedBill&&latest.localRevision>selectedBill.localRevision?latest:selectedBill
 const lines=bill?.items??[]
 const currency=data.currency
 const subtotal=(items:LocalBill['items'])=>sumMoney(items.map(i=>mulMoney(i.unitPrice,String(i.quantity),currency)),currency)
 const total=subtotal(lines)
 async function commit(next:LocalBill,op:string,body:object){
   if(busy)return
   work(true);fail(false)
   try{
     // Replay prices every order edit, including intermediate states before payment.
     if(op.startsWith('line.')||op==='order.update')billDiscount(next,subtotal(next.items),data)
     const saved=await save(next,op,body)
     setBills(rows=>rows.some(b=>b.clientOrderId===saved.clientOrderId)?rows.map(b=>b.clientOrderId===saved.clientOrderId?saved:b):[...rows,saved])
     window.dispatchEvent(new Event('offline-saved'))
     select(saved.clientOrderId);setNote('');choose([]);return saved
   }catch{fail(true)}finally{work(false)}
 }
 function add(product:Product){
   const choices=data.links.filter(m=>m.itemId===product.id && selected.includes(m.id))
   const unitPrice=addMoney(product.price,sumMoney(choices.map(m=>m.price),currency),currency)
   const item={id:crypto.randomUUID(),itemId:product.id,quantity:1,notes:note||null,unitPrice,modifiers:choices.map(m=>({id:m.id}))}
   const local={...item,itemName:product.name,modifiers:choices.map(({id,name})=>({id,name}))}
   if(bill)return commit({...bill,items:[...lines,local]},'line.add',item)
   const header={customerId,orderType:type,tableId:type==='dine_in'?table:undefined,items:[item]}
   return commit({...header,items:[local],deliveryFee:'0',tableName:type==='dine_in'?data.tables.find(r=>r.id===table)?.name:undefined,clientOrderId:crypto.randomUUID(),localRevision:0},'order.create',header)
 }
 function change(id:string,quantity:number){
   if(!bill)return
   const items=lines.map(i=>i.id===id?{...i,quantity}:i).filter(i=>i.quantity>0)
   return commit({...bill,items},quantity?'line.update':'line.remove',quantity?{id,quantity}:{id})
 }
 return <section data-testid="offline-bills" className="space-y-2 text-start">
   <p>{t.stale}</p>
   {!register?.q.credit&&!register?.q.terminalMethods?.some(m=>m==='card'||m==='knet')&&
     <p>{register?.q.cashEnabled?(locale==='ar'?ar:en).offlineLimits.cash:t.unavailable}</p>}
   {!bill&&data.customers?.map(customer=><RegisterChoice key={customer.id} pending={busy} className={control}
     aria-pressed={customerId===customer.id} onClick={()=>setCustomerId(customerId===customer.id?undefined:customer.id)}>
     {customer.name}</RegisterChoice>)}
   {bill?.customerId&&<p>{data.customers?.find(row=>row.id===bill.customerId)?.name??
     <span>{offlineLabels(locale).t('customer')} <bdi title={bill.customerId}>{shortRef(bill.customerId)}</bdi></span>}</p>}
   <fieldset className="min-w-0 space-y-2" disabled={!!bill?.protectedAttempt}>
   <div className="flex flex-wrap gap-2">{RESTAURANT_ORDER_TYPES.map(v=>
     <RegisterChoice pending={busy} className={control} key={v} aria-pressed={(bill?.orderType??type)===v}
       disabled={!!data.allowedOrderTypes&&!data.allowedOrderTypes.includes(v)}
       onClick={()=>bill?void commit({...bill,orderType:v,tableId:undefined},'order.update',{orderType:v,tableId:null}):setType(v)}>{t[v]}</RegisterChoice>)}</div>
   {!bill && type==='dine_in' && data.tables.map(row=><RegisterChoice pending={busy} key={row.id} className={control} disabled={row.status!=='available'}
     aria-pressed={table===row.id} onClick={()=>setTable(row.id)}>{row.name}</RegisterChoice>)}
   <Input disabled={busy} className={control+' w-full'} aria-label={t.note} placeholder={t.note} value={note} onValueChange={setNote} maxLength={500}/>
   <div className="flex flex-wrap gap-2">{data.menu.map(product=><div key={product.id}>
     {data.links.filter(m=>m.itemId===product.id).map(m=><RegisterChoice pending={busy} className={control} key={m.id} aria-pressed={selected.includes(m.id)}
       onClick={()=>choose(ids=>ids.includes(m.id)?ids.filter(id=>id!==m.id):[...ids,m.id])}>{m.name} +{m.price}</RegisterChoice>)}
     <RegisterChoice pending={busy} className={control} onClick={()=>add(product)}>{product.name}</RegisterChoice>
   </div>)}</div>
   {lines.map(i=>{
     const name=(i.itemName===i.itemId?undefined:i.itemName)??data.menu.find(m=>m.id===i.itemId)?.name??
       <span>{offlineLabels(locale).t('item')} <bdi title={i.itemId}>{shortRef(i.itemId)}</bdi></span>
     return <div key={i.id} className="flex flex-wrap items-center gap-2">
       <RegisterChoice pending={busy} className={control} disabled={i.quantity<=(i.sentQuantity??0)||lines.length===1&&i.quantity===1}
         onClick={()=>change(i.id,i.quantity-1)}>− {name}</RegisterChoice>
       <span>{i.quantity} × {i.unitPrice} {i.notes}</span>
       <RegisterChoice pending={busy} className={control} disabled={!!i.sentQuantity} onClick={()=>change(i.id,i.quantity+1)}>+ {name}</RegisterChoice>
     </div>
   })}
   </fieldset>
   {bill&&data.kitchen&&<>
     <RegisterChoice className={control} disabled={!!bill.protectedAttempt||busy||!lines.some(i=>i.quantity>(i.sentQuantity??0))||bill.orderType==='dine_in'&&!bill.tableId}
       onClick={()=>{
         const next=submitPortions(bill)
         void commit(next.bill,'kitchen.send',next.batch)
       }}>{(locale==='ar'?ra:re).offlineKitchen.send}</RegisterChoice>
     {bill.batches?.map(batch=><OfflineTicket key={batch.batchId} batch={displayTicket(batch,bill,data,locale)} locale={locale} inFlight={busy||!!states&&(!states[batch.batchId]||states[batch.batchId]==='uploading')}
       confirmed={states?.[batch.batchId]==='confirmed'} frozen={states?.[batch.batchId]==='copy'} report={async state=>{
       const next=disposition(batch,state)
       const batches=bill.batches!.map(b=>b.batchId===batch.batchId?next:b)
       const done=await commit({...bill,batches},'kitchen.handoff',{batchId:batch.batchId,...next.history.at(-1)})
       if(!done)throw Error('Not saved')
     }}/>)}
   </>}
   <p>{t.subtotal} <bdi>{total} {currency}</bdi></p>
   {bill&&register&&<OfflinePayment key={bill.clientOrderId} bill={bill} register={register} locale={locale} onSaved={next=>{
     setBills(rows=>rows.map(b=>b.clientOrderId===next.clientOrderId?next:b))
   }}/>}
   {failed&&<p role="alert">{t.failed}</p>}
   <RegisterChoice pending={busy} className={control} disabled={!bill} onClick={()=>{select(undefined);setCustomerId(undefined);setTable(undefined);setNote('');choose([])}}>{t.park}</RegisterChoice>
   {!bill&&visibleBills.map((b,i)=><RegisterChoice pending={busy} className={control} key={b.clientOrderId} onClick={()=>select(b.clientOrderId)}>{t.bill} {i+1}</RegisterChoice>)}
 </section>
}
