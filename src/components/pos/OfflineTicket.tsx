'use client'
import {useOfflineDateTime} from './useOfflineDateTime'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import {useState} from 'react'
import {Button} from '@ui-sdk/react/button'
import {ticketHtml,ticketRows,printTicket,type DisplayBatch} from '@/lib/pos/offline/documents'
import {canPresent,type Handoff} from '@/lib/pos/offline/queue'
import en from '../../../messages/en/restaurant.json'
import ar from '../../../messages/ar/restaurant.json'
import pe from '../../../messages/en/print.json'
import pa from '../../../messages/ar/print.json'
import {OfflineStationReceipts,type StationSyncState} from './OfflineStationReceipts'

export function OfflineTicket({batch,locale,report,tablet,frozen=false,confirmed=false,inFlight=false,pending=false,stationStates,reportStation,reserveStation}:{
 batch:DisplayBatch,locale:string,report:(choice:Handoff)=>Promise<void>,tablet?:boolean,frozen?:boolean,confirmed?:boolean,inFlight?:boolean,pending?:boolean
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
 if(batch.routingVersion===1&&batch.portions?.length&&reportStation){
   return <OfflineStationReceipts batch={batch} locale={locale} reportStation={reportStation} reserveStation={reserveStation}
     stationStates={stationStates} tablet={tablet} confirmed={confirmed} inFlight={inFlight} pending={pending} frozen={frozen}/>
 }
 const state=batch.history.at(-1)!.disposition
 const screenOnly=tablet??(/iPad|iPhone|Android/.test(navigator.userAgent)||navigator.maxTouchPoints>1)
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
 const control='min-h-[44px] min-w-[44px] rounded border px-3'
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
