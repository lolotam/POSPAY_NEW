'use client'
import {useEffect,useState} from 'react'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {useTranslations} from 'next-intl'
import {deliveryQueue} from '@/lib/pos/offline/sync'
import {KitchenPrintActions} from './KitchenPrintActions'

type Ticket={id:string,branchId:string,orderNo?:string,batchNo?:number,active:boolean,offlineHandoff:'unspecified'|'uncertain'|'handed'|'not_handed'|'resolved',
 offlineDeliveryRequired:boolean,offlineHandoffRevision:number,items:{itemName:string,quantity:number}[]}
const touch='min-h-[44px] min-w-[44px] border rounded px-3 whitespace-normal'
export function OfflineDelivery({visible,printable,scope}:{
 visible:(id:string)=>boolean,printable:(id:string)=>boolean,scope?:string|null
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
       const res=await fetch('/api/kitchen-orders?'+(history?'activeOnly=false':'offlineDeliveryRequired=true'),
         {signal:controller.signal,cache:'no-store'})
       if(!res.ok||(scope&&scope!==res.headers.get('X-Kitchen-Scope')))throw Error()
       const tickets:Ticket[]=await res.json()
       if(live){
         setRows(tickets.filter(row=>row.offlineHandoff))
         fail(false)
       }
     }catch{if(live){setRows([]);fail(true)}}
     finally{if(live)timer=setTimeout(read,15000)}
   }
   void read()
   return ()=>{live=false;controller.abort();clearTimeout(timer)}
 },[history,scope,version])
 const queue=deliveryQueue(rows.filter(row=>visible(row.branchId)))
 function ticket(row:Ticket){
   return <article key={row.id} className="p-2 border rounded [overflow-wrap:anywhere]">
     <bdi>{row.id}</bdi> · {row.orderNo} #{row.batchNo} · {t(row.offlineHandoff)}
     {row.items.map((item,i)=><div key={i}>{item.quantity} × {item.itemName}</div>)}
     {printable(row.branchId)&&<KitchenPrintActions batch={row} screen="kds" branchId={row.branchId} mode="kitchen_pc"/>}
     {row.offlineDeliveryRequired&&<Resolve key={row.offlineHandoffRevision} row={row} done={()=>refresh(n=>n+1)}/>}
   </article>
 }
 return <section data-testid="offline-delivery" className="px-3 max-h-[35vh] overflow-auto">
   {error&&<p role="alert">{t('failed')}</p>}
   {!!queue.outstanding.length&&<h2>{t('outstanding')}</h2>}
   {queue.outstanding.map(ticket)}
   <Button className={touch} aria-expanded={history} onClick={()=>show(!history)}>{t('history')}</Button>
   {history&&queue.history.map(ticket)}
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
