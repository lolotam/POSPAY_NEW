import type {saleItems,sales,restaurantBillPartLines} from '@/lib/db/schema'
import {fromMinor,toMinor,absMoney} from '@/lib/money'
import {moneyNumber} from '@/lib/utils/money-values'
import {aggregateTaxBreakdownForCurrency,type TaxBreakdownItem} from '@/lib/utils/tax-template'
import {fraction} from '@/lib/pos/restaurant-bill-split'
import {cumulativeServiceEntitlement} from '@/lib/pos/restaurant-service-charge'
import {storedServiceMinor} from './service-charge-return'
import type {ReturnAmount,ReturnCartLine,ReturnLineResult} from './return-amount'
import type {PerformerShare} from './performers'

// The split return's cost GL entry uses allocatedCost directly; the expanded line carries no unit cost.
const SPLIT_RETURN_EXPANDED_UNIT_COST = 0

const zero=BigInt(0), one=BigInt(1), two=BigInt(2)
const rounded=(value:bigint,n:bigint,d:bigint)=>(two*value*n+d)/(two*d)
export function increment(value:bigint,before:bigint,after:bigint,total:bigint,floor=false){
  const at=(n:bigint)=>floor?value*n/total:rounded(value,n,total)
  return at(after)-at(before)
}

type Item=Pick<typeof saleItems.$inferSelect,'id'|'restaurantBillPartLineId'|'quantity'|'serialNumberIds'|'itemId'|'itemName'|'unitPrice'|'taxTemplateId'>
  &{lineKind?:string|null;serviceEligibleBase?:string|number|null;total?:string|number|null}
type History={serialNumberIds?:string[]|null;lineKind?:string|null}&Pick<typeof saleItems.$inferSelect,'originalSaleItemId'|'restaurantReturnQuantityNumerator'|'restaurantReturnQuantityDenominator'>
type Allocation=Pick<typeof restaurantBillPartLines.$inferSelect,'id'|'quantityNumerator'|'quantityDenominator'|'total'|'taxAmount'|'discountAmount'|'taxBreakdown'|'allocatedCost'>
  &{serviceEligibleBase?:string|number|null}
export type SplitRefundBasis={
  invoice:{restaurantLoyaltyReduction?:string|null;restaurantAddedTip?:string|null;serviceAmount?:string|null;
    serviceBase?:string|null;serviceRateBps?:number|null;servicePolicyRevision?:number|null;
    serviceRemovalId?:string|null}&Pick<typeof sales.$inferSelect,'total'|'restaurantAllocatedTotal'|'restaurantAllocatedTip'|'restaurantReceiptEvidence'>
  items:Item[];history:History[];allocations:Allocation[]
}
export function remainingShare(basis:SplitRefundBasis,id:string){
  const item=basis.items.find(i=>i.id===id)
  const line=basis.allocations.find(a=>a.id===item?.restaurantBillPartLineId)
  if(!line)return
  let n=BigInt(line.quantityNumerator),d=BigInt(line.quantityDenominator)
  for(const previous of basis.history.filter(h=>h.originalSaleItemId===id)){
    const a=BigInt(previous.restaurantReturnQuantityNumerator!),b=BigInt(previous.restaurantReturnQuantityDenominator!)
    n=n*b-a*d
    d*=b
    if(n<=zero)return
    const share=fraction(n,d)
    n=BigInt(share.numerator)
    d=BigInt(share.denominator)
  }
  return fraction(n,d)
}
type Share={numerator:string;denominator:string}
type Cart=ReturnCartLine & {quantityShare?:Share}
export type Restored={share:Share;cost:string|null}

