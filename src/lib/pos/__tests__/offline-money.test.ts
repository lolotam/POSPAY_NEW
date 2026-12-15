import {quoteCash} from '../offline/cash'
import {toMinor} from '@/lib/money'
const lines=['b','a'].map(id=>({id,itemId:id,unitPrice:'1.250',quantity:1,itemName:id,modifiers:[{id:'mod'}]}))
const menu=lines.map(l=>({id:l.id,price:'1.000',taxTemplateId:l.id}))
const taxes=[{id:'a',name:'VAT',rate:'5',included:true},{id:'b',name:'VAT',rate:'10',included:false}]
const links=lines.map(l=>({itemId:l.id,id:'mod',price:'0.250'}))
it.each(['KWD','BHD','OMR','SAR','AED','QAR'])('allocates by UUID and computes mixed taxes and retained cash exactly in %s',currency=>{
 const three=['KWD','BHD','OMR'].includes(currency)
 const input={currency,menu,taxes,links,discount:three?'0.001':'0.01',tipAmount:'0.100',cashTendered:'3.000'}
 const bill={items:lines,orderType:'takeaway' as const,localRevision:0,clientOrderId:'order'}
 const result=quoteCash(bill,input)
 expect(quoteCash({...bill,items:[...lines].reverse()},input)).toEqual(result)
 expect(result.request.cartItems.map(i=>i.restaurantOrderItemId)).toEqual(['a','b'])
 expect(toMinor(result.request.subtotal,currency)).toBe(three?BigInt(2500):BigInt(250))
 expect(toMinor(result.amount,currency)).toBe(three?BigInt(2724):BigInt(272))
 expect(toMinor(result.change,currency)).toBe(three?BigInt(276):BigInt(28))
 expect(toMinor(quoteCash(bill,{...input,taxExempt:true}).amount,currency)).toBe(three?BigInt(2599):BigInt(259))
 expect(()=>quoteCash(bill,{...input,cashTendered:'1.000'})).toThrow()
 expect(()=>quoteCash(bill,{...input,allowTip:false})).toThrow()
 expect(()=>quoteCash(bill,{...input,links:[]})).toThrow()
})
