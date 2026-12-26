import { restaurantReasonKey } from '@/components/modals/cancellation-reasons'
import { compareMoneyExact, formatMoneyPlain, isSupportedCurrency } from '@/lib/money'
import { createPrintFormatting, type PrintContext } from './print-context'

// Old imports may have put a database key in a public number field.
export function publicNumber(value?:string|null) {
  return value && !/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.test(value) ? value : ''
}

export function text(value: unknown) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export function identifier(value: unknown) {
  return `<bdi dir="ltr">${text(value)}</bdi>`
}

export function dateText(value: string, context: PrintContext) {
  return identifier(createPrintFormatting(context).formatDateTime(value))
}

interface KitchenSource {
  id:string
  batchNo?:number|null
  orderNo:string
  orderType:string
  createdAt:string
  tableName?:string
  tableArea?:string
  serverName?:string
  status:string
  historical?:boolean
  leftScreenAt?:string
  routingVersion?: number
  branchId?: string
  stationPortionId?: string | null
  stationId?: string | null
  stationName?: string | null
  stationNameAr?: string | null
  portions?: { id: string; stationId: string; stationName: string; stationNameAr: string; leftScreenAt?: string | Date | null }[]
  printItems:{id:string,itemName:string,notes?:string|null,modifiers?:{name:string}[]|null,remainingQuantity:number,voidedQuantity:number,
    stationPortionId?:string|null}[]
  withdrawals:{id:string,kitchenOrderItemId:string,quantity:number,reason:string,voidedAt:string,
    stationPortionId?:string|null,stationId?:string|null,stationName?:string|null,stationNameAr?:string|null}[]
}

