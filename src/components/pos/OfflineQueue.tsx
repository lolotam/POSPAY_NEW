'use client'
import {useEffect,useRef,useState} from 'react'
import {Button} from '@ui-sdk/react/button'
import {restore} from '@/lib/pos/offline/queue'
import type {Unlocked} from '@/lib/pos/offline/local'
import {uploader,presentationState,type Presentations} from '@/lib/pos/offline/sync'
import {OfflineStatus,waiting} from './OfflineStatus'
import {offlineReason} from './offline-reason'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

import enPrint from '../../../messages/en/print.json'
import arPrint from '../../../messages/ar/print.json'
import enErrors from '../../../messages/en/errors.json'
import arErrors from '../../../messages/ar/errors.json'
type Item={operation?:string,capture?:{reference:string,amount:string,currency:string},body?:object,actionId:string,clientOrderId:string,state:string,capturedAt:string,reason?:string}
export function OfflineQueue({actions,locale,retry,refreshFailed}:{actions:Item[],locale:string,retry:()=>Promise<void>,refreshFailed?:boolean}){
 const t=(locale==='ar'?ar:en).offlineQueue
 const [busy,setBusy]=useState(false)
 const outstanding=waiting(actions)
 return <section data-testid="offline-queue">
   <OfflineStatus locale={locale} actions={actions}/>
   {refreshFailed&&<p role="alert">{t.failed}</p>}
   {outstanding.length>0&&<div className="overflow-x-auto">
     <table className="w-full whitespace-nowrap text-xs md:text-sm"><thead><tr>
       <th>{t.bill}</th><th>{t.time}</th><th>{t.state}</th><th>{t.reason}</th>
     </tr></thead><tbody>{outstanding.map(row=><tr key={row.actionId}>
       <td><bdi>{row.clientOrderId}</bdi></td><td><bdi>{row.capturedAt}</bdi></td>
       <td>{row.operation==='payment.verify'?<bdi>
          {(locale==='ar'?arPrint:enPrint).offlineTerminal} {row.actionId} {row.capture?.reference} {row.capture?.amount??(row.body as {amount:string}).amount} {row.capture?.currency??(row.body as {currency:string}).currency}
         </bdi>:row.state==='prepared_uncertain'?(locale==='ar'?arErrors:enErrors).offlineCash.pending:t.states[row.state as keyof typeof t.states]??row.state}
         {row.operation==='sale.create'&&<bdi className="ms-2">{(row.body as {allocationId?:string}).allocationId&&(locale==='ar'?arPrint:enPrint).offlineReceipt.debt} {(row.body as {amount:string}).amount} {(row.body as {currency:string}).currency}</bdi>}</td><td>{offlineReason(locale,row.reason)}</td>
     </tr>)}</tbody></table>
   </div>}
   {outstanding.some(a=>['queued','unknown','blocked','retry'].includes(a.state))&&<Button className="min-h-[44px] px-3" disabled={busy} onClick={async()=>{
     if(busy)return
     setBusy(true)
     try{await retry()}finally{setBusy(false)}
   }}>{t.retry}</Button>}
 </section>
}

export function RegisterQueue({register,locale,onBatches,onBills}:{onBills?:(b:import('@/lib/pos/offline/queue').LocalBill[])=>void,register:Unlocked,locale:string,onBatches?:(b:Presentations)=>void}){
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
       if(alive&&revision===now){setRows(local.actions);onBills?.(local.bills);onBatches?.(presentationState(local.actions));fail(false)}
     }catch{if(alive)fail(true)}
   }
   const active=uploader(db,q,async failed=>{
     await refresh()
     if(failed&&alive)fail(true)
   })
   controller.current=active
   void refresh()
   window.addEventListener('offline-saved',refresh)
   return ()=>{alive=false;controller.current=null;active.stop();window.removeEventListener('offline-saved',refresh)}
 },[register,onBatches,onBills])
 return <OfflineQueue locale={locale} actions={rows} refreshFailed={failed} retry={async()=>{await controller.current?.run()}}/>
}
