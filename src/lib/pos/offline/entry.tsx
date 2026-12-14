import {createRoot} from 'react-dom/client'
import {OfflineLock} from '@/components/pos/OfflineLock'
import {OfflineStatus} from '@/components/pos/OfflineStatus'
import {openStore} from './store'
import {PreparedRegister} from '@/components/pos/PreparedRegister'
import type {Prepared} from './local'

async function launch(){
  const locale=localStorage.getItem('pospay-register-language')==='ar'?'ar':'en'
  document.documentElement.lang=locale
  document.documentElement.dir=locale==='ar'?'rtl':'ltr'
  const db=await openStore()
  const selected=JSON.parse(localStorage.getItem('pospay-register-partition') || 'null')
  const row=selected && await new Promise<Prepared>((resolve,reject)=>{
    const req=db.transaction('authority').objectStore('authority').get(selected)
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>resolve(req.result)
  })
  db.close()
  const root=createRoot(document.getElementById('register')!)
  root.render(row?<PreparedRegister row={row} locale={locale}/>:<>
    <OfflineStatus locale={locale}/>
    <OfflineLock locale={locale} identity={JSON.stringify(selected)} idleMinutes={row?.idleMinutes ?? 5}
      unlock={async()=>{throw Error('Not prepared')}}/>
  </>)
  if('serviceWorker' in navigator){
    await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'})
    navigator.serviceWorker.controller?.postMessage({type:'register-started',format:1})
  }
}
void launch()