export function computeSplitReturn(original:SplitRefundBasis['invoice'],items:Item[],history:History[],
  returns:{total:string;serviceAmount?:string|null}[],cart:Cart[],allocations:Allocation[],
  performers:Map<string,PerformerShare[]>,currency:string,restored:Map<string,Restored>){
  const invalid=(code:string)=>({ok:false as const,error:{code,message:code}})
  const text=(value:bigint)=>fromMinor(value,currency)
  const units=(value:string)=>toMinor(value,currency)
  const zeroText=text(zero)
  const lines:ReturnLineResult[]=[]
  let previous=zero,merchandise=zero,discount=zero,gross=zero,tax=zero,full=true
  if(new Set(cart.map(l=>l.originalSaleItemId)).size!==cart.length)return invalid('SPLIT_DUPLICATE_RETURN')
  // Station 5.2: the dedicated service line is a financial classification and
  // not merchandise. It is never a selectable return source and never consumes
  // a merchandise quantity; the original stored service line is the ceiling of
  // what a linked return can reverse.
  const goodsItems=items.filter(item=>item.lineKind!=='service_charge')
  const originalServiceMinor=storedServiceMinor(original.serviceAmount,items,currency)
  if(originalServiceMinor===null)return invalid('SERVICE_CHARGE_MISMATCH')
  const hasPositiveService=originalServiceMinor>zero
  const baseOfLine=(item:Item,source:Allocation)=>{
    const stored=item.serviceEligibleBase??source.serviceEligibleBase
    if(stored!==null&&stored!==undefined&&String(stored).trim()!=='')return toMinor(absMoney(stored,currency),currency)
    const derived=units(source.total)-units(source.taxAmount)
    return derived>zero?derived:zero
  }
  const storedHeaderBase=original.serviceBase?toMinor(absMoney(original.serviceBase,currency),currency):zero
  let originalBaseMinor=storedHeaderBase>zero?storedHeaderBase:zero
  if(originalBaseMinor<=zero){
    originalBaseMinor=goodsItems.reduce((total,item)=>{
      const source=allocations.find(l=>l.id===item.restaurantBillPartLineId)
      return source?total+baseOfLine(item,source):total
    },zero)
  }
  let serviceBeforeMinor=zero,serviceAfterMinor=zero,hasReturnedQuantity=false
  for(const item of goodsItems){
    const source=allocations.find(l=>l.id===item.restaurantBillPartLineId)
    if(!source)return invalid('SPLIT_SOURCE_CHANGED')
    const prior=history.filter(l=>l.originalSaleItemId===item.id)
    let n=zero,d=one
    for(const row of prior){
      const a=BigInt(row.restaurantReturnQuantityNumerator??0),b=BigInt(row.restaurantReturnQuantityDenominator??0)
      if(a<=zero||b<=zero)return invalid('SPLIT_HISTORY')
      const sum=fraction(n*b+a*d,d*b)
      n=BigInt(sum.numerator)
      d=BigInt(sum.denominator)
    }
    const index=cart.findIndex(l=>l.originalSaleItemId===item.id)
    const request=cart[index]
    const mills=request&&!request.quantityShare?toMinor(absMoney(String(request.quantity),'KWD'),'KWD'):zero
    const share=request?.quantityShare??(mills?fraction(mills,BigInt(1000)):null)
    const a=BigInt(share?.numerator??0),b=BigInt(share?.denominator??1)
    if(request && (!share||a<=zero||b<=zero))return invalid('SPLIT_RETURN_QUANTITY')
    if(request?.quantityShare){
      const reduced=fraction(a,b)
      if(reduced.numerator!==request.quantityShare.numerator||reduced.denominator!==request.quantityShare.denominator)
        return invalid('SPLIT_RETURN_QUANTITY')
    }else if(request && Number(request.quantity)>=0)return invalid('SPLIT_RETURN_QUANTITY')
    const scale=BigInt(source.quantityDenominator)
    const before=n*b*scale,after=before+a*d*scale,total=BigInt(source.quantityNumerator)*d*b
    if(after>total)return invalid('RETURN_ITEM_OVER_QUANTITY')
    if(after!==total)full=false
    if(hasPositiveService){
      const lineBase=baseOfLine(item,source)
      serviceBeforeMinor+=rounded(lineBase,before,total)
      serviceAfterMinor+=rounded(lineBase,after,total)
      if(after>before)hasReturnedQuantity=true
    }
    const components=source.taxBreakdown as (TaxBreakdownItem & {included:boolean})[]
    const sum=(values:bigint[])=>values.reduce((x,y)=>x+y,zero)
    const net=units(source.total)-units(source.taxAmount)
    const at=(u:bigint)=>rounded(net,u,total)+sum(components.map(t=>rounded(units(String(t.amount)),u,total)))
    previous+=at(before)
    merchandise+=at(after)
    if(!request||!share)continue
    const take=(amount:string)=>increment(units(amount),before,after,total)
    const amounts=components.map(t=>take(String(t.amount)))
    const breakdown=components.map((t,i)=>({...t,amount:moneyNumber(text(amounts[i]),currency)}))
    const included=sum(amounts.filter((_,i)=>components[i].included))
    const taxPart=sum(amounts),discountPart=take(source.discountAmount)
    const grossPart=increment(net,before,after,total)+included+discountPart
    gross+=grossPart
    discount+=discountPart
    tax+=taxPart
    const serials=item.serialNumberIds??[]
    const factor=serials.length?one:BigInt(1000)
    const ticks=increment(toMinor(item.quantity,'KWD')*factor/BigInt(1000),before,after,total,true)
    const ids=request.serialNumberIds??[]
    if(BigInt(ids.length)!==(serials.length?ticks:zero)||new Set(ids).size!==ids.length||
      ids.some(id=>!serials.includes(id)||prior.some(line=>line.serialNumberIds?.includes(id))))return invalid('SPLIT_RETURN_SERIAL')
    restored.set(item.id,{share:fraction(a,b),cost:source.allocatedCost===null?null:text(take(source.allocatedCost))})
    lines.push({lineTotalRefund:text(grossPart),lineTaxRefund:text(taxPart),exclusiveLineTaxRefund:text(taxPart-included),
      taxBreakdown:breakdown,expanded:{cartIndex:index,originalSaleItemId:item.id,itemId:item.itemId??'',name:item.itemName,
        quantity:-Number(ticks)/Number(factor),unitPrice:moneyNumber(item.unitPrice,currency),discount:0,costPrice: SPLIT_RETURN_EXPANDED_UNIT_COST,
        total:moneyNumber(text(-grossPart),currency),taxAmount:moneyNumber(text(taxPart),currency),
        taxTemplateId:item.taxTemplateId,taxBreakdown:breakdown,serialNumberIds:ids,performers:performers.get(item.id)}})
  }
  if(lines.length!==cart.length)return invalid('SPLIT_RETURN_SOURCE')
  const base=units(original.restaurantAllocatedTotal!)-units(original.restaurantAllocatedTip!)
  const reduction=units(original.restaurantLoyaltyReduction??(original.restaurantReceiptEvidence as {loyaltyReduction?:string})?.loyaltyReduction??'0')
  const eligible=(amount:bigint)=>amount-(base>zero?rounded(reduction,amount,base):zero)
  // Station 5.2: the added tip of the part is not part of the refundable
  // value; the allocated tip stays inside the parts' total.
  const addedTip=units(absMoney(original.restaurantAddedTip??'0',currency))
  const remaining=units(original.total)-addedTip-returns.reduce((v,r)=>v+units(absMoney(r.total,currency)),zero)
  if(remaining<zero)return invalid('SPLIT_RETURN_CAP')
  // Station 5.2: the cumulative eligible service entitlement of the return is
  // derived from the original stored service line and eligible base, never
  // from the current policy or rate.
  if(originalBaseMinor>zero){
    if(serviceBeforeMinor>originalBaseMinor)serviceBeforeMinor=originalBaseMinor
    if(serviceAfterMinor>originalBaseMinor)serviceAfterMinor=originalBaseMinor
    if(full)serviceAfterMinor=originalBaseMinor
  }
  const cumulativeEligible=originalBaseMinor>zero
    ?text(serviceAfterMinor)
    :(full&&hasReturnedQuantity?text(one):zeroText)
  const priorReversals=returns.reduce((v,r)=>{
    const value=r.serviceAmount?toMinor(absMoney(r.serviceAmount,currency),currency):zero
    return v+(value>zero?value:zero)
  },zero)
  const entitlement=hasPositiveService?cumulativeServiceEntitlement({
    originalService:text(originalServiceMinor),originalBase:text(originalBaseMinor),
    cumulativeEligibleReturned:cumulativeEligible,priorReversals:text(priorReversals),currency,
  }):{entitled:zeroText,currentReversal:zeroText}
  const entitledMinor=hasPositiveService?toMinor(entitlement.entitled,currency):zero
  const delta=eligible(merchandise+entitledMinor)-eligible(previous+priorReversals)
  const value=full||delta>remaining?remaining:delta<zero?zero:delta
  const amount:ReturnAmount={originalTotal:original.total,subtotal:text(gross),discount:text(discount),tax:text(tax),
    total:text(value),lines,taxBreakdown:aggregateTaxBreakdownForCurrency(lines.map(l=>l.taxBreakdown),currency)}
  // Cash includes the service entitlement. Points follow goods and delivery,
  // with the delivery fee returned only when the final goods come back.
  const goodsBase=base-originalServiceMinor
  return {ok:true as const,amount,allOriginalLinesReturned:full,goodsBase:text(goodsBase),goodsReturned:text(full?goodsBase:merchandise),
    serviceReversal:hasPositiveService?entitlement.currentReversal:zeroText,
    serviceEligibleReturned:hasPositiveService?text(serviceAfterMinor):zeroText}
}

