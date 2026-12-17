export const refundMethods = ['cash', 'card', 'knet', 'credit'] as const

export function isRefundMethod(method: string | undefined): method is (typeof refundMethods)[number] {
  return refundMethods.some(refundMethod => refundMethod === method)
}
