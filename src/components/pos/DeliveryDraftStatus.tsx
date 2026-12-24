'use client'

import {useState,useSyncExternalStore} from 'react'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {addMoney,roundMoney,subMoney,sumMoney} from '@/lib/money'
import {calculateGovernedDelivery} from '@/lib/pos/delivery/calc'
import type {DeliveryExceptionRequest} from '@/lib/pos/delivery/types'
import {estimateBasket} from '@/lib/pos/offline/cash'
import {saveDraft,type Draft} from '@/lib/pos/offline/delivery-drafts'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import type {Unlocked} from '@/lib/pos/offline/local'
import type {LocalLine} from '@/lib/pos/offline/queue'
import {strictDeliveryAmountSchema} from '@/lib/validation/schemas/restaurant-delivery'
import ar from '../../../messages/ar/pos.json'
import en from '../../../messages/en/pos.json'

const control='min-h-[44px] min-w-[44px] rounded border border-current px-3 py-2'
export type DraftAction='open'|'sync'|'discard'|'edit'|'retry'|'approve'|'takeaway'
function connectivity(fn:()=>void){
 window.addEventListener('online',fn)
 window.addEventListener('offline',fn)
 return ()=>{window.removeEventListener('online',fn);window.removeEventListener('offline',fn)}
}

export function DeliveryDraftStatus({row,locale,action,failed,busy,takeaway}:{
 row:Draft,locale:string,action:(op:DraftAction,grant?:DeliveryExceptionRequest)=>void,failed?:boolean,busy?:boolean,takeaway?:boolean
}){
 const {draft:t,quote,refusal:r,reason,exception:e}=offlineLabels(locale)
 const {currency,state,review,request,sent,rejection}=row
 const [note,setNote]=useState('')
 const [replacement,setFee]=useState('')
 const [selected,select]=useState<string[]>([])
 const online=useSyncExternalStore(connectivity,()=>navigator.onLine,()=>false)
 const money=(label:string,v?:string|null)=>v!=null&&<p>{label} <bdi>{currency} {roundMoney(v,currency)}</bdi></p>
 const button=(op:DraftAction,label:string,disabled=false)=><Button type="button" className={control}
   disabled={busy||disabled} onClick={()=>action(op)}>{label}</Button>
 const failure=failed&&<p role="alert">{t.storage}</p>
 if(state==='CONFIRMED_SENT'&&sent)return <section aria-live="polite">
   <strong>{quote.deliveryConfirmed}</strong> <span>{t.sent}</span> <bdi>{sent.orderNo}</bdi>
   {money(quote.confirmedFee,sent.deliveryFee)}{money(e.total,sent.amountDue)}
   {button('open',t.open)}
 </section>
 if(row.auth)return <section><p role="alert">{t.auth}</p>{button('sync',r.retry,!online)}</section>
 if(state==='REVALIDATING')return <p role="status">{t.checking}</p>
 if(state==='RETRY_PENDING')return <section>{failure}<p>{t.pending}</p>{button('sync',r.retry)}</section>
 const same=review?.previousFee===review?.deliveryFee
 const grant=rejection?.exceptionReview
 const outside=grant?.required.includes('OUT_OF_ZONE')
 const parsed=strictDeliveryAmountSchema(currency).safeParse(replacement)
 const fee=outside?(parsed.success?parsed.data:null):rejection?.ordinaryFee
 return <section className="space-y-2 border p-3 text-start" aria-live="polite">
   <bdi>{shortRef(row.id)}</bdi>
   {failure}
   <p>{t.unsent}</p>
   {row.paused&&<p>{t.paused}</p>}
   {review?<div>
     <strong>{review.previousFee===null?t.available:same?r.totalChanged:r.feeChanged}</strong>
     {review.changedComponents.includes('merchandise')&&<p>{t.merchandise}</p>}
     {review.changedComponents.includes('quotation')&&<p>{t.fresh}</p>}
     {money(r.previousFee,review.previousFee)}{money(r.previousTotal,review.previousTotal)}
     {money(r.newFee,review.deliveryFee)}{money(r.newTotal,review.amountDue)}
     {review.deliveryFee===null?<p>{r.manualFeeRequired}</p>:button('approve',same?t.confirmTotal:t.confirmFee,!online)}
   </div>:rejection?<div>
     <strong>{t.rejected}</strong> <p>{reason(rejection.code)}</p>
     {money(r.eligibleAmount,rejection.eligibleAmount)}{money(r.minimum,rejection.minimum)}{money(r.shortfall,rejection.shortfall)}
     {rejection.cutoffLocal&&<p>{r.cutoff} {rejection.cutoffLocal} {rejection.timeZone}</p>}
     {rejection.closingLocal&&<p>{r.closing} {rejection.closingLocal}</p>}
     {rejection.nextOpening&&<p>{r.nextOpening} {rejection.nextOpening.localDate} {rejection.nextOpening.openLocal}</p>}
     {!rejection.nextOpening&&['DELIVERY_PREP_CUTOFF','DELIVERY_BRANCH_CLOSED'].includes(rejection.code)&&<p>{r.noNextOpening}</p>}
     {button('retry',r.retry,!online)}
     {takeaway&&button('takeaway',t.takeaway)}
     {grant&&online&&<fieldset disabled={busy}>
       <legend>{e.title}</legend>
       {grant.required.map(type=><Button key={type} className={control} aria-pressed={selected.includes(type)}
         onClick={()=>select(s=>s.includes(type)?s.filter(k=>k!==type):[...s,type])}>{e[type]}</Button>)}
       {outside&&<Input className={control} aria-label={e.fee} placeholder={e.fee} value={replacement} onValueChange={setFee}/>}
       {money(r.previousFee,rejection.ordinaryFee)}{money(e.finalFee,fee)}
       {fee&&money(e.total,addMoney(grant.totalBeforeDelivery,fee,currency))}
       <Input className={control} aria-label={e.reason} placeholder={e.reason} value={note} onValueChange={setNote} maxLength={500} autoComplete="off" data-agent-secret=""/>
       <Button className={control} disabled={!fee||!note.trim()||selected.length!==grant.required.length}
         onClick={()=>action('approve',{types:grant.required,reason:note.trim(),...(outside&&{newFee:replacement})})}>{e.confirm}</Button>
     </fieldset>}
   </div>:<>
     <p>{t.waiting}</p>
     {request?.provisionalFee==null?<p>{t.pendingFee}</p>:money(quote.estimatedFee,request.provisionalFee)}
     {money(quote.estimatedTotal,request?.provisionalTotal)}
   </>}
   {button('edit',r.edit)} {button('discard',t.discard)}
 </section>
}