/** The goods of a split return: the two sides of the proportion of its points. */
export type SplitReturnGoods={goodsBase:string;goodsReturned:string}

/**
 * The goods of a result that comes from `computeSplitReturn`, or `null` for
 * the result of an ordinary return, which computes no goods of its own.
 *
 * The two results are read as one union in the route, where `in` cannot tell
 * them apart (the type of the ordinary return is not a member of a union with
 * the split one), so the shape is checked here instead of being narrowed.
 */
export function splitReturnGoods(result:unknown):SplitReturnGoods|null{
  const row=result as Partial<SplitReturnGoods>|null|undefined
  return row&&typeof row.goodsBase==='string'&&typeof row.goodsReturned==='string'
    ?{goodsBase:row.goodsBase,goodsReturned:row.goodsReturned}:null
}

/** The service reversal of a result of `computeSplitReturn`, or `null` for an ordinary return. */
export function splitReturnService(result: unknown): { serviceReversal: string; serviceEligibleReturned: string } | null {
  const row = result as Partial<{ serviceReversal: string; serviceEligibleReturned: string }> | null | undefined
  return row && typeof row.serviceReversal === 'string' && typeof row.serviceEligibleReturned === 'string'
    ? { serviceReversal: row.serviceReversal, serviceEligibleReturned: row.serviceEligibleReturned }
    : null
}

