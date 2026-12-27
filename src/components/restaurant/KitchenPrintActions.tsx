'use client'

import { Button } from '@ui-sdk/react/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { Input } from '@ui-sdk/react/input'
import { useContext, useEffect, useLayoutEffect, useRef, useState, useId } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { publicNumber } from '@/lib/print/documents'
import { canPrint, type BranchOutputMode, type KitchenOutput } from '@/lib/print/output-mode'
import { useKitchenTicket } from '@/hooks/useKitchenTicket'
import { PrintBoundary } from './KitchenPrintBaseline'

type Batch = {
  id:string, orderNo?:string, batchNo?:number|null, routingVersion?:number,
  stationId?:string|null, stationPortionId?:string|null, stationName?:string|null, stationNameAr?:string|null,
  portions?:{id:string,stationId:string,stationName:string,stationNameAr:string,printedAt?:string|null}[],
  withdrawals?:{id:string,itemName:string,quantity:number,stationPortionId?:string|null,stationId?:string|null,
    stationName?:string|null,stationNameAr?:string|null}[],
}
type Withdrawal = NonNullable<Batch['withdrawals']>[number]
type Order = {orderNo?:string, branchId?:string, outputMode?:BranchOutputMode, kitchenOrders?:(Batch & {items:unknown[]})[]}
type PrintProgress = (state:'started'|'failed'|'done',button:HTMLElement)=>void
type Props = { onProgress?:PrintProgress, screen:'cashier'|'kds', branchId:string, mode:KitchenOutput, batch:Batch, cashierPaper?:string, onlyVoid?:boolean, stationId?:string, allStations?:boolean }
const controlStyle='h-auto min-h-[44px] min-w-[44px] max-w-full rounded border px-3 whitespace-normal'
const style=controlStyle+' break-all'
const stationStyle=controlStyle+' break-words [overflow-wrap:anywhere]'

async function load(path:string) {
  const res=await fetch(path,{cache:'no-store'})
  if (!res.ok) throw new Error('Unavailable document')
  return res.json()
}

function stationLabel(locale:string,en?:string|null,ar?:string|null) {
  return locale==='ar' ? (ar?.trim() || en?.trim() || '') : (en?.trim() || ar?.trim() || '')
}

export function KitchenPrintActions(props:Props) {
  const company=useCompanyOptional()
  const {batch,branchId,mode,screen,stationId,allStations}=props
  if (batch.routingVersion===1 && batch.portions?.length) {
    const identity=JSON.stringify([company?.tenantId,company?.userId,company?.role,batch.id,branchId,mode,screen,stationId,allStations])
    return <RoutedPrintActions key={identity} {...props} portions={batch.portions}/>
  }
  return <LegacyPrintActions {...props}/>
}

function LegacyPrintActions({screen,branchId,mode,batch,cashierPaper,onlyVoid,onProgress,stationId,allStations}:Props) {
  const t=useTranslations('restaurant.printing')
  const ticket=useKitchenTicket()
  const baseline=useContext(PrintBoundary)
  const company=useCompanyOptional()
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const pending=useRef(false)
  const epoch=useRef(0)
  useEffect(()=>()=>{epoch.current++},[company?.tenantId,company?.userId,company?.role,batch.id,branchId,mode,screen,stationId,allStations])
  if (!canPrint(mode,screen)) return null

  async function print(button:HTMLElement,row?:Withdrawal) {
    if(pending.current)return
    pending.current=true
    onProgress?.('started',button)
    setBusy(true)
    setFailed(false)
    let error=false
    const current=epoch.current
    try {
      const targetStationId=(row?row.stationId:batch.stationId)??stationId
      await ticket({id:batch.id,branchId,screen:screen==='cashier'?'pos':'kds',baseline,
        current:()=>current===epoch.current,withdrawal:row?.id,cashierPaper,
        ...(targetStationId?{stationId:targetStationId}:{}),
        ...(row?.stationPortionId!=null?{portionId:row.stationPortionId}:{})})
    } catch {
      error=true
      if(current===epoch.current && !onProgress)setFailed(true)
    } finally {
      pending.current=false
      setBusy(false)
      if(current===epoch.current)onProgress?.(error?'failed':'done',button)
    }
  }
  const reference=<BatchReference batch={batch}/>
  return <div className="flex min-w-0 max-w-full flex-wrap gap-2" data-print-batch={batch.id}>
    {!onlyVoid && <Button type="button" className={style} disabled={busy} onClick={event=>void print(event.currentTarget)}>
      {t('print')} · {reference}
    </Button>}
    {batch.withdrawals?.map(row=><Button type="button" key={row.id} data-withdrawal-id={row.id} className={style} disabled={busy} onClick={event=>void print(event.currentTarget,row)}>
      {t('print')} · {t('void')} · {reference}
    </Button>)}
    {failed && <p role="alert">{t('failed')}</p>}
  </div>
}

