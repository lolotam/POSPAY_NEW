'use client'
import {useEffect,useState} from 'react'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {useTranslations} from 'next-intl'
import {deliveryQueue} from '@/lib/pos/offline/sync'
import {KitchenPrintActions} from './KitchenPrintActions'

type Ticket={id:string,branchId:string,orderNo?:string,batchNo?:number,active:boolean,offlineHandoff:'unspecified'|'uncertain'|'handed'|'not_handed'|'resolved',
 offlineDeliveryRequired:boolean,offlineHandoffRevision:number,items:{id:string,itemName:string,quantity:number,stationPortionId?:string|null}[],
 routingVersion?:number,portions?:{id:string,stationId:string,stationName:string,stationNameAr:string,handoffState:Ticket['offlineHandoff']|null,
   handoffRevision:number|null,deliveryRequired:boolean,stationActive?:boolean,reviewReason?:string|null,resolutionOutcome?:string|null}[]}
type StationEntry=Pick<Ticket,'id'|'branchId'|'orderNo'|'batchNo'|'active'|'offlineDeliveryRequired'|'offlineHandoffRevision'|'items'>&{
 kitchenOrderId:string,portionId:string,stationId:string,stationName:string,stationNameAr:string,handoffState:Ticket['offlineHandoff'],
 stationActive?:boolean,reviewReason?:string|null,resolutionOutcome?:string|null
}
function stationLabel(entry:{stationName?:string,stationNameAr?:string,stationId?:string},locale?:string){
 const english=entry.stationName?.trim()
 const arabic=entry.stationNameAr?.trim()
 return (locale==='ar'?arabic||english:english||arabic)||(entry.stationId?.slice(0,8)??'')
}
const isStationInactive=(entry:Pick<StationEntry,'stationActive'|'reviewReason'>)=>
  entry.stationActive===false||entry.reviewReason==='KITCHEN_ROUTING_REVIEW_REQUIRED'
const touch='min-h-[44px] min-w-[44px] border rounded px-3 whitespace-normal'
const stationControl=`${touch} max-w-full border-pp-border focus-visible:outline-2 focus-visible:outline-offset-2`
export function OfflineDelivery({visible,printable,scope,branchId,stationId,locale}:{
 visible:(id:string)=>boolean,printable:(id:string)=>boolean,scope?:string|null,branchId?:string|null,stationId?:string|null,locale?:string
}){
 const t=useTranslations('restaurant.offlineKitchen')
 const [rows,setRows]=useState<Ticket[]>([])
 const [history,show]=useState(false)
 const [version,refresh]=useState(0)
 const [error,fail]=useState(false)
 useEffect(()=>{
   let live=true
   let timer:ReturnType<typeof setTimeout>
   const controller=new AbortController()
   async function read(){
     try{
       const query=(history?'activeOnly=false':'offlineDeliveryRequired=true')+
         (branchId?`&branchId=${encodeURIComponent(branchId)}${stationId?`&stationId=${encodeURIComponent(stationId)}`:''}`:'')
       const res=await fetch('/api/kitchen-orders?'+query,{signal:controller.signal,cache:'no-store'})
       if(!res.ok||(scope&&scope!==res.headers.get('X-Kitchen-Scope')))throw Error()
       const tickets:Ticket[]=await res.json()
       if(live){
         setRows(tickets)
         fail(false)
       }
     }catch{if(live){setRows([]);fail(true)}}
     finally{if(live)timer=setTimeout(read,15000)}
   }
   void read()
   return ()=>{live=false;controller.abort();clearTimeout(timer)}
 },[history,scope,version,branchId,stationId])
 const queue=deliveryQueue(rows.filter(row=>visible(row.branchId)).flatMap<Ticket|StationEntry>(row=>{
   if(row.routingVersion!==1||!row.portions?.length)return row.offlineHandoff?[row]:[]
   return row.portions.flatMap<StationEntry>(portion=>portion.handoffState===null?[]:[{
     id:row.id,kitchenOrderId:row.id,portionId:portion.id,stationId:portion.stationId,
     stationName:portion.stationName,stationNameAr:portion.stationNameAr,
     branchId:row.branchId,orderNo:row.orderNo,batchNo:row.batchNo,active:row.active,
     handoffState:portion.handoffState,resolutionOutcome:portion.resolutionOutcome,
     stationActive:portion.stationActive,reviewReason:portion.reviewReason,
     offlineDeliveryRequired:portion.deliveryRequired,offlineHandoffRevision:portion.handoffRevision??1,
     items:row.items.filter(item=>item.stationPortionId===portion.id),
   }])
 }))
 function ticket(row:Ticket){
   return <article key={row.id} className="p-2 border rounded [overflow-wrap:anywhere]">
     <bdi>{row.id}</bdi> · {row.orderNo} #{row.batchNo} · {t(row.offlineHandoff)}
     {row.items.map((item,i)=><div key={i}>{item.quantity} × {item.itemName}</div>)}
     {printable(row.branchId)&&<KitchenPrintActions batch={row} screen="kds" branchId={row.branchId} mode="kitchen_pc"/>}
     {row.offlineDeliveryRequired&&<Resolve key={row.offlineHandoffRevision} row={row} done={()=>refresh(n=>n+1)}/>}
   </article>
 }
 function renderEntry(entry:Ticket|StationEntry){
   if(!('stationId' in entry))return ticket(entry)
   const outcome=entry.resolutionOutcome==='received'?t('resolvedReceived'):
     entry.resolutionOutcome==='not_received'?t('resolvedNotReceived'):undefined
   return <article key={entry.portionId??`${entry.id}:${entry.stationId}`} data-testid={`delivery-station-${entry.stationId}`}
     dir={locale?(locale==='ar'?'rtl':'ltr'):undefined}
     className="p-2 min-w-0 break-words [overflow-wrap:anywhere] border border-pp-border rounded">
     <h3><bdi>{stationLabel(entry,locale)}</bdi></h3>
     <p><bdi>{entry.id}</bdi> · <bdi>{entry.orderNo} #{entry.batchNo}</bdi></p>
     <p role="status">{t(entry.handoffState)}{outcome&&` · ${outcome}`}</p>
     {entry.items.map(item=><div key={item.id}>{item.quantity} × <bdi>{item.itemName}</bdi></div>)}
     {isStationInactive(entry)&&
       <p role="status" className="text-sm text-pp-fg-soft">{t('stationUnavailableReview')}</p>}
     {entry.offlineDeliveryRequired&&<StationResolve key={`${entry.portionId??entry.id}:${entry.offlineHandoffRevision}`}
       entry={entry} done={()=>refresh(n=>n+1)}/>}
   </article>
 }
 return <section data-testid="offline-delivery" className="px-3 max-h-[35vh] overflow-auto">
   {error&&<p role="alert">{t('failed')}</p>}
   {!!queue.outstanding.length&&<h2>{t('outstanding')}</h2>}
   {queue.outstanding.map(renderEntry)}
   <Button className={touch} aria-expanded={history} onClick={()=>show(!history)}>{t('history')}</Button>
   {history&&queue.history.map(renderEntry)}
 </section>
}

