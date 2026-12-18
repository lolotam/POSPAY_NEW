import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import {useTranslations} from 'next-intl'
import {displayMoney} from '@/lib/utils/money-values'

export interface VoidTotals{
 sentItemVoidCount?:number
 sentItemVoidValue?:string
 sentItemVoidsByUser?:{userId:string;userName:string;count:number;value:string}[]
}

export function SentItemVoids({data,currency,symbol=true}:{data:VoidTotals;currency:string;symbol?:true|'code'}){
 const moneyLocale=useMoneyLocale()
 const t=useTranslations('posCheckout.voids')
 if(!Array.isArray(data.sentItemVoidsByUser)||data.sentItemVoidCount==null||data.sentItemVoidValue==null)
   return <p role="alert" className="text-pp-danger">{t('unavailable')}</p>
 return <section className="mb-4 break-inside-avoid">
  <h3 className="mb-2 font-medium">{t('title')}</h3>
  <div className="overflow-x-auto print:overflow-visible">
   <table className="w-full whitespace-nowrap text-start text-[12px] md:text-sm">
    <thead className="text-[11px] md:text-sm"><tr>
      <th className="px-2 text-start">{t('actor')}</th><th>{t('count')}</th><th>{t('value')}</th>
    </tr></thead>
    <tbody>
      {data.sentItemVoidsByUser.length === 0 && <tr><td className="p-2 text-center" colSpan={3}>{t('empty')}</td></tr>}
      {data.sentItemVoidsByUser.map(row=><tr key={row.userId} className="border-t">
      <td className="p-2"><bdi>{row.userName}</bdi></td><td className="text-center">{row.count}</td>
      <td className="text-center"><bdi>{displayMoney(row.value, currency, { symbol, locale: moneyLocale })}</bdi></td>
    </tr>)}</tbody>
    <tfoot><tr className="border-t font-semibold"><td className="p-2">{t('total')}</td>
      <td className="text-center">{data.sentItemVoidCount}</td><td className="text-center"><bdi>{displayMoney(data.sentItemVoidValue, currency, { symbol, locale: moneyLocale })}</bdi></td>
    </tr></tfoot>
   </table>
  </div>
 </section>
}
