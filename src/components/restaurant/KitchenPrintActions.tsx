'use client'

import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useContext, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { publicNumber } from '@/lib/print/documents'
import { canPrint, type BranchOutputMode, type KitchenOutput } from '@/lib/print/output-mode'
import { useKitchenTicket } from '@/hooks/useKitchenTicket'
import { PrintBoundary } from './KitchenPrintBaseline'

type Batch = { id:string, orderNo?:string, batchNo?:number|null, withdrawals?:{id:string,itemName:string,quantity:number}[] }
type Order = {orderNo?:string, branchId?:string, outputMode?:BranchOutputMode, kitchenOrders?:(Batch & {items:unknown[]})[]}
type Props = { screen:'cashier'|'kds', branchId:string, mode:KitchenOutput, batch:Batch, cashierPaper?:string, onlyVoid?:boolean }
const style='h-auto min-h-[44px] min-w-[44px] max-w-full rounded border px-3 whitespace-normal break-all'

async function load(path:string) {
  const res=await fetch(path,{cache:'no-store'})
  if (!res.ok) throw new Error('Unavailable document')
  return res.json()
}

export function KitchenPrintActions({screen,branchId,mode,batch,cashierPaper,onlyVoid}:Props) {
  const t=useTranslations('restaurant.printing')
  const ticket=useKitchenTicket()
  const baseline=useContext(PrintBoundary)
  const company=useCompanyOptional()
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const pending=useRef(false)
  const epoch=useRef(0)
  useEffect(()=>()=>{epoch.current++},[company?.tenantId,company?.userId,company?.role,batch.id,branchId,mode,screen])
  if (!canPrint(mode,screen)) return null

  async function print(withdrawal?:string) {
    if(pending.current)return
    pending.current=true
    setBusy(true)
    setFailed(false)
    const current=epoch.current
    try {
      await ticket({id:batch.id,branchId,screen:screen==='cashier'?'pos':'kds',baseline,
        current:()=>current===epoch.current,withdrawal,cashierPaper})
    } catch {
      if(current===epoch.current)setFailed(true)
    } finally {
      pending.current=false
      setBusy(false)
    }
  }
  const orderNo=publicNumber(batch.orderNo)
  const reference=<>
    {orderNo && <><bdi dir="ltr">{orderNo}</bdi> · </>}
    {batch.batchNo==null ? t('legacy') : <>{t('batch')} <bdi>{batch.batchNo}</bdi></>}
  </>
  return <div className="flex min-w-0 max-w-full flex-wrap gap-2" data-print-batch={batch.id}>
    {!onlyVoid && <Button type="button" className={style} disabled={busy} onClick={()=>void print()}>
      {t('print')} · {reference}
    </Button>}
    {batch.withdrawals?.map(row=><Button type="button" key={row.id} data-withdrawal-id={row.id} className={style} disabled={busy} onClick={()=>void print(row.id)}>
      {t('print')} · {t('void')} · {reference}
    </Button>)}
    {failed && <p role="alert">{t('failed')}</p>}
  </div>
}

export function OrderPrintActions({order,cashierPaper}:{order:Order,cashierPaper?:string}) {
  const {branchId,outputMode}=order
  if(!branchId || !outputMode)return null
  return <>{order.kitchenOrders?.filter(batch=>batch.items.length).map(batch=>
    <KitchenPrintActions key={batch.id} cashierPaper={cashierPaper} batch={{...batch,orderNo:order.orderNo??batch.orderNo}} screen="cashier" branchId={branchId} mode={outputMode.kitchen}/>)}</>
}

export function CashierBatches({id,cashierPaper}:{id:string,cashierPaper?:string}) {
  const [order,setOrder]=useState<Order>()
  const t=useTranslations('restaurant.printing')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let active=true
    load('/api/restaurant-orders/'+encodeURIComponent(id)).then(row=>{
      if(active && row.id===id)setOrder(row)
    }).catch(()=>{if(active)setFailed(true)})
    return ()=>{active=false}
  },[id])
  return <div className="max-h-32 overflow-y-auto">{failed && <p role="alert">{t('failed')}</p>}
    {order && <OrderPrintActions order={order} cashierPaper={cashierPaper}/>}</div>
}

export function KitchenHistory({branchId,records}:{branchId:string,records:{id:string,orderNo:string,batchNo?:number|null}[]}) {
  const t=useTranslations('restaurant.printing')
  const [reference,setReference]=useState('')
  const [batch,setBatch]=useState<Batch>()
  const [failed,setFailed]=useState(false)
  const seq=useRef(0)
  const [matches,setMatches]=useState<typeof records>()
  async function search(){
    const number=publicNumber(reference.trim())
    const current=++seq.current
    setFailed(false)
    setBatch(undefined)
    setMatches([])
    try{
      if(!number)throw new Error()
      const result:{data:Order[]}=await load('/api/restaurant-orders?search='+encodeURIComponent(number)+'&pageSize=100')
      if(current!==seq.current)return
      const rows=result.data.filter(order=>order.branchId===branchId && order.orderNo?.toLowerCase()===number.toLowerCase())
        .flatMap(order=>(order.kitchenOrders??[]).map(({id,batchNo})=>({id,batchNo,orderNo:number})))
      if(!rows.length)throw new Error()
      setMatches(rows)
    }catch{if(current===seq.current)setFailed(true)}
  }
  async function lookup(id:string){
    const current=++seq.current
    setFailed(false)
    setBatch(undefined)
    try{
      const row=await load('/api/kitchen-orders/'+encodeURIComponent(id))
      if(current!==seq.current)return
      if(row.id!==id||row.branchId!==branchId||row.outputMode?.kitchen!=='kitchen_pc'||!row.printItems?.length)throw new Error()
      setBatch(row)
    }catch{if(current===seq.current)setFailed(true)}
  }
  const results=matches??records
  return <div className="flex flex-wrap gap-2 p-2">
    {results.length>0 && <div className="flex max-h-24 w-full flex-wrap gap-2 overflow-y-auto">
      {results.map(row=><Button key={row.id} data-batch-reference={row.id} className={style} onClick={()=>void lookup(row.id)}>
        {t('history')} · {publicNumber(row.orderNo) && <><bdi>{row.orderNo}</bdi> · </>}<bdi>{row.batchNo ?? t('legacy')}</bdi>
      </Button>)}
    </div>}
    <Input className="h-auto min-h-[44px] min-w-[44px] max-w-full border" aria-label={t('reference')} placeholder={t('reference')} value={reference}
      onChange={e=>{seq.current++;setReference(e.target.value);setMatches(undefined);setBatch(undefined);setFailed(false)}}/>
    <Button className={style} disabled={!reference.trim()} onClick={()=>void search()}>{t('history')}</Button>
    {failed && <p role="alert">{t('failed')}</p>}
    {batch && <KitchenPrintActions mode="kitchen_pc" screen="kds" branchId={branchId} batch={batch}/>}
  </div>
}
