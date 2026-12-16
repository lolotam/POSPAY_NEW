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

const TENDER_LABELS=['cash','card','knet','credit'] as const
type TenderLabel=typeof TENDER_LABELS[number]
const isTenderLabel=(tender:string):tender is TenderLabel=>(TENDER_LABELS as readonly string[]).includes(tender)

function OpeningLateSales({rows}:{rows:LateSale[]}){
  const t=useTranslations('pos.lateSales')
  const {slug}=useParams<{slug:string}>()
  const {openingEntryId,currency}=rows[0]
  const voucher=(id:string,allowed?:boolean)=>allowed
    ? <a className="inline-flex min-h-[44px] items-center underline" href={'/c/'+slug+'/accounting/general-ledger?voucherId='+encodeURIComponent(id)}><bdi>{id}</bdi></a>
    : <bdi>{id}</bdi>
  return <section className="mb-3 min-w-0 break-words rounded border p-3 text-sm">
    <div className="flex flex-wrap justify-between gap-2 font-bold">
      <span>{t('title')}</span>
      <bdi>{sumMoney(rows.map(row=>row.amount),currency)} {currency}</bdi>
    </div>
    <p>{t('opening')} <bdi>{openingEntryId}</bdi></p>
    {rows.map(row=><div key={row.saleId} className="border-t py-1">
      <a className="inline-flex min-h-[44px] min-w-[44px] items-center underline" href={'/c/'+slug+'/sales/'+row.saleId}><bdi>{row.invoiceNo}</bdi></a>
      {' '}<bdi>{row.offlineReceiptNo}</bdi> · {!row.tender?t('cash'):isTenderLabel(row.tender)?t(row.tender):<bdi>{row.tender}</bdi>} <bdi>{row.amount} {currency}</bdi>
      <p>{t('counted')} <bdi>{row.cashAlreadyCounted}</bdi> · {t('separate')} <bdi>{row.cashReceivedSeparately}</bdi></p>
      {row.terminalReference&&<p>{t('terminal')} <bdi>{row.terminalReference}</bdi></p>}
      {row.capturedAt&&<p>{t('captured')} <bdi>{row.capturedAt}</bdi></p>}
      {row.receivedAt&&<p>{t('received')} <bdi>{row.receivedAt}</bdi></p>}
      {row.historicalCashier&&<p>{t('cashier')} <bdi>{row.historicalCashier}</bdi> · {t('manager')} <bdi>{row.decidedBy}</bdi> <bdi>{row.decidedAt}</bdi></p>}
      <p>{t('reference')} <bdi>{row.evidenceReference}</bdi></p>
      {row.autoPostSales?<p>{t('posting')} {voucher(row.saleId,row.canViewLedger)}</p>:<p>{t('notPosted')}</p>}
      {row.adjustmentVoucherId&&<p>{t('voucher')} {voucher(row.adjustmentVoucherId,row.canViewLedger)}</p>}
    </div>)}
  </section>
}
