'use client'
import {useOfflineDateTime} from './useOfflineDateTime'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import {useState} from 'react'
import {Button} from '@ui-sdk/react/button'
import {stationTicketBatch,stationTicketHtml,ticketHtml,ticketRows,printTicket,type DisplayBatch} from '@/lib/pos/offline/documents'
import {canPresent,type Handoff} from '@/lib/pos/offline/queue'
import en from '../../../messages/en/restaurant.json'
import ar from '../../../messages/ar/restaurant.json'
import pe from '../../../messages/en/print.json'
import pa from '../../../messages/ar/print.json'
import {localizedStationName,OfflineStationReceipts,type StationSyncState} from './OfflineStationReceipts'

export function OfflineTicket({batch,locale,report,tablet,frozen=false,confirmed=false,inFlight=false,pending=false,stationId,stationStates,reportStation,reserveStation}:{
 batch:DisplayBatch,locale:string,report:(choice:Handoff)=>Promise<void>,tablet?:boolean,frozen?:boolean,confirmed?:boolean,inFlight?:boolean,pending?:boolean
 stationId?:string
 stationStates?:Record<string,StationSyncState>
 reportStation?:(stationId:string,choice:Handoff)=>Promise<void>
 reserveStation?:(stationId:string)=>Promise<void>
}){
 const t=(locale==='ar'?ar:en).offlineKitchen
 const dateTime=useOfflineDateTime()
 const displayBatch={...batch,submittedAt:dateTime(batch.submittedAt)??''}
 const {t:label}=offlineLabels(locale)
 const labels=(locale==='ar'?pa:pe).offlineKitchen
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState(false)
 const [selectedStationId,setSelectedStationId]=useState(stationId??(batch.routingVersion===1&&batch.portions?.length===1?batch.portions[0].stationId:''))
 if(batch.routingVersion===1&&batch.portions?.length&&!stationId&&reportStation){
   return <OfflineStationReceipts batch={batch} locale={locale} reportStation={reportStation} reserveStation={reserveStation}
     stationStates={stationStates} tablet={tablet} confirmed={confirmed} inFlight={inFlight} pending={pending} frozen={frozen}/>
 }
 const screenOnly=tablet??(typeof navigator!=='undefined'&&(/iPad|iPhone|Android/.test(navigator.userAgent)||(navigator.maxTouchPoints??0)>1))
 const control='min-h-[44px] min-w-[44px] rounded border px-3'
 if(batch.routingVersion===1&&batch.portions?.length){
   const activeStationId=stationId??(batch.portions.length===1?batch.portions[0].stationId:selectedStationId)
   const dir=locale==='ar'?'rtl':'ltr'
   const picker=!stationId&&batch.portions.length>1&&<>
     <p>{labels.selectStation}</p>
     <div className="flex min-w-0 flex-wrap gap-2">
       {batch.portions.map(p=><Button type="button" key={p.stationId} className={control+' max-w-full whitespace-normal [overflow-wrap:anywhere]'}
         aria-pressed={activeStationId.toLowerCase()===p.stationId.toLowerCase()} disabled={busy}
         onClick={()=>{setSelectedStationId(p.stationId);setError(false)}}><bdi>{localizedStationName(p,locale)}</bdi></Button>)}
     </div>
   </>
   if(!activeStationId)return <section className="space-y-2 break-words border-t p-2" data-testid="offline-ticket" dir={dir}>{picker}</section>

   let scoped:ReturnType<typeof stationTicketBatch>
   try{scoped=stationTicketBatch(displayBatch,activeStationId,locale)}catch{
     return <section className="space-y-2 break-words border-t p-2" data-testid="offline-ticket" dir={dir}>
       {picker}
       <p role="alert">{labels.stationFailed}</p>
     </section>
   }
   const portionDisp=scoped.portion.history.at(-1)?.disposition??'unspecified'
   const stationState=stationStates?.[scoped.stationId]
   const stationConfirmed=confirmed||stationState==='confirmed'
   const locked=inFlight||pending||stationState==='uploading'
   const original=canPresent(batch,locked||stationConfirmed||frozen||stationState==='reserved'||stationState==='copy',scoped.stationId)
   const handoff=(choice:Handoff)=>reportStation?reportStation(scoped.stationId,choice):report(choice)
   async function printStation(){
     const target=window.open('','_blank')
     if(!target){setError(true);return}
     setBusy(true);setError(false)
     try{
       if(original)await (reserveStation?reserveStation(scoped.stationId):handoff('uncertain'))
       await printTicket(target,stationTicketHtml(displayBatch,scoped.stationId,locale,!original))
     }catch{target.close();setError(true)}finally{setBusy(false)}
   }
   return <section className="space-y-2 break-words border-t p-2" data-testid="offline-ticket" dir={dir}>
     {picker}
     <h3>{labels.title} · <bdi>{scoped.stationLabel}</bdi> · {original?labels.stationOriginal:labels.copy}</h3>
     <p role="status">{stationConfirmed?t.confirmed:t.saved} · {t[portionDisp]}</p>
     <small>{label('order')} <bdi title={batch.clientOrderId}>{shortRef(batch.clientOrderId)}</bdi> · {label('batch')} <bdi title={batch.batchId}>{shortRef(batch.batchId)}</bdi></small>
     {ticketRows(scoped.batch,locale).map(({text,title},i)=><p key={i}><bdi title={title}>{text}</bdi></p>)}
     {error&&<p role="alert">{labels.stationFailed}</p>}
     <div className="flex flex-wrap gap-2">
       {!screenOnly&&<Button type="button" disabled={busy||locked} className={control} onClick={printStation}>{labels.print}</Button>}
       {(['handed','not_handed','uncertain'] as const).map(choice=><Button type="button" className={control} key={choice}
         disabled={busy||locked||portionDisp===choice||portionDisp==='handed'||(portionDisp==='uncertain'&&choice==='not_handed')}
         onClick={()=>void Promise.resolve(handoff(choice)).catch(()=>setError(true))}>{t[choice]}</Button>)}
     </div>
   </section>
 }
 const state=batch.history.at(-1)!.disposition
 const locked=inFlight||pending
 const original=canPresent(batch,locked||confirmed||frozen)
 async function print(){
   const target=window.open('','_blank')
   if(!target){setError(true);return}
   setBusy(true);setError(false)
   try{
     if(original)await report('uncertain')
     await printTicket(target,ticketHtml(displayBatch,locale,!original))
   }catch{target.close();setError(true)}finally{setBusy(false)}
 }
 return <section className="space-y-2 break-words border-t p-2" data-testid="offline-ticket">
   <h3>{labels.title} {!original&&labels.copy}</h3>
   <p role="status">{confirmed?t.confirmed:t.saved} · {t[state]}</p>
   <small>{label('order')} <bdi title={batch.clientOrderId}>{shortRef(batch.clientOrderId)}</bdi> · {label('batch')} <bdi title={batch.batchId}>{shortRef(batch.batchId)}</bdi></small>
   {ticketRows(displayBatch,locale).map(({text,title},i)=><p key={i}><bdi title={title}>{text}</bdi></p>)}
   {error&&<p role="alert">{labels.failed}</p>}
   <div className="flex flex-wrap gap-2">
     {!screenOnly&&<Button disabled={busy||locked} className={control} onClick={print}>{labels.print}</Button>}
     {(['handed','not_handed','uncertain'] as const).map(choice=><Button className={control} key={choice}
       disabled={busy||locked||state===choice||state==='handed'||(state==='uncertain'&&choice==='not_handed')} onClick={()=>void Promise.resolve(report(choice)).catch(()=>setError(true))}>{t[choice]}</Button>)}
   </div>
 </section>
}
