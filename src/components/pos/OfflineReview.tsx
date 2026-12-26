'use client'
import {useOfflineDateTime} from './useOfflineDateTime'
import {useFormatter} from 'next-intl'
import {useState,useEffect} from 'react'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import {handoffRecord} from '@/lib/pos/offline/documents'
import {OfflineStationReviewSummary,localizedStationName,type StationReceiptReviewPayload} from './OfflineStationReceipts'
import english from '../../../messages/en/restaurant.json'
import arabic from '../../../messages/ar/restaurant.json'
import posEN from '../../../messages/en/pos.json'
import posAR from '../../../messages/ar/pos.json'
import {offlineReason} from './offline-reason'
import {acceptedPublicOrderNumber} from '@/lib/restaurant/customer-display/contracts'
import {namedPaymentRefusal} from '@/lib/pos/payment-refusal'
import checkoutEN from '../../../messages/en/posCheckout.json'
import checkoutAR from '../../../messages/ar/posCheckout.json'
import en from '../../../messages/en/sales.json'
import ar from '../../../messages/ar/sales.json'

type Decision=keyof typeof en.offlineReview.options
type Totals={currency:string,confirmedAmount:string,unresolvedAmount:string}
interface Row {
 stationReceipts?:StationReceiptReviewPayload
 catalog?:Catalog
 userId?:string,capturedAt?:string,terminalMatchedAt?:string,terminalMatchedBy?:string,
 receivedAt:string,coverage?:{reference:string,from:string,to:string},
 allocationId?:string|null,terminalId?:string,terminalBusinessDate?:string,terminalMethod?:string,terminalReference?:string,terminalReportEventId?:string,
 flaggedAt?:string,terminalMatchState?:keyof typeof en.offlineReview.states,
 offlineReceiptNo?:string,invoiceNo?:string,confirmedAmount?:string,
 openingId?:string,closingEntryId?:string,originalAmount?:string,unresolvedAmount?:string,currency?:string,category?:string,
 operation?:string,clientOrderId?:string,
 id:string,actionId:string,reasonCode:string,original:object,confirmed?:{updatedAt?:string},revision:number,
 decisions:Decision[],chainDigest:string,outcome:string,events?:{eventType:string,actorUserId?:string,recordedAt?:string,autoPostSales?:boolean,saleId?:string,details:{tender?:string,batchId?:string,revision?:number,reportedAt?:string,routingVersion?:number,stationId?:string,stationName?:string,stationNameAr?:string,outcome?:'received'|'not_received',reasonCode?:string,disposition?:'handed'|'not_handed'|'unspecified'|'uncertain'|'resolved',captured:string,current:string,quantity:number}}[]
}
type CatalogEntry={id:string,name:string}
type Catalog=Partial<Record<'menu'|'tables'|'customers'|'links',readonly CatalogEntry[]>>
type ReviewCatalog=Catalog&{server?:Catalog}
function reviewFields(data:unknown,locale:string,dateTime:ReturnType<typeof useOfflineDateTime>,catalog:ReviewCatalog,section=''){
 const {t,order,operation,event,state,tender,reason}=offlineLabels(locale)
 const review=(locale==='ar'?ar:en).offlineReview
 const options=review.options
 const kitchen=(locale==='ar'?arabic:english).offlineKitchen
 const dispositions=['handed','not_handed','uncertain','unspecified'] as const
 if(!data||typeof data!=='object')return null
 if(Array.isArray(data))return <ul className="space-y-2">{data.map((item,index)=>
   <li key={index} className="border-s-2 ps-2">{reviewFields(item,locale,dateTime,catalog,section)}</li>)}</ul>

 const record=data as Record<string,unknown>
 const entityId=section==='modifiers'?record.id??record.modifierId:record.itemId
 const capturedName=record.itemName||record.name
 const hasName=typeof capturedName==='string'&&!!capturedName&&capturedName!==entityId

 // Allow only staff-facing fields. Never dump new payload properties or proofs.
 function field(key:string,value:unknown){
   const text=typeof value==='string'||typeof value==='number'?String(value):undefined
   const pair=(label:string,content:React.ReactNode)=><div key={key} className="flex min-w-0 flex-wrap gap-x-2">
     <dt className="text-sm">{label}</dt><dd className="min-w-0">{content}</dd>
   </div>
   const ref=(label:string)=>pair(label,<small><bdi title={text}>{shortRef(text)}</bdi></small>)
   const named=(label:string,kind:keyof Catalog)=>{
     if(hasName&&text===entityId)return null
     const name=catalog.server?.[kind]?.find(entry=>entry.id===text)?.name??catalog[kind]?.find(entry=>entry.id===text)?.name
     return name?pair(label,<bdi title={text}>{name}</bdi>):ref(label)
   }
   const line=(label:string)=>pair(label,<bdi>{text}</bdi>)
   if(!text){
     if(!value||typeof value!=='object'||(Array.isArray(value)&&!value.length))return null
     switch(key){
       case 'payments':return pair(t('payments'),reviewFields(value,locale,dateTime,catalog,key))
       case 'history':return pair(t('details'),reviewFields(value,locale,dateTime,catalog,key))
       case 'cartItems':
       case 'items': return pair(t('items'),reviewFields(value,locale,dateTime,catalog,key))
       case 'modifiers': return pair(t('modifier'),reviewFields(value,locale,dateTime,catalog,key))
       case 'automatic':
       case 'capture':
       case 'knownTerminalFacts':
       case 'request':
       case 'details': return pair(t('details'),reviewFields(value,locale,dateTime,catalog,key))
       default:return null
     }
   }
   switch(key){
     case 'orderType': return pair(t('orderType'),order(text))
     case 'operation': return pair(t('operation'),operation(text))
     case 'eventType': return pair(t('operation'),event(text))
     case 'source': return text==='operator'||text==='merchant_copy'||text==='terminal_log'
       ?pair(t('evidence'),review[text]):null
     case 'choice': return pair(t('decision'),Object.hasOwn(options,text)?options[text as Decision]:t('unknown'))
     case 'evidenceReference':
     case 'evidence':return line(t('evidence'))
     case 'historicalCashier':return ref(t('historicalCashier'))
     case 'targetOpeningId':return ref(t('opening'))
     case 'state': if(Object.hasOwn(review.states,text))return pair(t('state'),review.states[text as keyof typeof review.states])
     // falls through
     case 'outcome':
     case 'status': return section==='original'&&key==='status'&&text==='prepared_uncertain'?null:pair(t('state'),state(text))
     case 'method': return section==='original'&&['POST','PUT','PATCH','DELETE','GET'].includes(text)?null:pair(t('method'),tender(text))
     case 'tender': return pair(t('method'),tender(text))
     // A held kitchen handoff: the manager must see what approval will record.
     case 'disposition': return pair(t('state'),(dispositions as readonly string[]).includes(text)?kitchen[text as typeof dispositions[number]]:t('unknown'))
     case 'reasonCode': return pair(t('reason'),reason(text))
     case 'modifierId':return named(t('modifier'),'links')
     case 'id': return section==='modifiers'?named(t('modifier'),'links'):ref(t('reference'))
     case 'itemId':return named(t('item'),'menu')
     case 'restaurantOrderItemId':return ref(t('item'))
     case 'restaurantOrderId':
     case 'clientOrderId':return ref(t('order'))
     case 'orderNo': {
       const accepted=acceptedPublicOrderNumber(text)
       return accepted?pair(t('order'),<bdi dir="ltr">{accepted}</bdi>):null
     }
     case 'batchId':return ref(t('batch'))
     case 'tableId':return named(t('tableId'),'tables')
     case 'customerId':return named(t('customer'),'customers')
     case 'actorUserId':return ref(t('actor'))
     case 'itemName':
     case 'name':{
       if(text===entityId)return null
       return pair(section==='modifiers'?t('modifier'):t('item'),<bdi title={typeof entityId==='string'?entityId:undefined}>{text}</bdi>)
     }
     case 'quantity':return line(t('quantity'))
     case 'unitPrice':return line(t('unitPrice'))
     case 'notes':return line(t('notes'))
     case 'amount':return line(t('amount'))
     case 'total':return line(t('total'))
     case 'subtotal':return line(t('subtotal'))
     case 'tax':return line(t('tax'))
     case 'tipAmount':return line(t('tip'))
     case 'discountAmount':
     case 'discount':return line(t('discount'))
     case 'cashTendered':return line(t('tendered'))
     case 'change':return line(t('change'))
     case 'currency':return line(t('currency'))
     case 'revision':return line(t('revision'))
     case 'captured':return line(t('captured'))
     case 'current':return line(t('current'))
     case 'reason':return line(t('reason'))
     case 'reference':
     case 'offlineReceiptNo':return line(t('reference'))
     case 'reportedAt':
     case 'submittedAt':
     case 'recordedAt':
     case 'updatedAt':return pair(t('time'),<bdi>{dateTime(text)}</bdi>)
     default:return null
   }
 }
 return <dl className="min-w-0 break-words">{Object.entries(data).map(([key,value])=>field(key,value))}</dl>
}

