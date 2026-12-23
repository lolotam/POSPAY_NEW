// Purchase integrity audit — 4 checks
import { withTenant } from '@/lib/db'
import { sql } from 'drizzle-orm'
import type { AuditModule, AuditFinding } from './types'
import { systemTenant } from '@/lib/db/system-tenant'

export const purchaseAuditModule: AuditModule = {
  category: 'purchases',
  label: 'Purchases',
  run: runPurchaseAudit,
}

async function runPurchaseAudit(tenantId: string): Promise<AuditFinding[]> {
  return withTenant(systemTenant(tenantId, 'the audit runner reads every branch'), async (db) => {
    const findings: AuditFinding[] = []

    // 1. Arithmetic: purchase.total = sum(purchaseItems.total)
    const totalMismatches = await db.execute<{
      id: string; purchase_no: string; expected: string; actual: string
    }>(sql`
      SELECT p.id, p.purchase_no,
        pi.item_sum AS expected,
        p.total AS actual
      FROM purchases p
      JOIN (
        SELECT purchase_id, ROUND(COALESCE(SUM(total::numeric), 0), 3) AS item_sum
        FROM purchase_items
        WHERE tenant_id = ${tenantId}
        GROUP BY purchase_id
      ) pi ON pi.purchase_id = p.id
      WHERE p.tenant_id = ${tenantId}
        AND p.status != 'cancelled'
        AND ABS(pi.item_sum - p.total::numeric) > 0
      LIMIT 500
    `)
    for (const r of totalMismatches.rows) {
      findings.push({
        category: 'purchases',
        severity: 'high',
        title: `Total mismatch on ${r.purchase_no}`,
        message: `Sum of items: ${r.expected}, purchase total: ${r.actual}`,
        entityType: 'purchase',
        entityId: r.id,
      })
    }

    // 2. Stock movements: submitted purchases should have stock-in movements
    const missingStockIn = await db.execute<{
      id: string; purchase_no: string; item_name: string
    }>(sql`
      SELECT DISTINCT p.id, p.purchase_no, pi.item_name
      FROM purchases p
      JOIN purchase_items pi ON pi.tenant_id = p.tenant_id AND pi.purchase_id = p.id
      JOIN items i ON i.tenant_id = p.tenant_id AND i.id = pi.item_id AND i.track_stock
      LEFT JOIN purchase_receipt_items r ON r.tenant_id = p.tenant_id AND r.id = pi.purchase_receipt_item_id
        AND r.item_id = pi.item_id AND r.purchase_order_item_id = pi.purchase_order_item_id
      LEFT JOIN stock_movements sm ON sm.tenant_id = p.tenant_id AND sm.branch_id = p.branch_id
        AND sm.item_id = pi.item_id AND sm.warehouse_id = p.warehouse_id AND sm.type = 'in'
        AND ((pi.stock_posted AND sm.purchase_item_id = pi.id AND sm.quantity = pi.base_quantity)
          OR (NOT pi.stock_posted AND r.stock_posted AND sm.purchase_receipt_item_id = r.id AND sm.quantity = r.base_quantity_accepted)
          OR (pi.stock_posted IS NULL AND sm.reference_id = p.id AND sm.reference_type = 'purchase'))
      WHERE p.tenant_id = ${tenantId}
        AND p.status NOT IN ('cancelled', 'draft')
        AND (pi.stock_posted IS DISTINCT FROM false OR r.stock_posted)
        AND p.is_return = false
        AND sm.id IS NULL
      LIMIT 500
    `)
    for (const r of missingStockIn.rows) {
      findings.push({
        category: 'purchases',
        severity: 'critical',
        title: `Missing stock-in for ${r.purchase_no}`,
        message: `Item "${r.item_name}" was purchased but no stock-in movement exists`,
        entityType: 'purchase',
        entityId: r.id,
      })
    }

    // 3. Supplier balance audit trail: credit purchases should have supplierBalanceAudit record
    const missingBalanceAudit = await db.execute<{
      id: string; purchase_no: string; supplier_name: string
    }>(sql`
      SELECT p.id, p.purchase_no, s.name AS supplier_name
      FROM purchases p
      JOIN suppliers s ON s.tenant_id = p.tenant_id AND s.id = p.supplier_id
      LEFT JOIN supplier_balance_audit sba ON sba.tenant_id = p.tenant_id AND sba.reference_id = p.id
        AND sba.reference_type = 'purchase'
      WHERE p.tenant_id = ${tenantId}
        AND p.status NOT IN ('cancelled', 'draft')
        AND p.payment_term = 'credit'
        AND p.supplier_id IS NOT NULL
        AND sba.id IS NULL
      LIMIT 500
    `)
    for (const r of missingBalanceAudit.rows) {
      findings.push({
        category: 'purchases',
        severity: 'high',
        title: `Missing supplier audit trail for ${r.purchase_no}`,
        message: `Credit purchase with ${r.supplier_name} has no balance audit record`,
        entityType: 'purchase',
        entityId: r.id,
      })
    }

    // 4. GL entries: if purchases have GL entries, verify they balance
    const unbalancedPurchaseGL = await db.execute<{
      id: string; purchase_no: string; debit_sum: string; credit_sum: string
    }>(sql`
      SELECT p.id, p.purchase_no,
        COALESCE(g.debit_sum, 0) AS debit_sum,
        COALESCE(g.credit_sum, 0) AS credit_sum
      FROM purchases p
      JOIN (
        SELECT voucher_id,
          ROUND(SUM(debit::numeric), 3) AS debit_sum,
          ROUND(SUM(credit::numeric), 3) AS credit_sum
        FROM gl_entries
        WHERE voucher_type = 'purchase'
          AND tenant_id = ${tenantId}
        GROUP BY voucher_id
        HAVING ABS(SUM(debit::numeric) - SUM(credit::numeric)) > 0
      ) g ON g.voucher_id = p.id
      WHERE p.tenant_id = ${tenantId}
        AND p.status != 'cancelled'
      LIMIT 500
    `)
    for (const r of unbalancedPurchaseGL.rows) {
      findings.push({
        category: 'purchases',
        severity: 'critical',
        title: `Unbalanced GL for ${r.purchase_no}`,
        message: `Debits: ${r.debit_sum}, Credits: ${r.credit_sum}`,
        entityType: 'purchase',
        entityId: r.id,
      })
    }

    return findings
  })
}
