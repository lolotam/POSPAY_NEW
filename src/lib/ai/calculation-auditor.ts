import { withTenant } from '@/lib/db'
import { aiAlerts } from '@/lib/db/schema'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { addMoney, formatMoneyPlain, mulMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { systemTenant } from '@/lib/db/system-tenant'

interface SaleAuditData {
  id: string
  invoiceNo: string
  tenantId: string
  subtotal: number
  discountAmount: number
  taxAmount: number
  deliveryFee?: string | number
  totalAmount: number
  splitSettlement?: { tip: string; loyaltyReduction: string }
  items: Array<{
    itemName: string
    quantity: number
    unitPrice: number
    discount: number
    total: number
  }>
}

interface AuditResult {
  verified: boolean
  discrepancies: Array<{
    field: string
    expected: number
    actual: number
    difference: number
  }>
}

/**
 * Audit a sale's calculations.
 * Fire-and-forget — call after sale creation.
 */
export function auditSaleCalculation(sale: SaleAuditData): void {
  _auditSaleAsync(sale).catch(err => {
    console.error('[Audit] Sale audit failed:', err)
  })
}

async function _auditSaleAsync(sale: SaleAuditData): Promise<void> {
  await withTenant(systemTenant(sale.tenantId, 'the calculation audit reads every branch'), async (db) => {
    const currency = await getTenantCurrency(db, sale.tenantId)
    const result = verifySaleCalculation(sale, currency)

    if (!result.verified) {
      // Create alert for calculation discrepancy
      const discrepancyDetails = result.discrepancies.map(d =>
        `${d.field}: expected ${formatMoneyPlain(d.expected, currency)}, got ${formatMoneyPlain(d.actual, currency)} (diff: ${formatMoneyPlain(d.difference, currency)})`
      ).join('; ')

      const [alert] = await db.insert(aiAlerts).values({
        tenantId: sale.tenantId,
        type: 'anomaly',
        severity: 'high',
        title: `Calculation mismatch in ${sale.invoiceNo}`,
        message: `Discrepancies found: ${discrepancyDetails}`,
        entityType: 'sale',
        entityId: sale.id,
        metadata: { discrepancies: result.discrepancies },
      }).returning()

      if (alert) {
        broadcastChange(sale.tenantId, 'ai-alert', 'created', alert.id)
      }
    }
  })
}

/** Verify sale math independently */
function verifySaleCalculation(sale: SaleAuditData, currency: string): AuditResult {
  const discrepancies: AuditResult['discrepancies'] = []

  // Recalculate item totals
  let calculatedSubtotal = roundMoney('0', currency)
  for (const item of sale.items) {
    const expectedItemTotalStr = subMoney(
      mulMoney(toAmountText(item.unitPrice), item.quantity, currency),
      toAmountText(item.discount),
      currency,
    )
    const expectedItemTotal = Number(expectedItemTotalStr)
    calculatedSubtotal = addMoney(calculatedSubtotal, expectedItemTotalStr, currency)

    const diff = Math.abs(Number(subMoney(expectedItemTotalStr, item.total, currency)))
    if (diff > 0.01) {
      discrepancies.push({
        field: `Item "${item.itemName}" total`,
        expected: expectedItemTotal,
        actual: item.total,
        difference: diff,
      })
    }
  }

  // Check subtotal
  const calculatedSubtotalNum = Number(calculatedSubtotal)
  const subtotalDiff = Math.abs(Number(subMoney(calculatedSubtotal, sale.subtotal, currency)))
  if (subtotalDiff > 0.01) {
    discrepancies.push({
      field: 'Subtotal',
      expected: calculatedSubtotalNum,
      actual: sale.subtotal,
      difference: subtotalDiff,
    })
  }

  // Check grand total: subtotal - discount + tax + delivery fee
  const beforeDelivery =
    addMoney(
      subMoney(toAmountText(sale.subtotal), toAmountText(sale.discountAmount), currency),
      toAmountText(sale.taxAmount),
      currency,
    )
  const beforeSettlement = addMoney(beforeDelivery, sale.deliveryFee ?? 0, currency)
  const settlement = sale.splitSettlement
  const expectedTotalText = settlement
    ? subMoney(addMoney(beforeSettlement, settlement.tip, currency), settlement.loyaltyReduction, currency)
    : beforeSettlement
  const expectedTotal = Number(expectedTotalText)
  const totalDiff = Math.abs(Number(subMoney(expectedTotalText, sale.totalAmount, currency)))
  if (totalDiff > 0.01) {
    discrepancies.push({
      field: 'Grand total',
      expected: expectedTotal,
      actual: sale.totalAmount,
      difference: totalDiff,
    })
  }

  return {
    verified: discrepancies.length === 0,
    discrepancies,
  }
}

interface WorkOrderAuditData {
  id: string
  workOrderNo: string
  tenantId: string
  laborTotal: number
  partsTotal: number
  grandTotal: number
  services: Array<{
    serviceName: string
    quantity: number
    rate: number
    total: number
  }>
  parts: Array<{
    partName: string
    quantity: number
    unitPrice: number
    total: number
  }>
}

/**
 * Audit a work order's calculations.
 * Fire-and-forget — call after work order changes.
 */
export function auditWorkOrderCalculation(workOrder: WorkOrderAuditData): void {
  _auditWorkOrderAsync(workOrder).catch(err => {
    console.error('[Audit] Work order audit failed:', err)
  })
}

async function _auditWorkOrderAsync(workOrder: WorkOrderAuditData): Promise<void> {
  await withTenant(systemTenant(workOrder.tenantId, 'the calculation audit reads every branch'), async (db) => {
    const currency = await getTenantCurrency(db, workOrder.tenantId)
    const result = verifyWorkOrderCalculation(workOrder, currency)

    if (!result.verified) {
      const discrepancyDetails = result.discrepancies.map(d =>
        `${d.field}: expected ${formatMoneyPlain(d.expected, currency)}, got ${formatMoneyPlain(d.actual, currency)} (diff: ${formatMoneyPlain(d.difference, currency)})`
      ).join('; ')

      const [alert] = await db.insert(aiAlerts).values({
        tenantId: workOrder.tenantId,
        type: 'anomaly',
        severity: 'high',
        title: `Calculation mismatch in ${workOrder.workOrderNo}`,
        message: `Discrepancies found: ${discrepancyDetails}`,
        entityType: 'work_order',
        entityId: workOrder.id,
        metadata: { discrepancies: result.discrepancies },
      }).returning()

      if (alert) {
        broadcastChange(workOrder.tenantId, 'ai-alert', 'created', alert.id)
      }
    }
  })
}

/** Verify work order math independently */
function verifyWorkOrderCalculation(wo: WorkOrderAuditData, currency: string): AuditResult {
  const discrepancies: AuditResult['discrepancies'] = []

  // Calculate labor totals
  let calculatedLabor = roundMoney('0', currency)
  for (const svc of wo.services) {
    const expectedTotalStr = mulMoney(toAmountText(svc.rate), svc.quantity, currency)
    const expectedTotal = Number(expectedTotalStr)
    calculatedLabor = addMoney(calculatedLabor, expectedTotalStr, currency)

    const diff = Math.abs(expectedTotal - svc.total)
    if (diff > 0.01) {
      discrepancies.push({
        field: `Service "${svc.serviceName}" total`,
        expected: expectedTotal,
        actual: svc.total,
        difference: diff,
      })
    }
  }

  // Check labor total
  const calculatedLaborNum = Number(calculatedLabor)
  const laborDiff = Math.abs(calculatedLaborNum - wo.laborTotal)
  if (laborDiff > 0.01) {
    discrepancies.push({
      field: 'Labor total',
      expected: calculatedLaborNum,
      actual: wo.laborTotal,
      difference: laborDiff,
    })
  }

  // Calculate parts totals
  let calculatedParts = roundMoney('0', currency)
  for (const part of wo.parts) {
    const expectedTotalStr = mulMoney(toAmountText(part.unitPrice), part.quantity, currency)
    const expectedTotal = Number(expectedTotalStr)
    calculatedParts = addMoney(calculatedParts, expectedTotalStr, currency)

    const diff = Math.abs(expectedTotal - part.total)
    if (diff > 0.01) {
      discrepancies.push({
        field: `Part "${part.partName}" total`,
        expected: expectedTotal,
        actual: part.total,
        difference: diff,
      })
    }
  }

  // Check parts total
  const calculatedPartsNum = Number(calculatedParts)
  const partsDiff = Math.abs(calculatedPartsNum - wo.partsTotal)
  if (partsDiff > 0.01) {
    discrepancies.push({
      field: 'Parts total',
      expected: calculatedPartsNum,
      actual: wo.partsTotal,
      difference: partsDiff,
    })
  }

  // Check grand total
  const expectedGrand = Number(sumMoney([calculatedLabor, calculatedParts], currency))
  const grandDiff = Math.abs(expectedGrand - wo.grandTotal)
  if (grandDiff > 0.01) {
    discrepancies.push({
      field: 'Grand total',
      expected: expectedGrand,
      actual: wo.grandTotal,
      difference: grandDiff,
    })
  }

  return {
    verified: discrepancies.length === 0,
    discrepancies,
  }
}
