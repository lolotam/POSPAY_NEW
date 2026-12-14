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
