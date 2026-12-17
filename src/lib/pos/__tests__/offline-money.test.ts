import {quoteBill,quoteCash} from '../offline/cash'
import type {LocalBill} from '../offline/queue'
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

const edited={clientOrderId:'order',localRevision:1,orderType:'takeaway' as const,
 items:[{id:'line',itemId:'tea',quantity:2,unitPrice:'2.500'}],discountAmount:'0.250'}
const rules={currency:'KWD',menu:[{id:'tea',price:'2.500'}],links:[],taxes:[],cashTendered:'5.000',
 discount:edited.discountAmount,allowDiscountChange:true,maxDiscountPercent:'10.000'}

it.each([
 {reason:'a positive fee',fields:{orderType:'delivery',deliveryFee:'1.250'}},
 {reason:'a missing fee',fields:{orderType:'delivery'}},
 {reason:'a missing order type',fields:{orderType:undefined,deliveryFee:'0.000'}},
])('rejects an offline quote with $reason',({fields})=>{
 const cached:LocalBill=JSON.parse(JSON.stringify({...edited,...fields}))
 expect(()=>quoteBill(cached,rules)).toThrow('DELIVERY_SETTLEMENT_REQUIRES_ONLINE')
})

it('recomputes a snapshot percentage on the edited subtotal at the profile limit',()=>{
 const quote=quoteCash({...edited,discountType:'percentage',discountValue:'10.000'},rules)
 expect(quote.request).toMatchObject({subtotal:'5.000',discount:'0.500',total:'4.500',discountType:'percentage'})
 expect(quote.change).toBe('0.500')
})

it('blocks a fixed discount above the new cap after reducing quantity',()=>{
 const bill={...edited,discountType:'fixed' as const,items:[{...edited.items[0],quantity:1}]}
 expect(()=>quoteCash(bill,{...rules,maxDiscountPercent:'5'})).toThrow('Discount not allowed')
})

it('blocks positive discounts when the profile disallows them',()=>{
 expect(()=>quoteCash({...edited,discountType:'fixed'},{...rules,allowDiscountChange:false})).toThrow('Discount not allowed')
})