export function kitchenDocument(batch:KitchenSource, context:PrintContext, t:(key:string)=>string, withdrawalId?:string,
  options:{copy?:boolean,sales?:(key:NonNullable<ReturnType<typeof restaurantReasonKey>>)=>string,
    stationId?:string,branchId?:string,expectedBatchId?:string}={}) {
  if (options.expectedBatchId && batch.id !== options.expectedBatchId) throw new Error('Batch mismatch')
  if (options.branchId && (!batch.branchId || batch.branchId.toLowerCase() !== options.branchId.toLowerCase())) {
    throw new Error('Branch mismatch')
  }
  const correction = withdrawalId ? batch.withdrawals.find(row => row.id === withdrawalId) : null
  if (withdrawalId && !correction) throw new Error('Unknown withdrawal')

  let selectedPortionId: string | null | undefined
  let selectedStationId: string | null | undefined
  let selectedName: string | null | undefined
  let selectedNameAr: string | null | undefined
  const stationId = (options.stationId || (batch.routingVersion === 1 ? batch.stationId : undefined))?.toLowerCase()
  if (stationId) {
    const portion = batch.portions?.find(row => row.stationId.toLowerCase() === stationId)
    const topLevelStationId = batch.stationId?.toLowerCase()
    if ((topLevelStationId && topLevelStationId !== stationId) ||
        (batch.routingVersion === 1 && !portion && topLevelStationId !== stationId)) {
      throw new Error('Station mismatch')
    }
    selectedPortionId = portion?.id ?? batch.stationPortionId
    selectedStationId = portion?.stationId ?? batch.stationId
    selectedName = portion?.stationName ?? batch.stationName
    selectedNameAr = portion?.stationNameAr ?? batch.stationNameAr
  } else if (batch.routingVersion === 1) {
    if (batch.portions?.length === 1) {
      const [portion] = batch.portions
      selectedPortionId = portion.id
      selectedStationId = portion.stationId
      selectedName = portion.stationName
      selectedNameAr = portion.stationNameAr
    } else if (batch.portions && batch.portions.length > 1 && !withdrawalId) {
      throw new Error('Station required')
    }
  } else {
    selectedName = batch.stationName
    selectedNameAr = batch.stationNameAr
  }

  if (correction) {
    const correctionItem = batch.printItems.find(item => item.id === correction.kitchenOrderItemId)
    if ((selectedPortionId && correction.stationPortionId && correction.stationPortionId !== selectedPortionId) ||
        (selectedStationId && correction.stationId && correction.stationId.toLowerCase() !== selectedStationId.toLowerCase()) ||
        (selectedPortionId && correctionItem?.stationPortionId && correctionItem.stationPortionId !== selectedPortionId)) {
      throw new Error('Station mismatch')
    }
    if (!selectedPortionId && !selectedStationId) {
      const correctionPortionId = correction.stationPortionId ?? correctionItem?.stationPortionId
      const portion = batch.portions?.find(row => row.id === correctionPortionId)
      selectedPortionId = correctionPortionId
      selectedStationId = correction.stationId ?? portion?.stationId
      selectedName = correction.stationName ?? portion?.stationName ?? selectedName
      selectedNameAr = correction.stationNameAr ?? portion?.stationNameAr ?? selectedNameAr
    }
  }
  const lines = batch.printItems.filter(item => {
    if (selectedPortionId && (batch.routingVersion === 1 ? item.stationPortionId !== selectedPortionId : item.stationPortionId != null && item.stationPortionId !== selectedPortionId)) return false
    return correction ? item.id === correction.kitchenOrderItemId : item.remainingQuantity + item.voidedQuantity > 0
  })
  if (!lines.length) throw new Error('Empty batch')
  const section = (value:unknown) => value ? '<div><bdi>'+text(value)+'</bdi></div>' : ''
  const amount = (key:string,value:number)=>'<div>'+text(t(key))+' '+identifier(value)+'</div>'
  const reasonKey = restaurantReasonKey(correction?.reason)
  const reason = reasonKey && options.sales ? options.sales(reasonKey) : correction?.reason
  const title = correction
    ? '<strong class="void-heading">'+text(t('void'))+'</strong>'+section(t('stop'))
    : '<strong>'+text(t('ticket'))+'</strong>'+(options.copy ? '<div><strong>'+text(t('copy'))+'</strong></div>' : '')
  const stationLabel = context.locale === 'ar'
    ? (selectedNameAr?.trim() || selectedName?.trim() || '')
    : (selectedName?.trim() || selectedNameAr?.trim() || '')
  return '<article class="browser-document">'+title+
    (stationLabel ? '<div class="station-heading"><strong><bdi>' + text(stationLabel) + '</bdi></strong></div>' : '')+
    (publicNumber(batch.orderNo) ? '<div>'+text(t('orderNumber'))+' '+identifier(batch.orderNo)+'</div>' : '')+
    section(t(batch.orderType))+
    section(batch.tableName)+section(batch.tableArea)+section(batch.serverName)+
    (batch.batchNo == null ? section(t('legacy')) :
      '<div style="white-space:nowrap">'+text(t('batch'))+' '+identifier(batch.batchNo)+'</div>')+
    '<div>'+dateText(batch.createdAt,context)+'</div>'+
    section(t(batch.status))+(batch.historical || batch.leftScreenAt ? section(t('historical')) : '')+
    (!correction && lines.every(item=>item.remainingQuantity===0) ? '<strong>'+text(t('nothing'))+'</strong>' : '')+
    lines.map(item=>'<section>'+section(item.itemName)+(item.modifiers??[]).map(m=>section(m.name)).join('')+section(item.notes)+
      (correction ? amount('withdrawn',correction.quantity)+'<div>'+dateText(correction.voidedAt,context)+'</div>'+section(reason)
        : amount('submitted',item.remainingQuantity+item.voidedQuantity)+amount('withdrawn',item.voidedQuantity)+amount('remaining',item.remainingQuantity))+
      '</section>').join('')+'</article>'
}

export function exactAmount(value:unknown,currency:string) {
  if (!isSupportedCurrency(currency) || typeof value!=='string' || !/^-?[0-9]+(?:[.][0-9]+)?$/.test(value)) throw new Error('Invalid receipt amount')
  const result=formatMoneyPlain(value,currency)
  if(compareMoneyExact(result,value)!==0) throw new Error('Inexact receipt amount')
  return result
}

export function inclusiveTax(rows:unknown) {
  return Array.isArray(rows) && rows.length>0 && rows.every(row=>row?.includedInPrice===true)
}
