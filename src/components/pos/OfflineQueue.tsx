'use client'
import {useOfflineDateTime} from './useOfflineDateTime'
import {useEffect,useRef,useState} from 'react'
import {Button} from '@ui-sdk/react/button'
import {restore} from '@/lib/pos/offline/queue'
import {listDrafts,type Draft} from '@/lib/pos/offline/delivery-drafts'
import type {Unlocked} from '@/lib/pos/offline/local'
import {uploader,presentationState,stationPresentationState,type Presentations,type StationPresentations} from '@/lib/pos/offline/sync'
import {OfflineStatus,waiting} from './OfflineStatus'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import {acceptedPublicOrderNumber} from '@/lib/restaurant/customer-display/contracts'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'
import restaurantEn from '../../../messages/en/restaurant.json'
import restaurantAr from '../../../messages/ar/restaurant.json'
import {localizedStationName} from './OfflineStationReceipts'

import enPrint from '../../../messages/en/print.json'
import arPrint from '../../../messages/ar/print.json'
import enErrors from '../../../messages/en/errors.json'
import arErrors from '../../../messages/ar/errors.json'
type Item={operation?:string,capture?:{reference:string,amount:string,currency:string},body?:object,actionId:string,clientOrderId:string,state:string,capturedAt:string,reason?:string,orderNo?:string,
  serviceRemoval?:import('@/lib/pos/offline/service-evidence').OfflineRemovalEvidence}
function paymentField(body:object|undefined,key:'amount'|'currency'|'allocationId'){
 const value:unknown=body&&Reflect.get(body,key)
 return typeof value==='string'?value:undefined
}
type StationScope=Parameters<typeof localizedStationName>[0]&{disposition?:unknown,history?:{disposition?:unknown}[]}
type StationBatch={routingVersion?:number,portions?:StationScope[]}
function stationSummary(row:Item,locale:string){
 const body=row.body as (StationBatch&StationScope&{automatic?:StationBatch})|undefined
 if(!body)return
 const t=(locale==='ar'?ar:en).offlineQueue
 const kitchen=(locale==='ar'?restaurantAr:restaurantEn).offlineKitchen
 const dispositionLabel=(value:unknown)=>value==='unspecified'||value==='handed'||value==='not_handed'||value==='uncertain'?kitchen[value]:undefined
 const batch=body.routingVersion===1&&Array.isArray(body.portions)?body:body.automatic
 if(batch?.routingVersion===1&&Array.isArray(batch.portions)){
   return [t.stationReceiptCount.replace('{count}',String(batch.portions.length)),...batch.portions.map(portion=>
     `${localizedStationName(portion,locale)}: ${dispositionLabel(portion.history?.at(-1)?.disposition??portion.disposition)??kitchen.unspecified}`
   )].join(' · ')
 }
 if(row.operation==='kitchen.handoff'&&typeof body.stationId==='string'&&(body.routingVersion===1||dispositionLabel(body.disposition))){
   const disposition=dispositionLabel(body.disposition)
   return `${t.stationScope}: ${localizedStationName(body,locale)}${disposition?` · ${disposition}`:''}`
 }
}
export function OfflineQueue({actions,locale,retry,refreshFailed}:{actions:Item[],locale:string,retry:()=>Promise<void>,refreshFailed?:boolean}){
 const t=(locale==='ar'?ar:en).offlineQueue
 const dateTime=useOfflineDateTime()
 const [busy,setBusy]=useState(false)
 const {t:label,operation,state,reason}=offlineLabels(locale)
 const [dismissed,setDismissed]=useState<Set<string>>(()=>new Set())
 const outstanding=waiting(actions)
 const visible=[...outstanding,...actions.filter(a=>!dismissed.has(a.actionId)&&
   ((a.state==='resolved'&&(a.reason==='HANDOFF_SUPERSEDED'||a.reason==='PARENT_REJECTED'))||
    (a.operation==='service.remove'&&['confirmed','rejected'].includes(a.state))))]
 return <section data-testid="offline-queue">
   <OfflineStatus locale={locale} actions={actions}/>
   {refreshFailed&&<p role="alert">{t.failed}</p>}
   {visible.length>0&&<div className="overflow-x-auto">
     <table className="w-full table-fixed break-words text-xs md:text-sm"><thead><tr>
       <th>{t.bill}</th><th>{t.time}</th><th>{t.state}</th><th>{t.reason}</th>
     </tr></thead><tbody>{visible.map(row=>{const acceptedOrderNo=row.state==='confirmed'?acceptedPublicOrderNumber(row.orderNo):undefined;const summary=stationSummary(row,locale);return <tr key={row.actionId}>
       <td>{row.operation&&<div>{operation(row.operation)}</div>}<small><bdi title={row.clientOrderId}>{shortRef(row.clientOrderId)}</bdi></small>{acceptedOrderNo&&<bdi dir="ltr" className="ms-1 font-medium">{acceptedOrderNo}</bdi>}</td><td><bdi>{dateTime(row.capturedAt)}</bdi></td>
       <td>{row.operation==='payment.verify'?<bdi title={row.actionId}>
          {(locale==='ar'?arPrint:enPrint).offlineTerminal} {shortRef(row.actionId)} {row.capture?.reference} {row.capture?.amount??paymentField(row.body,'amount')} {row.capture?.currency??paymentField(row.body,'currency')}
         </bdi>:row.state==='prepared_uncertain'?(locale==='ar'?arErrors:enErrors).offlineCash.pending:
         row.operation==='service.remove'&&row.state==='queued'?t.removalPending:
         row.operation==='service.remove'&&row.state==='confirmed'?t.removalConfirmed:
         row.operation==='service.remove'&&row.state==='rejected'?t.removalRejected:state(row.state)}
         {summary&&<small className="block text-pp-fg-soft" dir={locale==='ar'?'rtl':'ltr'}>{summary}</small>}
         {row.operation==='sale.create'&&<bdi className="ms-2">{paymentField(row.body,'allocationId')&&(locale==='ar'?arPrint:enPrint).offlineReceipt.debt} {paymentField(row.body,'amount')} {paymentField(row.body,'currency')}</bdi>}
         {row.operation==='service.remove'&&row.serviceRemoval&&!row.serviceRemoval.restricted&&
           <small className="block">{(row.serviceRemoval.attempted?.removedAmount??row.serviceRemoval.removedAmount)&&<bdi>
             {t.removalAttempted} {row.serviceRemoval.attempted?.removedAmount??row.serviceRemoval.removedAmount} {row.serviceRemoval.attempted?.currency??row.serviceRemoval.currency}
           </bdi>}{row.serviceRemoval.current&&<bdi className="block">
             {t.removalCurrent} {row.serviceRemoval.current.serviceAmount} {row.serviceRemoval.current.currency} / {row.serviceRemoval.current.total} {row.serviceRemoval.current.currency}
           </bdi>}</small>}</td><td>{row.reason&&reason(row.reason)}
         {row.operation==='service.remove'&&row.serviceRemoval?.reasonCode==='SERVICE_CHARGE_MISMATCH'&&<small className="block">{t.removalReview}</small>}
         {row.operation==='service.remove'&&(row.serviceRemoval?.reasonCode??row.reason)==='PAYMENT_VERIFICATION_PENDING'&&<small className="block">{label('removeServicePaymentGuidance')}</small>}
         {(row.state==='resolved'||row.operation==='service.remove'&&['confirmed','rejected'].includes(row.state))&&<Button type="button" className="block min-h-[44px] min-w-[44px] underline"
           onClick={()=>setDismissed(ids=>new Set(ids).add(row.actionId))}>{t.dismiss}</Button>}</td>
     </tr>})}</tbody></table>
   </div>}
   {outstanding.some(a=>['queued','unknown','blocked','retry'].includes(a.state))&&<Button className="min-h-[44px] px-3" disabled={busy} onClick={async()=>{
     if(busy)return
     setBusy(true)
     try{await retry()}finally{setBusy(false)}
   }}>{t.retry}</Button>}
 </section>
}