const touch='min-h-[44px] min-w-[44px] rounded border px-3 text-sm'
export function OfflineReview({branchId,locale,timeZone,catalog={}}:{
 branchId:string,locale:string,timeZone?:string,catalog?:Catalog
}){
 const dateTime=useOfflineDateTime(timeZone)
 const format=useFormatter()
 function businessDate(value?:string){
   if(!value)return null
   const date=new Date(value+'T00:00:00Z')
   return Number.isFinite(date.getTime())?format.dateTime(date,{dateStyle:'medium',timeZone:'UTC'}):null
 }
 const t=(locale==='ar'?ar:en).offlineReview
 const late=(locale==='ar'?posAR:posEN).lateSales
 const labels=offlineLabels(locale)
 const [authorized,setAuthorized]=useState("")
 const [terminalReference,setTerminalReference]=useState('')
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
       const query=new URLSearchParams({branchId})
       if(terminalReference.trim())query.set('terminalReference',terminalReference.trim())
       const results:Row[]=[]
       do{
         const res=await fetch('/api/pos/offline/'+mode+'?'+query,{cache:'no-store',signal:controller.signal})
         if(!res.ok)throw Error()
         const data=await res.json()
         results.push(...data.results)
         if(controller.signal.aborted)return
         if(!data.nextCursor){
           show(results);setTotals(data.totals??[]);fail(false);setAuthorized(branchId)
           break
         }
         query.set('cursor',data.nextCursor)
       }while(!controller.signal.aborted)
     }catch{if(!controller.signal.aborted){show([]);setTotals([]);fail(true)}}
   }
   window.addEventListener('focus',load)
   void load()
   return ()=>{controller.abort();window.removeEventListener('focus',load)}
 },[branchId,mode,reload,terminalReference])
 return <div data-testid="offline-review" className="min-w-0 break-words overflow-y-auto max-h-[50dvh]">
   {['reviews','audit'].map(m=><Button className={touch} key={m} onClick={()=>{show([]);setTotals([]);setMode(m===mode?'':m)}}>{m==='reviews'?t.title:t.audit}</Button>)}
   {mode&&<Input className={touch+' w-full my-2'} value={terminalReference} aria-label={t.terminalReference}
     placeholder={t.terminalReference} maxLength={255} onValueChange={value=>{show([]);setTotals([]);setTerminalReference(value)}}/>}
   {mode==='reviews'&&authorized===branchId&&!terminalReference&&<ReportForm key={branchId} rows={rows} branchId={branchId} locale={locale}
     done={()=>{show([]);refresh(n=>n+1)}} failed={()=>fail(true)}/>}
   {mode&&error&&<p role="alert">{t.failed}</p>}
   {mode==='audit'&&totals.map(total=><div key={total.currency} className="flex flex-wrap gap-2 p-2">
     <span>{m.posted} <bdi>{total.confirmedAmount} {total.currency}</bdi></span>
     <span>{m.outstanding} <bdi>{total.unresolvedAmount} {total.currency}</bdi></span>
   </div>)}
   {rows.map(row=>{
     const names={...catalog,server:row.catalog}
     const reconciled=row.events?.filter(e=>e.eventType==='late_sale_reconciled')
     return <section key={row.actionId??row.id} className="space-y-2 border-t p-2">
     {row.operation&&<strong>{labels.operation(row.operation)}</strong>}
     {row.clientOrderId&&<small className="ms-2">{labels.t('order')} <bdi title={row.clientOrderId}>{shortRef(row.clientOrderId)}</bdi></small>}
     <h3>{(row.terminalMatchState&&t.states[row.terminalMatchState])||offlineReason(locale,row.reasonCode)||labels.state(row.outcome)}</h3>
     {(row.terminalId||row.allocationId||!!reconciled?.length)&&<div className="break-all text-sm">
       {row.allocationId&&<p>{late.credit} <small><bdi title={row.allocationId}>{shortRef(row.allocationId)}</bdi></small></p>}
       {row.userId&&<p>{late.cashier} <small><bdi title={row.userId}>{shortRef(row.userId)}</bdi></small></p>}
       {row.capturedAt&&<p>{late.captured} <bdi>{dateTime(row.capturedAt)}</bdi></p>}
       {row.receivedAt&&<p>{late.received} <bdi>{dateTime(row.receivedAt)}</bdi></p>}
       {row.terminalMatchedAt&&<p>{t.reportMatch} <small><bdi title={row.terminalMatchedBy}>{shortRef(row.terminalMatchedBy)}</bdi></small> <bdi>{dateTime(row.terminalMatchedAt)}</bdi></p>}
       {reconciled?.map(e=><div key={e.saleId??e.recordedAt??row.id}>
         {mode==='audit'&&<strong>{labels.event(e.eventType)}</strong>}
         <p>{late.manager} <small><bdi title={e.actorUserId}>{shortRef(e.actorUserId)}</bdi></small> <bdi>{dateTime(e.recordedAt)}</bdi></p>
         {mode==='audit'&&reviewFields(e.details,locale,dateTime,names)}
         {e.autoPostSales?<p>{late.posting} <small><bdi title={e.saleId}>{shortRef(e.saleId)}</bdi></small></p>:<p>{late.notPosted}</p>}
       </div>)}
     </div>}
     {row.terminalId&&<div className="flex flex-wrap gap-2 break-all">
       {row.coverage&&<bdi>{row.coverage.reference} {dateTime(row.coverage.from)} - {dateTime(row.coverage.to)}</bdi>}
       {row.flaggedAt&&<strong role="status">{t.flagged}</strong>}
       <small><bdi>{row.terminalId}</bdi></small><bdi>{businessDate(row.terminalBusinessDate)}</bdi>{row.terminalMethod&&<bdi>{labels.tender(row.terminalMethod)}</bdi>}
       {row.terminalReference&&<bdi>{row.terminalReference}</bdi>}
     </div>}
     {row.stationReceipts&&<OfflineStationReviewSummary receipts={row.stationReceipts} locale={locale}/>}
     {row.events?.filter(e=>e.eventType==='handoff').map(({details,recordedAt})=>{
       const kitchen=(locale==='ar'?arabic:english).offlineKitchen
       const stationLabel=details.stationId||details.stationName||details.stationNameAr?localizedStationName(details,locale):undefined
       const outcome=details.outcome==='received'?kitchen.resolvedReceived:details.outcome==='not_received'?kitchen.resolvedNotReceived:undefined
       const reason=details.reasonCode&&offlineReason(locale,details.reasonCode)
       return <p key={`${details.batchId}:${details.stationId}:${details.revision}:${recordedAt??details.reportedAt}`}>
         <bdi title={details.batchId}>{handoffRecord({...details,stationLabel,reportedAt:dateTime(details.reportedAt??recordedAt)})}</bdi> {details.disposition&&kitchen[details.disposition]}
         {outcome&&` · ${outcome}`}{reason&&` · ${reason}`}
       </p>
     })}
     {row.events?.filter(e=>e.eventType==='price').map(({details},index)=>
       <div key={index} className="flex flex-wrap gap-2 text-sm">
         <span>{t.quantity} <bdi>{details.quantity}</bdi></span>
         <span>{t.local} <bdi>{details.captured}</bdi></span>
         <span>{t.currentPrice} <bdi>{details.current}</bdi></span>
       </div>)}

     <div className="grid gap-2 md:grid-cols-2">
       <div>{t.local}{reviewFields(row.original,locale,dateTime,names,'original')}</div>
       <div>{t.confirmed}{reviewFields(row.confirmed,locale,dateTime,names,'confirmed')}</div>
     </div>
     {row.offlineReceiptNo&&<p>{m.receipt} <bdi>{row.offlineReceiptNo}</bdi></p>}
     {row.invoiceNo&&<p>{m.invoice} <bdi>{row.invoiceNo}</bdi></p>}
     {row.confirmedAmount&&<p>{m.posted} <bdi>{row.confirmedAmount} {row.currency}</bdi></p>}
     {row.originalAmount&&<p>{m.original} <bdi>{row.originalAmount} {row.currency}</bdi> · {m.remaining} <bdi>{row.unresolvedAmount} {row.currency}</bdi></p>}
     {row.category==='stock'&&<p>{m.stock}</p>}
     {mode==='audit'?reviewFields(row.events?.filter(event=>!['price','handoff','late_sale_reconciled'].includes(event.eventType)),locale,dateTime,names):row.decisions.length>0&&<>
       <ReviewForm key={row.id+'-'+row.revision} row={row} locale={locale}
         onDone={()=>{show([]);refresh(n=>n+1)}} onError={()=>fail(true)}/>
     </>}
   </section>})}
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
 const [approvalCode,setCode]=useState('')
 const [target,setTarget]=useState('')
 const [retry,remember]=useState<{body:string,id:string}>()
 // The refusal of the server that names the setting the manager has to fix:
 // it is answered with the sentence of that setting, not with the generic one.
 const [refusal,setRefusal]=useState('')
 const checkout=(locale==='ar'?checkoutAR:checkoutEN)
 async function decide(row:Row,choice:Decision){
   const disposition=choice==='refund'||choice==='original_settlement'
   const preparation=['terminal_operated','cash_received','no_cash','still_uncertain'].includes(choice)
   const reconcile=choice==='reconcile_late_sale'
   const terminal=choice==='verify_payment'
   const route=terminal?'verify-payment':reconcile?'reconcile-late-sale':disposition?'money-disposition':preparation?'resolve-preparation':choice==='reject'||choice==='approve'?choice:'resolve'
   const data=choice==='terminal_operated'?{decision:choice,reason,actionId:row.actionId,expectedReviewVersion:String(row.revision),evidence,
     knownTerminalFacts:(!reference||!amount)&&(reference||amount||approvalCode)?
       {reference:reference||undefined,amount:amount||undefined,approvalCode:approvalCode||undefined}:undefined,
     terminalCapture:reference&&amount?{reference,method:row.terminalMethod,currency:row.currency,businessDate:row.terminalBusinessDate,terminalId:row.terminalId,
       amount,approvalShown:!!approvalCode,approvalCode:approvalCode||undefined}:undefined}:terminal?{reason,expectedReviewVersion:String(row.revision),reportEventId:row.terminalReportEventId,
     method:row.terminalMethod,reference:row.terminalReference,amount:row.originalAmount,currency:row.currency,outcome:row.terminalMatchState==='matched_approved'?'approved':'declined'}:reconcile?{expectedReviewVersion:String(row.revision),chainDigest:row.chainDigest,reason,openingEntryId:row.openingId,
     closingEntryId:row.closingEntryId,currency:row.currency,evidenceReference:evidence,cashAlreadyCounted:row.terminalId||row.allocationId?'0':counted,cashReceivedSeparately:row.terminalId||row.allocationId?'0':separate}:{...(disposition||preparation?{actionId:row.actionId,amount:disposition?amount:row.unresolvedAmount,currency:row.currency,evidence,referenceId:disposition?reference:undefined}:{}),decision:choice,expectedReviewVersion:String(row.revision),chainDigest:row.chainDigest??undefined,reason,
     expectedUpdatedAt:row.confirmed?.updatedAt,targetOpeningId:choice==='transfer'?target:undefined,
     association:choice==='correct_association'?{tableId:target}:undefined}
   const body=JSON.stringify([row.id,data])
   const id=retry?.body===body?retry.id:crypto.randomUUID()
   remember({body,id});working(true);setRefusal('')
   try{
     const res=await fetch('/api/pos/offline/reviews/'+row.id+'/'+route,{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({...data,decisionId:id})})
     if(!res.ok){
       // The answer of a refusal is read: a KNET amount the ledger refused
       // because the KNET mode of payment carries no bank account, and a
       // cashier who is not assigned to the register of the shift, are
       // answered with the sentence of the setting (fix round 1, P1-1).
       const answer=await res.json().catch(()=>null)
       const named=namedPaymentRefusal(res.status,answer)
       if(named){setRefusal(named==='knetBankAccount'?checkout.errors.knetBankAccountMissing:checkout.posPage.staffProfileMissing);return}
       throw Error()
     }
     onDone()
   }catch{onError()}finally{working(false)}
 }
 return <>
       {refusal&&<p role="alert">{refusal}</p>}
       <Input className={touch} value={reason} onValueChange={setReason} aria-label={t.reason} placeholder={t.reason}/>
       {row.decisions.some(x=>x==='transfer'||x==='correct_association')&&<Input className={touch} value={target} onValueChange={setTarget} aria-label={t.target} placeholder={t.target}/>}
       {isLate&&!row.terminalId&&!row.allocationId&&<>
         <Input className={touch} value={counted} onValueChange={setCounted} aria-label={late.counted} placeholder={late.counted} inputMode="decimal"/>
         <Input className={touch} value={separate} onValueChange={setSeparate} aria-label={late.separate} placeholder={late.separate} inputMode="decimal"/>
       </>}
       {row.originalAmount&&(isLate||!row.terminalId)&&<Input className={touch} value={evidence} onValueChange={setEvidence} aria-label={isLate?late.reference:m.evidence} placeholder={isLate?late.reference:m.evidence}/>}
       {row.decisions.includes('terminal_operated')&&<div className="grid gap-2">
         <p>{t.recoveryHint}</p>
         {(['operator','merchant_copy','terminal_log'] as const).map(key=><Button key={key} className={touch} aria-pressed={key===evidence} onClick={()=>setEvidence(key)}>{t[key]}</Button>)}
         <Input className={touch} value={reference} onValueChange={setReference} aria-label={t.terminalReference} placeholder={t.terminalReference}/>
         <Input className={touch} value={amount} onValueChange={setAmount} aria-label={t.amount} placeholder={t.amount} inputMode="decimal"/>
         <Input className={touch} value={approvalCode} onValueChange={setCode} aria-label={t.code} placeholder={t.code}/>
       </div>}
       {row.decisions.includes('refund')&&<>
         <Input className={touch} value={reference} onValueChange={setReference} aria-label={m.reference} placeholder={m.reference}/>
         <Input className={touch} value={amount} onValueChange={setAmount} aria-label={m.amount} placeholder={m.amount} inputMode="decimal"/>
     </>}
       {row.decisions.map(choice=><Button key={choice} className={touch} disabled={busy||!reason.trim()||
         (choice==='terminal_operated'&&!evidence)||
         (choice==='reconcile_late_sale'&&(!evidence.trim()||(!row.terminalId&&!row.allocationId&&(!counted.trim()||!separate.trim()))||!row.openingId||!row.closingEntryId))||
         (['no_cash','cash_received','still_uncertain','refund','original_settlement'].includes(choice)&&!evidence.trim())||
         (['refund','original_settlement'].includes(choice)&&(!reference||!amount))||
         ((choice==='transfer'||choice==='correct_association')&&!target)} onClick={()=>decide(row,choice)}>{choice==='verify_payment'&&row.terminalMatchState==='matched_approved'?t.settleApproved:t.options[choice]}</Button>)}
 </>
}

