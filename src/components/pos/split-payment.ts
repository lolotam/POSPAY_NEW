import {compareMoney} from '@/lib/money'
import {redemptionValue} from '@/lib/loyalty/points'
import {invoiceAfterRedemption} from '@/lib/sales/invoice-total'

export function splitDue(total:string,tip:string,points:number,rate:string,factor:string,currency:string){
  return invoiceAfterRedemption(total,'0','0',redemptionValue(points,rate,factor,currency),tip,currency)
}

/**
 * The refusal of a loyalty redemption, as the server prices it
 * (`src/lib/sales/loyalty-redemption.ts`).
 *
 * The client refuses the request before it is sent: a redemption the server
 * would refuse must never reach a terminal, and the tip of the customer is
 * never quietly reduced to pay for it.
 */
export type RedemptionRefusal =
  | 'LOYALTY_NO_PROGRAM'
  | 'LOYALTY_BELOW_MINIMUM'
  | 'LOYALTY_OVER_PRE_TIP_CAP'

/**
 * The refusal of a redemption, or `null` when the redemption is allowed.
 *
 * The rules are the rules of `priceRedemption`: the points must reach the
 * minimum of the program, and their value must not be more than the amount
 * that is payable BEFORE the tip. A redemption of zero points is no
 * redemption at all, so it is never refused.
 */
export function redemptionRefusal(input:{
  points:number
  minPoints:number
  rate:string
  factor:string|null|undefined
  currency:string
  preTipPayable:string
}):RedemptionRefusal|null{
  const points=Math.trunc(Number(input.points))
  if(!Number.isFinite(points)||points<=0)return null
  if(!input.factor)return 'LOYALTY_NO_PROGRAM'
  if(points<input.minPoints)return 'LOYALTY_BELOW_MINIMUM'
  const value=redemptionValue(points,input.rate,input.factor,input.currency)
  return compareMoney(value,input.preTipPayable,input.currency)>0?'LOYALTY_OVER_PRE_TIP_CAP':null
}


export type ReceiptShares={lines?:{id:string;numerator:string;denominator:string}[]}
export type ReceiptShareLine={
  restaurantBillPartLineId?:string|null
  restaurantReturnQuantityNumerator?:string|null
  restaurantReturnQuantityDenominator?:string|null
}

export function displayShare(line:ReceiptShareLine,receipt?:ReceiptShares|null){
  if(line.restaurantReturnQuantityNumerator&&line.restaurantReturnQuantityDenominator)
    return '-'+line.restaurantReturnQuantityNumerator+'/'+line.restaurantReturnQuantityDenominator
  const saved=receipt?.lines?.find(l=>l.id===line.restaurantBillPartLineId)
  return saved?saved.numerator+'/'+saved.denominator:undefined
}
