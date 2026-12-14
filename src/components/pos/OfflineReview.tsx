'use client'
import {useState,useEffect} from 'react'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {handoffRecord} from '@/lib/pos/offline/documents'
import english from '../../../messages/en/restaurant.json'
import arabic from '../../../messages/ar/restaurant.json'
import posEN from '../../../messages/en/pos.json'
import posAR from '../../../messages/ar/pos.json'
import {offlineReason} from './offline-reason'
import en from '../../../messages/en/sales.json'
import ar from '../../../messages/ar/sales.json'

type Decision=keyof typeof en.offlineReview.options
type Totals={currency:string,confirmedAmount:string,unresolvedAmount:string}
interface Row {
 offlineReceiptNo?:string,invoiceNo?:string,confirmedAmount?:string,
 openingId?:string,closingEntryId?:string,originalAmount?:string,unresolvedAmount?:string,currency?:string,category?:string,
 id:string,actionId:string,reasonCode:string,original:object,confirmed?:{updatedAt?:string},revision:number,
 decisions:Decision[],chainDigest:string,outcome:string,events?:{eventType:string,details:{batchId?:string,revision?:number,reportedAt?:string,disposition?:'handed'|'not_handed'|'unspecified'|'uncertain',captured:string,current:string,quantity:number}}[]
}
const touch='min-h-[44px] min-w-[44px] rounded border px-3 text-sm'
export function OfflineReview({branchId,locale}:{branchId:string,locale:string}){
 const t=(locale==='ar'?ar:en).offlineReview
 const [mode,setMode]=useState('')
 const [totals,setTotals]=useState<Totals[]>([])
 const [rows,show]=useState<Row[]>([])
 const [reload,refresh]=useState(0)
 const [error,fail]=useState(false)
 const m=(locale==='ar'?ar:en).offlineMoney
 useEffect(()=>{
   if(!mode)return
   const controller=new AbortController()
   const load=async()=>{
     try{
       const res=await fetch('/api/pos/offline/'+mode+'?branchId='+branchId,{cache:'no-store',signal:controller.signal})
       if(!res.ok)throw Error()
       const data=await res.json()
       if(!controller.signal.aborted){show(data.results);setTotals(data.totals??[]);fail(false)}
     }catch{if(!controller.signal.aborted){show([]);setTotals([]);fail(true)}}
   }
   window.addEventListener('focus',load)
   void load()
   return ()=>{controller.abort();window.removeEventListener('focus',load)}
 },[branchId,mode,reload])
 return <div data-testid="offline-review" className="min-w-0 overflow-y-auto max-h-[50dvh]">
   {['reviews','audit'].map(m=><Button className={touch} key={m} onClick={()=>{show([]);setTotals([]);setMode(m===mode?'':m)}}>{m==='reviews'?t.title:t.audit}</Button>)}
   {mode&&error&&<p role="alert">{t.failed}</p>}
   {mode==='audit'&&totals.map(total=><div key={total.currency} className="flex flex-wrap gap-2 p-2">
     <span>{m.posted} <bdi>{total.confirmedAmount} {total.currency}</bdi></span>
     <span>{m.outstanding} <bdi>{total.unresolvedAmount} {total.currency}</bdi></span>
   </div>)}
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
     {row.offlineReceiptNo&&<p>{m.receipt} <bdi>{row.offlineReceiptNo}</bdi></p>}
     {row.invoiceNo&&<p>{m.invoice} <bdi>{row.invoiceNo}</bdi></p>}
     {row.confirmedAmount&&<p>{m.posted} <bdi>{row.confirmedAmount} {row.currency}</bdi></p>}
     {row.originalAmount&&<p>{m.original} <bdi>{row.originalAmount} {row.currency}</bdi> · {m.remaining} <bdi>{row.unresolvedAmount} {row.currency}</bdi></p>}
     {row.category==='stock'&&<p>{m.stock}</p>}
     {mode==='audit'?<pre dir="ltr" className="overflow-x-auto text-xs">{JSON.stringify(row.events,null,2)}</pre>:row.decisions.length>0&&<>
       <ReviewForm key={row.id+'-'+row.revision} row={row} locale={locale}
         onDone={()=>{show([]);refresh(n=>n+1)}} onError={()=>fail(true)}/>
     </>}
   </section>)}
 </div>
}

