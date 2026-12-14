'use client'
import {useState} from 'react'
import {Button} from '@ui-sdk/react/button'
import type {Prepared} from '@/lib/pos/offline/local'
import {prepare} from '@/lib/pos/offline/prepare'
import {OfflineStatus} from './OfflineStatus'
import enErrors from '../../../messages/en/errors.json'
import arErrors from '../../../messages/ar/errors.json'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

export function OfflinePreparation({slug,tenantId,userId,openingId,locale,onPrepared}:{slug:string,tenantId:string,userId:string,openingId?:string,locale:string,onPrepared:(row:Prepared)=>void}){
  const t=(locale==='ar'?ar:en).offlineRegister
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  async function start(replace=false){
    if(!openingId || busy)return
    setBusy(true)
    try{
      const result=await prepare(tenantId,userId,openingId,locale,replace)
      onPrepared(result)
    }catch(error){
      const codes=(locale==='ar'?arErrors:enErrors).codes
      const reason=error instanceof Error ? error.message : ''
      setMessage(reason==='FRESH_SIGN_IN_REQUIRED'?codes.FRESH_SIGN_IN_REQUIRED:
        reason==='RECONCILIATION_REQUIRED'?codes.OFFLINE_GAP:
        /storage|quota/i.test(reason)?codes.OFFLINE_STORAGE:t.unavailable)
    }
    finally{setBusy(false)}
  }
  return <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 bg-pp-surface px-2 text-xs">
    <OfflineStatus locale={locale}/>
    <Button className="min-h-[44px] px-2" disabled={!openingId || busy} onClick={()=>start()}>{t.prepare}</Button>
    <Button className="min-h-[44px] px-2" disabled={!openingId || busy} onClick={()=>start(true)}>{t.replace}</Button>
    <a className="inline-flex min-h-[44px] items-center" href={'/c/'+encodeURIComponent(slug)+'/login?offline=1'}>{t.verify}</a>
    <a className="inline-flex min-h-[44px] items-center" href="/pos/register">{t.open}</a>
    {message && <p role="status">{message}</p>}
  </div>
}