export function RegisterQueue({register,locale,onDrafts,onBatches,onBills,onStationBatches}:{onDrafts?:(rows:Draft[])=>void,onBills?:(b:import('@/lib/pos/offline/queue').LocalBill[])=>void,register:Unlocked,locale:string,onBatches?:(b:Presentations)=>void,onStationBatches?:(b:StationPresentations)=>void}){
 const [rows,setRows]=useState<Item[]>([])
 const [failed,fail]=useState(false)
 const controller=useRef<ReturnType<typeof uploader>|null>(null)
 useEffect(()=>{
   let alive=true,revision=0
   const {q,db}=register
   const refresh=async()=>{
     const now=++revision
     try{
       const local=await restore(db,q)
       if(q.deliveryAllowed){
         const drafts=await listDrafts(db,q)
         if(alive&&revision===now)onDrafts?.(drafts)
       }
       if(alive&&revision===now){
         setRows(local.actions)
         onBills?.(local.bills)
         onBatches?.(presentationState(local.actions))
         onStationBatches?.(stationPresentationState(local.actions,local.bills))
         fail(false)
       }
     }catch{if(alive&&revision===now){onDrafts?.([]);fail(true)}}
   }
   const active=uploader(db,q,async failed=>{
     await refresh()
     if(failed&&alive)fail(true)
   })
   controller.current=active
   void refresh()
   window.addEventListener('offline-saved',refresh)
   return ()=>{alive=false;controller.current=null;active.stop();window.removeEventListener('offline-saved',refresh)}
 },[register,onBatches,onBills,onDrafts,onStationBatches])
 return <OfflineQueue locale={locale} actions={rows} refreshFailed={failed} retry={async()=>{await controller.current?.run()}}/>
}
