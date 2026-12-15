'use client'
import {useEffect,useState} from 'react'
import {Dialog,DialogBackdrop,DialogContent,DialogTitle,DialogClose} from '@ui-sdk/react/dialog'
import {Button} from '@ui-sdk/react/button'
import {Input} from '@ui-sdk/react/input'
import {OfflineStatus} from './OfflineStatus'
import {useLocale,useTranslations} from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import {displayMoney} from '@/lib/utils/money-values'

type Row={id:string;orderNo:string;orderType:string;table?:{name:string};customer?:{name:string};serverName?:string;
  total:string;paid:boolean;pendingOfflineActionId?:string|null;items:{sentQuantity:number}[];unsentQuantity:number}
export function runningQuery(type:string,page:number,tableId?:string){
 const query=new URLSearchParams({running:'true',page:String(page),pageSize:'20'})
 if(type) query.set('orderType',type)
 if(tableId) query.set('tableId',tableId)
 return query
}
export function RunningBillsModal({currency,tableId,onSelect,onClose}:{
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
 useEffect(()=>{
   const abort=new AbortController()
   const params=runningQuery(type,page,tableId)
   if(search)params.set('search',search)
   queueMicrotask(() => { if (!abort.signal.aborted) { setRows([]); setFailed(false) } })
   fetch('/api/restaurant-orders?'+params,{signal:abort.signal}).then(async res=>{
     if(!res.ok)throw new Error()
     const data=await res.json()
     if(!abort.signal.aborted){setRows(data.data);setTotal(data.pagination.total)}
   }).catch(()=>{if(!abort.signal.aborted)setFailed(true)})
   return ()=>abort.abort()
 },[type,page,tableId,search])
 return <Dialog open modal onOpenChange={open=>{if(!open)onClose()}}>
  <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)]"/>
  <DialogContent className="fixed inset-x-3 top-[10%] z-50 mx-auto max-h-[80dvh] max-w-3xl overflow-y-auto rounded-lg bg-pp-surface p-4 text-pp-fg">
    <DialogTitle className="font-bold">{t('running.title')}</DialogTitle>
    <OfflineStatus locale={locale}/>
    <p className="text-xs">{restaurant('confirmedOnly')}</p>
    <a href="/pos/register" className="inline-flex items-center min-h-[44px]">{t('openQueue')}</a>
    <Input aria-label={t('running.number')} className="min-h-11 w-full border px-2" value={search}
      onChange={e=>{setSearch(e.target.value);setPage(1)}}/>
    {!tableId && <div className="flex flex-wrap gap-2">{(['all','dine_in','takeaway','delivery'] as const).map(key=>
      <Button key={key} className="min-h-11 min-w-11 px-2 aria-pressed:bg-pp-info-soft" aria-pressed={(type||'all')===key}
        onClick={()=>{setType(key==='all'?'':key);setPage(1)}}>{t(('running.'+key) as 'running.all')}</Button>)}</div>}
    {failed && <p role="alert">{t('running.failed')}</p>}
    <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-xs md:text-sm">
      <thead className="text-[11px] md:text-sm"><tr>{(['number','service','staff','sent','total'] as const).map(key=>
       <th className="px-2 text-start" key={key}>{t(('running.'+key) as 'running.number')}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id} className="border-t">
       <td><Button className="min-h-11 min-w-11 px-2 text-pp-primary" disabled={Boolean(row.pendingOfflineActionId)} onClick={()=>onSelect(row.id,row.paid)}>
        {row.orderNo} {row.pendingOfflineActionId ? cash('protected') : row.paid && t('running.paid')}</Button></td>
       <td className="px-2">{t(('running.'+row.orderType) as 'running.all')} {row.table?.name} {row.customer?.name}</td>
       <td className="px-2">{row.serverName}</td>
       <td className="px-2">{row.items.reduce((n,item)=>n+item.sentQuantity,0)} / {row.unsentQuantity}</td>
       <td className="px-2"><bdi>{displayMoney(row.total, currency, { symbol: true, locale: moneyLocale })}</bdi></td>
      </tr>)}</tbody>
    </table></div>
    <Button className="min-h-11 min-w-11" disabled={page===1} onClick={()=>setPage(page-1)}>{t('running.prev')}</Button>
    <Button className="min-h-11 min-w-11" disabled={page*20>=total} onClick={()=>setPage(page+1)}>{t('running.next')}</Button>
    <DialogClose className="min-h-11 min-w-11 px-3">{t('running.close')}</DialogClose>
  </DialogContent>
 </Dialog>
}
