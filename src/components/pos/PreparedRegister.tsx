'use client'
import {useOfflineDateTime} from './useOfflineDateTime'
import {resolveTimeZone} from '@/i18n/formatting'
import {useEffect,useState} from 'react'
import {unlockPrepared,verifyContinuity,type Prepared} from '@/lib/pos/offline/local'
import {openStore} from '@/lib/pos/offline/store'
import {transfer} from '@/lib/pos/offline/recovery'
import {Button} from '@ui-sdk/react/button'
import {OfflineLock} from './OfflineLock'
import {OfflineStatus} from './OfflineStatus'
import ar from '../../../messages/ar/pos.json'
import en from '../../../messages/en/pos.json'

export function PreparedRegister({row,locale}:{row:Prepared,locale:'ar'|'en'}){
  const dateTime=useOfflineDateTime(resolveTimeZone({tenantTimeZone:row.timeZone}))
  const t=(locale==='ar'?ar:en).offlineRegister
  const [message,notice]=useState('')
  async function recover(){
    const db=await openStore()
    try{
      const results=await transfer(db,row)
      notice(results.length&&results.every(r=>r.state==='final_disposition_confirmed')?t.final:t.protect)
    }catch{notice(t.protect)}finally{db.close()}
  }
  const [blocked,setBlocked]=useState(false)
  useEffect(()=>{
    let mounted=true
    const verify=()=>verifyContinuity(row).catch(error=>{
      if(mounted && error.message==='Authority withdrawn')setBlocked(true)
    })
    void verify()
    const interval=setInterval(verify,15000)
    window.addEventListener('online',verify)
    return ()=>{mounted=false;clearInterval(interval);window.removeEventListener('online',verify)}
  },[row])
  return <section className="mx-auto min-w-0 max-w-lg text-center">
    {blocked&&<OfflineStatus locale={locale}/>}
    <p>{t.last} <bdi>{dateTime(row.lastCompleteSync)}</bdi></p>
    {blocked?<a href="/login" className="inline-flex min-h-[44px] items-center">{t.recover}</a>:
      <OfflineLock locale={locale} identity={row.snapshotId} idleMinutes={row.idleMinutes} unlock={()=>unlockPrepared(row)}/>}
    {(blocked||Date.now()>=row.issuedAt+86400000)&&<Button className="min-h-[44px] px-3" onClick={recover}>{t.transfer}</Button>}
    {message&&<p role="status">{message}</p>}
  </section>
}
