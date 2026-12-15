import { fromMinor } from '@/lib/money'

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
