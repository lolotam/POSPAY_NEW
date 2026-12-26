'use client'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import {useState} from 'react'
import {DeliveryDraftStatus,DraftEditor,type DraftAction} from './DeliveryDraftStatus'
import {changeDraft,discardDraft,type Draft} from '@/lib/pos/offline/delivery-drafts'
import type {DeliveryExceptionRequest} from '@/lib/pos/delivery/types'
import {RegisterChoice} from './RegisterChoice'
import {Input} from '@ui-sdk/react/input'
import {addMoney,compareMoney,mulMoney,subMoney,sumMoney} from '@/lib/money'
import {billDiscount,quoteBill} from '@/lib/pos/offline/cash'
import {billEvidenceDigest,billEvidenceFromBill} from '@/lib/pos/offline/service-evidence'
import {OfflinePayment} from './OfflinePayment'
import {OfflineTicket} from './OfflineTicket'
import {OfflineUnavailableNotice} from './OfflineStationReceipts'
import {reserveStationPrint,type OfflineKitchenRoutingSnapshot} from '@/lib/pos/offline/station-receipts'
import type {Presentations,StationPresentations} from '@/lib/pos/offline/sync'
import type {DisplayBatch} from '@/lib/pos/offline/documents'
import re from '../../../messages/en/restaurant.json'
import ra from '../../../messages/ar/restaurant.json'
import {submitPortions,disposition,type LocalBill,type LocalBatch} from '@/lib/pos/offline/queue'
import {RESTAURANT_ORDER_TYPES,type RestaurantOrderType} from '@/lib/pos/restaurant-order-type-policy'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