function BatchReference({batch}:{batch:Batch}) {
  const t=useTranslations('restaurant.printing')
  const orderNo=publicNumber(batch.orderNo)
  return <>
    {orderNo && <><bdi dir="ltr">{orderNo}</bdi> · </>}
    {batch.batchNo==null ? t('legacy') : <>{t('batch')} <bdi>{batch.batchNo}</bdi></>}
  </>
}

type Portion = NonNullable<Batch['portions']>[number]
const allKey='__all__'

function RoutedPrintActions({screen,branchId,mode,batch,cashierPaper,onlyVoid,onProgress,stationId,portions}:Props & {portions:Portion[]}) {
  const t=useTranslations('restaurant.printing')
  const locale=useLocale()
  const ticket=useKitchenTicket()
  const baseline=useContext(PrintBoundary)
  const [busyKeys,setBusyKeys]=useState<ReadonlySet<string>>(()=>new Set())
  const pendingKeys=useRef(new Set<string>())
  const [failed,setFailed]=useState(false)
  const [failedStation,setFailedStation]=useState<string|null>(null)
  const [partialInfo,setPartialInfo]=useState<{succeeded:number,total:number}|null>(null)
  const epoch=useRef(0)
  useLayoutEffect(()=>()=>{epoch.current++},[])
  if (!canPrint(mode,screen)) return null

  const scope=stationId?.toLowerCase()
  const targetPortions=portions.filter(p=>!scope || p.stationId.toLowerCase()===scope)
    .sort((a,b)=>a.stationName.localeCompare(b.stationName,'en') || a.id.localeCompare(b.id))
  const reference=<BatchReference batch={batch}/>
  const printTicket=(current:number,stationId?:string,portionId?:string,withdrawal?:string)=>ticket({
    id:batch.id,branchId,screen:screen==='cashier'?'pos':'kds',baseline,current:()=>current===epoch.current,
    cashierPaper,stationId,portionId,...(withdrawal?{withdrawal}:{}),
  })

  function start(key:string,button:HTMLElement) {
    pendingKeys.current.add(key)
    setBusyKeys(new Set(pendingKeys.current))
    setFailed(false)
    setFailedStation(null)
    setPartialInfo(null)
    onProgress?.('started',button)
  }

  function finish(key:string,button:HTMLElement,current:number,failed:boolean) {
    pendingKeys.current.delete(key)
    if (current!==epoch.current) return
    setBusyKeys(new Set(pendingKeys.current))
    onProgress?.(failed?'failed':'done',button)
  }

  async function printOne(button:HTMLElement,key:string,action:(current:number)=>Promise<void>,label?:string) {
    if (pendingKeys.current.has(key) || pendingKeys.current.has(allKey)) return
    const current=epoch.current
    start(key,button)
    let error=false
    try {
      await action(current)
    } catch {
      error=true
      if (current===epoch.current && !onProgress) {
        if (label===undefined) setFailed(true)
        else setFailedStation(label)
      }
    } finally {
      finish(key,button,current,error)
    }
  }

  async function printAll(button:HTMLElement) {
    if (pendingKeys.current.size) return
    const current=epoch.current
    start(allKey,button)
    let succeeded=0
    let failedCount=0
    try {
      for (const portion of targetPortions) {
        if (current!==epoch.current) return
        try {
          await printTicket(current,portion.stationId,portion.id)
          succeeded++
        } catch { failedCount++ }
      }
      if (current!==epoch.current) return
      if (succeeded>0 && failedCount>0) setPartialInfo({succeeded,total:targetPortions.length})
      else if (failedCount>0 && !onProgress) setFailed(true)
    } finally {
      finish(allKey,button,current,failedCount>0)
    }
  }

  return <div role="group" aria-label={t('selectStation')} className="flex min-w-0 max-w-full flex-wrap gap-2" data-print-batch={batch.id}>
    {!onlyVoid && <>
      {targetPortions.map(portion=>{
        const label=stationLabel(locale,portion.stationName,portion.stationNameAr)
        return <Button type="button" key={portion.id} data-print-station={portion.stationId} data-print-portion={portion.id}
          className={stationStyle} disabled={busyKeys.has(portion.id)||busyKeys.has(allKey)}
          onClick={event=>void printOne(event.currentTarget,portion.id,current=>printTicket(current,portion.stationId,portion.id),label)}>
          {t('print')} · <bdi>{label}</bdi>{portion.printedAt ? <> · {t('copy')}</> : null} · {reference}
        </Button>
      })}
      {targetPortions.length>1 && <Button type="button" data-print-all-stations={batch.id} className={stationStyle}
        disabled={busyKeys.size>0} onClick={event=>void printAll(event.currentTarget)}>{t('printAllStations')} · {reference}</Button>}
    </>}
    {batch.withdrawals?.map(row=>{
      const matchedPortion=portions.find(p=>p.id===row.stationPortionId)
      const voidStationId=row.stationId??matchedPortion?.stationId
      if (scope && voidStationId?.toLowerCase()!==scope) return null
      const voidLabel=stationLabel(locale,row.stationName??matchedPortion?.stationName,row.stationNameAr??matchedPortion?.stationNameAr)
      const key='void:'+row.id
      return <Button type="button" key={row.id} data-withdrawal-id={row.id} data-withdrawal-station={voidStationId??undefined}
        className={stationStyle} disabled={busyKeys.has(key) || busyKeys.has(allKey)}
        onClick={event=>void printOne(event.currentTarget,key,current=>printTicket(current,voidStationId??undefined,row.stationPortionId??matchedPortion?.id,row.id))}>
        {t('print')} · {t('void')}{voidLabel ? <> · <bdi>{voidLabel}</bdi></> : null} · {reference}
      </Button>
    })}
    {failedStation!==null && <p role="alert">{t('stationFailed',{station:failedStation})}</p>}
    {partialInfo && <p role="alert">{t('partialFailed',{succeeded:String(partialInfo.succeeded),total:String(partialInfo.total)})}</p>}
    {failed && <p role="alert">{t('failed')}</p>}
  </div>
}

