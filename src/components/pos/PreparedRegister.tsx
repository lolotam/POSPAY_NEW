'use client'
import {useEffect,useState} from 'react'
import {unlockPrepared,verifyContinuity,type Prepared} from '@/lib/pos/offline/local'
import {OfflineLock} from './OfflineLock'
import {OfflineStatus} from './OfflineStatus'
import ar from '../../../messages/ar/pos.json'
import en from '../../../messages/en/pos.json'

export function PreparedRegister({row,locale}:{row:Prepared,locale:'ar'|'en'}){
  const t=(locale==='ar'?ar:en).offlineRegister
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
  return <main className="mx-auto max-w-lg p-4 text-center">
    <OfflineStatus locale={locale}/>
    <p>{t.last} <bdi>{new Date(row.lastCompleteSync).toISOString()}</bdi></p>
    {blocked?<a href="/login" className="inline-flex min-h-[44px] items-center">{t.recover}</a>:
      <OfflineLock locale={locale} identity={row.snapshotId} idleMinutes={row.idleMinutes} unlock={()=>unlockPrepared(row)}/>}
  </main>
}
