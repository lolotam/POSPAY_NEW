'use client'
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { bookingApi, bookingRequest, bookingWrite, BookingPicker, useBookingError, control, isDecisiveBookingError } from './booking-ui'
import { button } from '@/components/attendance/presentation'
import { usePendingBookingWrite } from './pending-write'

type BookingDraft={branchId:string;staffUserId:string;scheduledDate:string;scheduledTime:string;customerId:string;serviceItemIds:string[];previewRevision:string}
type Row={id:string;version:number;itemId:string;serviceName?:string;delivery?:string;contact:{customerId:string|null;name:string;phone:string|null;email:string|null}|null;booking?:BookingDraft|null;slot?:Omit<BookingDraft,'previewRevision'>}
/** The state of the delivery of a message, and the key of its label. */
const DELIVERY_KEYS={
  pending:'delivery.pending',processing:'delivery.processing',sent:'delivery.sent',
  failed:'delivery.failed',unknown:'delivery.unknown',cancelled:'delivery.cancelled',
} as const
type DeliveryKey=typeof DELIVERY_KEYS[keyof typeof DELIVERY_KEYS]
/** The label of a delivery state; an unknown state is a delivery that needs review. */
function deliveryKey(state:string):DeliveryKey{
  return DELIVERY_KEYS[state as keyof typeof DELIVERY_KEYS]??'delivery.unknown'
}
export function ServiceWaitlist({branchId,day,staffId,refresh}:{branchId:string;day:string;staffId:string;refresh:number}){
  const t=useTranslations('serviceAppointments.waitlist')
  const locale=useLocale()==='ar'?'ar':'en'
  const describe=useBookingError()
  const path=bookingApi+'/waitlist'
  const [rows,setRows]=useState<Row[]>([])
  const [matches,setMatches]=useState<Row[]>([])
  const [customerId,setCustomer]=useState('')
  const [itemId,setItem]=useState('')
  const [contactName,setName]=useState('')
  const [phone,setPhone]=useState('')
  const [email,setEmail]=useState('')
  const [error,setError]=useState('')
  const [revision,reload]=useState(0)
  const [loadedKey,setLoadedKey]=useState('')
  const [busy,setBusy]=useState(false)
  const [accepted,setAccepted]=useState<string>()
  const [verifiedCustomer,setVerifiedCustomer]=useState('')
  const [whatsappDraft,setWhatsappDraft]=useState<{url:string;query:string}>()
  const {pending,remember,clear}=usePendingBookingWrite<object,{url:string;method:'POST'|'PUT'}>('waitlist',branchId+':'+day)
  const query=new URLSearchParams({branchId,preferredDate:day}).toString()
  const readKey = JSON.stringify([query, refresh, revision])
  const current = readKey === loadedKey
  useEffect(()=>{
    const abort=new AbortController()
    Promise.all([bookingRequest<{rows:Row[]}>(path+'?'+query,{signal:abort.signal}),
      bookingRequest<{rows:Row[]}>(path+'/matches?'+query,{signal:abort.signal})])
      .then(([queue,suggestions])=>{if(!abort.signal.aborted){setRows(queue.rows);setMatches(suggestions.rows);setLoadedKey(readKey)}})
      .catch(()=>{if(!abort.signal.aborted)setError(t('loadFailed'))})
    return()=>abort.abort()
  },[path,query,readKey,t])
  async function perform(url:string,body:object,method:'POST'|'PUT'='POST'){
    if(!navigator.onLine){setError(describe(new Error('offline')));return}
    const intent=pending??remember(body,{url,method})
    setBusy(true);setError('')
    try{
      const result=await bookingRequest<{url?:string}>(intent.display!.url,bookingWrite(intent.display!.method,intent.body,intent.key))
      clear(intent)
      if(result?.url)setWhatsappDraft({url:result.url,query})
      setAccepted(undefined)
    }catch(cause){if(isDecisiveBookingError(cause))clear(intent);setError(describe(cause))}
    finally{setBusy(false);reload(value=>value+1)}
  }
  async function book(row: Row) {
    if(!navigator.onLine){setError(describe(new Error('offline')));return}
    if (!row.slot) return
    if (row.booking) return perform(path+'/'+row.id+'/promote',{version:row.version,confirmed:true,booking:row.booking})
    if (!verifiedCustomer) return
    setBusy(true)
    try {
      const slot={...row.slot,customerId:verifiedCustomer}
      const preview=await bookingRequest<{previewRevision:string}>(bookingApi+'/preview',bookingWrite('POST',slot))
      await perform(path+'/'+row.id+'/promote',{version:row.version,confirmed:true,booking:{...slot,previewRevision:preview.previewRevision}})
    } catch(cause) { setError(describe(cause));reload(value=>value+1) }
    finally { setBusy(false) }
  }
  const displayed=new Map((current ? rows : []).map(row=>[row.id,row]))
  for(const match of current ? matches : [])if(!staffId||match.slot?.staffUserId===staffId)displayed.set(match.id,match)
  const consentKey = (row: Row) => JSON.stringify([row.id,row.version,row.slot])
  return <section className="grid min-w-0 gap-3 rounded-lg border border-pp-border p-3">
    <h2 className="font-semibold">{t('title')}</h2>
    {error&&<p role="alert">{error}</p>}
    {!current&&!error&&<p role="status">{t('loading')}</p>}
    {current&&!displayed.size&&<p>{t('empty')}</p>}
    {pending&&<Button className={button} disabled={busy} onClick={()=>perform(pending.display!.url,pending.body,pending.display!.method)}>{t('retry')}</Button>}
    {current&&whatsappDraft?.query===query&&<a href={whatsappDraft.url} target="_blank" rel="noopener noreferrer">{t('openWhatsapp')}</a>}
    <div className="grid min-w-0 gap-2 md:grid-cols-2">
      <BookingPicker branchId={branchId} kind="customer" value={customerId} pick={row=>setCustomer(row.id)} />
      <BookingPicker branchId={branchId} kind="service" value={itemId} pick={row=>setItem(row.id)} />
      {customerId&&<Button className={button} onClick={()=>setCustomer('')}>{t('contactInstead')}</Button>}
      <Input className={control} placeholder={t('name')} aria-label={t('name')} value={contactName} onChange={event=>setName(event.target.value)} />
      <Input className={control} placeholder={t('phone')} aria-label={t('phone')} value={phone} onChange={event=>setPhone(event.target.value)} />
      <Input className={control} placeholder={t('email')} aria-label={t('email')} value={email} onChange={event=>setEmail(event.target.value)} />
      <Button className={button} disabled={busy||!!pending||!current||!itemId||(!customerId&&!phone&&!email)} onClick={()=>perform(path,{
        branchId,preferredDate:day,itemId,...(customerId?{customerId}:{contactName,...(phone?{phone}:{}),...(email?{email}:{})})
      })}>{t('join')}</Button>
    </div>
    <div className="min-w-0 max-w-full overflow-x-auto" role="region" aria-label={t('title')} tabIndex={0}>
      <table className="w-full min-w-[620px] text-start"><thead><tr><th>{t('name')}</th><th>{t('phone')}</th><th>{t('actions')}</th></tr></thead>
        <tbody>{[...displayed.values()].map(row=><tr key={row.id} className="border-t border-pp-border">
          <td>{row.contact?.name||row.contact?.email}<p>{row.serviceName}</p>{row.slot&&<p>{t('suggested')} {row.slot.scheduledTime}</p>}
            {row.delivery&&<p role="status">{t(deliveryKey(row.delivery))}</p>}</td>
          <td>{row.contact?.phone&&<a href={'tel:+'+row.contact.phone}>+{row.contact.phone}</a>}</td>
          <td><div className="flex flex-wrap gap-2">
            {(['sms','email','whatsapp'] as const).map(channel=><Button className={button} key={channel} disabled={busy||!!pending||!(channel==='email'?row.contact?.email:row.contact?.phone)}
              onClick={()=>perform(path+'/'+row.id+'/message',{version:row.version,channel,locale})}>{t(channel)}</Button>)}
            <Button className={button} disabled={busy||!!pending} onClick={()=>perform(path,{entryId:row.id,version:row.version},'PUT')}>{t('leave')}</Button>
            {row.slot&&<Button className={button} disabled={busy||!!pending} onClick={()=>{setAccepted(consentKey(row));setVerifiedCustomer('')}}>{t('accepted')}</Button>}
            {accepted===consentKey(row)&&row.slot&&<>
              {!row.booking&&<BookingPicker branchId={branchId} kind="customer" value={verifiedCustomer} pick={person=>setVerifiedCustomer(person.id)} />}
              <Button className={button} disabled={busy||!!pending||(!row.booking&&!verifiedCustomer)} onClick={()=>book(row)}>{t('book')}</Button>
            </>}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>
}