export function OrderPrintActions({order,cashierPaper,onProgress}:{order:Order,cashierPaper?:string,onProgress?:PrintProgress}) {
  const {branchId,outputMode}=order
  if(!branchId || !outputMode)return null
  return <>{order.kitchenOrders?.filter(batch=>batch.items.length).map(batch=>
    <KitchenPrintActions onProgress={onProgress} key={batch.id} cashierPaper={cashierPaper} batch={{...batch,orderNo:order.orderNo??batch.orderNo}} screen="cashier" branchId={branchId} mode={outputMode.kitchen}/>)}</>
}

export function CashierBatches({id,cashierPaper,compact=false}:{id:string,cashierPaper?:string,compact?:boolean}) {
  const [order,setOrder]=useState<Order>()
  const [printFailed,setPrintFailed]=useState(false)
  const printing=useRef(0)
  const trigger=useRef<HTMLButtonElement>(null)
  const progress:PrintProgress=(state,button)=>{
    if(state==='started'){
      printing.current++
      setPrintFailed(false)
      return
    }
    if(state==='failed')setPrintFailed(true)
    requestAnimationFrame(()=>{
      printing.current--
      if(!button.isConnected || (document.activeElement!==document.body &&
        !document.activeElement?.matches('iframe[title="Print Frame"]')))return
      if(trigger.current?.getAttribute('aria-expanded')==='true')button.focus()
      else trigger.current?.focus()
    })
  }
  const t=useTranslations('restaurant.printing')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let active=true
    load('/api/restaurant-orders/'+encodeURIComponent(id)).then(row=>{
      if(active && row.id===id)setOrder(row)
    }).catch(()=>{if(active)setFailed(true)})
    return ()=>{active=false}
  },[id])
  if(compact && failed)return <p role="alert" className="basis-full">{t('failed')}</p>
  if(compact && (!order?.branchId || !canPrint(order.outputMode?.kitchen,'cashier') ||
    !order.kitchenOrders?.some(batch=>batch.items.length)))return null
  const actions=order && <OrderPrintActions onProgress={compact?progress:undefined} order={order} cashierPaper={cashierPaper}/>
  if(compact)return <>
    <Popover onOpenChange={(open,details)=>{
      // The print executor focuses its iframe before invoking the browser dialog.
      const focusLeft=details.reason==='window-blur' ||
        (details.reason==='focus-out' && !(details.event instanceof KeyboardEvent))
      if(!open && focusLeft && (printing.current || document.activeElement?.matches('iframe[title="Print Frame"]')))details.cancel()
    }}>
      <PopoverTrigger ref={trigger} data-cart-print="" className="min-h-[44px] min-w-[44px] xl:min-h-0 shrink-0 rounded-md border px-3 text-sm">{t('batches')}</PopoverTrigger>
      <PopoverContent keepMounted side="top" align="end" className="grid max-h-[50dvh] w-80 max-w-[90vw] gap-2 overflow-y-auto rounded-md border bg-pp-surface p-3 text-pp-fg shadow-lg">
        <PopoverTitle>{t('batches')}</PopoverTitle>
        {actions}
      </PopoverContent>
    </Popover>
    {printFailed && <p role="alert" className="basis-full">{t('failed')}</p>}
  </>
  return <div className="max-h-32 overflow-y-auto">{failed && <p role="alert">{t('failed')}</p>}
    {actions}</div>
}