function Resolve({row,done}:{row:Ticket,done:()=>void}){
 const t=useTranslations('restaurant.offlineKitchen')
 const [reason,setReason]=useState('')
 const [busy,setBusy]=useState(false)
 const [error,fail]=useState(false)
 async function resolve(){
   setBusy(true)
   try{
     const res=await fetch('/api/kitchen-orders/'+row.id,{method:'PUT',
       headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
       body:JSON.stringify({action:'resolve_delivery',revision:row.offlineHandoffRevision,reason})})
     if(!res.ok)throw Error()
     done()
   }catch{fail(true);setBusy(false)}
 }
 return <div className="flex flex-wrap gap-2">
   <p>{t(row.active&&row.offlineHandoff==='not_handed'?'deliver':'verify')}</p>
   <Input className={touch} aria-label={t('reason')} placeholder={t('reason')} value={reason} onValueChange={setReason}/>
   <Button className={touch} disabled={busy||!reason.trim()} onClick={resolve}>{t('resolve')}</Button>
   {error&&<p role="alert">{t('failed')}</p>}
 </div>
}

function StationResolve({entry,done}:{entry:StationEntry,done:()=>void}){
 const t=useTranslations('restaurant.offlineKitchen')
 const [reason,setReason]=useState('')
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState<'stationUnavailableReview'|'failed'>()
 async function resolve(outcome:'received'|'not_received'){
   if(busy||!reason.trim()||(outcome==='not_received'&&isStationInactive(entry)))return
   setBusy(true)
   setError(undefined)
   try{
     const res=await fetch('/api/kitchen-orders/'+entry.id,{method:'PUT',
       headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
       body:JSON.stringify({action:'resolve_delivery',stationId:entry.stationId,outcome,revision:entry.offlineHandoffRevision,reason})})
     if(!res.ok){
       const body=await res.json().catch(()=>null) as {code?:string}|null
       setError(res.status===409&&body?.code==='KITCHEN_ROUTING_REVIEW_REQUIRED'?'stationUnavailableReview':'failed')
       setBusy(false)
       return
     }
     done()
   }catch{setError('failed');setBusy(false)}
 }
 return <div className="flex flex-wrap gap-2">
   <Input className={stationControl} aria-label={t('reason')} placeholder={t('reason')} value={reason} onValueChange={setReason} maxLength={500}/>
   <Button className={stationControl} disabled={busy||!reason.trim()} onClick={()=>resolve('received')}>{t('resolveReceived')}</Button>
   <Button className={stationControl} disabled={busy||!reason.trim()||isStationInactive(entry)} onClick={()=>resolve('not_received')}>{t('resolveNotReceived')}</Button>
   {error&&<p role="alert">{t(error)}</p>}
 </div>
}
