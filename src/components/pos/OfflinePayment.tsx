'use client'
import {useEffect,useRef,useState} from 'react'
import {Input} from '@ui-sdk/react/input'
import {Button} from '@ui-sdk/react/button'
import {compareMoney} from '@/lib/money'
import {offlineLabels} from '@/lib/pos/offline/labels'
import type {Allowance} from '@/lib/pos/offline/credit'
import {availableCredit,chargeAccount,prepareTerminal,confirmTerminal,claimReceipt,prepareCash,confirmCash,interruptCash,receipts,type LocalBill,type Receipt} from '@/lib/pos/offline/queue'
import {terminalPreparation,type TerminalPreparation} from '@/lib/validation/schemas/offline-pos'
import {quoteBill,quoteCash,requiresOnlineDeliverySettlement} from '@/lib/pos/offline/cash'
import {terminalAcknowledgement,receiptHtml,receiptLines,printTicket} from '@/lib/pos/offline/documents'
import type {Unlocked} from '@/lib/pos/offline/local'
import en from '../../../messages/en/posCheckout.json'
import ar from '../../../messages/ar/posCheckout.json'

const control='min-h-[44px] min-w-[44px] rounded border border-pp-border px-3 py-2'
export function OfflinePayment({bill,register,locale,onSaved}:{bill:LocalBill,register:Unlocked,locale:string,onSaved:(next:LocalBill)=>void}){
 const {data,q,db}=register
 const t=(locale==='ar'?ar:en).offlineCash
 const labels=offlineLabels(locale)
 function paymentError(err:unknown,fallback=t.failed){
   if(err instanceof Error&&err.message==='DELIVERY_SETTLEMENT_REQUIRES_ONLINE')return t.deliveryRequiresOnline
   if(err instanceof Error&&(err.message.startsWith('SERVICE_CHARGE_')||err.message==='PAYMENT_VERIFICATION_PENDING'))
     return err.message==='SERVICE_CHARGE_OFFLINE_UNAVAILABLE'?t.serviceEvidence:labels.reason(err.message)
   return fallback
 }
 const requiresOnline=requiresOnlineDeliverySettlement(bill)
 const methods=(['card','knet'] as const).filter(method=>q.allowedActions.includes('payment.verify')&&
   q.allowedActions.includes('order.complete')&&q.terminalMethods?.includes(method))
 const [terminalId,setTerminalId]=useState('')
 const [businessDate,setBusinessDate]=useState('')
 const [actual,setActual]=useState('')
 const [approval,setApproval]=useState('')
 const [reference,setReference]=useState('')
 const [attempt,setAttempt]=useState<{id:string,facts:TerminalPreparation,service?:ReturnType<typeof quoteBill>['service']}>()
 const [ack,setAck]=useState<{text:string,id:string}>()
 const [cash,setCash]=useState('')
 const [prompt,setPrompt]=useState<{id:string,quote:ReturnType<typeof quoteCash>}>()
 const [receipt,setReceipt]=useState<Receipt>()
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const {creditError}=offlineLabels(locale)
 const active=useRef(false)
 const [balance,setBalance]=useState<Allowance>()
 useEffect(()=>{
   let alive=true
   setBalance(undefined)
   setError('')
   if(!requiresOnline&&q.credit&&bill.customerId&&!bill.protectedAttempt)void availableCredit(db,q)
     .then(value=>{if(alive)setBalance(value)}).catch(err=>{if(alive)setError(creditError(err)??t.failed)})
   return ()=>{alive=false}
 },[db,q,bill,creditError,requiresOnline,t.failed])
 const personal=bill.customerId&&balance?.customers[bill.customerId]
 const rules={...data,taxes:data.taxes??[],taxExempt:data.customers?.find(row=>row.id===bill.customerId)?.taxExempt??false,
   discount:bill.discountAmount,tipAmount:bill.tipAmount}
 let eligible=false
 if(personal&&balance&&q.allowedActions.includes('sale.create')&&q.allowedActions.includes('order.complete')&&
    q.credit?.assignments.some(a=>a.customerId===bill.customerId)){
   try{
     const {amount}=quoteBill(bill,rules)
     eligible=compareMoney(amount,personal,data.currency)<=0&&compareMoney(amount,balance.remaining,data.currency)<=0
   }catch{eligible=false}
 }
 async function account(){
   if(active.current||!eligible)return
   setError('')
   active.current=true
   setBusy(true)
   try{
     const quote=quoteBill(bill,rules)
     onSaved(await chargeAccount(db,q,bill,quote))
     window.dispatchEvent(new Event('offline-saved'))
   }catch(err){setError(paymentError(err,creditError(err)))}finally{active.current=false;setBusy(false)}
 }
 useEffect(()=>{
   let alive=true
   if(bill.protectedAttempt)void receipts(db,q).then(all=>{
     if(alive)setReceipt(all.find(r=>r.clientOrderId===bill.clientOrderId))
   }).catch(()=>{if(alive)setError(t.failed)})
   return ()=>{alive=false}
 },[db,q,bill,t.failed])
 useEffect(()=>()=>{if(prompt)interruptCash(q,prompt.id)},[prompt,q])
 useEffect(()=>()=>{if(attempt)interruptCash(q,attempt.id)},[attempt,q])
 async function terminal(method:'card'|'knet'){
   if(active.current||prompt)return
   active.current=true
   setBusy(true)
   setError('')
   try{
     if(!attempt){
       const quote=quoteBill(bill,rules)
       const facts=terminalPreparation.parse({method,terminalId:terminalId.trim().toUpperCase(),businessDate,
         currency:quote.currency,amount:quote.amount})
       const next=await prepareTerminal(db,q,bill,facts,quote.request)
       setAttempt({id:next.tail!,facts,service:quote.service})
       onSaved(next)
     }else{
       const confirmed=await confirmTerminal(db,q,attempt.id,{...attempt.facts,reference:reference.trim(),amount:actual.trim(),
         approvalShown:!!approval.trim(),approvalCode:approval.trim()||undefined})
       setAck({text:terminalAcknowledgement(confirmed,locale),id:confirmed.actionId})
       setAttempt(undefined)
     }
     window.dispatchEvent(new Event('offline-saved'))
   }catch(err){setError(paymentError(err))}finally{active.current=false;setBusy(false)}
 }
 const enabled=q.cashEnabled&&(!bill.customerId||q.customerIds?.includes(bill.customerId))&&q.allowedActions.includes('sale.create')&&q.allowedActions.includes('order.complete')
 let quote
 let quoteFailure=''
 try{
   if(enabled&&!bill.protectedAttempt&&cash)quote=quoteCash(bill,{...rules,cashTendered:cash})
 }catch(err){quote=undefined;quoteFailure=paymentError(err,'')}
 const offer=quote
 let service=prompt?.quote.service??attempt?.service??offer?.service
 if(!service&&!bill.protectedAttempt&&bill.serviceState==='applied'){
   try{service=quoteBill(bill,rules).service}catch{service=undefined}
 }
 async function save(){
   if(active.current||(!prompt&&!offer))return
   active.current=true
   setBusy(true)
   setError('')
   try{
     const next=prompt?await confirmCash(db,q,prompt.id):await prepareCash(db,q,bill,offer!)
     if(!prompt&&!next.tail)throw Error('Missing collection identity')
     setPrompt(prompt?undefined:{id:next.tail!,quote:offer!})
     onSaved(next)
     window.dispatchEvent(new Event('offline-saved'))
   }catch(err){
     if(prompt){interruptCash(q,prompt.id);setPrompt(undefined);window.dispatchEvent(new Event('offline-saved'))}
     setError(paymentError(err))
   }finally{setBusy(false);active.current=false}
 }
 async function print(row:Receipt){
   const target=window.open('','_blank')
   if(!target){setError(t.failed);return}
   try{
     const ownership=await claimReceipt(db,q,row.receiptReference)
     setReceipt({...row,printOwnership:'copy'})
     await printTicket(target,receiptHtml(row,locale,ownership==='copy',data.timeZone))
   }catch{target.close();setError(t.failed)}
 }
 const title=methods.length?t.methods:t.title
 const rejection=bill.serviceRemoval?.rejection
 if(bill.serviceState==='removal_conflict'){
   const currency=rejection?.currentCurrency??bill.serviceRemoval?.currency??data.currency
   return <section aria-label={title} className="min-w-0 space-y-2 break-words rounded border p-3 text-start">
     <h3 className="font-medium">{t.service}</h3>
     <p role="alert">{rejection?.restricted?labels.t('review'):labels.reason(rejection?.reasonCode??'SERVICE_CHARGE_BILL_CHANGED')}</p>
     {!rejection?.restricted&&<>
       {rejection?.reasonCode==='PAYMENT_VERIFICATION_PENDING'&&<p>{labels.t('removeServicePaymentGuidance')}</p>}
       {rejection?.attemptedAmount&&<p>{labels.t('amount')} <bdi>{rejection.attemptedAmount} {currency}</bdi></p>}
       {rejection?.capturedAmount&&<p>{t.serviceCaptured} <bdi>{rejection.capturedAmount} {currency}</bdi></p>}
       {rejection?.currentService!==undefined&&<p>{t.service} <bdi>{rejection.currentService} {currency}</bdi></p>}
       {rejection?.currentTotal!==undefined&&<p>{t.total} <bdi>{rejection.currentTotal} {currency}</bdi></p>}
       {rejection?.reviewRequired&&<p>{labels.t('review')}{rejection.reasonCode==='SERVICE_CHARGE_MISMATCH'?`: ${labels.reason('SERVICE_CHARGE_MISMATCH')}`:''}</p>}
     </>}
   </section>
 }
 if(bill.splitMode)return <p role="alert">{labels.reason('SERVICE_CHARGE_SPLIT_ACTIVE')}</p>
 if(requiresOnline&&(!bill.protectedAttempt||!bill.tail))return <p role="alert">{t.deliveryRequiresOnline}</p>
 return <section aria-label={title} className="min-w-0 space-y-2 break-words rounded border p-3 text-start">
   <h3 className="font-medium">{title}</h3>
   {bill.serviceState==='pending_removal'&&<p role="status">{t.servicePending}</p>}
   {bill.serviceState==='removed'&&!rejection&&<p role="status">{t.serviceRemoved}</p>}
   {bill.serviceState==='removed'&&rejection&&<section role="status" className="space-y-1 rounded border border-pp-border p-2 text-start">
     <p className="font-medium">{t.serviceRemoved}</p>
     <p role="alert">{rejection.restricted?labels.t('review'):labels.reason(rejection.reasonCode??'SERVICE_CHARGE_BILL_CHANGED')}</p>
     {!rejection.restricted&&<>
       {rejection.reasonCode==='PAYMENT_VERIFICATION_PENDING'&&<p>{labels.t('removeServicePaymentGuidance')}</p>}
       {rejection.capturedAmount&&<p>{t.serviceCaptured} <bdi>{rejection.capturedAmount} {rejection.currentCurrency??bill.serviceRemoval?.currency??data.currency}</bdi></p>}
       {rejection.currentService!==undefined&&<p>{t.service} <bdi>{rejection.currentService} {rejection.currentCurrency??bill.serviceRemoval?.currency??data.currency}</bdi></p>}
       {rejection.currentTotal!==undefined&&<p>{t.total} <bdi>{rejection.currentTotal} {rejection.currentCurrency??bill.serviceRemoval?.currency??data.currency}</bdi></p>}
     </>}
   </section>}
   {service&&compareMoney(service.amount,'0',service.currency)>0&&<p>{t.service} <bdi>{service.amount} {service.currency}</bdi></p>}
   {bill.customerId&&!bill.protectedAttempt&&<>
     {personal&&balance&&<p>{t.personal} <bdi>{personal} {data.currency}</bdi> · {t.device} <bdi>{balance.remaining} {data.currency}</bdi></p>}
     {eligible?<Button type="button" className={control} disabled={busy} onClick={account}>{t.charge}</Button>:<p>{t.unavailableCredit}</p>}
   </>}
   {error&&<p role="alert">{error}</p>}
   {ack?<p role="status"><bdi title={ack.id}>{ack.text}</bdi></p>:attempt?<div className="grid min-w-0 gap-2">
     <p role="status">{t.useTerminal}</p>
     <bdi>{attempt.facts.method.toUpperCase()} {attempt.facts.amount} {attempt.facts.currency}</bdi>
     <p>{t.manual}</p>
     <Input className={control} aria-label={t.reference} placeholder={t.reference} value={reference} onValueChange={setReference} autoComplete="off" maxLength={255}/>
     <Input className={control} aria-label={t.actual} placeholder={t.actual} value={actual} onValueChange={setActual} inputMode="decimal"/>
     <Input className={control} aria-label={t.approval} placeholder={t.approval} value={approval} onValueChange={setApproval} autoComplete="off" maxLength={32}/>
     <Button type="button" className={control} disabled={busy||!reference.trim()||!actual} onClick={()=>terminal(attempt.facts.method)}>{t.record}</Button>
     <Button type="button" className={control} disabled={busy} onClick={()=>{
       interruptCash(q,attempt.id);setAttempt(undefined);window.dispatchEvent(new Event('offline-saved'))
     }}>{t.unknown}</Button>
   </div>:receipt?<div>
     <p>{t.receipt}</p>
     {receiptLines(receipt,locale,data.timeZone).map(({text,title},i)=><p key={i}><bdi title={title}>{text}</bdi></p>)}
     {navigator.maxTouchPoints<=1||!navigator.maxTouchPoints?<Button type="button" className={control} onClick={()=>print(receipt)}>
       {receipt.printOwnership==='original'?t.print:t.copy}</Button>:null}
   </div>:prompt?<div className="flex flex-wrap gap-2">
     <p className="w-full" role="status">{t.collect}</p>
     <p>{t.total} <bdi>{prompt.quote.amount} {prompt.quote.currency}</bdi></p>
     <p>{t.tender} <bdi>{prompt.quote.cashTendered} {prompt.quote.currency}</bdi></p>
     <p>{t.change} <bdi>{prompt.quote.change} {prompt.quote.currency}</bdi></p>
     <Button type="button" className={control} disabled={busy} onClick={save}>{t.received}</Button>
     <Button type="button" className={control} disabled={busy} onClick={()=>{
       interruptCash(q,prompt.id);setPrompt(undefined);window.dispatchEvent(new Event('offline-saved'))
     }}>{t.uncertain}</Button>
   </div>:bill.protectedAttempt?<p role="status">{t.protected}</p>:!enabled?(methods.length?null:<p>{t.disabled}</p>):<>
     <label>{t.tender}<Input className={control+' block w-full'} inputMode="decimal" value={cash} onValueChange={setCash} disabled={busy}/></label>
     {offer?<p aria-live="polite">{t.total} <bdi>{offer.amount} {offer.currency}</bdi> · {t.change} <bdi>{offer.change} {offer.currency}</bdi></p>:cash?<p role={quoteFailure?'alert':undefined}>{quoteFailure||t.invalid}</p>:null}
     <Button type="button" className={control} disabled={busy||!offer} onClick={save}>{t.prepare}</Button>
   </>}
   {methods.length>0&&!bill.protectedAttempt&&!prompt&&!attempt&&!ack&&<div className="grid min-w-0 gap-2 border-t pt-2">
     <label>{t.terminalId}<Input className={control+' block w-full'} value={terminalId} onValueChange={setTerminalId} maxLength={100}/></label>
     <label>{t.businessDate}<Input type="date" className={control+' block w-full'} value={businessDate} onValueChange={setBusinessDate}/></label>
     {methods.map(method=><Button type="button" className={control} key={method} disabled={busy||!terminalId.trim()||!businessDate}
       onClick={()=>terminal(method)}>{t[method]}</Button>)}
   </div>}
 </section>
}
