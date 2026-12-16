'use client'
import { useEffect, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@ui-sdk/react/combobox'
import { offlineLabels } from '@/lib/pos/offline/labels'
import { enrollment, installationProof, post } from '@/lib/pos/offline/prepare'
import {managerReset} from '@/lib/pos/offline/recovery'
import { freezeCredit,openStore,requestValue } from '@/lib/pos/offline/store'
import en from '../../../messages/en/pos.json'
import ar from '../../../messages/ar/pos.json'

interface Profile { id:string, branchId:string, name:string, status:string }
interface Device {
  deviceId:string
  installationId:string
  activeGenerationId?:string|null
  label:string
  status:string
  receiptPrefix:string
  grantVersion:number
  storageGap?:{gapId:string,server:{device:number,receipt:number},observed:{device:number,receipt:number}}
}
interface Props { tenantId:string, slug:string, locale:string, manageSales:boolean, manageCredit?:boolean }
const control='min-h-[44px] min-w-[44px] rounded border border-pp-border px-3 py-2 text-sm'
type Draft={customerId:string,query:string,amount:string}
const emptyDraft:Draft={customerId:'',query:'',amount:''}
type CustomerOption={value:string,label:string}
function CreditCustomer({draft,update,label,t,disabled}:{
  draft:Draft,update:(patch:Partial<Draft>)=>void,label:string,t:typeof en.offlineRegister,disabled:boolean
}){
  const {query,customerId}=draft
  const [results,setResults]=useState<{search:string,items:CustomerOption[],failed?:boolean}>()
  const search=customerId?'':query.trim()
  useEffect(()=>{
    if(!search)return
    const controller=new AbortController()
    const timer=setTimeout(async()=>{
      try{
        const response=await fetch('/api/customers?search='+encodeURIComponent(search)+'&pageSize=10',
          {signal:controller.signal,cache:'no-store'})
        if(!response.ok)throw Error()
        const data=await response.json()
        const customers:{id:string,name:string,phone?:string|null}[]=data.data??data
        const items=customers.map(({id,name,phone})=>({value:id,label:phone?name+' · \u2066'+phone+'\u2069':name}))
        if(!controller.signal.aborted)setResults({search,items})
      }catch{
        if(!controller.signal.aborted)setResults({search,items:[],failed:true})
      }
    },250)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[search])
  const current=results?.search===search?results:undefined
  const items=customerId?[{value:customerId,label:query}]:current?.items??[]
  return <Combobox items={items} filter={false} disabled={disabled} query={query} value={customerId||null}
    onQueryChange={(text,details)=>{
      if(details.reason==='input-change'||details.reason==='clear-press')update({query:text,customerId:''})
    }}
    onValueChange={value=>{
      const selected=items.find(item=>item.value===value)
      if(selected)update({customerId:selected.value,query:selected.label})
    }}>
    <ComboboxInput className={control+' w-full'} aria-label={t.customerSearch+' '+label} placeholder={t.customerSearch}/>
    <ComboboxContent className="max-h-64 overflow-auto rounded border border-pp-border bg-pp-surface p-1">
      {current&&!items.length&&<p role="status">{current.failed?t.searchFailed:t.noCustomers}</p>}
      <ComboboxList>{items.map(item=><ComboboxItem key={item.value} value={item.value} label={item.label}
        className={control+' cursor-pointer data-highlighted:underline'}>{item.label}</ComboboxItem>)}</ComboboxList>
    </ComboboxContent>
  </Combobox>
}
export function OfflineDeviceSettings({tenantId,slug,locale,manageSales,manageCredit}:Props){
  const t=(locale==='ar'?ar:en).offlineRegister
  const [drafts,setDrafts]=useState<Record<string,Draft>>({})
  const [profiles,setProfiles]=useState<Profile[]>([])
  const [selected,select]=useState<Profile>()
  const [devices,setDevices]=useState<Device[]>([])
  const [revision,reload]=useState(0)
  const [reason,setReason]=useState('')
  const [label,setLabel]=useState('')
  const [evidence,setEvidence]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    const options={signal:controller.signal,cache:'no-store' as const}
    async function load(){
      const res=await fetch('/api/pos-profiles?all=true',options)
      if(!res.ok)throw Error()
      const rows:Profile[]=(await res.json()).filter((p:Profile)=>p.status==='active')
      if(controller.signal.aborted)return
      setProfiles(rows)
      const current=selected ?? rows[0]
      if(!current)return
      const list=await fetch('/api/pos/offline/devices?branchId='+current.branchId,options)
      if(!list.ok)throw Error()
      const result=await list.json()
      if(!controller.signal.aborted)setDevices(result.devices)
    }
    load().catch(()=>{if(!controller.signal.aborted)setNotice(t.unavailable)})
    return ()=>controller.abort()
  },[selected,revision,t])
  const current=selected ?? profiles[0]
  function remember(id:string){
    localStorage.setItem('pospay-register:'+slug,id)
    window.location.assign('/c/'+encodeURIComponent(slug)+'/login?offline=1')
  }
  async function run(action:()=>Promise<void>){
    if(busy)return
    setBusy(true)
    setNotice('')
    try{
      await action()
      setReason('')
      setEvidence('')
      reload(n=>n+1)
    }catch(error){setNotice(offlineLabels(locale).creditError(error)??t.unavailable)}
    finally{setBusy(false)}
  }
  async function decide(d:Device,decision:'retire'|'restore'){
    if(!d.storageGap)return
    let restoration
    if(decision==='restore'){
      const db=await openStore()
      try{
        const counters=await new Promise<unknown>((resolve,reject)=>{
          const request=db.transaction('installation').objectStore('installation').get([tenantId,d.installationId])
          request.onsuccess=()=>resolve(request.result?.counters)
          request.onerror=()=>reject(request.error)
        })
        restoration={counters,proof:await installationProof(tenantId,d.deviceId)}
      }finally{db.close()}
    }
    await post('devices/'+d.deviceId+'/resolve-gap',{gapId:d.storageGap.gapId,decisionId:crypto.randomUUID(),decision,reason,evidence,...restoration})
  }
  return <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap gap-2">{profiles.map(p=><Button key={p.id} className={control}
      aria-pressed={current===p} disabled={busy} onClick={()=>{setDevices([]);select(p)}}>{p.name}</Button>)}</div>
    <Field><FieldLabel>{t.label}</FieldLabel><Input className={control+' w-full'} value={label} onValueChange={setLabel} maxLength={100}/></Field>
    <Button className={control} disabled={!current || !label.trim() || busy} onClick={()=>run(async()=>{
      const result=await enrollment(tenantId,current.branchId,current.id,label)
      remember(result.deviceId)
    })}>{t.enroll}</Button>
    <Field><FieldLabel>{t.reason}</FieldLabel><Input className={control+' w-full'} value={reason} onValueChange={setReason}/></Field>
    {devices.map(d=>{
      const draft=drafts[d.deviceId]??emptyDraft
      const {customerId,amount}=draft
      const updateDraft=(patch:Partial<Draft>)=>setDrafts(previous=>({
        ...previous,[d.deviceId]:{...(previous[d.deviceId]??emptyDraft),...patch},
      }))
      return <section key={d.deviceId} className="flex flex-wrap items-center gap-2 border-t border-pp-border pt-3">
      <strong className="w-full break-words">{d.label} · {d.receiptPrefix}</strong>
      {d.status==='retired'?<><span>{t.revoked}</span>
        {manageSales&&<Button className={control} disabled={busy} onClick={()=>run(async()=>{
          const id=JSON.parse(localStorage.getItem('pospay-register-partition')??'null')
          if(!id||id[0]!==tenantId||id[3]!==d.deviceId)throw Error()
          if(!window.confirm(t.reset))return
          const db=await openStore()
          try{
            const row=await requestValue(db.transaction('authority').objectStore('authority').get(id))
            await managerReset(db,row)
            localStorage.removeItem('pospay-register-partition')
            setNotice(t.final)
          }finally{db.close()}
        })}>{t.reset}</Button>}
      </>:d.storageGap?<div className="w-full space-y-2">
        <p role="alert">{t.gap} · {d.storageGap.server?.device} / {d.storageGap.observed?.device}</p>
        {manageSales && <>
          <Field><FieldLabel>{t.evidence}</FieldLabel><Input className={control+' w-full'} value={evidence} onValueChange={setEvidence}/></Field>
          {(['restore','retire'] as const).map(choice=><Button key={choice} disabled={busy || !reason.trim() || !evidence.trim()}
            className={control} onClick={()=>run(()=>decide(d,choice))}>{t[choice]}</Button>)}
        </>}
      </div>:<>
        {manageCredit&&d.activeGenerationId&&<Button className={control} disabled={busy||!reason.trim()} onClick={()=>run(async()=>{
          const db=await openStore()
          try{
            const body=await freezeCredit(db,tenantId,d.installationId,d.deviceId,d.activeGenerationId!,reason)
            await post('devices/'+d.deviceId+'/credit/reconcile',body,body.decisionId)
          }finally{db.close()}
        })}>{t.reconcileCredit}</Button>}
        {manageCredit&&!d.activeGenerationId&&<div className="grid gap-2">
          <CreditCustomer draft={draft} update={updateDraft} label={d.label} t={t} disabled={busy}/>
          <Input className={control} disabled={busy} value={amount} onValueChange={amount=>updateDraft({amount})} inputMode="decimal" placeholder={t.amount} aria-label={t.amount+' '+d.label}/>
          <Button className={control} disabled={busy||!customerId||!amount||!reason.trim()} onClick={()=>run(async()=>{
            const policy=await fetch('/api/pos/offline/settings',{cache:'no-store'})
            if(!policy.ok)throw Error()
            const {revision,currency,credit}=await policy.json()
            if(!credit)throw Error()
            const response=await fetch('/api/pos/offline/devices/'+d.deviceId+'/credit',{method:'PUT',
              headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
              body:JSON.stringify({currency,settingsRevision:revision,allocations:[{customerId,amount}],reason})})
            if(!response.ok)throw Error((await response.json()).error)
            updateDraft(emptyDraft)
          })}>{t.assign}</Button>
        </div>}
        <Button className={control} disabled={busy} onClick={()=>remember(d.deviceId)}>{t.verify}</Button>
        <Button className={control} disabled={!reason.trim() || busy} onClick={()=>run(async()=>{
          await post('devices/'+d.deviceId+'/revoke',{expectedGrantVersion:d.grantVersion,reason})
        })}>{t.revoke}</Button>
        {profiles.filter(p=>p.branchId!==current?.branchId).map(p=><Button key={p.id} className={control}
          disabled={!reason.trim() || busy} onClick={()=>run(async()=>{
            const result=await post('devices/'+d.deviceId+'/transition',{expectedGrantVersion:d.grantVersion,reason,
              branchId:p.branchId,posProfileId:p.id,...await installationProof(tenantId,d.deviceId)})
            remember(result.deviceId)
          })}>{t.move} · {p.name}</Button>)}
      </>}
    </section>})}
    <p role="status">{notice}</p>
  </div>
}
