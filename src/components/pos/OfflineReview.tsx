'use client'
import {useState,useEffect} from 'react'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {handoffRecord} from '@/lib/pos/offline/documents'
import english from '../../../messages/en/restaurant.json'
import arabic from '../../../messages/ar/restaurant.json'
import {offlineReason} from './offline-reason'
import en from '../../../messages/en/sales.json'
import ar from '../../../messages/ar/sales.json'

type Decision=keyof typeof en.offlineReview.options
interface Row {
 id:string,actionId:string,reasonCode:string,original:object,confirmed?:{updatedAt?:string},revision:number,
 decisions:Decision[],chainDigest:string,outcome:string,events?:{eventType:string,details:{batchId?:string,revision?:number,reportedAt?:string,disposition?:'handed'|'not_handed'|'unspecified'|'uncertain',captured:string,current:string,quantity:number}}[]
}
const touch='min-h-[44px] min-w-[44px] rounded border px-3 text-sm'
export function OfflineReview({branchId,locale}:{branchId:string,locale:string}){
 const t=(locale==='ar'?ar:en).offlineReview
 const [mode,setMode]=useState('')
 const [rows,show]=useState<Row[]>([])
 const [reload,refresh]=useState(0)
 const [error,fail]=useState(false)
 const [busy,working]=useState(false)
 const [reason,setReason]=useState('')
 const [target,setTarget]=useState('')
 const [retry,remember]=useState<{body:string,id:string}>()
 useEffect(()=>{
   if(!mode)return
   const controller=new AbortController()
   const load=async()=>{
     try{
       const res=await fetch('/api/pos/offline/'+mode+'?branchId='+branchId,{cache:'no-store',signal:controller.signal})
       if(!res.ok)throw Error()
       const data=await res.json()
       if(!controller.signal.aborted){show(data.results);fail(false)}
     }catch{if(!controller.signal.aborted){show([]);fail(true)}}
   }
   window.addEventListener('focus',load)
   void load()
   return ()=>{controller.abort();window.removeEventListener('focus',load)}
 },[branchId,mode,reload])
 async function decide(row:Row,choice:Decision){
   const route=choice==='reject'||choice==='approve'?choice:'resolve'
   const data={decision:choice,expectedReviewVersion:String(row.revision),chainDigest:row.chainDigest??undefined,reason,
     expectedUpdatedAt:row.confirmed?.updatedAt,targetOpeningId:choice==='transfer'?target:undefined,
     association:choice==='correct_association'?{tableId:target}:undefined}
   const body=JSON.stringify([row.id,data])
   const id=retry?.body===body?retry.id:crypto.randomUUID()
   remember({body,id});working(true)
   try{
     const res=await fetch('/api/pos/offline/reviews/'+row.id+'/'+route,{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({...data,decisionId:id})})
     if(!res.ok)throw Error()
     show([]);setReason('');setTarget('');refresh(n=>n+1)
   }catch{fail(true)}finally{working(false)}
 }
 return <div data-testid="offline-review" className="min-w-0 overflow-y-auto max-h-[50dvh]">
   {['reviews','audit'].map(m=><Button className={touch} key={m} onClick={()=>{show([]);setMode(m===mode?'':m)}}>{m==='reviews'?t.title:t.audit}</Button>)}
   {mode&&error&&<p role="alert">{t.failed}</p>}
   {rows.map(row=><section key={row.actionId??row.id} className="space-y-2 border-t p-2">
     <h3>{offlineReason(locale,row.reasonCode)??row.outcome}</h3>
     {row.events?.filter(e=>e.eventType==='handoff').map(({details},i)=>
       <p key={i}><bdi>{handoffRecord(details)}</bdi> {details.disposition&&(locale==='ar'?arabic:english).offlineKitchen[details.disposition]}</p>)}
     {row.events?.filter(e=>e.eventType==='price').map(({details},index)=>
       <div key={index} className="flex flex-wrap gap-2 text-sm">
         <span>{t.quantity} <bdi>{details.quantity}</bdi></span>
         <span>{t.local} <bdi>{details.captured}</bdi></span>
         <span>{t.currentPrice} <bdi>{details.current}</bdi></span>
       </div>)}

     <div className="grid gap-2 md:grid-cols-2">
       <div>{t.local}<pre dir="ltr" className="overflow-x-auto text-xs">{JSON.stringify(row.original,null,2)}</pre></div>
       <div>{t.confirmed}<pre dir="ltr" className="overflow-x-auto text-xs">{JSON.stringify(row.confirmed,null,2)}</pre></div>
     </div>
     {mode==='audit'?<pre dir="ltr" className="overflow-x-auto text-xs">{JSON.stringify(row.events,null,2)}</pre>:<>
       <Input className={touch} value={reason} onValueChange={setReason} aria-label={t.reason} placeholder={t.reason}/>
       {row.decisions.some(x=>x==='transfer'||x==='correct_association')&&<Input className={touch} value={target} onValueChange={setTarget} aria-label={t.target} placeholder={t.target}/>}
       {row.decisions.map(choice=><Button key={choice} className={touch} disabled={busy||!reason.trim()||
         ((choice==='transfer'||choice==='correct_association')&&!target)} onClick={()=>decide(row,choice)}>{t.options[choice]}</Button>)}
     </>}
   </section>)}
 </div>
}
