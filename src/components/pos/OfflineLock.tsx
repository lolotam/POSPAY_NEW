'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

import {OfflineStatus} from './OfflineStatus'
import {NextIntlClientProvider} from 'next-intl'
import {resolveTimeZone} from '@/i18n/formatting'
import {RegisterQueue} from './OfflineQueue'
import {OfflineBills} from './OfflineBills'
import type {Unlocked} from '@/lib/pos/offline/local'
import type {Presentations,StationPresentations} from '@/lib/pos/offline/sync'
interface View {
  entryNumber?:string
  register?:Unlocked
  title:string
  release:()=>void
  check?:()=>Promise<number>
}
interface Props {
  identity:string
  locale:'en'|'ar'
  idleMinutes:number
  unlock:()=>Promise<View>
}

export function OfflineLock(props:Props) {
  return <LockedPartition key={props.identity} {...props}/>
}

function LockedPartition({locale,idleMinutes,unlock}:Props){
  const t=(locale==='ar'?ar:en).offlineRegister
  const [drafts,setDrafts]=useState<import('@/lib/pos/offline/delivery-drafts').Draft[]>([])
  const [liveBills,publish]=useState<import('@/lib/pos/offline/queue').LocalBill[]>([])
  const [states,update]=useState<Presentations>({})
  const [stationStates,setStationStates]=useState<StationPresentations>({})
  const [view,setView]=useState<View|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState(false)
  const [remaining,setRemaining]=useState<number>()
  const generation=useRef(0)
  const current=useRef<View|null>(null)
  function lock(){
    generation.current++
    current.current?.release()
    current.current=null
    setView(null)
    setDrafts([])
    publish([])
    update({})
    setStationStates({})
    setBusy(false)
    setRemaining(undefined)
  }
  useEffect(()=>{
    let deadline=Date.now()+idleMinutes*60000
    const activity=(event:Event)=>{
      if(event.isTrusted && Date.now()<deadline)deadline=Date.now()+idleMinutes*60000
    }
    const timer=setInterval(async()=>{
      if(!view)return
      if(Date.now()>=deadline)return lock()
      if(view.check){
        const left=await view.check().catch(()=>0)
        if(view!==current.current)return
        if(left<=0)return lock()
        setRemaining(Math.ceil(left/60000))
      }
    },1000)
    const hide=()=>{if(document.hidden)lock()}
    const switched=(event:StorageEvent)=>{if(!event.key||event.key==='pospay-register-partition')lock()}
    window.addEventListener('storage',switched)
    const events=['pointerdown','keydown','touchstart']
    for(const event of events)window.addEventListener(event,activity)
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',lock)
    return ()=>{
      window.removeEventListener('storage',switched)
      clearInterval(timer)
      for(const event of events)window.removeEventListener(event,activity)
      window.removeEventListener('pagehide',lock)
      document.removeEventListener('visibilitychange',hide)
    }
  },[view,idleMinutes])
  useEffect(()=>()=>{generation.current++;current.current?.release();current.current=null},[])
  async function resume(){
    if(busy)return
    const attempt=++generation.current
    setBusy(true)
    setError(false)
    try{
      const next=await unlock()
      if(attempt!==generation.current)return next.release()
      current.current=next
      setView(next)
    }catch{if(attempt===generation.current)setError(true)}
    finally{if(attempt===generation.current)setBusy(false)}
  }
  return <section dir={locale==='ar'?'rtl':'ltr'} className="space-y-4 p-4 text-center">
    {!view?.register&&<OfflineStatus locale={locale}/>}
    <h1>{view?.title ?? t.locked}</h1>
    {view?.entryNumber && <p>{(locale==='ar'?ar:en).lateSales.opening} <bdi>{view.entryNumber}</bdi></p>}
    {view && remaining!==undefined && <p>{remaining<=60 && t.warning} {t.remaining} {remaining}</p>}
    <Button className="min-h-[44px] min-w-[44px] rounded px-4" disabled={busy} onClick={view?lock:resume}>{view?t.lock:t.unlock}</Button>
    {view?.register && <NextIntlClientProvider locale={locale} timeZone={resolveTimeZone({tenantTimeZone:view.register.data.timeZone})}>
      <RegisterQueue onDrafts={setDrafts} onBills={publish} onBatches={update} onStationBatches={setStationStates} register={view.register} locale={locale}/>
      <OfflineBills drafts={drafts} liveBills={liveBills} register={view.register} states={states} stationStates={stationStates} data={view.register.data} save={view.register.save} locale={locale}/>
    </NextIntlClientProvider>}
    {error && <p role="alert">{t.failed}</p>}
    {!view && <a className="block min-h-[44px]" href="/login">{t.recover}</a>}
  </section>
}
