'use client'
import {useRealtimeData} from '@/hooks/useRealtimeData'
import {BillSplitPanel} from './BillSplitPanel'
import {useEffect,useState} from 'react'
import {Dialog,DialogBackdrop,DialogContent,DialogTitle,DialogClose} from '@ui-sdk/react/dialog'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {OfflineStatus} from './OfflineStatus'
import {useLocale,useTranslations} from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import {displayMoney} from '@/lib/utils/money-values'
import {OrderTypeIcon} from './OrderTypeIcon'
import { ServiceChargeRow, serviceChargeView } from '@/components/restaurant/ServiceChargeRow'

type Row={id:string;orderNo:string;orderType:string;table?:{name:string};customer?:{name:string};serverName?:string;
  splitMode?:string|null;splitSummary?:{protected:boolean;partCount:number;unsettledPartCount:number}
  total:string;paid:boolean;pendingOfflineActionId?:string|null;items:{sentQuantity:number}[];unsentQuantity:number
  servicePolicyRevision?:number|null;serviceRateBps?:number|null;serviceBase?:string|null;serviceAmount?:string|null;
  serviceCurrency?:string|null;serviceRemovedAt?:string|null;serviceRemovedAmount?:string|null;serviceRemovalId?:string|null}
/**
 * The hit area of every target of the modal on a phone and on a tablet.
 *
 * The root font of the application is 14px, so `min-h-11` is 38.5px and not
 * the 44px a finger needs. Below 1280px every target is at least 44px tall and
 * 44px wide; above it the controls keep the size of the desktop grid.
 */
const control='min-h-11 min-w-11 max-xl:min-h-[44px] max-xl:min-w-[44px]'
export function runningQuery(type:string,page:number,tableId?:string){
 const query=new URLSearchParams({running:'true',page:String(page),pageSize:'20'})
 if(type) query.set('orderType',type)
 if(tableId) query.set('tableId',tableId)
 return query
}
export function RunningBillsModal({currency,tableId,onSelect,onClose,maySplit=()=>true}:{
  // The page decides who may split a bill of a given order type (the split
  // needs takeRestaurantOrders and createSales, and a type the role takes),
  // so no split control that 403s is shown.
  maySplit?:(orderType:string)=>boolean,
 currency:string;tableId?:string;onSelect:(id:string,paid:boolean)=>void;onClose:()=>void
}){
 const moneyLocale=useMoneyLocale()
 const locale=useLocale()
 const restaurant=useTranslations('restaurant')
 const t=useTranslations('pos')
 const cash=useTranslations('posCheckout.offlineCash')
 const [rows,setRows]=useState<Row[]>([])
 const [type,setType]=useState(tableId?'dine_in':'')
 const [page,setPage]=useState(1)
 const [search,setSearch]=useState('')
 const [total,setTotal]=useState(0)
 const [failed,setFailed]=useState(false)
 const [revision,refresh]=useState(0)
 useRealtimeData(()=>refresh(n=>n+1),{entityType:['restaurant-order','sale'],reconcile:true,refreshOnMount:false})
 useEffect(()=>{
   const abort=new AbortController()
   const params=runningQuery(type,page,tableId)
   if(search)params.set('search',search)
   queueMicrotask(() => { if (!abort.signal.aborted) setFailed(false) })
   fetch('/api/restaurant-orders?'+params,{signal:abort.signal}).then(async res=>{
     if(!res.ok)throw new Error()
     const data=await res.json()
     if(!abort.signal.aborted){setRows(data.data);setTotal(data.pagination.total)}
   }).catch(()=>{if(!abort.signal.aborted)setFailed(true)})
   return ()=>abort.abort()
 },[type,page,tableId,search,revision])
 return <Dialog open modal onOpenChange={open=>{if(!open)onClose()}}>
  <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)]"/>
  <DialogContent className="fixed inset-x-3 top-[10%] z-50 mx-auto max-h-[80dvh] max-w-3xl overflow-y-auto rounded-lg bg-pp-surface p-4 text-pp-fg">
    <DialogTitle className="font-bold">{t('running.title')}</DialogTitle>
    <OfflineStatus locale={locale}/>
    <p className="text-xs">{restaurant('confirmedOnly')}</p>
    <a href="/pos/register" className={control+' inline-flex items-center'}>{t('openQueue')}</a>
    <Input aria-label={t('running.number')} className={control+' w-full border px-2'} value={search}
      onChange={e=>{setSearch(e.target.value);setPage(1)}}/>
    {!tableId && <div className="flex flex-wrap gap-2">{(['all','dine_in','takeaway','delivery','drive_through'] as const).map(key=>
      <Button key={key} className={control+' px-2 aria-pressed:bg-pp-info-soft'} aria-pressed={(type||'all')===key}
        onClick={()=>{setType(key==='all'?'':key);setPage(1)}}>{t(('running.'+key) as 'running.all')}</Button>)}</div>}
    {failed && <p role="alert">{t('running.failed')}</p>}
    <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-xs md:text-sm">
      <thead className="text-[11px] md:text-sm"><tr>{(['number','service','staff','sent','total'] as const).map(key=>
       <th className="px-2 text-start" key={key}>{t(('running.'+key) as 'running.number')}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id} className="border-t">
       <td><Button className={control+' px-2 text-pp-primary'} disabled={Boolean(row.pendingOfflineActionId||row.splitMode)} onClick={()=>onSelect(row.id,row.paid)}>
        {row.orderNo} {row.pendingOfflineActionId ? cash('protected') : row.paid && t('running.paid')}</Button></td>
       <td className="px-2"><span className="inline-flex items-center gap-1"><OrderTypeIcon type={row.orderType} size={12}/>{t(('running.'+row.orderType) as 'running.all')}</span> {row.table?.name} {row.customer?.name}
        {row.splitSummary&&<div>{t('billSplit.remainingParts')} <bdi>{row.splitSummary.unsettledPartCount} / {row.splitSummary.partCount}</bdi>
          {row.splitSummary.protected&&<p role="status">{t('billSplit.review')}</p>}</div>}
        {maySplit(row.orderType)&&(row.orderType==='dine_in'||(row.orderType==='delivery'&&row.splitMode))&&!row.paid&&!row.pendingOfflineActionId&&<BillSplitPanel orderId={row.id} currency={currency}/>} </td>
       <td className="px-2">{row.serverName}</td>
       <td className="px-2">{row.items.reduce((n,item)=>n+item.sentQuantity,0)} / {row.unsentQuantity}</td>
       <td className="px-2"><bdi>{displayMoney(row.total, currency, { symbol: true, locale: moneyLocale })}</bdi>
        <ServiceChargeRow view={serviceChargeView(row, currency)} className="text-xs text-pp-fg-muted" /></td>
      </tr>)}</tbody>
    </table></div>
    <Button className={control} disabled={page===1} onClick={()=>setPage(page-1)}>{t('running.prev')}</Button>
    <Button className={control} disabled={page*20>=total} onClick={()=>setPage(page+1)}>{t('running.next')}</Button>
    <DialogClose className={control+' px-3'}>{t('running.close')}</DialogClose>
  </DialogContent>
 </Dialog>
}
