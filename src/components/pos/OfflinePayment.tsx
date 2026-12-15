'use client'
import {useEffect,useRef,useState} from 'react'
import {Input} from '@ui-sdk/react/input'
import {Button} from '@ui-sdk/react/button'
import {claimReceipt,prepareCash,confirmCash,interruptCash,receipts,type LocalBill,type Receipt} from '@/lib/pos/offline/queue'
import {quoteCash} from '@/lib/pos/offline/cash'
import {receiptHtml,receiptLines,printTicket} from '@/lib/pos/offline/documents'
import type {Unlocked} from '@/lib/pos/offline/local'
import en from '../../../messages/en/posCheckout.json'
import ar from '../../../messages/ar/posCheckout.json'

const control='min-h-[44px] min-w-[44px] rounded border border-pp-border px-3 py-2'
export function OfflinePayment({bill,register,locale,onSaved}:{bill:LocalBill,register:Unlocked,locale:string,onSaved:(next:LocalBill)=>void}){
 const {data,q,db}=register
 const t=(locale==='ar'?ar:en).offlineCash
 const [cash,setCash]=useState('')
 const [prompt,setPrompt]=useState<{id:string,quote:ReturnType<typeof quoteCash>}>()
 const [receipt,setReceipt]=useState<Receipt>()
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState(false)
 const active=useRef(false)
 useEffect(()=>{
   let alive=true
   if(bill.protectedAttempt)void receipts(db,q).then(all=>{
     if(alive)setReceipt(all.find(r=>r.clientOrderId===bill.clientOrderId))
   }).catch(()=>{if(alive)setError(true)})
   return ()=>{alive=false}
 },[db,q,bill])
 useEffect(()=>()=>{if(prompt)interruptCash(q,prompt.id)},[prompt,q])
 const enabled=q.cashEnabled&&q.allowedActions.includes('sale.create')&&q.allowedActions.includes('order.complete')&&!bill.customerId
 let quote
 try{
   if(enabled&&!bill.protectedAttempt&&cash)quote=quoteCash(bill,{...data,taxes:data.taxes??[],cashTendered:cash,
     discount:bill.discountAmount,tipAmount:bill.tipAmount,allowTip:data.allowTip})
 }catch{quote=undefined}
 const offer=quote
 async function save(){
   if(active.current||(!prompt&&!offer))return
   active.current=true
   setBusy(true)
   setError(false)
   try{
     const next=prompt?await confirmCash(db,q,prompt.id):await prepareCash(db,q,bill,offer!)
     if(!prompt&&!next.tail)throw Error('Missing collection identity')
     setPrompt(prompt?undefined:{id:next.tail!,quote:offer!})
     onSaved(next)
     window.dispatchEvent(new Event('offline-saved'))
   }catch{
     if(prompt){interruptCash(q,prompt.id);setPrompt(undefined);window.dispatchEvent(new Event('offline-saved'))}
     setError(true)
   }finally{setBusy(false);active.current=false}
 }
 async function print(row:Receipt){
   const target=window.open('','_blank')
   if(!target){setError(true);return}
   try{
     const ownership=await claimReceipt(db,q,row.receiptReference)
     setReceipt({...row,printOwnership:'copy'})
     await printTicket(target,receiptHtml(row,locale,ownership==='copy'))
   }catch{target.close();setError(true)}
 }
 return <section aria-label={t.title} className="min-w-0 space-y-2 break-words rounded border p-3 text-start">
   <h3 className="font-medium">{t.title}</h3>
   {error&&<p role="alert">{t.failed}</p>}
   {receipt?<div>
     <p>{t.receipt}</p>
     {receiptLines(receipt,locale).map((line,i)=><p key={i}><bdi>{line}</bdi></p>)}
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
   </div>:bill.protectedAttempt?<p role="status">{t.protected}</p>:!enabled?<p>{t.disabled}</p>:<>
     <label>{t.tender}<Input className={control+' block w-full'} inputMode="decimal" value={cash} onValueChange={setCash} disabled={busy}/></label>
     {offer?<p aria-live="polite">{t.total} <bdi>{offer.amount} {offer.currency}</bdi> · {t.change} <bdi>{offer.change} {offer.currency}</bdi></p>:cash?<p>{t.invalid}</p>:null}
     <Button type="button" className={control} disabled={busy||!offer} onClick={save}>{t.prepare}</Button>
   </>}
 </section>
}
