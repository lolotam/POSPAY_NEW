'use client'
import {useParams} from 'next/navigation'
import {useTranslations} from 'next-intl'
import {sumMoney} from '@/lib/money'

export interface LateSale {
  branchId:string
  openingEntryId:string
  saleId:string
  currency:string
  amount:string
  offlineReceiptNo:string
  invoiceNo:string
  cashAlreadyCounted:string
  cashReceivedSeparately:string
  evidenceReference:string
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

function OpeningLateSales({rows}:{rows:LateSale[]}){
  const t=useTranslations('pos.lateSales')
  const {slug}=useParams<{slug:string}>()
  const {openingEntryId,currency}=rows[0]
  return <section className="mb-3 min-w-0 break-words rounded border p-3 text-sm">
    <div className="flex flex-wrap justify-between gap-2 font-bold">
      <span>{t('title')}</span>
      <bdi>{sumMoney(rows.map(row=>row.amount),currency)} {currency}</bdi>
    </div>
    <p>{t('opening')} <bdi>{openingEntryId}</bdi></p>
    {rows.map(row=><div key={row.saleId} className="border-t py-1">
      <a className="inline-flex min-h-[44px] min-w-[44px] items-center underline" href={'/c/'+slug+'/sales/'+row.saleId}><bdi>{row.invoiceNo}</bdi></a>
      {' '}<bdi>{row.offlineReceiptNo}</bdi> · {t('cash')} <bdi>{row.amount} {currency}</bdi>
      <p>{t('counted')} <bdi>{row.cashAlreadyCounted}</bdi> · {t('separate')} <bdi>{row.cashReceivedSeparately}</bdi></p>
      <p>{t('reference')} <bdi>{row.evidenceReference}</bdi></p>
      {row.autoPostSales&&<p>{t('posting')} <bdi>{row.saleId}</bdi></p>}
      {row.adjustmentVoucherId&&<p>{t('voucher')} <bdi>{row.adjustmentVoucherId}</bdi></p>}
    </div>)}
  </section>
}
