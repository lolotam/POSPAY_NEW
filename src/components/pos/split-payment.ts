import {redemptionValue} from '@/lib/loyalty/points'
import {invoiceAfterRedemption} from '@/lib/sales/invoice-total'

export function splitDue(total:string,tip:string,points:number,rate:string,factor:string,currency:string){
  return invoiceAfterRedemption(total,'0','0',redemptionValue(points,rate,factor,currency),tip,currency)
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
