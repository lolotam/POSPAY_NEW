import {resolveTimeZone} from '@/i18n/formatting'
import {offlineLabels,shortRef} from './labels'
import type {LocalBatch} from './queue'
import en from '../../../../messages/en/print.json'
import ar from '../../../../messages/ar/print.json'

const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;')
export function ticketRows(batch:LocalBatch,locale:string){
 const {order,t}=offlineLabels(locale)
 const rows:{text:string,title?:string}[]=[{text:order(batch.orderType)}]
 for(const text of [batch.tableName,batch.serverName,batch.submittedAt])if(text)rows.push({text})
 for(const item of batch.items){
   rows.push({text:item.quantity+' × '+item.itemName,title:'itemRef' in item&&typeof item.itemRef==='string'?item.itemRef:undefined})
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
export function ticketHtml(batch:LocalBatch,locale:string,copy:boolean){
 const t=(locale==='ar'?ar:en).offlineKitchen
 const title=(copy?t.copy+' · ':'')+t.title
 const {t:label}=offlineLabels(locale)
 const reference=label('order')+' '+shortRef(batch.clientOrderId)+' · '+label('batch')+' '+shortRef(batch.batchId)
 const body='<small><bdi>'+escape(reference)+'</bdi></small>'+ticketLines(batch,locale).map(text=>'<p><bdi>'+escape(text)+'</bdi></p>').join('')
 return '<!doctype html><html dir="'+(locale==='ar'?'rtl':'ltr')+'"><head><meta charset="utf-8"><title>'+title+
   '</title><link rel="stylesheet" href="/pos-shell.css"></head><body style="font-family:Pos,sans-serif;overflow-wrap:anywhere"><h1>'+
   title+'</h1>'+body+'</body></html>'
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

export function handoffRecord(entry:{batchId?:string,revision?:number,reportedAt?:string}){
 return [shortRef(entry.batchId),entry.revision,entry.reportedAt].filter(Boolean).join(' · ')
}
export {receiptReference} from './queue'
export type PrintedReceipt={allocationId?:string,receiptReference:string,clientOrderId:string,capturedAt:string,currency:string,amount:string,change:string,cashTendered:string,
 request:{subtotal?:string,discount?:string,tax?:string,tipAmount?:string,cartItems:object[]}}
export function terminalAcknowledgement(command:import('./queue').Command,locale:string){
 if(command.operation!=='payment.verify')throw Error('Terminal attempt required')
 const label=(locale==='ar'?ar:en).offlineTerminal
 const capture=command.capture
 return [label,shortRef(command.actionId),capture?.reference,capture?.amount,capture?.currency].filter(Boolean).join(' - ')
}
export function receiptLines(row:PrintedReceipt,locale:string,timeZone?:string){
 const t=(locale==='ar'?ar:en).offlineReceipt
 const {request,currency}=row
 const capturedAt=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',
   timeZone:resolveTimeZone({tenantTimeZone:timeZone})}).format(new Date(row.capturedAt))
 return [row.receiptReference,capturedAt,shortRef(row.clientOrderId)??"",...request.cartItems.map(item=>{
   const line=item as {name:string,quantity:number,unitPrice:string}
   return line.quantity+' × '+line.name+' · '+line.unitPrice+' '+currency
 }),...[ [t.subtotal,request.subtotal],[t.discount,request.discount],[t.tax,request.tax],[t.tip,request.tipAmount],
    [t.total,row.amount],...(row.allocationId?[[t.debt,row.amount]]:[]),[t.cash,row.cashTendered],[t.change,row.change]].map(([label,value])=>label+' '+(value??'0')+' '+currency)]
}
export function receiptHtml(row:PrintedReceipt,locale:string,copy:boolean,timeZone?:string){
 const t=(locale==='ar'?ar:en).offlineReceipt
 const title=(copy?t.copy+' · ':'')+t.title
 return '<!doctype html><html dir="'+(locale==='ar'?'rtl':'ltr')+'"><head><meta charset="utf-8"><title>'+title+
   '</title><link rel="stylesheet" href="/pos-shell.css"></head><body><h1>'+title+'</h1>'+
   receiptLines(row,locale,timeZone).map(text=>'<p><bdi>'+escape(text)+'</bdi></p>').join('')+'</body></html>'
}
