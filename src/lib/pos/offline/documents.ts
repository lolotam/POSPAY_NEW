import type {LocalBatch} from './queue'
import en from '../../../../messages/en/print.json'
import ar from '../../../../messages/ar/print.json'

const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;')
export function ticketLines(batch:LocalBatch){
 return [batch.clientOrderId,batch.batchId,batch.orderType,batch.tableName,batch.serverName,batch.submittedAt,
   ...batch.items.flatMap(item=>[item.quantity+' × '+item.itemName,...item.modifiers.map(m=>m.name??m.id),item.notes])
 ].filter((value):value is string=>!!value)
}
export function ticketHtml(batch:LocalBatch,locale:string,copy:boolean){
 const t=(locale==='ar'?ar:en).offlineKitchen
 const title=(copy?t.copy+' · ':'')+t.title
 const body=ticketLines(batch).map(text=>'<p><bdi>'+escape(text)+'</bdi></p>').join('')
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
 return [entry.batchId,entry.revision,entry.reportedAt].filter(Boolean).join(' · ')
}
