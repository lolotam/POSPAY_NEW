import { fromMinor, compareMoney, subMoney } from '@/lib/money'
import {guardCollection} from './cash'

export const capKeys = {
  customerCap: 'pos_offline_customer_cap',
  deviceCap: 'pos_offline_device_cap',
} as const

export function creditDefaults(currency: string) {
  if (['KWD', 'BHD', 'OMR'].includes(currency)) return { customerCap: '10.000', deviceCap: fromMinor(BigInt(50000), currency) }
  if (['SAR', 'AED', 'QAR'].includes(currency)) return { customerCap: '100.00', deviceCap: '500.00' }
  return null
}

export function validCap(currency: string, value: string) {
  const defaults = creditDefaults(currency)
  if (!defaults) return false
  const digits = defaults.customerCap.split('.')[1].length
  return new RegExp('^(0|[1-9][0-9]{0,10})[.][0-9]{' + digits + '}$').test(value)
}

export type Allowance = { remaining:string, customers:Record<string,string> }
export type CreditSnapshot = {
  generationId:string, currency:string, deviceCap:string,
  assignments:{allocationId:string,customerId:string,amount:string}[]
}

export function spendAllowance(balance:Allowance,customerId:string,amount:string,currency:string,bill?:import('./queue').LocalBill):Allowance {
  if(bill)guardCollection(bill)
  const personal=balance.customers[customerId]
  if(!personal||!validCap(currency,amount)||compareMoney(amount,'0',currency)<=0||
    compareMoney(personal,amount,currency)<0||compareMoney(balance.remaining,amount,currency)<0)
    throw Error('CREDIT_LIMIT_EXCEEDED')
  return {remaining:subMoney(balance.remaining,amount,currency),
    customers:{...balance.customers,[customerId]:subMoney(personal,amount,currency)}}
}
