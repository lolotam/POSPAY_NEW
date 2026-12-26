import {resolveTimeZone} from '@/i18n/formatting'
import {intlLocaleOf} from '@/i18n/config'
import {offlineLabels,shortRef} from './labels'
import {servicePercentageLabel} from '@/lib/pos/restaurant-service-charge'
import type {LocalBatch} from './queue'
import en from '../../../../messages/en/print.json'
import ar from '../../../../messages/ar/print.json'

const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;')
export type DisplayBatch=Omit<LocalBatch,'items'>&{items:(LocalBatch['items'][number]&{itemRef?:string})[]}
type DocumentRow={text:string,title?:string}
export function ticketRows(batch:DisplayBatch,locale:string){
 const {order,t}=offlineLabels(locale)
 const rows:DocumentRow[]=[{text:order(batch.orderType)}]
 for(const text of [batch.tableName,batch.serverName,batch.submittedAt])if(text)rows.push({text})
 for(const item of batch.items){
   rows.push({text:item.quantity+' × '+item.itemName,title:item.itemRef})
   for(const modifier of item.modifiers){
     rows.push({text:modifier.name||t('modifier')+' '+shortRef(modifier.id),title:modifier.id})
   }
   if(item.notes)rows.push({text:item.notes})
 }
 return rows
}
export function ticketLines(batch:LocalBatch,locale:string){
 return ticketRows(batch,locale).map(row=>row.text)
}
export function ticketHtml(batch:DisplayBatch,locale:string,copy:boolean,stationLabel?:string){
 const t=(locale==='ar'?ar:en).offlineKitchen
 const title=[copy?t.copy:'',t.title,stationLabel?escape(stationLabel):''].filter(Boolean).join(' · ')
 const {t:label}=offlineLabels(locale)
 const reference=label('order')+' '+shortRef(batch.clientOrderId)+' · '+label('batch')+' '+shortRef(batch.batchId)
 const body='<small><bdi>'+escape(reference)+'</bdi></small>'+ticketLines(batch,locale).map(text=>'<p><bdi>'+escape(text)+'</bdi></p>').join('')
 return '<!doctype html><html dir="'+(locale==='ar'?'rtl':'ltr')+'"><head><meta charset="utf-8"><title>'+title+
   '</title><link rel="stylesheet" href="/pos-shell.css"></head><body style="font-family:Pos,sans-serif;overflow-wrap:anywhere"><h1>'+
   title+'</h1>'+body+'</body></html>'
}

export function stationTicketBatch(batch: DisplayBatch, stationId: string, locale: string) {
  if (batch.routingVersion !== 1 || !Array.isArray(batch.portions)) {
    throw Error('Unknown station portion')
  }
  const target = stationId.toLowerCase()
  const portion = batch.portions.find(entry => entry.stationId.toLowerCase() === target)
  if (!portion) throw Error('Unknown station portion')
  const english = portion.stationName?.trim()
  const arabic = portion.stationNameAr?.trim()
  const stationLabel = (locale === 'ar' ? arabic || english : english || arabic) || ''
  const itemIds = new Set(portion.items.map(item => item.restaurantOrderItemId))
  const stationItems = batch.items.filter(item => itemIds.has(item.restaurantOrderItemId))
  if (!stationItems.length) throw Error('Empty station portion')
  return {
    batch: { ...batch, items: stationItems },
    stationId: portion.stationId,
    stationLabel,
    portion,
  }
}

export function stationTicketHtml(batch: DisplayBatch, stationId: string, locale: string, copy: boolean): string {
  const scoped = stationTicketBatch(batch, stationId, locale)
  return ticketHtml(scoped.batch, locale, copy, scoped.stationLabel || undefined)
}

export async function printTicket(target:Window,html:string){
 target.document.open()
 target.document.write(html)
 target.document.close()
 await target.document.fonts.ready
 if(target.closed)throw Error('Closed')
 target.focus()
 target.print()
}

export function handoffRecord(entry:{batchId?:string,revision?:number,reportedAt?:string,stationLabel?:string}){
 return [entry.stationLabel,shortRef(entry.batchId),entry.revision,entry.reportedAt].filter(Boolean).join(' · ')
}
export {receiptReference} from './queue'
export type PrintedReceipt={allocationId?:string,receiptReference:string,clientOrderId:string,capturedAt:string,currency:string,amount:string,change:string,cashTendered:string,
 request:{subtotal?:string,discount?:string,tax?:string,tipAmount?:string,serviceAmount?:string,serviceBase?:string,
   serviceRateBps?:number,servicePolicyRevision?:string,serviceRemovalId?:string,serviceRemovalActionId?:string,
   cartItems:object[]}}
export function terminalAcknowledgement(command:import('./queue').Command,locale:string){
 if(command.operation!=='payment.verify')throw Error('Terminal attempt required')
 const label=(locale==='ar'?ar:en).offlineTerminal
 const capture=command.capture
 return [label,shortRef(command.actionId),capture?.reference,capture?.amount,capture?.currency].filter(Boolean).join(' - ')
}
export function receiptLines(row:PrintedReceipt,locale:string,timeZone?:string):DocumentRow[]{
 const t=(locale==='ar'?ar:en).offlineReceipt
 const {request,currency}=row
 const rows:DocumentRow[]=[{text:row.receiptReference}]
 const capturedAt=new Date(row.capturedAt)
 if(Number.isFinite(capturedAt.getTime()))rows.push({text:new Intl.DateTimeFormat(intlLocaleOf(locale==='ar'?'ar':'en'),
   {dateStyle:'medium',timeStyle:'short',timeZone:resolveTimeZone({tenantTimeZone:timeZone})}).format(capturedAt)})
 rows.push({text:shortRef(row.clientOrderId)??'',title:row.clientOrderId})
 for(const item of request.cartItems){
   const line=item as {name:string,quantity:number,unitPrice:string}
   rows.push({text:line.quantity+' × '+line.name+' · '+line.unitPrice+' '+currency})
 }
 for(const [label,value] of [[t.subtotal,request.subtotal],[t.discount,request.discount],[t.tax,request.tax],[t.tip,request.tipAmount]])
   rows.push({text:label+' '+(value??'0')+' '+currency})
 const serviceAmount=typeof request.serviceAmount==='string'?request.serviceAmount:undefined
 if(serviceAmount!==undefined&&!/^0+(?:\.0+)?$/.test(serviceAmount)){
   const rate=typeof request.serviceRateBps==='number'&&request.serviceRateBps>0
     ?' ('+servicePercentageLabel(request.serviceRateBps)+'%)':''
   rows.push({text:t.service+rate+' '+serviceAmount+' '+currency})
 }
 for(const [label,value] of [[t.total,row.amount],...(row.allocationId?[[t.debt,row.amount]]:[]),[t.cash,row.cashTendered],[t.change,row.change]])
   rows.push({text:label+' '+(value??'0')+' '+currency})
 return rows
}
export function receiptHtml(row:PrintedReceipt,locale:string,copy:boolean,timeZone?:string){
 const t=(locale==='ar'?ar:en).offlineReceipt
 const title=(copy?t.copy+' · ':'')+t.title
 return '<!doctype html><html dir="'+(locale==='ar'?'rtl':'ltr')+'"><head><meta charset="utf-8"><title>'+title+
   '</title><link rel="stylesheet" href="/pos-shell.css"></head><body><h1>'+title+'</h1>'+
   receiptLines(row,locale,timeZone).map(({text})=>'<p><bdi>'+escape(text)+'</bdi></p>').join('')+'</body></html>'
}
