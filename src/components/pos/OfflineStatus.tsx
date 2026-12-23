'use client'
import {useEffect,useState} from 'react'
import {monitorService} from '@/lib/pos/offline/sync'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

type State={actionId:string,state:string,operation?:string}
export function waiting<T extends State>(actions:T[]){
 return [...new Map(actions.map(a=>[a.actionId,a])).values()].filter(a=>a.state!=='confirmed'&&a.state!=='resolved'&&!(a.operation==='service.remove'&&a.state==='rejected'))
}
export function OfflineStatus({locale,actions=[]}:{locale:string,actions?:State[]}){
  const t=(locale==='ar'?ar:en).offlineRegister
  const [online,setOnline]=useState<boolean>()
  useEffect(()=>{
    if(typeof fetch==='function')return monitorService(setOnline)
  },[])
  return <div aria-live="polite" className="flex shrink-0 flex-wrap justify-center gap-x-3 bg-pp-surface px-2 py-1 text-xs">
    <span>{online===undefined?t.checking:online?t.online:t.offline}</span>
    <span>{t.waiting} {waiting(actions).length}</span>
  </div>
}