export function DraftEditor({register,prior,locale,customerId,close}:{
 register:Unlocked,prior?:Draft,locale:string,customerId?:string,close:()=>void
}){
 const {data,db,q}=register
 const {currency,delivery}=data
 const {draft:t,quote}=offlineLabels(locale)
 const {cart,common,discount}=locale==='ar'?ar:en
 const old=prior?.request
 const [customer,buyer]=useState(old?.customerId??customerId)
 const [lines,set]=useState<LocalLine[]>(()=>old?.items.map(i=>({...i,id:crypto.randomUUID()}))??[])
 const [areaId,area]=useState(old?.destination.areaId??null)
 const [fields,update]=useState({address:old?.destination.address??'',phone:old?.destination.phone??'',
   notes:old?.destination.notes??'',areaName:old?.destination.areaName??'',manual:old?.manualFee??'',
   discount:old?.discountValue??'',reason:old?.discountReason??'',tip:old?.tipAmount??'',note:''})
 const [mods,pick]=useState<string[]>([])
 const [busy,work]=useState(false)
 const [failed,fail]=useState(false)
 const field=(key:keyof typeof fields,label:string,maxLength=500)=><label className="block">{label}
   <Input className={control+' w-full'} value={fields[key]} maxLength={maxLength} autoComplete="off"
     data-agent-secret="" onValueChange={value=>update(s=>({...s,[key]:value}))}/></label>
 async function save(){
   if(busy)return
   work(true)
   try{
     const parse=(value:string)=>roundMoney(strictDeliveryAmountSchema(currency).parse(value),currency)
     const discountValue=fields.discount?parse(fields.discount):undefined
     const tipAmount=fields.tip?parse(fields.tip):undefined
     const discountType=discountValue?old?.discountType??'fixed':undefined
     const bill={clientOrderId:'',orderType:'delivery' as const,items:lines,localRevision:0,discountValue,discountType}
     const estimate=estimateBasket(bill,{...data,taxes:data.taxes??[],discount:discountValue,tipAmount,
       taxExempt:data.customers?.find(c=>c.id===customer)?.taxExempt??false})
     const selected=delivery?.areas.find(a=>a.id===areaId)
     const manualFee=fields.manual&&(delivery?.mode!=='governed'||prior?.review?.deliveryFee===null)?parse(fields.manual):null
     const provisionalFee=manualFee??(selected?calculateGovernedDelivery({currency,baseFee:selected.fee,
       minimumOrder:selected.minimumOrder,freeDeliveryFrom:selected.freeDeliveryFrom,
       eligibleAmount:subMoney(estimate.request.subtotal,estimate.request.discount,currency)}).ordinaryFee:null)
     await saveDraft(db,q,currency,{policyMode:manualFee?'manual':delivery?.mode??null,policyRevision:delivery?.revision??null,
       feeProvenance:manualFee?'manual':provisionalFee===null?'unknown':'governed',manualFee,provisionalFee,
       provisionalTotal:provisionalFee===null?null:addMoney(estimate.amount,provisionalFee,currency),
       customerId:customer,destination:{areaId,areaName:areaId?null:fields.areaName,address:fields.address,phone:fields.phone,notes:fields.notes},
       discountValue,discountType,discountReason:discountValue?fields.reason:undefined,tipAmount,
       items:estimate.request.cartItems.map(({itemId,name,quantity,unitPrice,notes,modifiers})=>({itemId,itemName:name,quantity,unitPrice,notes,modifiers}))},prior)
     window.dispatchEvent(new Event('offline-saved'))
     close()
   }catch{fail(true);work(false)}
 }
 return <fieldset disabled={busy} className="space-y-2 text-start">
   <legend>{quote.title}</legend>
   {data.customers?.map(c=><Button className={control} key={c.id} aria-pressed={customer===c.id}
     onClick={()=>buyer(customer===c.id?undefined:c.id)}>{c.name}</Button>)}
   {delivery?.areas.map(a=><Button key={a.id} className={control} aria-pressed={areaId===a.id}
     onClick={()=>area(areaId===a.id?null:a.id)}>{locale==='ar'?a.nameAr:a.nameEn}</Button>)}
   {!areaId&&field('areaName',quote.uncoveredAreaLabel,120)}
   {field('address',cart.deliveryAddress)}{field('phone',cart.deliveryPhone,20)}{field('notes',cart.deliveryNotes,1000)}
   {(delivery?.mode!=='governed'||prior?.review?.deliveryFee===null)&&field('manual',cart.deliveryFee)}
   {data.allowDiscountChange&&field('discount',discount.amount)}
   {fields.discount&&field('reason',discount.reason)}
   {field('tip',cart.tip)}{field('note',cart.instructions)}
   {data.menu.map(p=><div key={p.id}>
     {data.links.filter(m=>m.itemId===p.id).map(m=><Button key={m.id} className={control} aria-pressed={mods.includes(m.id)}
       onClick={()=>pick(s=>s.includes(m.id)?s.filter(id=>id!==m.id):[...s,m.id])}>{m.name}</Button>)}
     <Button className={control} onClick={()=>{
       const selected=data.links.filter(m=>m.itemId===p.id&&mods.includes(m.id))
       const unitPrice=sumMoney([p.price,...selected.map(m=>m.price)],currency)
       set([...lines,{id:crypto.randomUUID(),itemId:p.id,itemName:p.name,quantity:1,notes:fields.note||null,unitPrice,
         modifiers:selected.map(({id})=>({id}))}])
       pick([]);update({...fields,note:''})
     }}>{p.name} <bdi>{p.price}</bdi></Button>
   </div>)}
   {lines.map(i=><div key={i.id}>{i.quantity} × {i.itemName} {i.notes}
     <Button className={control} onClick={()=>set(lines.filter(l=>l.id!==i.id))}>{cart.removeItem}</Button></div>)}
   {failed&&<p role="alert">{t.storage}</p>}
   <Button className={control} disabled={!lines.length} onClick={save}>{t.save}</Button>
   <Button className={control} onClick={close}>{common.cancel}</Button>
 </fieldset>
}
