import { Button } from '@ui-sdk/react/button'
import { useLocale,useTranslations } from 'next-intl'
import { useEffect,useRef,useState } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useFormatting } from '@/hooks/useFormatting'
import { printSavedReceipt } from '@/lib/print/saved-receipt'

export function OrderReceipt({saleId,fresh}:{saleId:string,fresh:boolean}){
  const company=useCompanyOptional()
  const formatting=useFormatting({channel:'receipt'})
  const locale=useLocale()
  const t=useTranslations('posCheckout')
  const [printed,setPrinted]=useState<string>()
  const [pending,setPending]=useState(false)
  const [failed,setFailed]=useState(false)
  const epoch=useRef(0)
  useEffect(()=>()=>{epoch.current++},[saleId,company?.tenantId,company?.userId,company?.role])
  const copy=!fresh || printed===saleId
  async function print(){
    if(pending || !company)return
    if(!navigator.onLine){setFailed(true);return}
    setPending(true)
    setFailed(false)
    const current=epoch.current
    try {
      const ok=await printSavedReceipt({saleId,copy,formatting,t,locale,fallbackCurrency:company.currency,
        business:{name:company.tenantName},current:()=>navigator.onLine&&epoch.current===current})
      if(epoch.current!==current)return
      if(ok)setPrinted(saleId)
      else setFailed(true)
    } catch {if(epoch.current===current)setFailed(true)}
    finally {setPending(false)}
  }
  return <div><Button data-testid="saved-receipt" className="h-auto min-h-[44px] min-w-[44px] max-w-full rounded border px-3" disabled={pending} onClick={()=>void print()}>
    {copy?t('printCopy.action'):t('success.printReceipt')}
  </Button>{failed && <p role="alert">{t('posPage.failedToPrintReceipt')}</p>}</div>
}
