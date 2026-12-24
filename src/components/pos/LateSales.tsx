'use client'
import {useParams} from 'next/navigation'
import {useLocale,useTranslations} from 'next-intl'
import {offlineLabels,shortRef} from '@/lib/pos/offline/labels'
import {useOfflineDateTime} from './useOfflineDateTime'
import {useCompanyOptional} from '@/components/providers/CompanyContextProvider'
import {resolveTimeZone} from '@/i18n/formatting'
import {compareMoney,sumMoney} from '@/lib/money'

export interface LateSale {
  branchId:string
  openingEntryId:string
  paymentId?:string
  saleId:string
  currency:string
  amount:string
  serviceAmount?:string|null
  offlineReceiptNo:string|null
  tender?:string
  terminalReference?:string|null
  historicalCashier?:string
  decidedBy?:string
  capturedAt?:string
  receivedAt?:string
  decidedAt?:string
  invoiceNo:string
  cashAlreadyCounted:string
  cashReceivedSeparately:string
  evidenceReference:string
  canViewLedger?:boolean
  autoPostSales:boolean
  adjustmentVoucherId:string|null
}

export function LateSales({entries}:{entries?:LateSale[]}){
  if(!entries?.length)return null
  const byOpening=new Map<string,LateSale[]>()
  for(const entry of entries){
    const key=[entry.branchId,entry.openingEntryId,entry.currency].join('/')
    if(!byOpening.has(key))byOpening.set(key,[])
    byOpening.get(key)!.push(entry)
  }
  return <>{Array.from(byOpening,([key,rows])=><OpeningLateSales key={key} rows={rows}/>)}</>
}

const reference=(id:string)=><bdi title={id}>{shortRef(id)}</bdi>

function OpeningLateSales({rows}:{rows:LateSale[]}){
  const t=useTranslations('pos.lateSales')
  const labels=offlineLabels(useLocale())
  const company=useCompanyOptional()
  const dateTime=useOfflineDateTime(company?resolveTimeZone({tenantTimeZone:company.timezone}):undefined)
  const {slug}=useParams<{slug:string}>()
  const {openingEntryId,currency}=rows[0]
  const seenServiceSales=new Set<string>()
  const positiveServices:string[]=[]
  const showServiceRows=new Set<number>()
  rows.forEach((row,index)=>{
    if(row.paymentId||seenServiceSales.has(row.saleId))return
    if(typeof row.serviceAmount==='string'&&compareMoney(row.serviceAmount,'0',currency)>0){
      seenServiceSales.add(row.saleId)
      positiveServices.push(row.serviceAmount)
      showServiceRows.add(index)
    }
  })
  const voucher=(id:string,allowed?:boolean)=>allowed
    ? <a className="inline-flex min-h-[44px] items-center underline" href={'/c/'+slug+'/accounting/general-ledger?voucherId='+encodeURIComponent(id)}>{reference(id)}</a>
    : reference(id)
  return <section data-testid="late-sales" className="mb-3 min-w-0 break-words rounded border p-3 text-sm">
    <div className="flex flex-wrap justify-between gap-2 font-bold">
      <span>{t('title')}</span>
      <bdi>{sumMoney(rows.map(row=>row.amount),currency)} {currency}</bdi>
    </div>
    {positiveServices.length>0&&<p className="text-xs">{t('serviceCharge')}: <bdi>{sumMoney(positiveServices,currency)} {currency}</bdi></p>}
    <p>{t('opening')} {reference(openingEntryId)}</p>
    {rows.map((row,index)=><div key={row.paymentId??row.saleId} className="border-t py-1">
      <a className="inline-flex min-h-[44px] min-w-[44px] items-center underline" href={'/c/'+slug+'/sales/'+row.saleId}><bdi>{row.invoiceNo}</bdi></a>
      {' '}<bdi>{row.offlineReceiptNo}</bdi> · {(row.tender||'cash').split(' + ').map(method=>labels.tender(method)).join(' + ')} <bdi>{row.amount} {currency}</bdi>
      {showServiceRows.has(index)&&<p>{t('serviceCharge')} <bdi>{row.serviceAmount} {currency}</bdi></p>}
      <p>{t('counted')} <bdi>{row.cashAlreadyCounted}</bdi> · {t('separate')} <bdi>{row.cashReceivedSeparately}</bdi></p>
      {row.terminalReference&&<p>{t('terminal')} <bdi>{row.terminalReference}</bdi></p>}
      {row.capturedAt&&<p>{t('captured')} <bdi>{dateTime(row.capturedAt)}</bdi></p>}
      {row.receivedAt&&<p>{t('received')} <bdi>{dateTime(row.receivedAt)}</bdi></p>}
      {row.historicalCashier&&<p>{t('cashier')} {reference(row.historicalCashier)}</p>}
      {row.decidedBy&&<p>{t('manager')} {reference(row.decidedBy)} <bdi>{dateTime(row.decidedAt)}</bdi></p>}
      <p>{t('reference')} <bdi>{row.evidenceReference}</bdi></p>
      {row.autoPostSales?<p>{t('posting')} {voucher(row.paymentId??row.saleId,row.canViewLedger)}</p>:<p>{t('notPosted')}</p>}
      {row.adjustmentVoucherId&&<p>{t('voucher')} {voucher(row.adjustmentVoucherId,row.canViewLedger)}</p>}
    </div>)}
  </section>
}
