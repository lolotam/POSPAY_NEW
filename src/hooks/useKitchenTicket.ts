'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { canPrint } from '@/lib/print/output-mode'
import { capturePrintContext } from '@/lib/print/print-context'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { kitchenDocument } from '@/lib/print/documents'
import { printPrepared } from '@/lib/print/browser-document'
import { deviceKey, runBatch, type PrintScreen } from '@/lib/print/device-print-state'

type Options = {
  id:string
  branchId:string
  screen:PrintScreen
  tenantId?:string
  current:()=>boolean
  baseline?:number
  scope?:string
  automatic?:boolean
  cashierPaper?:string
  withdrawal?:string
}

export function useKitchenTicket() {
  const t=useTranslations('restaurant.printing')
  const sales=useTranslations('sales')
  const locale=useLocale()
  const company=useCompanyOptional()
  return async ({tenantId=company?.tenantId,id,branchId,screen:location,current,baseline,scope,
    automatic=false,cashierPaper,withdrawal}:Options)=>{
    const screen=location==='pos'?'cashier':'kds'
    const captured={locale,dateFormat:company?.dateFormat,timeFormat:company?.timeFormat,
      tenantTimeZone:company?.timezone,referenceTime:new Date()}
    const path='/api/kitchen-orders/'+encodeURIComponent(id)
    let expectedUpdatedAt:string|undefined
    let settings:Promise<string|undefined>|undefined

    async function detail(batchId:string) {
      const response=await fetch('/api/kitchen-orders/'+encodeURIComponent(batchId),{cache:'no-store'})
      if (!response.ok || (scope && response.headers.get('X-Kitchen-Scope')!==scope)) throw Error('Unavailable batch')
      const source=await response.json()
      if (source.id!==batchId) throw Error('Wrong batch')
      return source
    }
    async function prepare() {
      const source=await detail(id)
      if (!current()) return null
      if (source.branchId!==branchId || !canPrint(source.outputMode?.kitchen,screen)) {
        if (automatic) return null
        throw Error('Location changed')
      }
      const createdAt=Date.parse(source.createdAt)
      if (automatic && (!source.active || !source.batchNo || source.historical || source.leftScreenAt ||
          !Number.isFinite(Date.parse(source.updatedAt)) || !baseline || !(createdAt>baseline) ||
          !source.printItems?.some((line:{remainingQuantity:number,status:string})=>
            line.remainingQuantity>0 && !['served','cancelled'].includes(line.status)))) return null
      expectedUpdatedAt=source.updatedAt
      settings ??= fetch('/api/print-settings',{cache:'no-store'}).then(async response=>
        response.ok ? (await response.json()).receipt?.paperSize : undefined).catch(()=>undefined)
      const roll=screen==='cashier' && (cashierPaper==='58mm' || cashierPaper==='80mm') ? cashierPaper : await settings
      const paperSize=roll==='58mm' || roll==='thermal_58mm'?'thermal_58mm':'thermal_80mm'
      const context=capturePrintContext({...captured,branchTimeZone:source.branchTimeZone})
      const render=(copy:boolean)=>kitchenDocument(source,context,key=>t(key as Parameters<typeof t>[0]),withdrawal,
        {copy,sales:key=>sales(key)})
      const original=render(false)
      return {createdAt,invoke:(copy:boolean)=>{
        const args=[t(withdrawal?'void':'ticket'),copy?render(true):original,
          context.locale,{...DEFAULT_PRINT_SETTINGS.receipt,paperSize}] as const
        return automatic ? printPrepared(...args,true) : printPrepared(...args)
      }}
    }
    async function mark() {
      const response=await fetch(path+'/print',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({branchId,screen,...(automatic?{automatic,expectedUpdatedAt}:{})}),
      })
      if (!response.ok) throw Object.assign(Error('Print request refused'),{status:response.status})
      const result=await response.json()
      if (typeof result?.copy!=='boolean') throw Error('Print request failed')
      return result.copy as boolean
    }
    if (withdrawal || !tenantId) {
      if (automatic) throw Error('Missing scope')
      const document=await prepare()
      if (!document || !current()) return
      if (!withdrawal) await mark()
      if (current() && !await document.invoke(!withdrawal)) throw Error('Print invocation failed')
      return
    }
    await runBatch({key:deviceKey(tenantId,branchId),screen:location,id,prepare,current,baseline,automatic,mark,
      terminal:async candidate=>{
        const row=await detail(candidate)
        return row.branchId===branchId && row.active===false &&
          (!!row.leftScreenAt || row.totalItems===0 || ['served','cancelled'].includes(row.status))
      }})
  }
}
