import {addMoney,allocateDiscount,compareMoneyExact,fromMinor,mulMoney,percentOf,subMoney,sumMoney,toMinor,isSupportedCurrency} from '@/lib/money'
import {calculateItemTaxForCurrency} from '@/lib/utils/tax-template'
import type {LocalBill} from './queue'

export type CashRules={
 currency:string,menu:{id:string,price:string,taxTemplateId?:string|null}[],
 taxes:{id:string,name:string,rate:string,included:boolean}[],links:{itemId:string,id:string,price:string}[],
 allowDiscountChange?:boolean,maxDiscountPercent?:string,
 cashTendered:string,discount?:string,tipAmount?:string,allowTip?:boolean,taxExempt?:boolean
}
export function exactCash(text:unknown,currency:string){
 if(!isSupportedCurrency(currency)||typeof text!=='string'||!/^\d{1,11}(?:\.\d{1,3})?$/.test(text))throw Error('Invalid cash')
 const canonical=fromMinor(toMinor(text,currency),currency)
 if(compareMoneyExact(text,canonical)!==0)throw Error('Invalid scale')
 return canonical
}

export function requiresOnlineDeliverySettlement({orderType,deliveryFee}:Pick<LocalBill,'orderType'|'deliveryFee'>){
 if(orderType==='dine_in'||orderType==='takeaway'||orderType==='drive_through')return false
 return orderType!=='delivery'||typeof deliveryFee!=='string'||!/^0+(?:\.0+)?$/.test(deliveryFee)
}

export function quoteBill(bill:LocalBill,rules:Omit<CashRules,'cashTendered'>){
 if(requiresOnlineDeliverySettlement(bill))throw Error('DELIVERY_SETTLEMENT_REQUIRES_ONLINE')
 const {currency}=rules
 const exact=(text:string)=>exactCash(text,currency)
 const tipAmount=exact(rules.tipAmount??'0')
 if(!bill.items.length||bill.protectedAttempt||(rules.allowTip===false&&toMinor(tipAmount,currency)>BigInt(0)))throw Error('Ineligible bill')
 const sorted=[...bill.items].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
 const entries=sorted.map(line=>{
   const item=rules.menu.find(m=>m.id===line.itemId)
   if(!item||!Number.isSafeInteger(line.quantity)||line.quantity<1)throw Error('Invalid line')
   const modifiers=(line.modifiers??[]).map(({id})=>({id}))
   const extras=modifiers.map(({id})=>exact(rules.links.find(m=>m.itemId===line.itemId&&m.id===id)?.price??''))
   const unitPrice=addMoney(exact(item.price),sumMoney(extras,currency),currency)
   if(compareMoneyExact(unitPrice,line.unitPrice)!==0)throw Error('Price changed')
   const components=rules.taxes.filter(t=>t.id===item.taxTemplateId)
   if(item.taxTemplateId&&!components.length)throw Error('Missing tax')
   const template=item.taxTemplateId?{id:item.taxTemplateId,name:item.taxTemplateId,items:components.map(t=>({
     taxName:t.name,rate:Number(t.rate),accountId:null,includedInPrice:t.included}))}:null
   const total=mulMoney(unitPrice,String(line.quantity),currency)
   return {template,row:{restaurantOrderItemId:line.id,itemId:line.itemId,name:line.itemName??line.itemId,quantity:line.quantity,
     notes:line.notes??undefined,modifiers,unitPrice,total,discount:exact('0')}}
 })
 const totals=entries.map(e=>e.row.total)
 const subtotal=sumMoney(totals,currency)
 const discount=billDiscount(bill,subtotal,rules)
 const shares=allocateDiscount(totals,discount,currency)
 const taxes=entries.map((e,i)=>calculateItemTaxForCurrency(subMoney(e.row.total,shares[i],currency),currency,e.template,!!rules.taxExempt,'exact'))
 const tax=sumMoney(taxes.map(t=>t.totalTax),currency)
 const amount=addMoney(sumMoney(taxes.map(t=>t.totalAmount),currency),tipAmount,currency)
 if(toMinor(amount,currency)<=BigInt(0))throw Error('Invalid total')
 return {currency,amount,request:{subtotal,tax,total:amount,tipAmount,discount,
    discountType:bill.discountType??undefined,discountReason:bill.discountReason??undefined,
    orderType:bill.orderType,restaurantOrderId:bill.restaurantOrderId,expectedUpdatedAt:bill.confirmedVersion,
    cartItems:entries.map((e,i)=>({...e.row,taxAmount:taxes[i].totalTax}))}}
}

export function quoteCash(bill:LocalBill,rules:CashRules){
 const {currency,amount,request}=quoteBill(bill,rules)
 const cashTendered=exactCash(rules.cashTendered,currency),change=subMoney(cashTendered,amount,currency)
 if(toMinor(change,currency)<BigInt(0))throw Error('Cash insufficient')
 return {currency,amount,cashRetained:amount,cashTendered,change,request:{...request,payments:[{method:'cash',amount:cashTendered}]}}
}

export function billDiscount(bill:LocalBill,subtotal:string,rules:Pick<CashRules,'currency'|'discount'|'allowDiscountChange'|'maxDiscountPercent'>){
 const {currency}=rules
 const value=bill.discountValue??'0'
 if(bill.discountType==='percentage'&&(compareMoneyExact(value,'0')<0||compareMoneyExact(value,'100')>0))throw Error('Invalid discount')
 const discount=bill.discountType==='percentage'
   ?percentOf(subtotal,value,currency)
   :exactCash(rules.discount??bill.discountAmount??'0',currency)
 if(compareMoneyExact(discount,subtotal)>0)throw Error('Discount exceeds subtotal')
 if(compareMoneyExact(discount,'0')>0&&(rules.allowDiscountChange===false||
   (rules.maxDiscountPercent!==undefined&&compareMoneyExact(discount,percentOf(subtotal,rules.maxDiscountPercent,currency))>0))){
   throw Error('Discount not allowed')
 }
 return discount
}
