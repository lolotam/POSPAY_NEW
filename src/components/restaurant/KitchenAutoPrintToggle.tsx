'use client'

import { createPortal } from 'react-dom'
import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useKitchenAutoPrint } from '@/hooks/useKitchenAutoPrint'
import { useKitchenTicket } from '@/hooks/useKitchenTicket'
import { DeviceStorageError, deviceKey, enableDevice, readDevice, resetDevice, type PrintScreen } from '@/lib/print/device-print-state'
import { canPrint, kitchenOutputs, type KitchenOutput, type OutputBranch } from '@/lib/print/output-mode'

type Site={mobileAlert?:HTMLElement|null,tenantId:string,branchId:string,cashierPaper?:string}
type Props=Site & {screen:PrintScreen,mode:KitchenOutput,showControls?:boolean}
const button='h-auto min-h-[44px] min-w-[44px] max-w-full rounded border px-3 whitespace-normal aria-pressed:font-bold'

function Active({tenantId,branchId,screen,cashierPaper,identity,fail,refreshed}:Props & {identity:string,fail:(error?:unknown)=>void,refreshed:()=>void}) {
  const ticket=useKitchenTicket()
  useKitchenAutoPrint(identity,branchId,true,(id,baseline,scope,current)=>
    ticket({tenantId,branchId,screen,id,baseline,scope,current,cashierPaper,automatic:true}),fail,refreshed)
  return null
}

function Controls(props:Props) {
  const {tenantId,branchId,screen}=props
  const t=useTranslations('restaurant.autoPrint')
  const [enabled,setEnabled]=useState(false)
  const [blocked,setBlocked]=useState(false)
  const [failure,setFailure]=useState<'readFailed'|'failed'|null>(null)
  const [confirm,setConfirm]=useState(false)
  const [busy,setBusy]=useState(false)
  const generation=useRef({value:0})
  const key=deviceKey(tenantId,branchId)
  useEffect(()=>{
    const pending=generation.current
    function refresh() {
      try {
        if (!navigator.locks?.request) throw Error()
        setEnabled(readDevice(key).enabledFor===screen)
        setBlocked(false)
      } catch { setBlocked(true);setEnabled(false) }
    }
    function changed(event:StorageEvent) {
      if (!event.key || event.key===key) refresh()
    }
    refresh()
    window.addEventListener('storage',changed)
    return ()=>{pending.value++;window.removeEventListener('storage',changed)}
  },[key,screen])

  async function change(reset:boolean) {
    const version=++generation.current.value
    setBusy(true)
    setEnabled(false)
    setFailure(null)
    setConfirm(false)
    try {
      if (reset) await resetDevice(key)
      else await enableDevice(key,enabled?null:screen)
      if (version===generation.current.value) {
        setBlocked(false)
        setEnabled(!reset && !enabled)
      }
    } catch { setBlocked(true) }
    finally { setBusy(false) }
  }

  const error=blocked||failure?t(blocked?'unavailable':failure ?? 'failed'):null
  return <>
    {error && props.mobileAlert && createPortal(<p role="alert" className="px-3 py-1 text-sm">{error}</p>,props.mobileAlert)}
    {props.showControls!==false && <section data-print-branch={branchId} data-print-tenant={tenantId}
    className="w-full min-w-0 break-words p-2 text-start text-sm">
    <p>{t('warning')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" className={button} aria-pressed={enabled} disabled={busy||blocked}
        onClick={()=>void change(false)}>{t('toggle')} · {t(screen)} · {t(enabled?'on':'off')}</Button>
      <Button type="button" className={button} disabled={busy}
        onClick={()=>confirm?void change(true):setConfirm(true)}>{t(confirm?'confirm':'reset')}</Button>
      {confirm && <Button type="button" className={button} onClick={()=>setConfirm(false)}>{t('cancel')}</Button>}
    </div>
    {confirm && <p role="status">{t('clear')}</p>}
    {error && <p role="alert" className={props.mobileAlert?'hidden md:block':undefined}>{error}</p>}
    </section>}
    {enabled && !blocked && <Active {...props} identity={key+screen} refreshed={()=>setFailure(null)} fail={error=>{
      if (error instanceof DeviceStorageError) {
        setBlocked(true)
        setEnabled(false)
      } else setFailure(error===undefined?'readFailed':'failed')
    }}/>}
  </>
}

export function KitchenAutoPrintToggle(props:Props) {
  const company=useCompanyOptional()
  if (!canPrint(props.mode,props.screen==='pos'?'cashier':'kds')) return null
  if (typeof navigator!=='undefined' && (/iPad|iPhone|Android/i.test(navigator.userAgent) ||
      (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1))) return null
  return <Controls key={[props.tenantId,props.branchId,props.screen,company?.userId,company?.role].join(':')} {...props}/>
}

export function CashierAutoPrint(props:Site) {
  const {tenantId,branchId}=props
  const [location,setLocation]=useState<{tenantId:string,branchId:string,mode?:KitchenOutput}>()
  useEffect(()=>{
    let sequence=0
    async function refresh() {
      const read=++sequence
      try {
        const response=await fetch('/api/kitchen-orders?view=outputs',{cache:'no-store'})
        if (!response.ok) return
        const rows:OutputBranch[]=(await response.json()).branches
        if (read!==sequence || !Array.isArray(rows) ||
            rows.some(row=>!row?.id || !kitchenOutputs.includes(row.outputMode?.kitchen))) return
        setLocation({tenantId,branchId,mode:rows.find(row=>row.id===branchId)?.outputMode.kitchen})
      } catch { /* Keep the last confirmed mode. Ticket detail and POST enforce current eligibility. */ }
    }
    void refresh()
    const timer=setInterval(refresh,15000)
    window.addEventListener('focus',refresh)
    return ()=>{sequence++;clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[tenantId,branchId])
  return location?.tenantId===tenantId && location.branchId===branchId && location.mode
    ? <KitchenAutoPrintToggle {...props} screen="pos" mode={location.mode}/> : null
}
