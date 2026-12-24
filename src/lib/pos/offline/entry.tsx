import {resolveTimeZone} from '@/i18n/formatting'
import {createRoot} from 'react-dom/client'
import {NextIntlClientProvider} from 'next-intl'
import {OfflineLock} from '@/components/pos/OfflineLock'
import {openStore} from './store'
import {PreparedRegister} from '@/components/pos/PreparedRegister'
import type {Prepared} from './local'
import ar from '../../../../messages/ar/errors.json'
import en from '../../../../messages/en/errors.json'
import {offlineLabels} from './labels'

async function readRegister(){
  const db=await openStore()
  try{
    const selected=JSON.parse(localStorage.getItem('pospay-register-partition') || 'null')
    const row=selected && await new Promise<Prepared>((resolve,reject)=>{
      const req=db.transaction('authority').objectStore('authority').get(selected)
      req.onerror=()=>reject(req.error)
      req.onsuccess=()=>resolve(req.result)
    })
    return {row,selected}
  }finally{db.close()}
}

async function launch(){
  const container=document.getElementById('register')!
  let locale:'ar'|'en'=navigator.language.startsWith('ar')?'ar':'en'
  let stored
  try{
    const savedLocale=localStorage.getItem('pospay-register-language')
    if(savedLocale==='ar'||savedLocale==='en')locale=savedLocale
    stored=await readRegister()
  }catch{
    const message=document.createElement('p')
    message.setAttribute('role','alert')
    message.textContent=(locale==='ar'?ar:en).codes.OFFLINE_STORAGE
    container.append(message)
    return
  }finally{
    document.documentElement.lang=locale
    document.documentElement.dir=locale==='ar'?'rtl':'ltr'
  }
  const {row,selected}=stored
  const root=createRoot(container)
  const {draft,quote,refusal}=offlineLabels(locale)
  root.render(<NextIntlClientProvider locale={locale} messages={{pos:{deliveryDraft:draft,deliveryQuote:quote,deliveryRefusal:refusal}}} timeZone={resolveTimeZone({tenantTimeZone:row?.timeZone})}>
    {row?<PreparedRegister row={row} locale={locale}/>:
    <OfflineLock locale={locale} identity={JSON.stringify(selected)} idleMinutes={row?.idleMinutes ?? 5}
      unlock={async()=>{throw Error('Not prepared')}}/>
    }
  </NextIntlClientProvider>)
  if('serviceWorker' in navigator){
    await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'})
    navigator.serviceWorker.controller?.postMessage({type:'register-started',format:1})
  }
}
void launch()