type Product={id:string,name:string,price:string}
export interface RegisterMenu {
 slug?:string
 delivery?:{mode:'manual'|'governed',revision:number|null,areas:{id:string,nameAr:string,nameEn:string,
   fee:string,minimumOrder:string|null,freeDeliveryFrom:string|null}[]}
 timeZone?:string
 customers?:{id:string,name:string,taxExempt?:boolean|null}[]
 allowDiscountChange?:boolean,maxDiscountPercent?:string
 taxes?:import('@/lib/pos/offline/cash').CashRules['taxes'],allowTip?:boolean,kitchen?:boolean,currency:string,menu:Product[],links:(Product & {itemId:string})[],tables:{id:string,name:string,status:string}[],bills:LocalBill[],
 // The order types the person may take, as the server decided them when the
 // register was prepared. A type outside this list is closed: the register
 // works without a connection, so it cannot ask the server again.
 allowedOrderTypes?:readonly RestaurantOrderType[]
 kitchenRouting?:OfflineKitchenRoutingSnapshot|null
 service?:import('@/lib/pos/offline/service-evidence').OfflineServicePolicy|null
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
export function OfflineBills({drafts=[],data,locale,save,states,stationStates,register,liveBills}:{drafts?:Draft[],liveBills?:LocalBill[],register?:import('@/lib/pos/offline/local').Unlocked,states?:Presentations,stationStates?:StationPresentations,data:RegisterMenu,locale:string,save:SaveBill}){
 const t=(locale==='ar'?ar:en).offlineBills
 const [bills,setBills]=useState(data.bills)
 const [editing,edit]=useState<Draft>()
 const [draftFailure,report]=useState<string>()
 const [current,select]=useState<string>()
 const [type,setType]=useState<LocalBill['orderType']>('dine_in')
 const [customerId,setCustomerId]=useState<string>()
 const [table,setTable]=useState<string>()
 const [note,setNote]=useState('')
 const [selected,choose]=useState<string[]>([])
 const [busy,work]=useState(false)
 const [failed,fail]=useState(false)
 const [saveError,setSaveError]=useState('')
 const [removing,setRemoving]=useState(false)
 const [reason,setReason]=useState('')
 const [removalError,setRemovalError]=useState('')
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
 const routing=register?.q.kitchenRouting??data.kitchenRouting
 const lines=bill?.items??[]
 const currency=data.currency
 const subtotal=(items:LocalBill['items'])=>sumMoney(items.map(i=>mulMoney(i.unitPrice,String(i.quantity),currency)),currency)
 const total=subtotal(lines)
 const labels=offlineLabels(locale)
 const policy=data.service&&data.service.version===1?data.service:undefined
 const serviceTracked=!!bill&&(bill.serviceState!==undefined||data.service!==undefined)
 let priced:ReturnType<typeof quoteBill>|undefined
 let priceError=''
 if(bill&&serviceTracked&&bill.serviceState!=='removal_conflict'){
   try{
     priced=quoteBill(bill,{...data,taxes:data.taxes??[],
       taxExempt:data.customers?.find(row=>row.id===bill.customerId)?.taxExempt??false,
       discount:bill.discountAmount,tipAmount:bill.tipAmount})
   }catch(err){
     priced=undefined
     const code=err instanceof Error?err.message:''
     if(code==='SERVICE_CHARGE_OFFLINE_UNAVAILABLE'||code==='SERVICE_CHARGE_BILL_CHANGED')priceError=labels.reason(code)
   }
 }
 const serviceAmount=typeof priced?.service?.amount==='string'?priced.service.amount:undefined
 const hasPositiveService=!!serviceAmount&&compareMoney(serviceAmount,'0',currency)>0
 const canRemove=!!bill&&!!register&&register.q.allowedActions.includes('service.remove')&&
   !!policy&&policy.eligible&&bill.orderType==='dine_in'&&bill.serviceState==='applied'&&
   !bill.protectedAttempt&&!busy&&hasPositiveService&&!removing
 const rejection=bill?.serviceRemoval?.rejection
 const showRemovalNotice=!!bill&&(bill.serviceState==='removal_conflict'||(bill.serviceState==='removed'&&!!rejection))
 const removalCurrency=rejection?.currentCurrency??bill?.serviceRemoval?.currency??currency
 async function commit(next:LocalBill,op:string,body:object,propagate=false){
   if(busy)return
   work(true);fail(false);setSaveError('')
   try{
     // Replay prices every order edit, including intermediate states before payment.
     if(op.startsWith('line.')||op==='order.update')billDiscount(next,subtotal(next.items),data)
     let draft=next
     if((op.startsWith('line.')||op==='order.update')&&
       next.serviceState!=='pending_removal'&&next.serviceState!=='removed'&&
       (next.serviceAmount!==undefined||next.serviceBase!==undefined)){
       draft={...next}
       delete draft.serviceAmount
       delete draft.serviceBase
     }
     if(op==='order.update'&&draft.serviceState!=='pending_removal'&&draft.serviceState!=='removed'&&
       draft.serviceState!=='removal_conflict'&&draft.serviceRateBps!=null&&policy?.eligible){
       if(draft===next)draft={...next}
       if(draft.orderType==='dine_in')draft.serviceState='applied'
       else delete draft.serviceState
     }
     const saved=await save(draft,op,body)
     setBills(rows=>rows.some(b=>b.clientOrderId===saved.clientOrderId)?rows.map(b=>b.clientOrderId===saved.clientOrderId?saved:b):[...rows,saved])
     window.dispatchEvent(new Event('offline-saved'))
     select(saved.clientOrderId);setNote('');choose([]);return saved
   }catch(err){
     const code=err instanceof Error?err.message:''
     if(code.startsWith('SERVICE_CHARGE_')||code==='PAYMENT_VERIFICATION_PENDING'){
       fail(false);if(!propagate)setSaveError(labels.reason(code))
     }else{fail(true)}
     if(propagate)throw err
   }finally{work(false)}
 }
 async function removeService(){
   if(!bill||!policy||busy||!hasPositiveService||!priced?.service)return
   const trimmed=reason.trim()
   if(!trimmed){setRemovalError(t.removeServiceReasonRequired);return}
   if(Array.from(trimmed).length>500){setRemovalError(t.removeServiceReasonTooLong);return}
   const rateBps=bill.serviceRateBps??policy.rateBps
   const policyRevision=bill.servicePolicyRevision??String(policy.revision)
   const serviceCurrency=bill.serviceCurrency??policy.currency
   if(!Number.isInteger(rateBps)||rateBps<=0||serviceCurrency!==priced.currency){setRemovalError(labels.reason('SERVICE_CHARGE_OFFLINE_UNAVAILABLE'));return}
   try{
     const removedAmount=priced.service.amount
     const serviceBase=priced.service.base
     const beforeTotal=priced.amount
     const afterTotal=subMoney(beforeTotal,removedAmount,priced.currency)
     const evidenceDigest=await billEvidenceDigest(billEvidenceFromBill(bill,{base:serviceBase,rateBps,
       policyRevision,currency:priced.currency}))
     const body={reason:trimmed,removedAmount,currency:priced.currency,serviceBase,serviceRateBps:rateBps,
       policyRevision,beforeTotal,afterTotal,localRevision:bill.localRevision,billEvidenceDigest:evidenceDigest}
     setRemovalError('')
     const saved=await commit(bill,'service.remove',body,true)
     if(saved){setRemoving(false);setReason('')}
   }catch(err){
     const code=err instanceof Error?err.message:''
     const known=code.startsWith('SERVICE_CHARGE_')||code==='PAYMENT_VERIFICATION_PENDING'
     setRemovalError(known?labels.reason(code):t.failed)
   }
 }
 function add(product:Product){
   const choices=data.links.filter(m=>m.itemId===product.id && selected.includes(m.id))
   const unitPrice=addMoney(product.price,sumMoney(choices.map(m=>m.price),currency),currency)
   const item={id:crypto.randomUUID(),itemId:product.id,quantity:1,notes:note||null,unitPrice,modifiers:choices.map(m=>({id:m.id}))}
   const local={...item,itemName:product.name,modifiers:choices.map(({id,name})=>({id,name}))}
   if(bill)return commit({...bill,items:[...lines,local]},'line.add',item)
   if(type==='delivery')return fail(true)
   const header={customerId,orderType:type,tableId:type==='dine_in'?table:undefined,items:[item]}
   return commit({...header,items:[local],deliveryFee:'0',tableName:type==='dine_in'?data.tables.find(r=>r.id===table)?.name:undefined,clientOrderId:crypto.randomUUID(),localRevision:0},'order.create',header)
 }
 function change(id:string,quantity:number){
   if(!bill)return
   const items=lines.map(i=>i.id===id?{...i,quantity}:i).filter(i=>i.quantity>0)
   return commit({...bill,items},quantity?'line.update':'line.remove',quantity?{id,quantity}:{id})
 }
 const permitted=register?.q.deliveryAllowed&&allowed?.includes('delivery')
 async function act(row:Draft,action:DraftAction,exception?:DeliveryExceptionRequest){
   if(!register||busy)return
   const {db,q}=register
   report(undefined)
   work(true)
   try{
     if(action==='open'){
       const slug=data.slug??location.hostname.split('.')[0]
       location.assign('/c/'+encodeURIComponent(slug)+'/restaurant/orders?orderId='+encodeURIComponent(row.sent!.orderId))
     }else if(action==='discard'){
       if(window.confirm(offlineLabels(locale).draft.sure))await discardDraft(db,q,row)
     }else if(action==='sync')window.dispatchEvent(new Event('offline-draft-retry'))
     else{
       const changed=await changeDraft(db,q,row,action,exception)
       if(changed&&action==='edit'){edit(changed);setType('delivery');select(undefined)}
       if(action==='takeaway'){
         const {restore}=await import('@/lib/pos/offline/queue')
         const local=await restore(db,q)
         setBills(rows=>[...rows,...local.bills.filter(b=>!rows.some(r=>r.clientOrderId===b.clientOrderId))])
       }
     }
     window.dispatchEvent(new Event('offline-saved'))
   }catch{report(row.id)}finally{work(false)}
 }
 async function saveStationHandoff(bill:LocalBill,next:LocalBatch,stationId:string){
   const entry=next.portions?.find(p=>p.stationId===stationId)?.history.at(-1)
   if(!entry)throw Error('Not saved')
   const batches=bill.batches!.map(b=>b.batchId===next.batchId?next:b)
   const done=await commit({...bill,batches},'kitchen.handoff',{batchId:next.batchId,stationId,routingVersion:1,...entry})
   if(!done)throw Error('Not saved')
 }
 if(register&&permitted&&!bill&&type==='delivery')return <DraftEditor register={register} locale={locale}
   prior={editing} customerId={customerId} close={()=>{edit(undefined);setType('dine_in');setCustomerId(undefined)}}/>
 return <section data-testid="offline-bills" className="space-y-2 text-start">
   {(routing?.enabled||bill?.batches?.some(b=>b.routingVersion===1))&&<OfflineUnavailableNotice locale={locale}/>}
   {permitted&&drafts.map(row=><DeliveryDraftStatus key={row.id+':'+row.revision} row={row} locale={locale}
     action={(op,exception)=>void act(row,op,exception)} busy={busy} failed={draftFailure===row.id}
     takeaway={allowed?.includes('takeaway')}/>)}
   <p>{t.stale}</p>
   {!register?.q.credit&&!register?.q.terminalMethods?.some(m=>m==='card'||m==='knet')&&
     <p>{register?.q.cashEnabled?(locale==='ar'?ar:en).offlineLimits.cash:t.unavailable}</p>}
   {!bill&&data.customers?.map(customer=><RegisterChoice key={customer.id} pending={busy} className={control}
     aria-pressed={customerId===customer.id} onClick={()=>setCustomerId(customerId===customer.id?undefined:customer.id)}>
     {customer.name}</RegisterChoice>)}
   {bill?.customerId&&<p>{data.customers?.find(row=>row.id===bill.customerId)?.name??
     <span>{offlineLabels(locale).t('customer')} <bdi title={bill.customerId}>{shortRef(bill.customerId)}</bdi></span>}</p>}
   <fieldset className="min-w-0 space-y-2" disabled={!!bill?.protectedAttempt||bill?.serviceState==='removal_conflict'||bill?.orderType==='delivery'}>
   <div className="flex flex-wrap gap-2">{RESTAURANT_ORDER_TYPES.map(v=>
     <RegisterChoice pending={busy} className={control} key={v} aria-pressed={(bill?.orderType??type)===v}
       disabled={!!data.allowedOrderTypes&&!data.allowedOrderTypes.includes(v)||v==='delivery'&&!!register&&(!!bill||!permitted)}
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
     <RegisterChoice className={control} disabled={bill.orderType==='delivery'||!!bill.protectedAttempt||busy||!lines.some(i=>i.quantity>(i.sentQuantity??0))||bill.orderType==='dine_in'&&!bill.tableId}
       onClick={()=>{
         try{
           const next=submitPortions(bill,routing)
           void commit(next.bill,'kitchen.send',next.batch)
         }catch{fail(true)}
       }}>{(locale==='ar'?ra:re).offlineKitchen.send}</RegisterChoice>
     {bill.batches?.map(batch=><OfflineTicket key={batch.batchId} batch={displayTicket(batch,bill,data,locale)} locale={locale} inFlight={states?.[batch.batchId]==='uploading'} pending={busy||!!states&&!states[batch.batchId]}
       stationStates={stationStates?.[batch.batchId]}
       reportStation={async (stationId,state)=>saveStationHandoff(bill,disposition(batch,state,stationId),stationId)}
       reserveStation={async stationId=>saveStationHandoff(bill,reserveStationPrint(batch,stationId),stationId)}
       confirmed={states?.[batch.batchId]==='confirmed'} frozen={states?.[batch.batchId]==='copy'} report={async state=>{
       const next=disposition(batch,state)
       const batches=bill.batches!.map(b=>b.batchId===batch.batchId?next:b)
       const done=await commit({...bill,batches},'kitchen.handoff',{batchId:batch.batchId,...next.history.at(-1)})
       if(!done)throw Error('Not saved')
     }}/>)}
   </>}
   <p>{t.subtotal} <bdi>{total} {currency}</bdi></p>
   {bill&&bill.serviceState==='pending_removal'&&<p role="status">{t.servicePending} · {t.removeServicePendingNote}</p>}
   {bill&&bill.serviceState==='removed'&&!rejection&&<p role="status">{t.serviceRemoved}</p>}
   {bill&&bill.serviceState==='applied'&&priced?.service&&hasPositiveService&&
     <p>{t.service} <bdi>{serviceAmount} {priced.currency} · {priced.service.percentage}%</bdi></p>}
   {bill&&bill.serviceState==='applied'&&priced?.service&&!hasPositiveService&&
     <p>{t.total} <bdi>{priced.amount} {priced.currency}</bdi></p>}
   {priceError&&<p role="alert">{priceError}</p>}
   {showRemovalNotice&&rejection&&<section role="status" className="space-y-1 rounded border border-pp-border p-2 text-start">
     <p className="font-medium">{bill?.serviceState==='removed'?t.serviceRemoved:t.serviceConflict}</p>
     <p role="alert">{rejection.restricted?t.removeServiceNoAccess:labels.reason(rejection.reasonCode??'SERVICE_CHARGE_BILL_CHANGED')}</p>
     {!rejection.restricted&&<>
       {rejection.reasonCode==='PAYMENT_VERIFICATION_PENDING'&&<p>{labels.t('removeServicePaymentGuidance')}</p>}
       {rejection.attemptedAmount&&<p>{t.removeServiceAttempted} <bdi>{rejection.attemptedAmount} {removalCurrency}</bdi></p>}
       {rejection.capturedAmount&&<p>{t.removeServiceCaptured} <bdi>{rejection.capturedAmount} {removalCurrency}</bdi></p>}
       {rejection.currentService!==undefined&&<p>{t.removeServiceCurrent} <bdi>{rejection.currentService} {removalCurrency}</bdi></p>}
       {rejection.currentTotal!==undefined&&<p>{t.removeServicePayable} <bdi>{rejection.currentTotal} {removalCurrency}</bdi></p>}
       {rejection.reviewRequired&&<p>{t.removeServiceReview}</p>}
     </>}
   </section>}
   {bill&&canRemove&&!removing&&<RegisterChoice className={control} disabled={!canRemove} onClick={()=>{setRemoving(true);setRemovalError('');setReason('')}}>
     {t.removeService}</RegisterChoice>}
   {bill&&removing&&<div className="space-y-2 rounded border border-pp-border p-2 text-start">
     <p className="font-medium">{t.removeService}</p>
     {priced?.service&&serviceAmount&&<p>{t.removeServiceConfirmText.replace('{amount}',serviceAmount).replace('{total}',subMoney(priced.amount,serviceAmount,priced.currency)).replaceAll('{currency}',priced.currency)}</p>}
     <Input className={control+' w-full'} aria-label={t.removeServiceReason} placeholder={t.removeServiceReasonPlaceholder}
       value={reason} maxLength={500} disabled={busy} onValueChange={value=>{setReason(value);setRemovalError('')}}/>
     {removalError&&<p role="alert">{removalError}</p>}
     <div className="flex flex-wrap gap-2">
       <RegisterChoice className={control} disabled={busy} onClick={()=>{setRemoving(false);setReason('');setRemovalError('')}}>{t.removeServiceCancel}</RegisterChoice>
       <RegisterChoice className={control} disabled={busy} onClick={()=>void removeService()}>{t.removeServiceConfirm}</RegisterChoice>
     </div>
   </div>}
   {bill&&register&&<OfflinePayment key={bill.clientOrderId} bill={bill} register={register} locale={locale} onSaved={next=>{
     setBills(rows=>rows.map(b=>b.clientOrderId===next.clientOrderId?next:b))
   }}/>}
   {removalError&&!removing&&<p role="alert">{removalError}</p>}
   {failed&&<p role="alert">{t.failed}</p>}
   {saveError&&<p role="alert">{saveError}</p>}
   <RegisterChoice pending={busy} className={control} disabled={!bill} onClick={()=>{select(undefined);setCustomerId(undefined);setTable(undefined);setNote('');choose([])}}>{t.park}</RegisterChoice>
   {!bill&&visibleBills.map((b,i)=><RegisterChoice pending={busy} className={control} key={b.clientOrderId} onClick={()=>select(b.clientOrderId)}>{t.bill} {i+1}</RegisterChoice>)}
 </section>
}