function ReviewForm({row,locale,onDone,onError}:{row:Row,locale:string,onDone:()=>void,onError:()=>void}){
 const t=(locale==='ar'?ar:en).offlineReview
 const late=(locale==='ar'?posAR:posEN).lateSales
 const isLate=row.decisions.includes('reconcile_late_sale')
 const [counted,setCounted]=useState('')
 const [separate,setSeparate]=useState('')
 const [busy,working]=useState(false)
 const [reason,setReason]=useState('')
 const m=(locale==='ar'?ar:en).offlineMoney
 const [evidence,setEvidence]=useState('')
 const [reference,setReference]=useState('')
 const [amount,setAmount]=useState('')
 const [target,setTarget]=useState('')
 const [retry,remember]=useState<{body:string,id:string}>()
 async function decide(row:Row,choice:Decision){
   const disposition=choice==='refund'||choice==='original_settlement'
   const preparation=['cash_received','no_cash','still_uncertain'].includes(choice)
   const reconcile=choice==='reconcile_late_sale'
   const route=reconcile?'reconcile-late-sale':disposition?'money-disposition':preparation?'resolve-preparation':choice==='reject'||choice==='approve'?choice:'resolve'
   const data=reconcile?{expectedReviewVersion:String(row.revision),chainDigest:row.chainDigest,reason,openingEntryId:row.openingId,
     closingEntryId:row.closingEntryId,currency:row.currency,evidenceReference:evidence,cashAlreadyCounted:counted,cashReceivedSeparately:separate}:{...(disposition||preparation?{actionId:row.actionId,amount:disposition?amount:row.unresolvedAmount,currency:row.currency,evidence,referenceId:disposition?reference:undefined}:{}),decision:choice,expectedReviewVersion:String(row.revision),chainDigest:row.chainDigest??undefined,reason,
     expectedUpdatedAt:row.confirmed?.updatedAt,targetOpeningId:choice==='transfer'?target:undefined,
     association:choice==='correct_association'?{tableId:target}:undefined}
   const body=JSON.stringify([row.id,data])
   const id=retry?.body===body?retry.id:crypto.randomUUID()
   remember({body,id});working(true)
   try{
     const res=await fetch('/api/pos/offline/reviews/'+row.id+'/'+route,{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({...data,decisionId:id})})
     if(!res.ok)throw Error()
     onDone()
   }catch{onError()}finally{working(false)}
 }
 return <>
       <Input className={touch} value={reason} onValueChange={setReason} aria-label={t.reason} placeholder={t.reason}/>
       {row.decisions.some(x=>x==='transfer'||x==='correct_association')&&<Input className={touch} value={target} onValueChange={setTarget} aria-label={t.target} placeholder={t.target}/>}
       {isLate&&<>
         <Input className={touch} value={counted} onValueChange={setCounted} aria-label={late.counted} placeholder={late.counted} inputMode="decimal"/>
         <Input className={touch} value={separate} onValueChange={setSeparate} aria-label={late.separate} placeholder={late.separate} inputMode="decimal"/>
       </>}
       {row.originalAmount&&<Input className={touch} value={evidence} onValueChange={setEvidence} aria-label={isLate?late.reference:m.evidence} placeholder={isLate?late.reference:m.evidence}/>}
       {row.decisions.includes('refund')&&<>
         <Input className={touch} value={reference} onValueChange={setReference} aria-label={m.reference} placeholder={m.reference}/>
         <Input className={touch} value={amount} onValueChange={setAmount} aria-label={m.amount} placeholder={m.amount} inputMode="decimal"/>
     </>}
       {row.decisions.map(choice=><Button key={choice} className={touch} disabled={busy||!reason.trim()||
         (choice==='reconcile_late_sale'&&(!evidence.trim()||!counted.trim()||!separate.trim()||!row.openingId||!row.closingEntryId))||
         (['no_cash','cash_received','still_uncertain','refund','original_settlement'].includes(choice)&&!evidence.trim())||
         (['refund','original_settlement'].includes(choice)&&(!reference||!amount))||
         ((choice==='transfer'||choice==='correct_association')&&!target)} onClick={()=>decide(row,choice)}>{t.options[choice]}</Button>)}
 </>
}
