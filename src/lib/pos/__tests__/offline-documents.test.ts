import {ticketHtml} from '../offline/documents'
it.each(['ar','en'])('escapes frozen instructions without exposing prices or contact data in %s',locale=>{
 const batch={batchId:'B',clientOrderId:'O',submittedAt:'2026-12-11T00:00:00Z',orderType:'delivery',history:[],
   items:[{restaurantOrderItemId:'I',itemName:'<Tea>',quantity:2,notes:'A & B',modifiers:[],price:'9.500',phone:'555123'}]}
 const text=ticketHtml(batch,locale,true)
 expect(text).toContain('&lt;Tea&gt;')
 expect(text).toContain('A &amp; B')
 expect(text).not.toMatch(/9.500|555123/)
 expect(text).toContain(locale==='ar'?'نسخة':'COPY')
})

import {receiptReference,receiptHtml,receiptLines} from '../offline/documents'
import {intlLocaleOf} from '@/i18n/config'
it('keeps the order title even when a damaged timestamp is omitted',()=>{
 const row={receiptReference:'OFF-1',currency:'KWD',amount:'1',change:'0',cashTendered:'1',capturedAt:'invalid',
   clientOrderId:'order123-full',request:{cartItems:[]}}
 expect(receiptLines(row,'en')).toContainEqual({text:'order123',title:row.clientOrderId})
 expect(receiptHtml(row,'en',true)).not.toMatch(/invalid|Invalid Date|order123-full/)
})
it.each(['en','ar'])('preserves original numbering and 30 translated copies in %s',locale=>{
 const refs=Array.from({length:100},(_,i)=>receiptReference('A123BCD4',i+1))
 expect(new Set(refs).size).toBe(100)
 expect(refs[99]).toBe('OFF-A123BCD4-00000100')
 expect(receiptReference('B123BCD4',1)).not.toBe(refs[0])
 for(const [i,receiptReference] of refs.entries()){
   const row={receiptReference,currency:'KWD',amount:'4.750',change:'0.250',cashTendered:'5.000',capturedAt:'2026-12-15T23:00:00Z',
     clientOrderId:'bill',request:{subtotal:'4.750',tax:'0.000',discount:'0.000',cartItems:[{name:'<Tea>',quantity:1,unitPrice:'4.750'}]}}
   const timeZone='Asia/Tokyo'
   const html=receiptHtml(row,locale,false,timeZone)
   expect(html).not.toContain(row.capturedAt)
   expect(html).toContain(new Intl.DateTimeFormat(intlLocaleOf(locale==='ar'?'ar':'en'),{dateStyle:'medium',timeStyle:'short',timeZone}).format(new Date(row.capturedAt)))
   expect(html).toContain('&lt;Tea&gt;')
   expect(html).toContain(receiptReference)
   expect(html).not.toContain(locale==='ar'?'نسخة':'COPY')
   if(i<30)expect(receiptHtml(row,locale,true)).toContain(locale==='ar'?'نسخة':'COPY')
 }
})