type HistoryProps = {branchId:string,records:{id:string,orderNo:string,batchNo?:number|null}[],stationId?:string,allStations?:boolean}

export function KitchenHistory(props:HistoryProps) {
  const {branchId,stationId,allStations}=props
  return <HistoryLookup key={JSON.stringify([branchId,stationId??null,!!allStations])} {...props}/>
}

function HistoryLookup({branchId,records,stationId,allStations}:HistoryProps) {
  const t=useTranslations('restaurant.printing')
  const [reference,setReference]=useState('')
  const [batch,setBatch]=useState<Batch>()
  // 'failed': the request or the print broke; 'notFound': no order has this number
  // in this branch; 'noBatches': the order is there but has no kitchen batch yet.
  const [failed,setFailed]=useState<false|'failed'|'notFound'|'noBatches'>(false)
  // Below md the lookup folds away, so the kitchen cards start near the top.
  const [open,setOpen]=useState(false)
  const panelId=useId()
  const seq=useRef(0)
  const [matches,setMatches]=useState<typeof records>()
  async function search(){
    const number=publicNumber(reference.trim().replace(/[٠-٩۰-۹]/g,digit=>String(digit.charCodeAt(0)-(digit>='۰'?0x6f0:0x660))))
    const current=++seq.current
    setFailed(false)
    setBatch(undefined)
    setMatches([])
    try{
      if(!number){setFailed('notFound');return}
      const result:{data:Order[]}=await load('/api/restaurant-orders?search='+encodeURIComponent(number)+'&pageSize=100')
      if(current!==seq.current)return
      const orders=result.data.filter(order=>order.branchId===branchId && order.orderNo?.toLowerCase()===number.toLowerCase())
      if(!orders.length){setFailed('notFound');return}
      const rows=orders.flatMap(order=>(order.kitchenOrders??[]).map(({id,batchNo})=>({id,batchNo,orderNo:order.orderNo ?? number})))
      if(!rows.length){setFailed('noBatches');return}
      setMatches(rows)
    }catch{if(current===seq.current)setFailed('failed')}
  }
  async function lookup(id:string){
    const current=++seq.current
    setFailed(false)
    setBatch(undefined)
    try{
      const path='/api/kitchen-orders/'+encodeURIComponent(id)
      const row=await load(stationId?path+'?branchId='+encodeURIComponent(branchId)+'&stationId='+encodeURIComponent(stationId):path)
      if(current!==seq.current)return
      if(row.id!==id||row.branchId!==branchId||row.outputMode?.kitchen!=='kitchen_pc'||!row.printItems?.length)throw new Error()
      setBatch(row)
    }catch{if(current===seq.current)setFailed('failed')}
  }
  const results=matches??records
  return <div className="p-2">
    <Button type="button" className={style+' md:hidden'} aria-expanded={open} aria-controls={panelId} onClick={()=>setOpen(value=>!value)}>{t('lookupToggle')}</Button>
    <div id={panelId} className={(open?'mt-2 flex ':'hidden ')+'flex-wrap gap-2 md:mt-0 md:flex'}>
    {results.length>0 && <div className="flex max-h-48 w-full flex-wrap gap-2 overflow-y-auto">
      {results.map(row=><Button key={row.id} data-batch-reference={row.id} className={style} onClick={()=>void lookup(row.id)}>
        {t('history')} · {publicNumber(row.orderNo) && <><bdi>{row.orderNo}</bdi> · </>}<bdi>{row.batchNo ?? t('legacy')}</bdi>
      </Button>)}
    </div>}
    <Input className="h-auto min-h-[44px] min-w-[44px] max-w-full border" aria-label={t('reference')} placeholder={t('referenceHint')} value={reference}
      onChange={e=>{seq.current++;setReference(e.target.value);setMatches(undefined);setBatch(undefined);setFailed(false)}}/>
    <Button className={style} disabled={!reference.trim()} onClick={()=>void search()}>{t('history')}</Button>
    {failed && <p role="alert">{t(failed)}</p>}
    {batch && <KitchenPrintActions mode="kitchen_pc" screen="kds" branchId={branchId} batch={batch} stationId={stationId} allStations={allStations}/>}
    </div>
  </div>
}