const reportFields=['terminalId','businessDate','reportReference','coverageFrom','coverageTo','reason'] as const
type ReportLine={reference:string,method:string,currency:string,amount:string,outcome:string}
function ReportForm({rows,branchId,locale,done,failed}:{rows:Row[],branchId:string,locale:string,done:()=>void,failed:()=>void}){
 const t=(locale==='ar'?ar:en).offlineReview
 const [open,toggle]=useState(false)
 const [fields,change]=useState({terminalId:'',businessDate:'',reportReference:'',coverageFrom:'',coverageTo:'',reason:''})
 const [entries,replace]=useState<ReportLine[]>([])
 const [busy,working]=useState(false)
 const [retry,remember]=useState<{key:string,id:string}>()
 const start=Date.parse(fields.coverageFrom), end=Date.parse(fields.coverageTo)
 const reviews=rows.filter(row=>row.terminalId===fields.terminalId.trim().toUpperCase()&&row.terminalBusinessDate===fields.businessDate&&
   ['awaiting_report','unmatched','inconsistent'].includes(row.terminalMatchState??'')&&
   Date.parse(row.receivedAt)>=start-300000&&Date.parse(row.receivedAt)<end+300000)
   .map(row=>({reviewId:row.id,expectedReviewVersion:String(row.revision)}))
 function update(index:number,patch:Partial<ReportLine>){
   replace(entries.map((entry,i)=>i===index?{...entry,...patch}:entry))
 }
 async function confirm(){
   const data={branchId,...fields,entries,reviews,completeCoverageConfirmed:true}
   const key=JSON.stringify(data)
   const id=retry?.key===key?retry.id:crypto.randomUUID()
   working(true);remember({key,id})
   try{
     const res=await fetch('/api/pos/offline/terminal-reports',{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({...data,decisionId:id})})
     if(!res.ok)throw Error()
     toggle(false);replace([]);change({...fields,reportReference:'',reason:''});done()
   }catch{failed()}finally{working(false)}
 }
 return <>
   <Button className={touch} aria-expanded={open} onClick={()=>toggle(!open)}>{t.reviewReport}</Button>
   {open&&<fieldset disabled={busy} className="grid min-w-0 gap-2 py-2">
     <p>{t.reportHint}</p>
     {reportFields.map(key=><label key={key}>{t[key]}
       <Input className={touch+' w-full'} dir="auto" aria-label={t[key]} value={fields[key]}
         placeholder={key.startsWith('coverage')?'2026-12-12T00:00:00+03:00':key==='businessDate'?'2026-12-12':undefined}
         onValueChange={value=>change({...fields,[key]:value})}/>
     </label>)}
     {entries.map((entry,i)=><div key={i} className="flex flex-wrap gap-2 border-t pt-2">
       {(['reference','amount','currency'] as const).map(key=>{
         const label=key==='reference'?t.terminalReference:t[key]
         return <Input key={key} className={touch} value={entry[key]} aria-label={label} placeholder={label}
           onValueChange={value=>update(i,{[key]:key==='currency'?value.toUpperCase():value})}/>
       })}
       {(['card','knet'] as const).map(method=><Button key={method} className={touch} aria-pressed={entry.method===method}
         onClick={()=>update(i,{method})}>{method.toUpperCase()}</Button>)}
       {(['approved','declined'] as const).map(outcome=><Button key={outcome} className={touch} aria-pressed={entry.outcome===outcome}
         onClick={()=>update(i,{outcome})}>{t[outcome]}</Button>)}
       <Button className={touch} onClick={()=>replace(entries.filter((_,index)=>i!==index))}>{t.removeEntry}</Button>
     </div>)}
     <Button className={touch} onClick={()=>replace([...entries,{reference:'',amount:'',currency:'',method:'',outcome:''}])}>{t.addEntry}</Button>
     <Button className={touch} disabled={busy||!(start<end)||reportFields.some(k=>!fields[k].trim())||
       entries.some(entry=>Object.values(entry).some(v=>!v.trim()))} onClick={confirm}>{t.submitReport}</Button>
   </fieldset>}
 </>
}
