import { compareMoney } from '@/lib/money'
import type { ServiceChargeSummary } from '@/lib/pos/restaurant-service-charge'

export const SERVICE_CHARGE_LINE_NAME = 'Service charge'

/** Sale header fields of the accepted service evidence (absent for legacy orders). */
export function serviceChargeSaleHeader(
  summary: ServiceChargeSummary | null | undefined,
  order?: { serviceRemovalId: string | null } | null,
) {
  if (!summary?.available) return {}
  return {
    servicePolicyRevision: summary.policyRevision as number,
    serviceRateBps: summary.rateBps as number,
    serviceBase: summary.base,
    serviceAmount: summary.amount,
    serviceRemovalId: order?.serviceRemovalId ?? summary.removalId,
  }
}

/** Classification fields of an ordinary merchandise sale line of a new restaurant invoice. */
export function serviceChargeGoodsLineFields(
  summary: ServiceChargeSummary | null | undefined,
  lineIndex: number,
) {
  if (!summary?.available) return {}
  return {
    lineKind: 'goods' as const,
    serviceEligibleBase: summary.lineBases[lineIndex] ?? null,
  }
}

/** Whether the invoice carries a positive stored service_charge line. */
export function hasPositiveServiceCharge(summary: ServiceChargeSummary | null | undefined): boolean {
  return !!summary?.available && compareMoney(summary.amount, '0', summary.currency) > 0
}

/** Non-stock sale line values of the single service_charge line of an invoice. */
export function serviceChargeSaleItemValues(input: { tenantId: string; saleId: string; amount: string }) {
  return {
    tenantId: input.tenantId,
    saleId: input.saleId,
    itemId: null,
    itemName: SERVICE_CHARGE_LINE_NAME,
    quantity: '1.000',
    unitPrice: input.amount,
    discount: '0.000',
    tax: '0.000',
    taxAmount: '0.000',
    taxRate: '0.00',
    taxTemplateId: null,
    taxBreakdown: null,
    total: input.amount,
    serialNumberIds: null,
    restaurantModifiers: null,
    lineKind: 'service_charge' as const,
    serviceEligibleBase: null,
  }
}

/**
 * Non-stock sale line values of the single service_charge line of a linked
 * return. The amount is the positive magnitude reversed by the return and the
 * line uses the existing negative return-line sign convention; it points at
 * the original invoice's service line.
 */
export function serviceChargeReturnSaleItemValues(input: {
  tenantId: string
  saleId: string
  amount: string
  originalSaleItemId: string
}) {
  return {
    tenantId: input.tenantId,
    saleId: input.saleId,
    itemId: null,
    itemName: SERVICE_CHARGE_LINE_NAME,
    quantity: '-1.000',
    unitPrice: input.amount,
    discount: '0.000',
    tax: '0.000',
    taxAmount: '0.000',
    taxRate: '0.00',
    taxTemplateId: null,
    taxBreakdown: null,
    total: `-${input.amount}`,
    serialNumberIds: null,
    restaurantModifiers: null,
    lineKind: 'service_charge' as const,
    serviceEligibleBase: null,
    originalSaleItemId: input.originalSaleItemId,
  }
}
