'use client'

import { createPortal } from 'react-dom'
import { Button } from '@ui-sdk/react/button'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useKitchenAutoPrint } from '@/hooks/useKitchenAutoPrint'
import { PartialStationPrintError, useKitchenTicket } from '@/hooks/useKitchenTicket'
import { DeviceStorageError, deviceKey, enableDevice, enableStationDevice, readStationDevice, resetStationDevice, stationDeviceKey, type PrintScreen } from '@/lib/print/device-print-state'
import { canPrint, kitchenOutputs, type KitchenOutput, type OutputBranch } from '@/lib/print/output-mode'

type Site={mobileAlert?:HTMLElement|null,tenantId:string,branchId:string,cashierPaper?:string,
  stationId?:string,stationName?:string,stationNameAr?:string,allStations?:boolean}
type Props=Site & {screen:PrintScreen,mode:KitchenOutput,showControls?:boolean}
const button='h-auto min-h-[44px] min-w-[44px] max-w-full rounded border px-3 whitespace-normal aria-pressed:font-bold'

function Active({tenantId,branchId,screen,cashierPaper,stationId,identity,fail,refreshed}:Props & {identity:string,fail:(error?:unknown)=>void,refreshed:()=>void}) {
  const ticket=useKitchenTicket()
  useKitchenAutoPrint(identity,branchId,true,(id,baseline,scope,current,target)=>
    ticket({tenantId,branchId,screen,id,baseline,scope,current,cashierPaper,automatic:true,
      stationId:target?.stationId??stationId,portionId:target?.portionId,scopeStationId:stationId}),fail,refreshed,stationId)
  return null
}

function Controls(props:Props) {
  const {tenantId,branchId,screen,stationId,stationName,stationNameAr,allStations}=props
  const locale=useLocale()
  const t=useTranslations('restaurant.autoPrint')
  const [enabled,setEnabled]=useState(false)
  const [blocked,setBlocked]=useState(false)
  const [failure,setFailure]=useState<'readFailed'|'failed'|'partialFailed'|null>(null)
  const [confirm,setConfirm]=useState(false)
  const [busy,setBusy]=useState(false)
  const generation=useRef({value:0})
  const v1Key=deviceKey(tenantId,branchId)
  const v2Key=stationDeviceKey(tenantId,branchId)
  useEffect(()=>{
    const pending=generation.current
    function refresh() {
      try {
        if (!navigator.locks?.request) throw Error()
        setEnabled(readStationDevice(tenantId,branchId).enabledFor===screen)
        setBlocked(false)
      } catch { setBlocked(true);setEnabled(false) }
    }
    function changed(event:StorageEvent) {
      if (!event.key || event.key===v2Key || event.key===v1Key) refresh()
    }
    refresh()
    window.addEventListener('storage',changed)
    return ()=>{pending.value++;window.removeEventListener('storage',changed)}
  },[tenantId,branchId,v1Key,v2Key,screen])

  async function change(reset:boolean) {
    const version=++generation.current.value
    setBusy(true)
    setEnabled(false)
    setFailure(null)
    setConfirm(false)
    try {
      if (reset) await resetStationDevice(tenantId,branchId)
      else {
        const next=enabled?null:screen
        if (localStorage.getItem(v2Key)!==null) {
          await enableStationDevice(tenantId,branchId,next)
          if (localStorage.getItem(v1Key)!==null) {
            try { await enableDevice(v1Key,next) } catch {}
          }
        } else await enableDevice(v1Key,next)
      }
      if (version===generation.current.value) {
        setBlocked(false)
        setEnabled(!reset && !enabled)
      }
    } catch { setBlocked(true) }
    finally { setBusy(false) }
  }

  const label=locale==='ar' ? (stationNameAr?.trim() || stationName?.trim() || '') : (stationName?.trim() || stationNameAr?.trim() || '')
  const error=blocked||failure?t(blocked?'unavailable':failure ?? 'failed'):null
  return <>
    {error && props.mobileAlert && createPortal(<p role="alert" className="px-3 py-1 text-sm">{error}</p>,props.mobileAlert)}
    {props.showControls!==false && <section data-print-branch={branchId} data-print-tenant={tenantId}
    className="w-full min-w-0 break-words p-2 text-start text-sm">
    <p>{t('warning')}</p>
    {stationId && label && <p>{t('stationScope',{station:label})}</p>}
    {!stationId && allStations && <p>{t('allStations')}</p>}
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
    {enabled && !blocked && <Active {...props} identity={v2Key+':'+screen+':'+(stationId??'')} refreshed={()=>setFailure(null)} fail={error=>{
      if (error instanceof DeviceStorageError) {
        setBlocked(true)
        setEnabled(false)
      } else if (error instanceof PartialStationPrintError) setFailure('partialFailed')
      else setFailure(error===undefined?'readFailed':'failed')
    }}/>}
  </>
}

export function KitchenAutoPrintToggle(props:Props) {
  const company=useCompanyOptional()
  if (!canPrint(props.mode,props.screen==='pos'?'cashier':'kds')) return null
  if (typeof navigator!=='undefined' && (/iPad|iPhone|Android/i.test(navigator.userAgent) ||
      (navigator.platform==='MacIntel' && (navigator.maxTouchPoints??0)>1))) return null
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
