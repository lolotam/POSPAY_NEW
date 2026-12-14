'use client'
import {useEffect,useState} from 'react'
import {monitorService} from '@/lib/pos/offline/sync'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

export function OfflineStatus({locale}:{locale:string}){
  const t=(locale==='ar'?ar:en).offlineRegister
  const [online,setOnline]=useState<boolean>()
  useEffect(()=>{
    if(typeof fetch==='function')return monitorService(setOnline)
  },[])
  return <div aria-live="polite" className="flex shrink-0 flex-wrap justify-center gap-x-3 bg-pp-surface px-2 py-1 text-xs">
    <span>{online===undefined?t.checking:online?t.online:t.offline}</span>
    <span>{t.waiting} 0</span>
  </div>
}
